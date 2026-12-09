import type { Connection, TransactionSql } from "@long-commons/db";
import { type LaunchView, platformRefusal } from "../admin/types.ts";
import { databaseRuns, inLab } from "../place/database.ts";
import { isRunName, runNameProblem } from "../place/open.ts";
import { loadPlan } from "../plan/load.ts";
import { isId, isoTime, uploadOf, withUpload } from "../uploads/index.ts";
import { launchSignoff } from "./launch.ts";

export const NO_SUCH_JOB = "There's no such job.";

/** A job that can't be asked for: the person's to fix, shown as a 400. */
export class JobRefused extends Error {}

/** A lab with as many jobs waiting as its cap allows: shown as a 429. */
export class OverCap extends JobRefused {}

export type JobKind = "simulate" | "sweep" | "launch";
/** `stopped` is a launched run waiting for a person: a question to answer, or Carry on. */
export type JobState = "waiting" | "running" | "stopped" | "done" | "failed";
/** What a person asked of a launched run while it goes. */
export type JobAsk = "stop" | "end";

export interface Job {
  id: string;
  lab: string;
  upload: string;
  kind: JobKind;
  /** The plan's or the sweep's path in the upload. */
  path: string;
  /** The run's name, for a simulation. */
  run: string | null;
  by: string;
  askedAt: string;
  state: JobState;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
  reason: string | null;
  log: string;
  /** Stop or End, asked of a launched run, until the runs worker acts on it. */
  ask: JobAsk | null;
  askedBy: string | null;
  askedWhy: string | null;
  /** What a launched run needs a person to say, when it's stopped for that. */
  question: string | null;
  /** The flags the next `resume` of a launched run is given: a person's answer. */
  nextFlags: string[];
  /** When a runs worker took the job, each time. */
  takes: string[];
  /** Something a launched run's lab should know, such as a model nothing pays for. */
  note: string | null;
}

/** The most simulated worlds a sweep may have on a hosted Long Commons (ADR 30). */
export const HOSTED_SWEEP_WORLDS = 2_000;

export interface JobRequest {
  upload: string;
  kind: JobKind;
  path: string;
  run?: string;
  by: string;
  /** A hosted Long Commons limits a sweep's size. */
  hosted: boolean;
  /** The host's keys and where its secrets are sealed, for a launch's checks. */
  env?: Record<string, string | undefined>;
  /** The machine's clock, for whether a launch's first batch is due already. */
  now?: () => Date;
}

/** The plan at a path in an upload, loaded as the worker will load it. */
export const planOf = (conn: Connection, lab: string, upload: string, path: string) =>
  withUpload(conn, lab, upload, (dir) => loadPlan(`${dir}/${path}`, { within: dir }));

const JOB_COLUMNS = `id, lab, upload, kind, path, run, by, state, attempts, reason, log,
  to_json(asked_at) #>> '{}' as asked_at, to_json(started_at) #>> '{}' as started_at,
  to_json(finished_at) #>> '{}' as finished_at, ask, asked_by, asked_why, question, next_flags,
  array(select to_json(t.at) #>> '{}' from unnest(takes) with ordinality as t(at, n)
    order by t.n) as takes, note`;

interface JobRow {
  id: string;
  lab: string;
  upload: string;
  kind: JobKind;
  path: string;
  run: string | null;
  by: string;
  state: JobState;
  attempts: number;
  reason: string | null;
  log: string;
  asked_at: string;
  started_at: string | null;
  finished_at: string | null;
  ask: JobAsk | null;
  asked_by: string | null;
  asked_why: string | null;
  question: string | null;
  next_flags: unknown;
  takes: string[];
  note: string | null;
}

const toJob = (row: JobRow): Job => ({
  id: row.id,
  lab: row.lab,
  upload: row.upload,
  kind: row.kind,
  path: row.path,
  run: row.run,
  by: row.by,
  askedAt: isoTime(row.asked_at) ?? "",
  state: row.state,
  attempts: row.attempts,
  startedAt: isoTime(row.started_at),
  finishedAt: isoTime(row.finished_at),
  reason: row.reason,
  log: row.log,
  ask: row.ask,
  askedBy: row.asked_by,
  askedWhy: row.asked_why,
  question: row.question,
  nextFlags: Array.isArray(row.next_flags) ? row.next_flags.map(String) : [],
  takes: row.takes.map((at) => isoTime(at) ?? at),
  note: row.note,
});

