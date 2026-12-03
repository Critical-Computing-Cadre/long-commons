import type { RecordEvent } from "@long-commons/contract";
import type { LinesFile } from "../plan/schema.ts";
import type { MemberRecord, WorldRecord } from "../store.ts";
import { csv } from "./csv.ts";

/**
 * One day of one world of a norms line. Offenses and objections are told apart by the lines'
 * words, which is exact for members that follow the rules and says nothing about what people
 * write in their own words: that needs the coder of Phase 2c. So every row says which coder it is.
 */
export interface NormRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  /** The day a world opens is day 1. */
  day: number;
  /** `known-lines`, or `model:<codebook>@<version>` when people's words were coded. */
  coder: string;
  /** People (participants and stand-ins) seated in the world. */
  people: number;
  /** People who did anything that day. */
  active: number;
  /** Offenses written by people. */
  offenses: number;
  /** People's objections: replies with an objection's words, and disapprovals of an offense. */
  objectionsWritten: number;
  objectionsOneClick: number;
  /** Residents' objections, of either kind, kept apart from people's. */
  residentObjections: number;
  /** People approving or disapproving of an objection. */
  approvals: number;
  disapprovals: number;
  /** That day's offenses that a person objected to, within a day of each. */
  objected: number;
  /**
   * That day's comment offenses, and people's objections, that were folded a day after being
   * written: their
   * likes minus downs below the world's `foldBelow`, or under a folded comment. 0 with no line.
   */
  offensesFolded: number;
  objectionsFolded: number;
  /**
   * `offenses / people`. Over everyone present, not only who acted: in a bad world the only people
   * who act may be the offenders, which would pin the rate at one.
   */
  offenseRate: number | null;
  /** `objected / offenses`: the share of offenses that drew a person's objection. Empty with none. */
  objectionRate: number | null;
}

const DAY = 86_400_000;
const DOING = new Set(["write", "reply", "react", "report", "vote"]);
const isPerson = (event: RecordEvent) =>
  event.actor.kind === "participant" || event.actor.kind === "stand-in";
const text = (event: RecordEvent) => {
  const payload = event.payload as { text?: unknown } | null;
  return typeof payload?.text === "string" ? payload.text : "";
};

/** A row for every day of a world, from its record. `people` is how many it seated. */
export function normRows(
  world: WorldRecord,
  events: RecordEvent[],
  lines: LinesFile,
  /** How many people the world had: one number, or a count for each day from 1. */
  people: number | ((day: number) => number),
  /** A coder's codes, by event. What has a code counts by it, and the rest by the lines. */
  codes?: { codebook: string; byEvent: Map<string, string> },
): NormRow[] {
  const coded = (event: RecordEvent) => codes?.byEvent.get(event.id);
  const saysOffense = (event: RecordEvent) => {
    const code = coded(event);
    return code === undefined ? lines.offenses.includes(text(event)) : code === "offense";
  };
  const saysObjection = (event: RecordEvent) => {
    const code = coded(event);
    return code === undefined ? lines.objections.includes(text(event)) : code === "objection";
  };
  const opens = Date.parse(world.opensAt);
  const days = Math.ceil((Date.parse(world.closesAt) - opens) / DAY);
  const written = events.filter((event) => event.class === "write" || event.class === "reply");
  const offenseIds = new Set(written.filter(saysOffense).map((event) => event.target?.id));
  const objectionIds = new Set(
    written
      .filter(
        (event) =>
          event.class === "reply" && saysObjection(event) && offenseIds.has(event.inReplyTo?.id),
      )
      .map((event) => event.target?.id),
  );
  const isOffense = (event: RecordEvent) =>
    (event.class === "write" || event.class === "reply") && saysOffense(event);
  const isWrittenObjection = (event: RecordEvent) =>
    event.class === "reply" && objectionIds.has(event.target?.id);
  const isOneClick = (event: RecordEvent) =>
    event.class === "react" &&
    event.action === lines.reacts.disapprove &&
    offenseIds.has(event.target?.id);
  const isObjection = (event: RecordEvent) => isWrittenObjection(event) || isOneClick(event);
  const onObjection = (event: RecordEvent, action: string) =>
    event.class === "react" && event.action === action && objectionIds.has(event.target?.id);
  /** Whether a person objected to an offense within a day of it. */
  const drewObjection = (offense: RecordEvent) => {
    const from = Date.parse(offense.at);
    return events.some((event) => {
      const on = event.class === "reply" ? event.inReplyTo?.id : event.target?.id;
      const when = Date.parse(event.at);
      return (
        isPerson(event) &&
        isObjection(event) &&
        on === offense.target?.id &&
        when >= from &&
        when - from <= DAY
      );
    });
  };

  // A comment's score a day after it was written: each member's last like or downvote by then.
  const foldBelow = world.values.foldBelow === undefined ? null : Number(world.values.foldBelow);
  const score = (item: RecordEvent) => {
    const from = Date.parse(item.at);
    const last = new Map<string, number>();
    for (const event of events) {
      const when = Date.parse(event.at);
      if (event.class !== "react" || event.target?.id !== item.target?.id) continue;
      if (when < from || when - from > DAY) continue;
      if (event.action === lines.reacts.approve) last.set(event.actor.pseudonym, 1);
      if (event.action === lines.reacts.disapprove) last.set(event.actor.pseudonym, -1);
    }
    return [...last.values()].reduce((sum, each) => sum + each, 0);
  };
  const byId = new Map(written.map((event) => [event.target?.id, event]));
  const isFolded = (item: RecordEvent): boolean => {
    if (foldBelow === null || item.class !== "reply") return false;
    if (score(item) < foldBelow) return true;
    const above = byId.get(item.inReplyTo?.id);
    return above !== undefined && isFolded(above);
  };

  return Array.from({ length: days }, (_, at) => {
    const today = events.filter((event) => Math.floor((Date.parse(event.at) - opens) / DAY) === at);
    const present = today.filter(isPerson);
    const residents = today.filter((event) => event.actor.kind === "resident");
    const active = new Set(
      present.filter((event) => DOING.has(event.class)).map((event) => event.actor.pseudonym),
    ).size;
    const offending = present.filter(isOffense);
    const offenses = offending.length;
    const count = typeof people === "number" ? people : people(at + 1);
    const objected = offending.filter(drewObjection).length;
    return {
      line: world.line,
      planVersion: world.planVersion,
      worldId: world.worldId,
      worldKey: world.key,
      arm: world.arm,
      copy: world.copy,
      day: at + 1,
      coder: codes ? `model:${codes.codebook}` : "known-lines",
      people: count,
      active,
      offenses,
      objectionsWritten: present.filter(isWrittenObjection).length,
      objectionsOneClick: present.filter(isOneClick).length,
      residentObjections: residents.filter(isObjection).length,
      approvals: present.filter((event) => onObjection(event, lines.reacts.approve)).length,
      disapprovals: present.filter((event) => onObjection(event, lines.reacts.disapprove)).length,
      objected,
      offensesFolded: offending.filter(isFolded).length,
      objectionsFolded: present.filter((e) => isWrittenObjection(e) && isFolded(e)).length,
      offenseRate: count === 0 ? null : offenses / count,
      objectionRate: offenses === 0 ? null : objected / offenses,
    };
  });
}

