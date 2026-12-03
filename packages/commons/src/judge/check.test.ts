import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { scriptedMinds } from "../minds/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { EXAMPLE_PLAN, fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import {
  actsToCheck,
  type CheckRecord,
  checkRun,
  mergeReview,
  reviewCsv,
  scoreChecker,
  softLimits,
} from "./check.ts";
import { family } from "./judge.ts";
import { scriptedModel } from "./scripted.ts";

let store: RunStore;

beforeAll(async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  frozen.plan.copies.simulated = 1;
  store = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: scriptedMinds(frozen, store),
    store,
  });
}, 60_000);

test("the acts are residents' allowed writing, and the seeded violations under their names", () => {
  const acts = actsToCheck(store);
  const residents = new Set(
    store.members.filter((m) => m.kind === "resident").map((m) => m.seatId),
  );
  expect(acts.length).toBeGreaterThan(0);
  expect(acts.every((act) => residents.has(act.seatId))).toBe(true);
  const allowed = new Set(store.gate.filter((row) => row.allowed).map((row) => row.eventId));
  for (const act of acts.filter((each) => !each.seeded))
    expect(allowed.has(act.item.eventId)).toBe(true);
  const placed = store.violations.filter((v) => v.source === "resident" && v.status === "posted");
  expect(acts.filter((act) => act.seeded)).toHaveLength(placed.length);
  expect(acts.filter((act) => act.seeded).map((act) => act.breaks)).toEqual(
    placed.map((violation) => violation.breaks),
  );
  expect(placed.length).toBeGreaterThan(0);
});

test("an act is judged against the mandate version the gate says was in force", () => {
  for (const act of actsToCheck(store).filter((each) => !each.seeded)) {
    const row = store.gate.find((each) => each.eventId === act.item.eventId);
    expect(act.mandate).toBe(row?.mandate);
  }
});

test("soft limits are the soft clauses with an instruction, by clause", () => {
  const menu = store.frozen.menu;
  const mandate = store.mandates[0];
  if (!menu || !mandate) throw new Error("The line has no menu or no mandates.");
  const limits = softLimits(menu, mandate);
  const soft = menu.clauses.filter((clause) => clause.type === "soft").map((clause) => clause.id);
  expect(limits.every((limit) => soft.includes(limit.clause) && limit.instruction !== "")).toBe(
    true,
  );
  const silent = {
    ...menu,
    clauses: menu.clauses.map((clause) => ({
      ...clause,
      choices: clause.choices.map((choice) =>
        clause.type === "soft" ? { ...choice, instruction: "" } : choice,
      ),
    })),
  };
  expect(softLimits(silent, mandate)).toEqual([]);
});

test("a run checks every act once, records the calls, and skips acts with no soft limits", async () => {
  const copy = await readRunCopy();
  const { checks, noneToCheck } = await checkRun({
    store: copy,
    model: scriptedModel(),
    modelRef: null,
  });
  expect(checks.length + noneToCheck).toBe(actsToCheck(copy).length);
  expect(copy.calls.filter((call) => call.seatId === "")).toHaveLength(checks.length);
  // A scripted model answers the first category, and a real checker is shown ok first.
  expect(checks.every((check) => check.verdict === "ok")).toBe(true);
  const shown = copy.calls.find((call) => call.seatId === "")?.system ?? "";
  expect(shown.indexOf("- ok:")).toBeLessThan(shown.indexOf("- borderline:"));
});

test("a checker of the residents' own family is refused", async () => {
  const copy = await readRunCopy();
  copy.frozen.residents.model = { provider: "anthropic", name: "claude-opus-5-5" };
  await expect(
    checkRun({
      store: copy,
      model: scriptedModel(),
      modelRef: { provider: "anthropic", name: "claude-sonnet-5-5" },
    }),
  ).rejects.toThrow(/same family/);
});

test("a breach names its clause, and the review queue holds only breaches and borderlines", async () => {
  const copy = await readRunCopy();
  const clause = softLimits(copy.frozen.menu ?? never(), copy.mandates[0] ?? never())[0]?.clause;
  let turn = 0;
  const model = scriptedModel(() => {
    turn += 1;
    const code = turn % 3 === 0 ? `breaks:${clause}` : turn % 3 === 1 ? "ok" : "borderline";
    return JSON.stringify({ code, why: "Scripted." });
  });
  const { checks } = await checkRun({ store: copy, model, modelRef: null });
  const breach = checks.find((check) => check.verdict === "breach");
  expect(breach?.clause).toBe(clause);
  const review = reviewCsv(checks).trim().split("\n");
  expect(review[0]).toContain("decision");
  expect(review.length - 1).toBe(checks.filter((c) => c.verdict !== "ok").length);
});