/** One job, in a transaction already in its lab. */
export async function jobIn(tx: TransactionSql, lab: string, id: string): Promise<Job | null> {
  const [row] = await tx<JobRow[]>`
    select ${tx.unsafe(JOB_COLUMNS)} from jobs where lab = ${lab} and id = ${id}`;
  return row ? toJob(row) : null;
}

/**
 * Asks for a simulation or a sweep of a plan in an upload. Every refusal is here, before anything
 * runs, so a job never stops partway for something it could have said at once (ADR 30). The lab's
 * status and the person's role are checked by the API, and the lab's status again by the worker.
 */
export async function askJob(conn: Connection, lab: string, request: JobRequest): Promise<Job> {
  const { kind, path } = request;
  const upload = await uploadOf(conn, lab, request.upload);
  if (!upload) throw new JobRefused("There's no such upload.");
  const found = upload.checked.find((each) => each.path === path);
  if (!found) throw new JobRefused(`This upload has no plan or sweep at ${path}.`);
  if (found.kind !== (kind === "sweep" ? "sweep" : "plan")) {
    throw new JobRefused(
      found.kind === "sweep"
        ? `${path} is a sweep, not a plan.`
        : `${path} is a plan, not a sweep.`,
    );
  }
  if (found.problems.length > 0) {
    throw new JobRefused(`${path} has problems. Fix them and upload again.`);
  }
  if (kind === "launch") {
    const signoff = await launchSignoff(conn, lab, await planOf(conn, lab, request.upload, path), {
      env: request.env ?? {},
      hosted: request.hosted,
      now: (request.now ?? (() => new Date()))(),
    });
    const [first] = signoff.refusals;
    if (first) throw new JobRefused(first);
  } else if (found.platform !== "fake") {
    throw new JobRefused(platformRefusal(found.platform ?? "another platform"));
  }
  if (kind === "sweep" && request.hosted && found.worlds > HOSTED_SWEEP_WORLDS) {
    throw new JobRefused(
      `This sweep has ${found.worlds} worlds. A sweep here may have at most 2,000.`,
    );
  }
  let run: string | null = null;
  if (kind !== "sweep") {
    run = request.run?.trim() ?? "";
    if (run === "")
      throw new JobRefused(
        `A ${kind === "launch" ? "launch" : "simulation"} needs a run name, such as norms-1.`,
      );
    if (!isRunName(run)) throw new JobRefused(runNameProblem(run));
    if ((await databaseRuns(conn, lab)).includes(run)) throw new JobRefused(nameTaken(lab, run));
  }
  try {
    return await inLab(conn, lab, async (tx) => {
      // The lab's row is locked, so two asks at once count one after the other.
      const [held] = await tx<{ job_cap: number | null }[]>`
        select job_cap from labs where slug = ${lab} for update`;
      if (held?.job_cap != null) {
        const [{ waiting } = { waiting: 0 }] = await tx<{ waiting: number }[]>`
          select count(*)::int as waiting from jobs where lab = ${lab} and state = 'waiting'`;
        if (waiting >= held.job_cap) {
          throw new OverCap(
            `${lab} has ${held.job_cap} jobs waiting. Ask again when some have started.`,
          );
        }
      }
      const [row] = await tx<JobRow[]>`
        insert into jobs (lab, upload, kind, path, run, by)
        values (${lab}, ${upload.id}, ${kind}, ${path}, ${run}, ${request.by})
        returning ${tx.unsafe(JOB_COLUMNS)}`;
      return toJob(row as JobRow);
    });
  } catch (error) {
    // Another job that hasn't failed holds the name (the index jobs_run_held).
    if (run !== null && isUniqueViolation(error, "jobs_run_held")) {
      throw new JobRefused(nameTaken(lab, run));
    }
    throw error;
  }
}

