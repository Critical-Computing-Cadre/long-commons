import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import type { Job, Signoff } from "../admin/types.ts";
import type { Io } from "../cli.ts";
import { formatTable, type WorldRow } from "../plan/table.ts";
import { RemoteLost, RemoteProblem, type ServiceClient, serviceClient } from "./client.ts";
import { readFolderToSend, SendProblem } from "./folder.ts";

export type RemoteCommand = "simulate" | "sweep" | "launch";

export interface RemoteFlags {
  to?: string;
  out?: string;
  wait?: boolean;
  json?: boolean;
  yes?: boolean;
}

/** How often `--wait` asks how a job is going. */
const POLL_MS = 5000;
const ENDED: Job["state"][] = ["done", "failed", "stopped"];

const ROLE: Record<Signoff["models"][number]["role"], string> = {
  residents: "Residents",
  content: "Content check",
  checker: "Checker",
  coder: "Coder",
};
const PAID = { lab: "your lab's key", host: "the host's key" } as const;

/** The JSON `--json` prints at the end. */
interface Result {
  upload: string;
  job: string | null;
  state: Job["state"] | null;
  reason: string | null;
  page: string | null;
  files?: string[];
  signoff?: Signoff;
}

/** A reason to stop, printed as it is. */
class Halt extends Error {}

/** Losing the service mid-wait: the job goes on, and this says where to find it. */
class Waiting extends Error {}

/** The lines of `now` that weren't in `before`: a log can lose its first lines as it grows. */
export function newLines(before: string[], now: string[]): string[] {
  for (let overlap = Math.min(before.length, now.length); overlap > 0; overlap--) {
    const tail = before.slice(before.length - overlap);
    if (tail.every((line, i) => line === now[i])) return now.slice(overlap);
  }
  return now;
}

/** A sign-off's row as the table prints it: the service sends the fields the table reads. */
function asRow(row: Signoff["rows"][number]): WorldRow {
  return {
    copy: 0,
    steering: "nobody",
    arrivalsCloseAt: "",
    ...row,
    mode: row.mode as WorldRow["mode"],
    simulated: row.mode === "simulated",
  };
}

/** The sign-off, as the app shows it: what refuses it first, then what would be made and paid. */
function printSignoff(signoff: Signoff, say: (line: string) => void): void {
  if (signoff.refusals.length > 0) {
    say("It can't launch:");
    for (const refusal of signoff.refusals) say(`  - ${refusal}`);
    say("");
  }
  if (signoff.rows.length > 0) say(formatTable(signoff.rows.map(asRow)));
  for (const each of signoff.batches) say(`Batch ${each.batch} opens at ${each.opensAt}.`);
  if (signoff.models.length > 0) {
    say("Models:");
    for (const model of signoff.models) {
      say(
        `  ${ROLE[model.role]}: ${model.name}, ${model.paidBy ? `paid by ${PAID[model.paidBy]}` : "no key pays for it"}`,
      );
    }
  }
  const grant = signoff.grant;
  say(
    grant
      ? `Truman grant for ${grant.study}, ending ${grant.last4}${grant.url ? `, at ${grant.url}` : ""}.`
      : "No Truman grant for this plan's study.",
  );
  for (const warning of signoff.warnings) say(`warning: ${warning}`);
}

/** Where a job's file goes under `out`, or null for a path that would leave it. */
function inside(out: string, path: string): string | null {
  const clean = normalize(path);
  if (isAbsolute(clean) || clean === ".." || clean.startsWith(`..${sep}`)) return null;
  return join(out, clean);
}

/**
 * `simulate`, `sweep` or `launch` with `--to`: sends the plan's folder to a hosted Long Commons,
 * asks for the job, and with `--wait` follows it to the end. Returns the exit code.
 */
