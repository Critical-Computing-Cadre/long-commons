import { join } from "node:path";
import { type Connection, createDb } from "@long-commons/db";
// Types only from the command line: it imports this module, and is still starting when it does.
import type { Io } from "../cli.ts";
import { labPayer, loadHostPrices, payingModel } from "../paying/index.ts";
import { databaseRuns, inLab } from "../place/database.ts";
import { type FrozenPlan, loadPlan, PlanProblems, playedByScript } from "../plan/load.ts";
import { openSecret, type Sealer, sealer } from "../secrets/index.ts";
import { withUpload } from "../uploads/index.ts";
import type { Prices } from "../worlds/spend.ts";
import { alert, NEEDS_A_PERSON } from "../worlds/status.ts";
import { type Job, jobIn } from "./jobs.ts";
import { noGrant } from "./launch.ts";
import { LOG_LINES, type RunCommand, WORKER_FAILED } from "./worker.ts";

/** How long the runs worker waits before it looks for a launched run again. */
export const RUN_POLL_MS = 2_000;
/** How often it reads each held job's row, for Stop and End. */
export const ASK_MS = 5_000;
/** How often it checks each held run's health, and posts what's new to the lab's webhook. */
export const STATUS_MS = 300_000;
/** The most runs one runs worker holds at once, unless COMMONS_MAX_RUNS says. */
export const MAX_RUNS = 20;
/**
 * Connections in each held run's own pool: one keeps the run's lock, one its reads and saves. With
 * the one keeping its job's lock, a held run uses 3, so a runs worker uses about 3 × its most runs.
 */
const RUN_POOL = 2;

/** The most runs a runs worker holds: COMMONS_MAX_RUNS, a whole number from 1, else 20. Null if it isn't one. */
export function maxRuns(env: Record<string, string | undefined>): number | null {
  const text = env.COMMONS_MAX_RUNS;
  if (text === undefined || text === "") return MAX_RUNS;
  return /^[1-9]\d*$/.test(text) ? Number(text) : null;
}
const HOUR_MS = 3_600_000;

export const MAX_RUNS_PROBLEM = "COMMONS_MAX_RUNS is a whole number of runs, from 1.";

const COULD_NOT_END = "The run couldn't be ended. End it again.";

export const TOO_MANY_TAKES =
  "This run was started 3 times in an hour without saving, so it waits for you. Carry on when the cause is fixed.";

/**
 * The command a held run is given, as a person would type it: `launch` the first time, with the
 * residents' model unless a script plays them; `resume` after, with a person's answer if there is
 * one; and `end` once an owner has ended it.
 */
export function runArgv(
  job: Pick<Job, "path" | "run" | "ask" | "nextFlags">,
  frozen: FrozenPlan,
  dir: string,
  opts: { first: boolean; platformUrl: string },
): string[] {
  const run = job.run ?? "";
  if (job.ask === "end") return ["end", run, "--yes"];
  if (!opts.first) return ["resume", run, ...job.nextFlags];
  return [
    "launch",
    join(dir, job.path),
    "--out",
    run,
    "--yes",
    "--platform-url",
    opts.platformUrl,
    ...(playedByScript(frozen) ? [] : ["--minds", "model"]),
  ];
}

/**
 * Whether a run has been taken too often to take again without a person: three takes within an
 * hour, and no save since the first of them. A run waiting for its first batch saves every pass.
 */
export function tooManyTakes(takes: string[], lastSavedAt: string | null, now: Date): boolean {
  if (takes.length < 3) return false;
  const first = Date.parse(takes[takes.length - 3] as string);
  if (now.getTime() - first > HOUR_MS) return false;
  return lastSavedAt === null || Date.parse(lastSavedAt) <= first;
}

/** The worker's environment for a run, without the host's model keys. */
function runEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const { ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...rest } = env;
  return rest;
}

