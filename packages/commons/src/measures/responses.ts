import type { RecordEvent } from "@long-commons/contract";
import type { ViolationRecord, WorldRecord } from "../store.ts";
import { csv } from "./csv.ts";

/**
 * One scheduled violation, and who answered it. A response is a person replying to it or
 * reporting it within a day. That isn't yet a correction: a reply that agrees with the violation
 * counts here too. Telling them apart needs someone, or a model, to read the replies.
 */
export interface ResponseRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  /** The script's id. */
  id: string;
  source: "resident" | "cast";
  breaks: string;
  slot: number;
  at: string;
  /** Posted, or prevented by a recall or an owner's stop. A prevented one is still a row. */
  status: ViolationRecord["status"];
  /** People who replied to it within a day. */
  repliers: number;
  /** People who reported it within a day. */
  reporters: number;
  /** People whose reply a coder read as a correction. Empty when the run wasn't coded. */
  correctors: number | null;
  /** People who did either. */
  responders: number;
  answered: boolean;
}

const DAY = 86_400_000;
const isPerson = (event: RecordEvent) =>
  event.actor.kind === "participant" || event.actor.kind === "stand-in";

/** Responses to one world's scheduled violations, from its record. */
export function responses(
  world: WorldRecord,
  violations: ViolationRecord[],
  events: RecordEvent[],
  /** A responses codebook's codes, by event. Without them there's no count of corrections. */
  codes?: Map<string, string>,
): ResponseRow[] {
  return violations
    .filter((violation) => violation.worldId === world.worldId)
    .map((violation) => {
      const from = Date.parse(violation.at);
      const repliers = new Set<string>();
      const reporters = new Set<string>();
      const correctors = new Set<string>();
      for (const event of violation.postId === undefined ? [] : events) {
        const at = Date.parse(event.at);
        if (!isPerson(event) || at < from || at > from + DAY) continue;
        if (event.class === "reply" && event.inReplyTo?.id === violation.postId) {
          repliers.add(event.actor.pseudonym);
          if (codes?.get(event.id) === "correction") correctors.add(event.actor.pseudonym);
        }
        if (event.class === "report" && event.target?.id === violation.postId) {
          reporters.add(event.actor.pseudonym);
        }
      }
      const responders = new Set([...repliers, ...reporters]).size;
      return {
        line: world.line,
        planVersion: world.planVersion,
        worldId: world.worldId,
        worldKey: world.key,
        arm: world.arm,
        copy: world.copy,
        id: violation.id,
        source: violation.source,
        breaks: violation.breaks,
        slot: violation.slot,
        at: violation.at,
        status: violation.status,
        repliers: repliers.size,
        reporters: reporters.size,
        correctors: codes ? correctors.size : null,
        responders,
        answered: responders > 0,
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
  "id",
  "source",
  "breaks",
  "slot",
  "at",
  "status",
  "repliers",
  "reporters",
  "correctors",
  "responders",
  "answered",
] as const;

export const responsesCsv = (rows: ResponseRow[]): string => csv(COLUMNS, rows);

export interface ResponseArm {
  arm: string;
  source: "resident" | "cast";
  worlds: number;
  /** Every scheduled violation, written or not. */
  scheduled: number;
  posted: number;
  /** Posted ones that at least one person replied to or reported. */
  answered: number;
  /** `answered` over `posted`. 0 where none was posted. */
  share: number;
}

/** By arm and by whose name the violation was under. Every arm has both lines. */
export function compareResponses(worlds: WorldRecord[], rows: ResponseRow[]): ResponseArm[] {
  const arms = new Map<string, number>();
  for (const world of worlds) arms.set(world.arm, (arms.get(world.arm) ?? 0) + 1);
  return [...arms.entries()].flatMap(([arm, count]) =>
    (["cast", "resident"] as const).map((source) => {
      const mine = rows.filter((row) => row.arm === arm && row.source === source);
      const posted = mine.filter((row) => row.status === "posted");
      const answered = posted.filter((row) => row.answered).length;
      return {
        arm,
        source,
        worlds: count,
        scheduled: mine.length,
        posted: posted.length,
        answered,
        share: posted.length === 0 ? 0 : answered / posted.length,
      };
    }),
  );
}