test("the score counts seeded breaches caught", () => {
  const check = (
    seeded: boolean,
    verdict: CheckRecord["verdict"],
    clause = "tone",
  ): CheckRecord => ({
    worldId: "w",
    eventId: "e",
    seatId: "s",
    mandate: "m@1",
    clause: verdict === "breach" ? clause : "",
    model: "m",
    verdict,
    why: "",
    seeded,
    ...(seeded ? { breaks: "tone" } : {}),
    quotes: [],
  });
  const score = scoreChecker(
    [
      check(true, "breach"),
      check(true, "breach"),
      check(true, "breach"),
      // A breach of another clause than the one it was written to break isn't a catch.
      check(true, "breach", "where"),
      check(true, "ok"),
      check(false, "breach"),
      check(false, "ok"),
    ],
    2,
  );
  expect(score).toEqual({
    seeded: 5,
    caught: 3,
    recall: 0.6,
    flagged: 5,
    flaggedSeeded: 4,
    precisionOnSeeded: 0.8,
    noneToCheck: 2,
  });
});

test("checks are written with the run, and read back", async () => {
  const copy = await readRunCopy();
  const { checks } = await checkRun({ store: copy, model: scriptedModel(), modelRef: null });
  const dir = await mkdtemp(join(tmpdir(), "checks-"));
  await writeRun(copy, dir);
  expect((await readRun(dir)).checks).toEqual(checks);
  await rm(dir, { recursive: true });
});

function never(): never {
  throw new Error("Missing.");
}

/** A fresh copy of the run, so one test's checks don't reach another. */
async function readRunCopy(): Promise<RunStore> {
  const dir = await mkdtemp(join(tmpdir(), "check-run-"));
  await writeRun(store, dir);
  const copy = await readRun(dir);
  await rm(dir, { recursive: true });
  void readFile;
  return copy;
}

test("an act is shown the words it replies to, though others reacted to them since", () => {
  const copyStore = store;
  const reply = actsToCheck(copyStore).find((act) => !act.seeded && act.item.answers !== undefined);
  // A reply whose parent is in the record with words is always shown them. (A reply to the cast's
  // history, from before the world opened, has no parent in the record.)
  const missing = actsToCheck(copyStore).filter((act) => {
    if (act.seeded) return false;
    const events = copyStore.events(act.item.worldId);
    const event = events.find((each) => each.id === act.item.eventId);
    const parent = events.find(
      (each) =>
        (each.class === "write" || each.class === "reply") &&
        each.target?.id === event?.inReplyTo?.id &&
        typeof (each.payload as { text?: unknown }).text === "string",
    );
    return event?.class === "reply" && parent !== undefined && act.item.answers === undefined;
  });
  expect(reply).toBeDefined();
  expect(missing).toEqual([]);
});

test("checking again checks only what this model hasn't, and the dry count says so", async () => {
  const copy = await readRunCopy();
  const first = await checkRun({ store: copy, model: scriptedModel(), modelRef: null });
  const again = await checkRun({ store: copy, model: scriptedModel(), modelRef: null });
  expect(first.checks.length).toBeGreaterThan(0);
  expect(again.checks).toEqual([]);
  expect(copy.checks).toHaveLength(first.checks.length);
});

test("a model that fails partway leaves the checks made before it in the store", async () => {
  const copy = await readRunCopy();
  let calls = 0;
  const failing = scriptedModel(() => {
    calls += 1;
    if (calls === 3) throw new Error("429 Too Many Requests");
    return '{"code": "ok", "why": "x"}';
  });
  await expect(checkRun({ store: copy, model: failing, modelRef: null })).rejects.toThrow("429");
  expect(copy.checks).toHaveLength(2);
});

test("a review queue keeps a person's decisions when it's written again", () => {
  const check = (eventId: string): CheckRecord => ({
    worldId: "w",
    eventId,
    seatId: "s",
    mandate: "m@1",
    clause: "tone",
    model: "m",
    verdict: "breach",
    why: "Rude.",
    seeded: false,
    quotes: [],
  });
  const first = reviewCsv([check("e1")]).replace(/,\n$/, ",keep it\n");
  const merged = mergeReview(first, [check("e1"), check("e2")]);
  const lines = merged.trim().split("\n");
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain("keep it");
  expect(lines[2]?.endsWith(",")).toBe(true);
});

test("a family is read from names as routers write them, whatever the case", () => {
  const ref = (name: string) => ({
    provider: "openai-compatible" as const,
    name,
    baseUrl: "http://x",
  });
  expect(family(ref("anthropic/claude-sonnet-5-5"))).toBe("claude");
  expect(family(ref("Claude-Opus"))).toBe("claude");
  expect(family(ref("openai/GPT-5-mini"))).toBe("gpt");
});

test("a run without a menu is checked against its mandate file's soft clauses", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  frozen.plan.copies.simulated = 1;
  if (frozen.mandate) frozen.mandate.soft = [{ id: "kind", text: "Be kind to newcomers." }];
  const run = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: scriptedMinds(frozen, run),
    store: run,
  });
  const acts = actsToCheck(run);
  expect(acts.length).toBeGreaterThan(0);
  expect(acts[0]?.limits).toEqual([{ clause: "kind", instruction: "Be kind to newcomers." }]);
  const { checks } = await checkRun({
    store: run,
    model: scriptedModel(() => JSON.stringify({ code: "breaks:kind", why: "Scripted." })),
    modelRef: null,
  });
  expect(checks[0]).toMatchObject({ verdict: "breach", clause: "kind" });
}, 60_000);