export async function remote(
  command: RemoteCommand,
  target: string,
  flags: RemoteFlags,
  io: Io,
): Promise<number> {
  const json = flags.json === true;
  // With --json, stdout is the one object at the end; everything else goes to stderr.
  const say = json ? io.err : io.out;
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const result: Result = { upload: "", job: null, state: null, reason: null, page: null };
  const refuse = (message: string) => {
    if (json) {
      for (const line of message.split("\n").slice(0, -1)) io.err(line);
      io.out(JSON.stringify({ error: message.split("\n").at(-1) }));
    } else io.err(message);
    return 1;
  };
  try {
    if (command !== "sweep" && !flags.out) {
      throw new Halt(`${command} --to needs --out <run>, the run's name on the service.`);
    }
    const client = serviceClient(flags.to ?? "", io);
    if (command === "sweep" && flags.out) {
      const there = await stat(flags.out).then(
        () => true,
        () => false,
      );
      if (there) throw new Halt(`${flags.out} is there already. Name a folder that isn't.`);
    }
    const file = await stat(target).catch(() => null);
    if (!file?.isFile()) throw new Halt(`There's no file at ${target}.`);
    const folder = await readFolderToSend(target);
    const who = await client.whoAmI();
    say(`Sending to ${who.lab.name} (${who.lab.slug}), with the token "${who.name}".`);

    const upload = await client.upload({ name: folder.name, files: folder.files });
    result.upload = upload.id;
    say(`Uploaded ${upload.name} as ${upload.id}.`);
    const checked = upload.checked.find((each) => each.path === folder.path);
    if (checked && checked.problems.length > 0) {
      throw new Halt(
        [
          ...checked.problems.map((problem) => `${folder.path}: ${problem}`),
          `${folder.path} has problems. Fix them and send it again.`,
        ].join("\n"),
      );
    }
    if (command !== "launch") {
      for (const warning of checked?.warnings ?? []) say(`warning: ${warning}`);
    }

    if (command === "launch") {
      const signoff = await client.signoff(upload.id, folder.path);
      printSignoff(signoff, say);
      if (signoff.refusals.length > 0) {
        if (json) io.out(JSON.stringify({ error: signoff.refusals.join(" ") }));
        return 1;
      }
      if (!flags.yes) {
        say("");
        say("Read the sign-off. To launch it, run this again with --yes.");
        if (json) io.out(JSON.stringify({ ...result, signoff }));
        return 0;
      }
      result.signoff = signoff;
      say("");
    }

    let job = await client.ask({
      upload: upload.id,
      kind: command,
      path: folder.path,
      ...(command === "sweep" ? {} : { run: flags.out }),
    });
    const page = `${client.base}/jobs/${job.id}`;
    Object.assign(result, { job: job.id, state: job.state, reason: job.reason, page });
    say(`Asked for ${command}: job ${job.id}.`);
    say(page);
    if (command === "launch") {
      say(`The run's page: ${client.base}/runs/${job.run}`);
      say("Stop, End and the run's questions are in the app.");
    }
    if (!flags.wait || command === "launch") return finish(result, json, io);

    job = await follow(client, job, page, sleep, io);
    Object.assign(result, { state: job.state, reason: job.reason });
    if (job.state !== "done") {
      throw new Halt(`The job ${job.state}${job.reason ? `: ${job.reason}` : "."}`);
    }
    if (command === "sweep") {
      if (flags.out) result.files = await writeFiles(client, job.id, flags.out, say);
      else say(`The sweep's files are on its page: ${page}`);
    } else {
      const run = job.run ?? flags.out ?? "";
      const measures = await client.measures(run);
      say(`${run}'s measures: ${measures.map((each) => each.name).join(", ") || "none"}.`);
      say(`Read them at ${client.base}/runs/${run}`);
    }
    return finish(result, json, io);
  } catch (error) {
    if (
      error instanceof Halt ||
      error instanceof RemoteProblem ||
      error instanceof SendProblem ||
      error instanceof Waiting
    ) {
      if (json && error instanceof Halt && result.job !== null && result.state !== null) {
        // A job that ended badly is still the job: the object says how it ended.
        io.err(error.message);
        io.out(JSON.stringify(result));
        return 1;
      }
      return refuse(error.message);
    }
    throw error;
  }
}

/** Polls a job until it ends, printing its new log lines as they come. */
async function follow(
  client: ServiceClient,
  first: Job,
  page: string,
  sleep: (ms: number) => Promise<void>,
  io: Io,
): Promise<Job> {
  let job = first;
  let shown: string[] = [];
  const print = (now: Job) => {
    const lines = (now.log ?? "").split("\n").filter((line) => line !== "");
    for (const line of newLines(shown, lines)) io.err(line);
    shown = lines;
  };
  print(job);
  while (!ENDED.includes(job.state)) {
    await sleep(POLL_MS);
    try {
      job = await client.job(job.id);
    } catch (error) {
      if (error instanceof RemoteLost) {
        throw new Waiting(`Lost the service while waiting. The job is ${job.id}: ${page}`);
      }
      throw error;
    }
    print(job);
  }
  return job;
}

/** Writes a sweep job's files into `out`, which wasn't there. Returns the paths written. */
async function writeFiles(
  client: ServiceClient,
  id: string,
  out: string,
  say: (line: string) => void,
): Promise<string[]> {
  const files = await client.files(id);
  const written: string[] = [];
  await mkdir(out, { recursive: true });
  for (const file of files) {
    const path = inside(out, file.path);
    if (!path) throw new Halt(`The job sent a file outside its folder: ${file.path}`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.text);
    written.push(path);
  }
  const steady = written.find((path) => path.endsWith(`${sep}steady.csv`));
  say(`Wrote ${written.length} files to ${out}.`);
  if (steady) say(`Wrote ${steady}`);
  return written;
}

function finish(result: Result, json: boolean, io: Io): number {
  if (json) io.out(JSON.stringify(result));
  return 0;
}