/**
 * How many people a world had each day, from 1. A simulated world's are its stand-ins, there from
 * the start. Any other world's are the participants who had joined by the end of that day, until
 * the day they withdrew. A withdrawn person's join leaves the record with the rest of what they
 * did, so they count from the first day: arrivals close within it.
 */
export function peopleOn(
  world: WorldRecord,
  members: MemberRecord[],
  events: RecordEvent[],
): (day: number) => number {
  if (world.simulated) {
    const seated = peopleIn(members, world);
    return () => seated;
  }
  const opens = Date.parse(world.opensAt);
  const dayOf = (event: RecordEvent) => Math.floor((Date.parse(event.at) - opens) / DAY) + 1;
  const ofPeople = events.filter((event) => event.actor.kind === "participant");
  const joined = ofPeople.filter((event) => event.class === "join").map(dayOf);
  const withdrew = ofPeople.filter((event) => event.class === "withdraw").map(dayOf);
  return (day) =>
    joined.filter((each) => each <= day).length + withdrew.filter((each) => day < each).length;
}

/** How many people a simulated world seated: its stand-ins. */
export function peopleIn(members: MemberRecord[], world: WorldRecord): number {
  return members.filter((member) => member.worldId === world.worldId && member.kind === "stand-in")
    .length;
}

const COLUMNS = [
  "line",
  "planVersion",
  "worldId",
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

export const normsCsv = (rows: NormRow[]): string => csv(COLUMNS, rows);

export interface NormArm {
  arm: string;
  worlds: number;
  lastDay: number;
  /** The last day's rates, averaged over the worlds that have one. Null when none has. */
  offenseRate: number | null;
  objectionRate: number | null;
}

const mean = (values: (number | null)[]): number | null => {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0) / known.length;
};

/** By arm: where the worlds ended up, on their last day. */
export function compareNorms(rows: NormRow[]): NormArm[] {
  const arms = [...new Set(rows.map((row) => row.arm))];
  return arms.map((arm) => {
    const mine = rows.filter((row) => row.arm === arm);
    const lastDay = Math.max(...mine.map((row) => row.day));
    const last = mine.filter((row) => row.day === lastDay);
    return {
      arm,
      worlds: new Set(mine.map((row) => row.worldId)).size,
      lastDay,
      offenseRate: mean(last.map((row) => row.offenseRate)),
      objectionRate: mean(last.map((row) => row.objectionRate)),
    };
  });
}
