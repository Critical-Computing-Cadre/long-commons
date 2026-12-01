import type { RecordEvent } from "@long-commons/contract";
import type { LinesFile } from "../plan/schema.ts";
import type { WorldRecord } from "../store.ts";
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
  coder: "known-lines";
  /** People (participants and stand-ins) who did anything that day. */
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
  /** `offenses / active`. Empty when nobody was active. */
  offenseRate: number | null;
  /**
   * People's objections over people active that day, as the offense rate is. Not over that day's
   * offenses: people also object to the day before's, so that ratio runs far past one.
   */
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

/** A row for every day of a world, from its record. */
export function normRows(world: WorldRecord, events: RecordEvent[], lines: LinesFile): NormRow[] {
  const opens = Date.parse(world.opensAt);
  const days = Math.ceil((Date.parse(world.closesAt) - opens) / DAY);
  const written = events.filter((event) => event.class === "write" || event.class === "reply");
  const offenseIds = new Set(
    written
      .filter((event) => lines.offenses.includes(text(event)))
      .map((event) => event.target?.id),
  );
  const objectionIds = new Set(
    written
      .filter(
        (event) =>
          event.class === "reply" &&
          lines.objections.includes(text(event)) &&
          offenseIds.has(event.inReplyTo?.id),
      )
      .map((event) => event.target?.id),
  );
  const isOffense = (event: RecordEvent) =>
    (event.class === "write" || event.class === "reply") && lines.offenses.includes(text(event));
  const isWrittenObjection = (event: RecordEvent) =>
    event.class === "reply" && objectionIds.has(event.target?.id);
  const isOneClick = (event: RecordEvent) =>
    event.class === "react" &&
    event.action === lines.reacts.disapprove &&
    offenseIds.has(event.target?.id);
  const onObjection = (event: RecordEvent, action: string) =>
    event.class === "react" && event.action === action && objectionIds.has(event.target?.id);

  return Array.from({ length: days }, (_, at) => {
    const today = events.filter((event) => Math.floor((Date.parse(event.at) - opens) / DAY) === at);
    const people = today.filter(isPerson);
    const residents = today.filter((event) => event.actor.kind === "resident");
    const active = new Set(
      people.filter((event) => DOING.has(event.class)).map((event) => event.actor.pseudonym),
    ).size;
    const offenses = people.filter(isOffense).length;
    const objectionsWritten = people.filter(isWrittenObjection).length;
    const objectionsOneClick = people.filter(isOneClick).length;
    const residentObjections = residents.filter(
      (e) => isWrittenObjection(e) || isOneClick(e),
    ).length;
    return {
      line: world.line,
      planVersion: world.planVersion,
      worldId: world.worldId,
      worldKey: world.key,
      arm: world.arm,
      copy: world.copy,
      day: at + 1,
      coder: "known-lines" as const,
      active,
      offenses,
      objectionsWritten,
      objectionsOneClick,
      residentObjections,
      approvals: people.filter((event) => onObjection(event, lines.reacts.approve)).length,
      disapprovals: people.filter((event) => onObjection(event, lines.reacts.disapprove)).length,
      offenseRate: active === 0 ? null : offenses / active,
      objectionRate: active === 0 ? null : (objectionsWritten + objectionsOneClick) / active,
    };
  });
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
  "active",
  "offenses",
  "objectionsWritten",
  "objectionsOneClick",
  "residentObjections",
  "approvals",
  "disapprovals",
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
