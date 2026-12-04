import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { CommonsClient } from "@long-commons/contract";
import { parse } from "yaml";
import { z } from "zod";
import { csv } from "../measures/csv.ts";
import { type NormRow, normRows, peopleIn } from "../measures/norms.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { type FrozenPlan, isOutside, loadPlan, PlanProblems, withChanges } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { runLine } from "../worlds/manager.ts";

/** A plan, and the values to run it with. Every combination is a point. */
export const SweepFile = z.strictObject({
  /** The plan, beside this file. */
  plan: z.string().min(1),
  /** Dotted paths into the plan and its files, and the values each takes. */
  grid: z.record(z.string(), z.array(z.unknown()).min(1)),
});
export type SweepFile = z.infer<typeof SweepFile>;

export interface Point {
  /** From 1. */
  index: number;
  changes: Record<string, unknown>;
  frozen: FrozenPlan;
}

/**
 * Reads a sweep file and the plan beside it. With `within`, a plan or file outside that folder is
 * a problem and is never read (ADR 30).
 */
export async function loadSweep(
  path: string,
  { within }: { within?: string } = {},
): Promise<{ sweep: SweepFile; frozen: FrozenPlan }> {
  const parsed = SweepFile.safeParse(parse(await readFile(path, "utf8")));
  if (!parsed.success) {
    throw new PlanProblems(
      parsed.error.issues.map((issue) => `sweep: ${issue.path.join(".")}: ${issue.message}`),
    );
  }
  const planAt = resolve(dirname(path), parsed.data.plan);
  if (within !== undefined && isOutside(planAt, within)) {
    throw new PlanProblems([`sweep: plan: ${parsed.data.plan} is outside the plan's folder.`]);
  }
  const frozen = await loadPlan(planAt, within === undefined ? {} : { within });
  return { sweep: parsed.data, frozen };
}

/**
 * Every point of a sweep, in the grid's order with the last path changing fastest. Throws
 * `PlanProblems` naming each bad point and path before anything runs.
 */
export function points(sweep: SweepFile, frozen: FrozenPlan): Point[] {
  const paths = Object.entries(sweep.grid);
  let combos: Record<string, unknown>[] = [{}];
  for (const [path, values] of paths) {
    combos = combos.flatMap((combo) => values.map((value) => ({ ...combo, [path]: value })));
  }
  const problems: string[] = [];
  const made: Point[] = [];
  combos.forEach((changes, at) => {
    const index = at + 1;
    try {
      made.push({ index, changes, frozen: withChanges(frozen, changes) });
    } catch (error) {
      if (!(error instanceof PlanProblems)) throw error;
      const named = Object.entries(changes)
        .map(([path, value]) => `${path}=${JSON.stringify(value)}`)
        .join(", ");
      for (const problem of error.problems) problems.push(`point ${index} (${named}): ${problem}`);
    }
  });
  if (problems.length > 0) throw new PlanProblems(problems);
  return made;
}

/** Where one world of one point ended up. */
export interface SteadyRow {
  point: number;
  planVersion: string;
  worldKey: string;
  arm: string;
  copy: number;
  /** The last day's rates. */
  offenseRate: number | null;
  objectionRate: number | null;
  /** Whether the last two days' offense rates differ by no more than 0.05. */
  settled: boolean;
}

const SETTLED = 0.05;

function settled(last: NormRow | undefined, before: NormRow | undefined): boolean {
  if (!last || !before) return false;
  if (last.offenseRate === null || before.offenseRate === null) {
    return last.offenseRate === before.offenseRate;
  }
  return Math.abs(last.offenseRate - before.offenseRate) <= SETTLED;
}

const NORM_COLUMNS = [
  "planVersion",
  "worldKey",
  "arm",
  "copy",
  "day",
  "coder",
  "people",
  "active",
  "offenses",
  "objectionsWritten",
  "objectionsOneClick",
  "residentObjections",
  "approvals",
  "disapprovals",
  "objected",
  "offensesFolded",
  "objectionsFolded",
  "offenseRate",
  "objectionRate",
] as const;
const STEADY_COLUMNS = [
  "planVersion",
  "worldKey",
  "arm",
  "copy",
  "offenseRate",
  "objectionRate",
  "settled",
] as const;

/**
 * Runs every point of a sweep with scripted minds, one after another, each on a fresh platform,
 * and writes three files: `points.jsonl`, `norms.csv` (every world-day) and `steady.csv` (one row
 * a world). Each table has the point and its grid values as its first columns.
 */
export async function runSweep(opts: {
  sweep: SweepFile;
  frozen: FrozenPlan;
  connect: (frozen: FrozenPlan) => CommonsClient;
  out: string;
  log?: (line: string) => void;
}): Promise<void> {
  const { sweep, frozen, out } = opts;
  const log = opts.log ?? (() => {});
  if (!frozen.lines) {
    throw new PlanProblems([
      "sweep: a sweep needs a norms line: its tables are the norm measures.",
    ]);
  }
  const all = points(sweep, frozen);
  const paths = Object.keys(sweep.grid);
  const norms: Record<string, unknown>[] = [];
  const steady: Record<string, unknown>[] = [];
  for (const point of all) {
    const store = new RunStore(point.frozen);
    const lines = point.frozen.lines;
    if (!lines) continue;
    await runLine({
      frozen: point.frozen,
      client: opts.connect(point.frozen),
      minds: scriptedMinds(point.frozen, store),
      store,
    });
    // A grid value that is a list or an object goes in a cell as JSON.
    const cells = Object.fromEntries(
      Object.entries(point.changes).map(([path, value]) => [
        path,
        value !== null && typeof value === "object" ? JSON.stringify(value) : value,
      ]),
    );
    const head = { point: point.index, ...cells };
    for (const world of store.worlds) {
      const rows = normRows(
        world,
        store.events(world.worldId),
        lines,
        peopleIn(store.members, world),
      );
      for (const row of rows) norms.push({ ...head, ...row });
      const last = rows.at(-1);
      const row: SteadyRow = {
        point: point.index,
        planVersion: world.planVersion,
        worldKey: world.key,
        arm: world.arm,
        copy: world.copy,
        offenseRate: last?.offenseRate ?? null,
        objectionRate: last?.objectionRate ?? null,
        settled: settled(last, rows.at(-2)),
      };
      steady.push({ ...head, ...row });
    }
    log(`point ${point.index} of ${all.length}: ${store.worlds.length} worlds done`);
  }
  await mkdir(out, { recursive: true });
  const lead = ["point", ...paths];
  await writeFile(
    join(out, "points.jsonl"),
    all
      .map((point) =>
        JSON.stringify({
          point: point.index,
          changes: point.changes,
          version: point.frozen.version,
        }),
      )
      .map((line) => `${line}\n`)
      .join(""),
  );
  await writeFile(join(out, "norms.csv"), csv([...lead, ...NORM_COLUMNS], norms));
  await writeFile(join(out, "steady.csv"), csv([...lead, ...STEADY_COLUMNS], steady));
}
