import type { ActorKind, RecordEvent } from "@long-commons/contract";
import type { MemberRecord, WorldRecord } from "../store.ts";

/** How much one kind of member took part in one world. */
export interface ParticipationRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  simulated: boolean;
  kind: ActorKind;
  /** Seats of this kind, or for people and the cast, how many were seen in the record. */
  members: number;
  /** How many of them wrote, replied, or reacted at least once. */
  active: number;
  writes: number;
  replies: number;
  reacts: number;
}

const COUNTED = { write: "writes", reply: "replies", react: "reacts" } as const;

/**
 * Participation in one world, from its record: one row for each kind of member. Uses only the
 * common classes, so it means the same on any platform. Only what happened once the world opened
 * counts, so a community's backdated history doesn't.
 */
export function participation(
  world: WorldRecord,
  members: MemberRecord[],
  events: RecordEvent[],
): ParticipationRow[] {
  const opens = Date.parse(world.opensAt);
  const byKind = new Map<
    ActorKind,
    { row: ParticipationRow; seen: Set<string>; active: Set<string> }
  >();
  const of = (kind: ActorKind) => {
    let entry = byKind.get(kind);
    if (!entry) {
      const row: ParticipationRow = {
        line: world.line,
        planVersion: world.planVersion,
        worldId: world.worldId,
        worldKey: world.key,
        arm: world.arm,
        copy: world.copy,
        simulated: world.simulated,
        kind,
        members: 0,
        active: 0,
        writes: 0,
        replies: 0,
        reacts: 0,
      };
      entry = { row, seen: new Set(), active: new Set() };
      byKind.set(kind, entry);
    }
    return entry;
  };

  const seats = members.filter((member) => member.worldId === world.worldId);
  for (const member of seats) of(member.kind).row.members += 1;

  // Someone who withdrew is no longer a member. Their other events have left the record already.
  const withdrew = new Set(
    events
      .filter((event) => event.class === "withdraw" && event.actor.kind === "participant")
      .map((event) => event.actor.pseudonym),
  );
  for (const event of events) {
    if (Date.parse(event.at) < opens) continue;
    if (event.actor.kind === "participant" && withdrew.has(event.actor.pseudonym)) continue;
    // What the study placed or scheduled under a name isn't that member taking part.
    if (event.watched !== undefined) continue;
    const entry = of(event.actor.kind);
    entry.seen.add(event.actor.pseudonym);
    if (event.class === "write" || event.class === "reply" || event.class === "react") {
      entry.row[COUNTED[event.class]] += 1;
      entry.active.add(event.actor.pseudonym);
    }
  }

  return [...byKind.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([kind, { row, seen, active }]) => ({
      ...row,
      // The Long Commons knows its own seats. Everyone else it knows only from the record.
      members: kind === "resident" || kind === "stand-in" ? row.members : seen.size,
      active: active.size,
    }));
}

/** One arm, across its worlds: what each member of a kind wrote, on average. */
export interface ArmSummary {
  arm: string;
  worlds: number;
  members: number;
  /** The mean over worlds of (writes + replies) for each member. */
  perMember: number;
  /** The sample standard deviation of that, over worlds. 0 for one world. */
  sd: number;
}

export function compareArms(rows: ParticipationRow[], kind: ActorKind = "stand-in"): ArmSummary[] {
  // Every world of every arm counts, with nothing in it if it has no members of this kind.
  const arms = new Map<string, Map<string, { members: number; each: number }>>();
  for (const row of rows) {
    const worlds = arms.get(row.arm) ?? new Map<string, { members: number; each: number }>();
    arms.set(row.arm, worlds);
    if (!worlds.has(row.worldId)) worlds.set(row.worldId, { members: 0, each: 0 });
    if (row.kind !== kind) continue;
    worlds.set(row.worldId, {
      members: row.members,
      each: row.members === 0 ? 0 : (row.writes + row.replies) / row.members,
    });
  }
  return [...arms.entries()].map(([arm, worlds]) => {
    const each = [...worlds.values()].map((world) => world.each);
    const members = [...worlds.values()].reduce((sum, world) => sum + world.members, 0);
    const mean = each.reduce((sum, value) => sum + value, 0) / each.length;
    const spread =
      each.length < 2
        ? 0
        : Math.sqrt(each.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (each.length - 1));
    return { arm, worlds: each.length, members, perMember: mean, sd: spread };
  });
}

const COLUMNS = [
  "line",
  "planVersion",
  "worldId",
  "worldKey",
  "arm",
  "copy",
  "simulated",
  "kind",
  "members",
  "active",
  "writes",
  "replies",
  "reacts",
] as const;

export function toCsv(rows: ParticipationRow[]): string {
  const cell = (value: string | number | boolean) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [
    COLUMNS.join(","),
    ...rows.map((row) => COLUMNS.map((column) => cell(row[column])).join(",")),
  ]
    .map((line) => `${line}\n`)
    .join("");
}
