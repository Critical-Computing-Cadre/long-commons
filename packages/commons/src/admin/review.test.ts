import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { exportLine } from "../export/export.ts";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { parseCsv } from "../measures/csv.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { folderPlace } from "../place/folder.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import { decide, reviewQueue, writeReviewCsv } from "./review.ts";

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
    folderPlace(dir),
    { item, decision: "upheld", note: "Rude.", by: "Ana" },
    new Date("2026-12-01T10:00:00Z"),
  );
  await decide(
    store,
    folderPlace(dir),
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
      folderPlace(dir),
      { item: "nothing/script", decision: "upheld", note: "", by: "Ana" },
      new Date(),
    ),
  ).rejects.toThrow(/no item/);
});

test("the export has the decisions", async () => {
  const out = await mkdtemp(join(tmpdir(), "review-export-"));
  await exportLine({ runs: [folderPlace(dir)], out });
  const rows = parseCsv(await readFile(join(out, "decisions.csv"), "utf8"));
  expect(rows.map((row) => row.decision)).toEqual(["upheld", "overturned"]);
  expect(rows[0]).toMatchObject({ by: "Ana", worldKey: expect.stringMatching(/s1$/) });
  await rm(out, { recursive: true });
});

/** A copy of the run's folder, so a test can change it. */
async function copied(): Promise<string> {
  const { cp } = await import("node:fs/promises");
  const to = await mkdtemp(join(tmpdir(), "review-copy-"));
  await cp(dir, to, { recursive: true });
  return to;
}
const flagged = (store: RunStore) => reviewQueue(store).items.map((item) => item.id);

test("decisions made at once are all kept", async () => {
  const at = await copied();
  const before = (await readRun(at)).decisions.length;
  const items = flagged(await readRun(at)).slice(0, 8);
  await Promise.all(
    items.map(async (item, n) =>
      decide(
        await readRun(at),
        folderPlace(at),
        { item, decision: "upheld", note: "", by: `R${n}` },
        new Date(),
      ),
    ),
  );
  expect((await readRun(at)).decisions).toHaveLength(before + 8);
  await rm(at, { recursive: true });
});

test("a run written by a long job keeps the decisions made while it ran", async () => {
  const at = await copied();
  const job = await readRun(at);
  const [item = ""] = flagged(job);
  await decide(
    await readRun(at),
    folderPlace(at),
    { item, decision: "upheld", note: "", by: "Ana" },
    new Date(),
  );
  await writeRun(job, at);
  expect((await readRun(at)).decisions.slice(job.decisions.length)).toMatchObject([
    { item, by: "Ana" },
  ]);
  await rm(at, { recursive: true });
});

test("a decision typed into review.csv counts, and survives a decision made in the app", async () => {
  const at = await copied();
  const { writeFile: write } = await import("node:fs/promises");
  const open = reviewQueue(await readRun(at)).items.filter((item) => item.decisions.length === 0);
  const [byHand, ownWord, inApp] = open.map((item) => item.id);
  const eventOf = (item = "") => item.split("/")[0];
  // One decided by hand as upheld, one with a word of the person's own.
  const rows = (await readFile(join(at, "review.csv"), "utf8"))
    .split("\n")
    .map((row) =>
      row.includes(`,${eventOf(byHand)},`)
        ? row.replace(/,$/, ",upheld")
        : row.includes(`,${eventOf(ownWord)},`)
          ? row.replace(/,$/, ",not sure")
          : row,
    );
  await write(join(at, "review.csv"), rows.join("\n"));
  const store = await readRun(at);
  const queued = (id = "") => reviewQueue(store).items.find((item) => item.id === id);
  expect(queued(byHand)?.decisions).toMatchObject([{ decision: "upheld", by: "review.csv" }]);
  expect(queued(ownWord)?.decisions).toEqual([]);
  await decide(
    store,
    folderPlace(at),
    { item: inApp ?? "", decision: "overturned", note: "", by: "Ana" },
    new Date(),
  );
  const csv = parseCsv(await readFile(join(at, "review.csv"), "utf8"));
  const decisionOf = (item = "") => csv.find((row) => row.eventId === eventOf(item))?.decision;
  expect([decisionOf(byHand), decisionOf(ownWord), decisionOf(inApp)]).toEqual([
    "upheld",
    "not sure",
    "overturned",
  ]);
  await rm(at, { recursive: true });
});

test("in a world with people, the queue holds back residents' words and the checker's reasons", async () => {
  const store = await fresh();
  for (const world of store.worlds) Object.assign(world, { mode: "live", simulated: false });
  const [first] = reviewQueue(store).items;
  expect(first).toMatchObject({ words: "", wordsStatus: "withheld", why: "" });
});

test("when someone the checker quoted withdraws, a note on that flag is emptied and not shown", async () => {
  const store = await fresh();
  const check = store.checks.find((each) => each.verdict === "borderline");
  const world = store.worlds.find((each) => each.worldId === check?.worldId);
  if (!check || !world) throw new Error("no flag");
  Object.assign(world, { mode: "live", simulated: false });
  const item = `${check.eventId}/${check.model}`;
  const person = {
    worldId: world.worldId,
    at: "2027-01-04T10:00:00.000Z",
    actor: { pseudonym: "p_jane", kind: "participant" as const },
    target: { type: "post", id: "post_jane" },
    wiped: false,
  };
  store.addEvents(
    world.worldId,
    [
      {
        ...person,
        id: "event_jane",
        cursor: "x1",
        action: "post",
        class: "write",
        payload: { text: "Jane's words." },
      },
    ],
    "x1",
  );
  check.quotes = [...check.quotes, "event_jane"];
  store.decisions.push({
    item,
    decision: "upheld",
    note: "She said: Jane's words.",
    by: "Ana",
    at: "t",
  });
  store.addEvents(
    world.worldId,
    [
      {
        ...person,
        id: "event_jane_left",
        cursor: "x2",
        action: "member.withdrawn",
        class: "withdraw",
        payload: {},
      },
    ],
    "x2",
  );
  expect(store.decisions.find((each) => each.item === item)?.note).toBe("");
  const shown = reviewQueue(store).items.find((each) => each.id === item);
  expect(JSON.stringify(shown)).not.toContain("Jane");
});

test("review.csv is written only where people's typed decisions count", async () => {
  const store = await fresh();
  expect(store.checks.length).toBeGreaterThan(0);
  const written: string[] = [];
  const place = {
    ...folderPlace(dir),
    handEdits: false,
    readText: async () => null,
    readDecisions: async () => [],
    writeText: async (path: string) => {
      written.push(path);
    },
  };
  await writeReviewCsv(place, store);
  expect(written).toEqual([]);
  // A folder's is written.
  const folder = { ...place, handEdits: true };
  await writeReviewCsv(folder, store);
  expect(written).toEqual(["review.csv"]);
});
