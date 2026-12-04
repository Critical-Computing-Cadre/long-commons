import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connection } from "@long-commons/db";
import type { Io } from "../cli.ts";
import { databaseRuns, inLab, LabRefused } from "../place/database.ts";
import { type FrozenPlan, loadPlan, PlanProblems } from "../plan/load.ts";
import { loadSweep } from "../sweep/sweep.ts";
import { withUpload } from "../uploads/index.ts";
import { type Job, JobRefused, jobIn, nameTaken } from "./jobs.ts";

/** The lines a job's log keeps: the last of what its command printed. */
export const LOG_LINES = 500;
/** How long an idle worker waits before it looks for a job again. */
export const POLL_MS = 2_000;

export const WORKER_FAILED = "Something went wrong in the worker.";

/** The files a sweep writes, kept as the job's own. */
const SWEEP_FILES = ["points.jsonl", "norms.csv", "steady.csv"] as const;

/**
 * The command a job runs, as a person would type it: a simulation always with scripted minds, and
 * the script translator and content check where the plan needs them, so no model is ever called.
 */
export function jobArgv(job: Job, frozen: FrozenPlan, dir: string, out?: string): string[] {
  if (job.kind === "sweep") return ["sweep", join(dir, job.path), "--out", out ?? ""];
  return [
    "simulate",
    join(dir, job.path),
    "--out",
    job.run ?? "",
    "--minds",
    "script",
    ...(frozen.plan.steering?.amendments ? ["--translator", "script"] : []),
    ...(checksContent(frozen) ? ["--content-check", "script"] : []),
  ];
}

const checksContent = (frozen: FrozenPlan) =>
  frozen.plan.residents.contentCheck !== undefined && frozen.contentPolicy !== undefined;

/** The first lines of a job's log: what stood in for a model, so no result is taken for one with. */
function standIns(job: Job, frozen: FrozenPlan): string[] {
  const lines = ["Minds: the script. No model is called."];
  if (job.kind === "simulate" && frozen.plan.steering?.amendments) {
    lines.push("Amendments: read by the script translator.");
  }
  if (job.kind === "simulate" && checksContent(frozen)) {
    lines.push("Content check: the script, which passes every line.");
  }
  return lines;
}

/**
 * Runs a command as the command line would, and returns its exit code: the CLI's `runCommand`. It's
 * given, not imported, because the CLI imports the worker: a module the CLI is still starting
 * can't import the CLI back (ADR 30).
 */
export type RunCommand = (argv: string[], io: Io) => Promise<number>;

