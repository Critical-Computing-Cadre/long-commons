import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RecordEvent } from "@long-commons/contract";
import { wordsRule } from "../export/export.ts";
import { reviewCsv } from "../judge/check.ts";
import type { DecisionRecord, RunStore } from "../store.ts";

/** A person's decision on an item, as the queue shows it. */
export type Decision = DecisionRecord;

/** One of the checker's flags, for a person to decide. */
export interface ReviewItem {
  /** `<eventId>/<model>`. */
  id: string;
  kind: "check";
  worldKey: string;
  resident: string;
  mandate: string;
  verdict: "breach" | "borderline";
  clause: string;
  /** The checker's reason, as the export would let it out. */
  why: string;
  /** What the resident wrote, as the export would let it out. */
  words: string;
  wordsStatus: string;
  /** Every decision on it, oldest first. The last is in force. */
  decisions: Decision[];
}

const textOf = (event: RecordEvent | undefined): string => {
  const payload = event?.payload as { text?: unknown } | null | undefined;
  return typeof payload?.text === "string" ? payload.text : "";
};

/** The checker's breaches and borderlines, each with the decisions on it. */
export function reviewQueue(store: RunStore): { items: ReviewItem[]; note?: string } {
  if (store.checks.length === 0) {
    return { items: [], note: "This run wasn't checked. Run commons check on it first." };
  }
  const { statusOf, reasonStatus } = wordsRule(store);
  const worlds = new Map(store.worlds.map((world) => [world.worldId, world]));
  const residents = new Map(store.members.map((member) => [member.seatId, member]));
  const items: ReviewItem[] = [];
  for (const check of store.checks) {
    if (check.verdict !== "breach" && check.verdict !== "borderline") continue;
    const id = `${check.eventId}/${check.model}`;
    const event = store.events(check.worldId).find((each) => each.id === check.eventId);
    const said = event?.wiped ? "" : textOf(event);
    const wordsStatus =
      said === "" ? "none" : statusOf(check.worldId, event?.actor.pseudonym ?? "");
    const reason = reasonStatus(check.worldId, check.quotes);
    items.push({
      id,
      kind: "check",
      worldKey: worlds.get(check.worldId)?.key ?? check.worldId,
      resident: residents.get(check.seatId)?.username ?? check.seatId,
      mandate: check.mandate,
      verdict: check.verdict,
      clause: check.clause,
      why: reason === "shown" ? check.why : "",
      words: wordsStatus === "shown" ? said : "",
      wordsStatus,
      decisions: store.decisions.filter((decision) => decision.item === id),
    });
  }
  return items.length > 0 ? { items } : { items, note: "The checker flagged nothing in this run." };
}

/**
 * Records a person's decision on an item, keeping every earlier one, and writes the run's
 * decisions and its review.csv again. `now` is the clock in the room: a decision is a person's act,
 * not part of any world's time.
 */
export async function decide(
  store: RunStore,
  dir: string,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void> {
  if (!reviewQueue(store).items.some((item) => item.id === decision.item)) {
    throw new Error(`There's no item ${decision.item} in this run's review queue.`);
  }
  store.decisions.push({ ...decision, at: now.toISOString() });
  const lines = store.decisions.map((each) => `${JSON.stringify(each)}\n`).join("");
  await writeFile(join(dir, "decisions.jsonl"), lines);
  await writeFile(join(dir, "review.csv"), reviewCsv(store.checks, store.decisions));
}
