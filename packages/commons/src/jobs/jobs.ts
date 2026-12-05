import type { Connection, TransactionSql } from "@long-commons/db";
import { platformRefusal } from "../admin/types.ts";
import { databaseRuns, inLab } from "../place/database.ts";
import { isRunName, runNameProblem } from "../place/open.ts";
import { isId, isoTime, uploadOf } from "../uploads/index.ts";

/** A job that can't be asked for: the person's to fix, shown as a 400. */
export class JobRefused extends Error {}

export type JobKind = "simulate" | "sweep";
export type JobState = "waiting" | "running" | "done" | "failed";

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
}

const JOB_COLUMNS = `id, lab, upload, kind, path, run, by, state, attempts, reason, log,
  to_json(asked_at) #>> '{}' as asked_at, to_json(started_at) #>> '{}' as started_at,
  to_json(finished_at) #>> '{}' as finished_at`;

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
  if (found.kind !== (kind === "simulate" ? "plan" : "sweep")) {
    throw new JobRefused(
      found.kind === "sweep"
        ? `${path} is a sweep, not a plan.`
        : `${path} is a plan, not a sweep.`,
    );
  }
  if (found.problems.length > 0) {
    throw new JobRefused(`${path} has problems. Fix them and upload again.`);
  }
  if (found.platform !== "fake") {
    throw new JobRefused(platformRefusal(found.platform ?? "another platform"));
  }
  if (kind === "sweep" && request.hosted && found.worlds > HOSTED_SWEEP_WORLDS) {
    throw new JobRefused(
      `This sweep has ${found.worlds} worlds. A sweep here may have at most 2,000.`,
    );
  }
  let run: string | null = null;
  if (kind === "simulate") {
    run = request.run?.trim() ?? "";
    if (run === "") throw new JobRefused("A simulation needs a run name, such as norms-1.");
    if (!isRunName(run)) throw new JobRefused(runNameProblem(run));
    if ((await databaseRuns(conn, lab)).includes(run)) throw new JobRefused(nameTaken(lab, run));
  }
  try {
    return await inLab(conn, lab, async (tx) => {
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