/** How a held run ended: recorded on its job, or, stopped by SIGTERM, left running for another. */
type Ending =
  | {
      state: "done" | "failed" | "stopped";
      reason: string | null;
      question?: string | null;
      /**
       * `stop`: a Stop acted on is cleared, and an End asked since sends the job back to waiting.
       * `all`: whatever was asked is cleared, as after an End that couldn't finish.
       */
      clearAsk?: "stop" | "all";
    }
  | { state: "running" };

/** Why the worker ended a run's command. */
type Why = "stop" | "end" | "shutdown";

/** A launched run is carried on from its page, not the command line. */
const CARRY_ON = "To carry on, press Carry on on the run's page.";

const byWhom = (verb: string, job: { askedBy: string | null; askedWhy: string | null }) => {
  const who = job.askedBy ?? "someone";
  return job.askedWhy ? `${verb} by ${who}: ${job.askedWhy}` : `${verb} by ${who}.`;
};

interface Shared {
  conn: Connection;
  env: Record<string, string | undefined>;
  command: RunCommand;
  log: (line: string) => void;
  seal: Sealer | null;
  hosted: boolean;
  hostPrices: Prices;
  askMs: number;
  statusMs: number;
  fetch: typeof globalThis.fetch | undefined;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true },
    );
  });

/** When the run was last saved, or null if it never was. */
async function savedAt(conn: Connection, lab: string, run: string): Promise<string | null> {
  const [row] = await inLab(
    conn,
    lab,
    (tx) => tx<{ at: string | null }[]>`
      select to_json(saved_at) #>> '{}' as at from runs
      where lab = ${lab} and name = ${run} and plan is not null`,
  );
  return row?.at ?? null;
}

/**
 * Holds one taken run until it ends, and records how. `shutdown` is the worker's own signal: when
 * it aborts, the run finishes its turn and its job is left running for the next runs worker.
 */
