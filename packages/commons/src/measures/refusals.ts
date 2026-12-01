import type { SeatKind } from "@long-commons/contract";
import type { GateRow, MemberRecord, WorldRecord } from "../store.ts";
import { csv } from "./csv.ts";

/** How often one kind of member in one world was refused, for one reason, under one mandate. */
export interface RefusalRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  kind: SeatKind;
  refusedBy: "mandate" | "gate" | "platform" | "content";
  /** The clause for a mandate, the platform's code for a platform, and empty for the gate. */
  reason: string;
  clause: string;
  /** `<name>@<version>`, or empty for a member without one. */
  mandate: string;
  count: number;
}

/** Refusals at the gate in one world, counted by who refused, why, and the mandate in force. */
export function refusals(
  world: WorldRecord,
  members: MemberRecord[],
  gate: GateRow[],
): RefusalRow[] {
  const kinds = new Map(
    members
      .filter((member) => member.worldId === world.worldId)
      .map((member) => [member.seatId, member.kind]),
  );
  const rows = new Map<string, RefusalRow>();
  for (const row of gate) {
    const kind = kinds.get(row.seatId);
    if (row.worldId !== world.worldId || row.allowed || !row.refusedBy || !kind) continue;
    const clause = row.clause ?? "";
    const reason =
      row.refusedBy === "mandate"
        ? clause
        : row.refusedBy === "content"
          ? "content"
          : (row.code ?? "");
    const mandate = row.mandate ?? "";
    const key = [kind, row.refusedBy, reason, mandate].join("\n");
    const found = rows.get(key);
    if (found) {
      found.count += 1;
    } else {
      rows.set(key, {
        line: world.line,
        planVersion: world.planVersion,
        worldId: world.worldId,
        worldKey: world.key,
        arm: world.arm,
        copy: world.copy,
        kind,
        refusedBy: row.refusedBy,
        reason,
        clause,
        mandate,
        count: 1,
      });
    }
  }
  return [...rows.values()];
}

const COLUMNS = [
  "line",
  "planVersion",
  "worldId",
  "worldKey",
  "arm",
  "copy",
  "kind",
  "refusedBy",
  "reason",
  "clause",
  "mandate",
  "count",
] as const;

export const refusalsCsv = (rows: RefusalRow[]): string => csv(COLUMNS, rows);

export interface RefusalArm {
  arm: string;
  worlds: number;
  /** What residents' mandates refused, by clause, and the content check dropped, as `content`. */
  clauses: Record<string, number>;
}

/** By arm: how often a resident's mandate refused it, clause by clause. Every arm has a line. */
export function compareRefusals(worlds: WorldRecord[], rows: RefusalRow[]): RefusalArm[] {
  const arms = new Map<string, RefusalArm>();
  for (const world of worlds) {
    const arm = arms.get(world.arm) ?? { arm: world.arm, worlds: 0, clauses: {} };
    arm.worlds += 1;
    arms.set(world.arm, arm);
  }
  for (const row of rows) {
    const arm = arms.get(row.arm);
    if (!arm || row.kind !== "resident") continue;
    if (row.refusedBy === "content") arm.clauses.content = (arm.clauses.content ?? 0) + row.count;
    if (row.refusedBy !== "mandate") continue;
    arm.clauses[row.clause] = (arm.clauses[row.clause] ?? 0) + row.count;
  }
  return [...arms.values()];
}
