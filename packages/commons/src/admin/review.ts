import { resolve } from "node:path";
import type { RecordEvent } from "@long-commons/contract";
import { wordsRule } from "../export/export.ts";
import { reviewCsv } from "../judge/check.ts";
import type { RunPlace } from "../place/place.ts";
import { type DecisionRecord, handDecisions, type RunStore } from "../store.ts";
import type { Decision, ReviewItem } from "./types.ts";

export type { Decision, ReviewItem } from "./types.ts";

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
      // A note may quote what the checker was shown, so it's shown only where the reason is.
      decisions: store.decisions
        .filter((decision) => decision.item === id)
        .map((decision) => (reason === "shown" ? decision : { ...decision, note: "" })),
    });
  }
  return items.length > 0 ? { items } : { items, note: "The checker flagged nothing in this run." };
}

/** One decision at a time on each run folder, so two at once can't lose one. */
const pending = new Map<string, Promise<unknown>>();

/**
 * Records a person's decision on an item, keeping every earlier one, and writes the run's
 * review.csv again. `now` is the clock in the room: a decision is a person's act, not part of any
 * world's time.
 */
export async function decide(
  store: RunStore,
  place: RunPlace,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void> {
  const key = place.kind === "folder" ? resolve(place.name) : `database:${place.name}`;
  const done = (pending.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => decideNow(store, place, decision, now));
  pending.set(key, done);
  try {
    await done;
  } finally {
    if (pending.get(key) === done) pending.delete(key);
  }
}

async function decideNow(
  store: RunStore,
  place: RunPlace,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void> {
  if (!reviewQueue(store).items.some((item) => item.id === decision.item)) {
    throw new Error(`There's no item ${decision.item} in this run's review queue.`);
  }
  // Added to the end, never written over: what's there, from this app or another, is kept.
  const record: DecisionRecord = { ...decision, at: now.toISOString() };
  await place.appendDecision(record);
  const onDisk = await place.readDecisions();
  const existing = place.handEdits ? ((await place.readText("review.csv")) ?? "") : "";
  // Decisions typed into review.csv count where nothing was decided here, so they're read against
  // what's on disk.
  store.decisions = onDisk;
  store.decisions = [...handDecisions(existing, store), ...onDisk];
  if (place.handEdits) {
    await place.writeText("review.csv", reviewCsv(store.checks, store.decisions, existing));
  }
}

/**
 * Writes the review queue from the run's checks, with every decision made so far (another
 * process's included), keeping what a person typed into it. Only where people's typed decisions
 * count: a database run's review.csv is written by `export` alone. Nothing is written for a run
 * with no checks and no review.csv yet.
 */
export async function writeReviewCsv(place: RunPlace, store: RunStore): Promise<void> {
  if (!place.handEdits) return;
  const existing = (await place.readText("review.csv")) ?? "";
  if (existing === "" && store.checks.length === 0) return;
  const key = (each: DecisionRecord) =>
    JSON.stringify([each.item, each.by, each.at, each.decision]);
  const ours = new Set(store.decisions.map(key));
  const theirs = (await place.readDecisions()).filter((each) => !ours.has(key(each)));
  await place.writeText(
    "review.csv",
    reviewCsv(store.checks, [...store.decisions, ...theirs], existing),
  );
}
