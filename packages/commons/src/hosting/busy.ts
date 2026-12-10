import type { Connection } from "@long-commons/db";
import type { JobKind, JobState } from "../jobs/jobs.ts";

/** One job that is waiting, running or stopped, in any lab. */
export type BusyRow = {
  lab: string;
  id: string;
  kind: JobKind;
  state: JobState;
  /** The launched run's name, for a `launch` job. */
  run: string | null;
};

/**
 * What is going, for sleep and for a deploy to read. 10 is a launched run going: stopping things
 * would cut it off. 11 is a simulation or a sweep going: it's taken again after a wake or a deploy.
 * 0 is neither. A launched run stopped for a person isn't going, but it's listed.
 */
export function busyReport(rows: BusyRow[]): { code: 0 | 10 | 11; lines: string[] } {
  const { launched, stopped, other } = groupBusy(rows);
  const lines = [
    ...launched.map((r) => `Launched run ${r.run ?? r.id} (${r.lab}) is ${r.state}.`),
    ...stopped.map(
      (r) => `Launched run ${r.run ?? r.id} (${r.lab}) is stopped, waiting for a person.`,
    ),
    ...other.map(
      (r) =>
        `A ${r.kind} (${r.lab}, ${r.id}) is ${r.state}. It's taken again after a wake or a deploy.`,
    ),
  ];
  const code = launched.length > 0 ? 10 : other.some((r) => r.state !== "stopped") ? 11 : 0;
  return { code, lines: lines.length > 0 ? lines : ["Nothing is going."] };
}

/** The rows in the three groups the `--json` output has. */
export function groupBusy(rows: BusyRow[]): {
  launched: BusyRow[];
  stopped: BusyRow[];
  other: BusyRow[];
} {
  const isLaunch = (r: BusyRow) => r.kind === "launch";
  return {
    launched: rows.filter((r) => isLaunch(r) && (r.state === "waiting" || r.state === "running")),
    stopped: rows.filter((r) => isLaunch(r) && r.state === "stopped"),
    other: rows.filter((r) => !isLaunch(r)),
  };
}

/** Every lab's busy jobs. The function sees past labs, and gives only ids, kinds and names. */
export async function busyJobs(conn: Connection): Promise<BusyRow[]> {
  return await conn.sql<BusyRow[]>`select lab, id, kind, state, run from busy_jobs()`;
}
