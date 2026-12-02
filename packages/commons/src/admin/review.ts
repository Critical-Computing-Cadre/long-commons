import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { RecordEvent } from "@long-commons/contract";
import { wordsRule } from "../export/export.ts";
import { reviewCsv } from "../judge/check.ts";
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
  dir: string,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void> {
  const key = resolve(dir);
  const done = (pending.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => decideNow(store, dir, decision, now));
  pending.set(key, done);
  try {
    await done;
  } finally {
    if (pending.get(key) === done) pending.delete(key);
  }
}

async function decideNow(
  store: RunStore,
  dir: string,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void> {
  if (!reviewQueue(store).items.some((item) => item.id === decision.item)) {
    throw new Error(`There's no item ${decision.item} in this run's review queue.`);
  }
  // Added to the end, never written over: what's there, from this app or another, is kept.
  const record: DecisionRecord = { ...decision, at: now.toISOString() };
  await appendFile(join(dir, "decisions.jsonl"), `${JSON.stringify(record)}\n`);
  const onDisk = (await readFile(join(dir, "decisions.jsonl"), "utf8"))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as DecisionRecord);
  const csvPath = join(dir, "review.csv");
  const existing = await readFile(csvPath, "utf8").catch(() => "");
  // Decisions typed into review.csv count where nothing was decided here, so they're read against
  // what's on disk.
  store.decisions = onDisk;
  store.decisions = [...handDecisions(existing, store), ...onDisk];
  await writeFile(csvPath, reviewCsv(store.checks, store.decisions, existing));
}