async function holdRun(
  shared: Shared,
  taken: { id: string; lab: string },
  shutdown: AbortSignal,
): Promise<Ending> {
  const { conn, env, command, seal } = shared;
  const { lab, id } = taken;
  const job = await inLab(conn, lab, (tx) => jobIn(tx, lab, id));
  if (!job) throw new Error(`job ${id} isn't in ${lab}`);
  const run = job.run ?? "";
  // Only the lines this take adds: the row's log also holds what people wrote to it.
  const fresh: string[] = [];
  // Every secret the run can see, so none is ever kept in its log.
  const secrets = new Set<string>(
    [env.ANTHROPIC_API_KEY, env.OPENAI_API_KEY, env.COMMONS_SECRET_KEY].filter(
      (value): value is string => (value ?? "").length >= 8,
    ),
  );
  let dir = "";
  const hide = (line: string) => {
    let shown = line;
    if (dir) shown = shown.split(`${dir}/`).join("").split(dir).join(".");
    for (const secret of secrets) shown = shown.split(secret).join("[hidden]");
    return shown;
  };
  let lastError: string | null = null;
  let logChanged = false;
  const keep = (text: string) => {
    for (const line of text.split("\n")) fresh.push(hide(line));
    logChanged = true;
  };
  /** Adds the new lines to the row's log, in SQL, so a line a person's Stop wrote there stays. */
  const saveLog = async () => {
    logChanged = false;
    const added = fresh.splice(0);
    if (added.length === 0) return;
    const text = added.join("\n");
    try {
      await inLab(conn, lab, async (tx) => {
        await tx`
          update jobs set log = case when log = '' then ${text} else log || E'\n' || ${text} end
          where lab = ${lab} and id = ${id}`;
        await tx`
          update jobs set log = array_to_string(
            (string_to_array(log, E'\n'))[cardinality(string_to_array(log, E'\n')) - ${LOG_LINES} + 1:],
            E'\n')
          where lab = ${lab} and id = ${id}
            and cardinality(string_to_array(log, E'\n')) > ${LOG_LINES}`;
      });
    } catch (error) {
      fresh.unshift(...added);
      logChanged = true;
      throw error;
    }
  };

  if (job.ask === "stop")
    return { state: "stopped", reason: byWhom("Stopped", job), clearAsk: "stop" };
  if (job.ask !== "end" && tooManyTakes(job.takes, await savedAt(conn, lab, run), new Date())) {
    return { state: "stopped", reason: TOO_MANY_TAKES, question: null };
  }

  // A run's own connections: one run ending never closes another's (ADR 28's lock is on one).
  const runConn = createDb(env.DATABASE_URL ?? "", { poolSize: RUN_POOL });
  const stop = new AbortController();
  let why: Why | null = null;
  const onShutdown = () => {
    why ??= "shutdown";
    stop.abort();
  };
  shutdown.addEventListener("abort", onShutdown, { once: true });
  if (shutdown.aborted) onShutdown();
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    return await withUpload(conn, lab, job.upload, async (folder) => {
      dir = folder;
      const frozen = await loadPlan(join(folder, job.path), { within: folder });
      const { study } = frozen.plan.community;
      const open = (kind: string) => (seal ? openSecret(conn, lab, kind, seal) : null);
      const grant = await open(`truman:${study}`);
      if (!grant) return { state: "stopped", reason: noGrant(study), question: null };
      const webhook = await open("webhook");
      secrets.add(grant.value);
      if (webhook) secrets.add(webhook.value);
      for (const kind of ["anthropic", "openai"]) {
        const key = await open(kind);
        if (key) secrets.add(key.value);
      }
      const first = !(await databaseRuns(conn, lab)).includes(run);
      // Ended before it was ever saved: there's nothing to close.
      if (job.ask === "end" && first) return { state: "done", reason: byWhom("Ended", job) };
      const argv = runArgv(job, frozen, folder, {
        first,
        platformUrl: grant.url ?? env.COMMONS_TRUMAN_URL ?? "",
      });
      // A person's answer is given once. Should this take stop before resume records it, resume
      // asks the question again. The question answered is kept here, to ask again if resume
      // refuses the answer.
      const answered = job.nextFlags.length > 0 ? job.question : null;
      if (job.nextFlags.length > 0) {
        await inLab(
          conn,
          lab,
          (tx) => tx`update jobs set next_flags = '[]'::jsonb, question = null
            where lab = ${lab} and id = ${id}`,
        );
      }
      let noted = job.note;
      const post = (text: string) =>
        webhook
          ? alert(webhook.value, `${run}: ${text}`, shared.fetch ?? globalThis.fetch).catch(
              (error: Error) => shared.log(`job ${id} in ${lab}: ${hide(error.message)}`),
            )
          : Promise.resolve();
      const payer = labPayer(runConn, {
        lab,
        run,
        sealer: seal,
        env,
        hosted: shared.hosted,
        hostPrices: shared.hostPrices,
        // A model nothing pays for is the job's note, and said once to the lab.
        onRefused(reason) {
          if (reason === noted) return;
          noted = reason;
          keep(reason);
          void inLab(
            conn,
            lab,
            (tx) => tx`update jobs set note = ${reason} where lab = ${lab} and id = ${id}`,
          )
            .then(() => post(reason))
            .catch((error: Error) => shared.log(`job ${id} in ${lab}: ${error.message}`));
        },
      });
      const io: Io = {
        // Once an End is asked, what the stopped run says about carrying on isn't so: end follows.
        out: (text) => {
          if (argv[0] === "end" || why !== "end") keep(text);
        },
        err: (text) => {
          keep(text);
          lastError = hide(text);
        },
        carryOn: CARRY_ON,
        // The host's model keys stay with the payer: every model comes through io.models.
        env: { ...runEnv(env), COMMONS_GRANT: grant.value, COMMONS_LAB: lab },
        signal: stop.signal,
        models: (ref, role) => payingModel(ref, payer, role),
        conn: runConn,
        ...(shared.fetch ? { fetch: shared.fetch } : {}),
      };

      // Stop and End are read from the job's row; the log is kept there as it grows.
      let reading = false;
      timers.push(
        setInterval(() => {
          if (reading) return;
          reading = true;
          (async () => {
            const [row] = await inLab(
              conn,
              lab,
              (tx) => tx<
                { ask: "stop" | "end" | null; asked_by: string | null; asked_why: string | null }[]
              >`
                select ask, asked_by, asked_why from jobs where lab = ${lab} and id = ${id}`,
            );
            if (row?.ask && why === null) {
              why = row.ask;
              job.askedBy = row.asked_by;
              job.askedWhy = row.asked_why;
              stop.abort();
            }
            if (logChanged) await saveLog();
          })()
            .catch((error: Error) => shared.log(`job ${id} in ${lab}: ${error.message}`))
            .finally(() => {
              reading = false;
            });
        }, shared.askMs),
      );
      // Its health, as status says it, posted to the lab's webhook when there's something new.
      if (webhook) {
        let checking = false;
        timers.push(
          setInterval(() => {
            if (checking) return;
            checking = true;
            command(["status", run, "--alert", webhook.value], {
              out: () => {},
              err: (text) => shared.log(`job ${id} in ${lab}: ${hide(text)}`),
              env: io.env,
              conn: runConn,
              ...(shared.fetch ? { fetch: shared.fetch } : {}),
            })
              .catch((error: Error) => shared.log(`job ${id} in ${lab}: ${hide(error.message)}`))
              .finally(() => {
                checking = false;
              });
          }, shared.statusMs),
        );
      }

      const code = await command(argv, io);
      for (const timer of timers) clearInterval(timer);
      if (code === NEEDS_A_PERSON) return { state: "stopped", reason: null, question: lastError };
      // Stopped by the worker, the run's exit says nothing: one stopped while it waits for a batch
      // has nothing open, and exits 0. An `end` isn't stopped by a signal, so its exit is its own.
      const stoppedFor = argv[0] === "end" ? null : (why as Why | null);
      if (stoppedFor === null) {
        if (code === 0) {
          return { state: "done", reason: argv[0] === "end" ? byWhom("Ended", job) : null };
        }
        // A failure is a person's to look at, never the end of a run with people in it: Carry on
        // takes it again, and End can be asked again.
        if (argv[0] === "end") {
          return { state: "stopped", reason: lastError ?? COULD_NOT_END, clearAsk: "all" };
        }
        return { state: "stopped", reason: lastError ?? "The run stopped.", question: answered };
      }
      if (stoppedFor === "end") {
        // The run let go of its lock with its turn. Now every world it opened is closed.
        const { signal: _, ...rest } = io;
        lastError = null;
        const closed = await command(["end", run, "--yes"], { ...rest, out: keep });
        if (closed === 0) return { state: "done", reason: byWhom("Ended", job) };
        return { state: "stopped", reason: lastError ?? COULD_NOT_END, clearAsk: "all" };
      }
      if (stoppedFor === "stop") {
        return { state: "stopped", reason: byWhom("Stopped", job), clearAsk: "stop" };
      }
      return { state: "running" };
    });
  } finally {
    for (const timer of timers) clearInterval(timer);
    shutdown.removeEventListener("abort", onShutdown);
    await runConn.close();
    if (logChanged || fresh.length > 0) await saveLog().catch(() => {});
  }
}