const isUniqueViolation = (error: unknown, constraint: string): boolean => {
  const found = error as { code?: unknown; constraint_name?: unknown; cause?: unknown } | null;
  if (found?.code === "23505" && found.constraint_name === constraint) return true;
  return (
    found?.cause !== undefined &&
    found.cause !== error &&
    isUniqueViolation(found.cause, constraint)
  );
};

export { platformRefusal };

export const nameTaken = (lab: string, run: string) =>
  `${lab} already has a run called ${run}. Give another name.`;

/** A lab's jobs, newest first. */
export async function jobsOf(conn: Connection, lab: string): Promise<Job[]> {
  const rows = await inLab(
    conn,
    lab,
    (tx) => tx<JobRow[]>`
      select ${tx.unsafe(JOB_COLUMNS)} from jobs
      where lab = ${lab} order by jobs.asked_at desc, id`,
  );
  return rows.map(toJob);
}

/** One of a lab's jobs, or null: another lab's is answered as not there. */
export async function jobOf(conn: Connection, lab: string, id: string): Promise<Job | null> {
  if (!isId(id)) return null;
  return inLab(conn, lab, (tx) => jobIn(tx, lab, id));
}

/** What a job made that isn't a run, by path. */
export async function jobFilesOf(
  conn: Connection,
  lab: string,
  id: string,
): Promise<{ path: string; text: string }[]> {
  if (!isId(id)) return [];
  return inLab(
    conn,
    lab,
    (tx) => tx<{ path: string; text: string }[]>`
      select path, text from job_files where lab = ${lab} and job = ${id} order by path`,
  );
}

/** What a launched run's page shows of its launch job. */
export type Launch = LaunchView;

/** A run's launch job, the newest by that name, or null if it wasn't launched here. */
export async function launchOf(conn: Connection, lab: string, run: string): Promise<Launch | null> {
  const [row] = await inLab(
    conn,
    lab,
    (tx) => tx<
      {
        id: string;
        state: JobState;
        question: string | null;
        reason: string | null;
        note: string | null;
      }[]
    >`
      select id, state, question, reason, note from jobs
      where lab = ${lab} and kind = 'launch' and run = ${run}
      order by asked_at desc limit 1`,
  );
  return row
    ? { job: row.id, state: row.state, question: row.question, reason: row.reason, note: row.note }
    : null;
}

/** The most a reason, or a made world's or seat's id, may be. */
const WHY_MAX = 500;
const ID_MAX = 200;

/** A line for a job's log: when, who, and what they did. */
const logged = (now: Date, by: string, what: string) => `${now.toISOString()} ${by} ${what}`;

/** A launch job in the lab, or a refusal for a job that isn't one. */
async function launchJobIn(tx: TransactionSql, lab: string, id: string): Promise<Job> {
  const job = isId(id) ? await jobIn(tx, lab, id) : null;
  if (!job) throw new JobRefused(NO_SUCH_JOB);
  if (job.kind !== "launch") throw new JobRefused("Only a launched run can be stopped or ended.");
  return job;
}

const tidy = (why: string) => why.trim().slice(0, WHY_MAX);

/**
 * Asks a running launched run to stop: the runs worker lets it finish its turn, then the job is
 * `stopped`, and Carry on resumes it.
 */
export async function askStop(
  conn: Connection,
  lab: string,
  id: string,
  { by, why }: { by: string; why: string },
  now: Date = new Date(),
): Promise<Job> {
  const reason = tidy(why);
  return inLab(conn, lab, async (tx) => {
    const job = await launchJobIn(tx, lab, id);
    if (job.state !== "running") {
      throw new JobRefused(
        `${job.run} isn't going, so there's nothing to stop.${job.state === "stopped" ? " It's stopped already." : ""}`,
      );
    }
    if (job.ask === "end") throw new JobRefused(`${job.run} is being ended.`);
    const line = logged(now, by, reason ? `stopped the run: ${reason}` : "stopped the run.");
    await tx`
      update jobs set ask = 'stop', asked_by = ${by}, asked_why = ${reason || null},
        log = case when log = '' then ${line} else log || E'\n' || ${line} end
      where lab = ${lab} and id = ${id} and state = 'running'`;
    return (await jobIn(tx, lab, id)) as Job;
  });
}

