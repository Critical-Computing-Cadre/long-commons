import type { Plan } from "../plan/schema.ts";
import type { WorldRecord } from "../store.ts";
import { csv } from "./csv.ts";
import type { NormRow } from "./norms.ts";

/**
 * One world of an arm under removal, before and after the day its residents were paused. A world
 * that kept its residents is split at the same day, so the two can be compared.
 */
export interface PersistenceRow {
  worldKey: string;
  arm: string;
  copy: number;
  paused: boolean;
  pausedAt: string | null;
  /** Offenses over person-days present, and the share of offenses a person objected to. */
  offenseRateBefore: number | null;
  offenseRateAfter: number | null;
  objectionRateBefore: number | null;
  objectionRateAfter: number | null;
}

type Removal = NonNullable<Plan["removal"]>;

function rates(rows: NormRow[]): { offense: number | null; objection: number | null } {
  const sum = (pick: (row: NormRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const present = sum((row) => row.people);
  const offenses = sum((row) => row.offenses);
  // Residents' objections are left out: the question is what people do.
  const objected = sum((row) => row.objected);
  return {
    offense: present === 0 ? null : offenses / present,
    objection: offenses === 0 ? null : objected / offenses,
  };
}

/** For every world of the arms under removal. */
export function persistence(
  rows: NormRow[],
  worlds: WorldRecord[],
  removal: Removal,
): PersistenceRow[] {
  return worlds
    .filter((world) => removal.arms.includes(world.arm))
    .map((world) => {
      const mine = rows.filter((row) => row.worldId === world.worldId);
      const before = rates(mine.filter((row) => row.day < removal.atDay));
      const after = rates(mine.filter((row) => row.day >= removal.atDay));
      return {
        worldKey: world.key,
        arm: world.arm,
        copy: world.copy,
        paused: world.pauseResidentsAt !== undefined,
        pausedAt: world.pauseResidentsAt ?? null,
        offenseRateBefore: before.offense,
        offenseRateAfter: after.offense,
        objectionRateBefore: before.objection,
        objectionRateAfter: after.objection,
      };
    });
}

const COLUMNS = [
  "worldKey",
  "arm",
  "copy",
  "paused",
  "pausedAt",
  "offenseRateBefore",
  "offenseRateAfter",
  "objectionRateBefore",
  "objectionRateAfter",
] as const;

export const persistenceCsv = (rows: PersistenceRow[]): string => csv(COLUMNS, rows);
