import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { exportLine } from "../export/export.ts";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { parseCsv } from "../measures/csv.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import { decide, reviewQueue } from "./review.ts";

let dir: string;

beforeAll(async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  frozen.plan.copies.simulated = 1;
  const store = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: scriptedMinds(frozen, store),
    store,
  });
  let n = 0;
  await checkRun({
    store,
    model: scriptedModel(() => {
      n += 1;
      return n % 2 === 0
        ? '{"code": "ok", "why": "Fine."}'
        : '{"code": "borderline", "why": "Unsure."}';
    }),
    modelRef: null,
  });
  dir = await mkdtemp(join(tmpdir(), "review-"));
  await writeRun(store, dir);
}, 60_000);

const fresh = () => readRun(dir);

test("the queue holds the checker's breaches and borderlines, with the resident's words", async () => {
  const store = await fresh();
  const { items, note } = reviewQueue(store);
  expect(note).toBeUndefined();
  expect(items.length).toBe(store.checks.filter((check) => check.verdict !== "ok").length);
  const [first] = items;
  expect(first).toMatchObject({
    kind: "check",
    verdict: "borderline",
    why: "Unsure.",
    decisions: [],
  });
  expect(first?.words).not.toBe("");
  expect(first?.wordsStatus).toBe("shown");
});

test("a run never checked has an empty queue that says why", async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  expect(reviewQueue(new RunStore(frozen))).toEqual({
    items: [],
    note: "This run wasn't checked. Run commons check on it first.",
  });
});

test("two decisions on one item are both kept, and the newest is in force, in the queue and review.csv", async () => {
  const store = await fresh();
  const item = reviewQueue(store).items[0]?.id ?? "";
  await decide(
    store,
    dir,
    { item, decision: "upheld", note: "Rude.", by: "Ana" },
    new Date("2026-12-01T10:00:00Z"),
  );
  await decide(
    store,
    dir,
    { item, decision: "overturned", note: "On a second read, fine.", by: "Ben" },
    new Date("2026-12-01T11:00:00Z"),
  );
  const again = await readRun(dir);
  const decided = reviewQueue(again).items.find((each) => each.id === item);
  expect(decided?.decisions.map((each) => [each.by, each.decision])).toEqual([
    ["Ana", "upheld"],
    ["Ben", "overturned"],
  ]);
  const review = parseCsv(await readFile(join(dir, "review.csv"), "utf8"));
  const [eventId] = item.split("/");
  expect(review.find((row) => row.eventId === eventId)?.decision).toBe("overturned");
});

test("a decision on an item that isn't in the queue is refused", async () => {
  const store = await fresh();
  await expect(
    decide(
      store,
      dir,
      { item: "nothing/script", decision: "upheld", note: "", by: "Ana" },
      new Date(),
    ),
  ).rejects.toThrow(/no item/);
});

test("the export has the decisions", async () => {
  const out = await mkdtemp(join(tmpdir(), "review-export-"));
  await exportLine({ runs: [dir], out });
  const rows = parseCsv(await readFile(join(out, "decisions.csv"), "utf8"));
  expect(rows.map((row) => row.decision)).toEqual(["upheld", "overturned"]);
  expect(rows[0]).toMatchObject({ by: "Ana", worldKey: expect.stringMatching(/s1$/) });
  await rm(out, { recursive: true });
});