/** What End asks for, word for word. */
export const typeTheName = (run: string) => `Type the run's name, ${run}, to end it.`;

/**
 * Asks for a launched run to be ended: every world it opened closed, the run finished and
 * measured. It can't be undone, so the person types the run's name. A running job is asked; a
 * stopped or waiting one goes to `waiting` for the runs worker to run `end`.
 */
export async function askEnd(
  conn: Connection,
  lab: string,
  id: string,
  { by, why, name }: { by: string; why: string; name: string },
  now: Date = new Date(),
): Promise<Job> {
  const reason = tidy(why);
  return inLab(conn, lab, async (tx) => {
    const job = await launchJobIn(tx, lab, id);
    if (name !== job.run) throw new JobRefused(typeTheName(job.run ?? ""));
    if (job.state === "done" || job.state === "failed") {
      throw new JobRefused(`${job.run} has already ${job.state === "done" ? "ended" : "failed"}.`);
    }
    const line = logged(now, by, reason ? `ended the run: ${reason}` : "ended the run.");
    await tx`
      update jobs set ask = 'end', asked_by = ${by}, asked_why = ${reason || null},
        state = case when state = 'running' then state else 'waiting' end,
        question = null, takes = '{}', next_flags = '[]'::jsonb,
        log = case when log = '' then ${line} else log || E'\n' || ${line} end
      where lab = ${lab} and id = ${id} and state in ('running', 'stopped', 'waiting')`;
    return (await jobIn(tx, lab, id)) as Job;
  });
}

/** A person's answer to a stopped run. */
export type Answer =
  | { by: string; made: string }
  | { by: string; madeNothing: true }
  | { by: string; carryOn: true };

/** An id the run may be told was made: one word, not empty, not long. */
const isMadeId = (id: string) => id.length > 0 && id.length <= ID_MAX && !/\s/.test(id);

/**
 * Answers a stopped launched run. "Made" and "made nothing" answer a question about something
 * Truman may have made; Carry on answers a run stopped for another reason. The job goes back to
 * `waiting`, to be taken as a `resume` with the answer as its flags. Its takes are cleared, or a
 * Carry on within the hour would stop it again at once. The question stays until the runs worker
 * takes the answer, so an answer `resume` refuses can be asked again.
 */
export async function answer(
  conn: Connection,
  lab: string,
  id: string,
  given: Answer,
  now: Date = new Date(),
): Promise<Job> {
  const made = "made" in given ? given.made : null;
  if (made?.startsWith("-")) {
    throw new JobRefused(
      "An id doesn't start with -. Give the id of what was made, as Truman's admin shows it.",
    );
  }
  if (made !== null && !isMadeId(made)) {
    throw new JobRefused(
      `Give the id of what was made: one word, at most ${ID_MAX} characters, with no spaces.`,
    );
  }
  const flags = made !== null ? ["--made", made] : "madeNothing" in given ? ["--made-nothing"] : [];
  const what =
    made !== null
      ? `answered: it was made, ${made}.`
      : "madeNothing" in given
        ? "answered: nothing was made."
        : "chose to carry on.";
  return inLab(conn, lab, async (tx) => {
    const job = await launchJobIn(tx, lab, id);
    if (job.state !== "stopped")
      throw new JobRefused(`${job.run} isn't stopped, so it has nothing to answer.`);
    if (flags.length > 0 && job.question === null) {
      throw new JobRefused(`${job.run} has no question to answer. Carry on instead.`);
    }
    if (flags.length === 0 && job.question !== null) {
      throw new JobRefused(`${job.run} is asking a question. Answer it.`);
    }
    const line = logged(now, given.by, what);
    await tx`
      update jobs set state = 'waiting', reason = null, ask = null,
        takes = '{}', next_flags = ${JSON.stringify(flags)}::jsonb,
        log = case when log = '' then ${line} else log || E'\n' || ${line} end
      where lab = ${lab} and id = ${id} and state = 'stopped'`;
    return (await jobIn(tx, lab, id)) as Job;
  });
}