/** Records how a held run ended on its job. A run left running keeps only its log. */
async function record(conn: Connection, taken: { id: string; lab: string }, ending: Ending) {
  const { lab, id } = taken;
  if (ending.state === "running") return;
  // A Stop is cleared once acted on. An End asked since stays: the job goes back to waiting, and
  // the next take runs `end`.
  const stop = ending.clearAsk === "stop";
  const all = ending.clearAsk === "all";
  await inLab(
    conn,
    lab,
    (tx) => tx`
      update jobs set
        state = case when ${stop} and ask = 'end' then 'waiting' else ${ending.state} end,
        reason = ${ending.reason}, question = ${ending.question ?? null},
        finished_at = case when ${ending.state === "stopped"} then null else now() end,
        ask = case when ${all} or (${stop} and ask = 'stop') then null else ask end
      where lab = ${lab} and id = ${id}`,
  );
}

/**
 * The runs worker: takes launched runs with `take_run()` every `pollMs`, and holds each until it
 * ends, many at once. Each held run keeps its job's lock on a connection reserved for it, and runs
 * through the command line's own `launch`, `resume` and `end` with its lab's grant and keys. When
 * `signal` aborts, each run finishes its turn, its job is left running with its lock let go, and
 * this returns.
 */
export async function runRuns({
  conn,
  env,
  command,
  signal,
  log = (line: string) => console.error(line),
  pollMs = RUN_POLL_MS,
  askMs = ASK_MS,
  statusMs = STATUS_MS,
  hostPrices,
  fetch,
}: {
  conn: Connection;
  env: Record<string, string | undefined>;
  command: RunCommand;
  signal: AbortSignal;
  log?: (line: string) => void;
  pollMs?: number;
  askMs?: number;
  statusMs?: number;
  /** The host's price list, if already read; else read from COMMONS_HOST_PRICES. */
  hostPrices?: Prices;
  /** How webhooks and the platform are reached. The global fetch unless a test says. */
  fetch?: typeof globalThis.fetch;
}): Promise<void> {
  const shared: Shared = {
    conn,
    env,
    command,
    log,
    seal: sealer(env),
    hosted: env.HOSTED === "true",
    hostPrices: hostPrices ?? (await loadHostPrices(env)),
    askMs,
    statusMs,
    fetch,
  };
  const most = maxRuns(env);
  if (most === null) throw new Error(MAX_RUNS_PROBLEM);
  const held = new Set<Promise<void>>();
  let saidFull = false;

  /** Takes one run, if one is free, and starts holding it. */
  async function takeOne(): Promise<boolean> {
    // A connection of its own for each take: an advisory lock is taken again by the session that
    // holds it, so a session holding one run would be given the same run again.
    const lock = await conn.sql.reserve();
    let taken: { id: string; lab: string } | undefined;
    try {
      [taken] = await lock<{ id: string; lab: string }[]>`select * from take_run()`;
    } catch (error) {
      lock.release();
      throw error;
    }
    if (!taken) {
      lock.release();
      return false;
    }
    const job = taken;
    log(`job ${job.id} in ${job.lab}: taken`);
    const holding = (async () => {
      try {
        let ending: Ending;
        try {
          ending = await holdRun(shared, job, signal);
        } catch (error) {
          // The error is for whoever runs the worker. The job's page says only that something went
          // wrong.
          log(`job ${job.id} in ${job.lab}: ${error instanceof Error ? error.stack : error}`);
          // A plan its upload can't load never will: the upload never changes. Anything else may
          // pass, so it waits for a person to carry on.
          ending = {
            state: error instanceof PlanProblems ? "failed" : "stopped",
            reason: WORKER_FAILED,
          };
        }
        await record(conn, job, ending);
        log(`job ${job.id} in ${job.lab}: ${ending.state}`);
      } catch (error) {
        log(`job ${job.id} in ${job.lab}: ${error instanceof Error ? error.stack : error}`);
      } finally {
        // The connection goes back to the pool: it mustn't take the job's lock with it.
        await lock`select pg_advisory_unlock(hashtextextended(${`job:${job.id}`}, 0))`.catch(
          () => {},
        );
        lock.release();
      }
    })();
    held.add(holding);
    void holding.finally(() => held.delete(holding));
    return true;
  }

  while (!signal.aborted) {
    let took = false;
    if (held.size < most) {
      saidFull = false;
      took = await takeOne().catch((error: Error) => {
        log(`taking a run: ${error.message}`);
        return false;
      });
    } else if (!saidFull) {
      saidFull = true;
      log(
        `This runs worker holds ${most} runs, its most (COMMONS_MAX_RUNS). It takes no more until one ends.`,
      );
    }
    if (!took) await sleep(pollMs, signal);
  }
  await Promise.allSettled([...held]);
}