/** A job's ending, as the worker records it. */
interface Ending {
  state: "done" | "failed";
  reason: string | null;
  files: { path: string; text: string }[];
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** Why a lab can't run a job now, or null. */
async function labRefusal(conn: Connection, lab: string): Promise<string | null> {
  const [row] = await conn.sql<{ status: string }[]>`select status from labs where slug = ${lab}`;
  if (row?.status === "suspended") return `${lab} is suspended.`;
  if (row?.status === "pending") return `${lab} is waiting for approval.`;
  return null;
}

/** Runs one job, keeping what its command prints in `lines`. Throws only what's unexpected. */
async function runJob(
  conn: Connection,
  env: Record<string, string | undefined>,
  job: Job,
  attempts: number,
  lines: string[],
  signal: AbortSignal | undefined,
  runCommand: RunCommand,
): Promise<Ending> {
  const failed = (reason: string): Ending => ({ state: "failed", reason, files: [] });
  const refused = await labRefusal(conn, job.lab);
  if (refused) return failed(refused);
  return withUpload(conn, job.lab, job.upload, async (dir) => {
    const at = join(dir, job.path);
    if (!(await exists(at))) {
      throw new Error(`job ${job.id}: ${job.path} is gone from upload ${job.upload}`);
    }
    const out = job.kind === "sweep" ? await mkdtemp(join(tmpdir(), "commons-sweep-")) : null;
    const hide = (line: string) => {
      let shown = line.split(`${dir}/`).join("").split(dir).join(".");
      if (out) shown = shown.split(`${out}/`).join("").split(out).join(".");
      return shown;
    };
    const keep = (text: string) => {
      for (const line of text.split("\n")) lines.push(hide(line));
      if (lines.length > LOG_LINES) lines.splice(0, lines.length - LOG_LINES);
    };
    try {
      // Read with the upload's folder as the edge: nothing outside it is ever read.
      const frozen =
        job.kind === "sweep"
          ? (await loadSweep(at, { within: dir })).frozen
          : await loadPlan(at, { within: dir });
      for (const line of standIns(job, frozen)) keep(line);
      let argv = jobArgv(job, frozen, dir, out ?? undefined);
      if (job.kind === "simulate" && job.run) {
        if ((await databaseRuns(conn, job.lab)).includes(job.run)) {
          // Taken again after a worker saved the run and stopped before measuring it.
          if (attempts <= 1) return failed(nameTaken(job.lab, job.run));
          keep(`${job.run} was saved by a worker that stopped. Measuring it.`);
          argv = ["measure", job.run];
        }
      }
      let lastError: string | null = null;
      const io: Io = {
        out: keep,
        err: (text) => {
          keep(text);
          lastError = hide(text);
        },
        env: { ...env, COMMONS_LAB: job.lab },
        ...(signal ? { signal } : {}),
      };
      const code = await runCommand(argv, io);
      if (code !== 0) return failed(lastError ?? `The ${job.kind} stopped.`);
      const files: { path: string; text: string }[] = [];
      if (out) {
        for (const path of SWEEP_FILES) {
          files.push({ path, text: await readFile(join(out, path), "utf8") });
        }
      }
      return { state: "done", reason: null, files };
    } catch (error) {
      if (
        error instanceof PlanProblems ||
        error instanceof LabRefused ||
        error instanceof JobRefused
      ) {
        keep(error.message);
        return failed(hide(error.message));
      }
      throw error;
    } finally {
      if (out) await rm(out, { recursive: true, force: true });
    }
  });
}

/**
 * Takes the oldest job no worker holds, runs it, and records how it ended. The job's lock is held
 * on a connection kept for the job, and let go when it ends, or when the worker does (ADR 30).
 */
export async function workOne(
  conn: Connection,
  env: Record<string, string | undefined>,
  opts: { command: RunCommand; signal?: AbortSignal; log?: (line: string) => void },
): Promise<"worked" | "idle"> {
  const log = opts.log ?? ((line: string) => console.error(line));
  const held = await conn.sql.reserve();
  let locked: string | null = null;
  try {
    const [taken] = await held<{ id: string; lab: string; attempts: number }[]>`
      select * from take_job()`;
    if (!taken) return "idle";
    locked = taken.id;
    const lines: string[] = [];
    let ending: Ending;
    try {
      const job = await inLab(conn, taken.lab, (tx) => jobIn(tx, taken.lab, taken.id));
      if (!job) throw new Error(`job ${taken.id} isn't in ${taken.lab}`);
      ending = await runJob(conn, env, job, taken.attempts, lines, opts.signal, opts.command);
    } catch (error) {
      // The error is for whoever runs the worker. The job's page says only that it failed.
      log(`job ${taken.id} in ${taken.lab}: ${error instanceof Error ? error.stack : error}`);
      ending = { state: "failed", reason: WORKER_FAILED, files: [] };
    }
    await inLab(conn, taken.lab, async (tx) => {
      await tx`
        update jobs set state = ${ending.state}, finished_at = now(), reason = ${ending.reason},
          log = ${lines.join("\n")}
        where lab = ${taken.lab} and id = ${taken.id}`;
      for (const file of ending.files) {
        await tx`insert into job_files (job, lab, path, text)
          values (${taken.id}, ${taken.lab}, ${file.path}, ${file.text})
          on conflict (job, path) do update set text = excluded.text`;
      }
    });
    log(`job ${taken.id} in ${taken.lab}: ${ending.state}`);
    return "worked";
  } finally {
    // The connection goes back to the pool: it mustn't take the job's lock with it.
    if (locked) await held`select pg_advisory_unlock(hashtextextended(${`job:${locked}`}, 0))`;
    held.release();
  }
}

/** Works jobs one after another until `signal` aborts, looking again every `pollMs` when idle. */
export async function runWorker({
  conn,
  env,
  command,
  signal,
  pollMs = POLL_MS,
  log = (line: string) => console.error(line),
}: {
  conn: Connection;
  env: Record<string, string | undefined>;
  command: RunCommand;
  signal: AbortSignal;
  pollMs?: number;
  log?: (line: string) => void;
}): Promise<void> {
  while (!signal.aborted) {
    const result = await workOne(conn, env, { command, signal, log });
    if (result === "idle" && !signal.aborted) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, pollMs);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            done();
          },
          { once: true },
        );
      });
    }
  }
}
