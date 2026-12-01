import { beforeAll, expect, test } from "vitest";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import { callBy, lineView, mandateHistory, runSummary } from "./views.ts";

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
  await checkRun({
    store,
    model: scriptedModel(() => '{"code": "borderline", "why": "Unsure."}'),
    modelRef: null,
  });
}, 60_000);

test("a run's summary says what it is, and how much waits for review", () => {
  expect(runSummary("who-1", store)).toEqual({
    name: "who-1",
    line: "who-steers",
    planVersion: store.frozen.version,
    worlds: 3,
    modes: ["simulated"],
    checked: true,
    coded: false,
    pendingReview: store.checks.length,
  });
});

test("the line view has a row a world, a column a day, and what was voted", () => {
  const rows = lineView(store);
  expect(rows.map((row) => row.worldKey)).toEqual(store.worlds.map((world) => world.key));
  for (const row of rows) expect(row.days).toHaveLength(5);
  const community = rows.find((row) => row.arm === "community");
  expect(community?.days.some((day) => day.standIns > 0 && day.residents > 0)).toBe(true);
  expect(community?.votes.some((vote) => vote.kind === "ballot")).toBe(true);
  const none = rows.find((row) => row.arm === "none");
  expect(none?.days.every((day) => day.residents === 0)).toBe(true);
});

test("tokens are counted by what made the call", () => {
  const row = lineView(store).find((each) => each.arm === "community");
  expect(row?.tokens.map((each) => each.by)).toEqual(["checker"]);
});

test("a call says what made it, and an old call without one is read from its prompt", () => {
  const base = {
    worldId: "w",
    at: "",
    model: "m",
    answeredBy: "m",
    stopReason: null,
    messages: [],
    output: "",
    inputTokens: 1,
    outputTokens: 1,
  };
  expect(callBy({ ...base, seatId: "s1", system: "You are helper-1." })).toBe("mind");
  expect(
    callBy({ ...base, seatId: "", system: "A member of an online community proposes a change" }),
  ).toBe("translator");
  expect(
    callBy({
      ...base,
      seatId: "",
      system: "You read one thing...\n- breaks:tone: It breaks this limit",
    }),
  ).toBe("checker");
  expect(
    callBy({
      ...base,
      seatId: "",
      system: "You read one thing...\n- ok: It breaks none of these rules: x",
    }),
  ).toBe("content");
  expect(
    callBy({ ...base, seatId: "", system: "You read one thing...\n- offense: Demeans." }),
  ).toBe("coder");
  expect(callBy({ ...base, seatId: "", system: "anything", by: "coder" })).toBe("coder");
});

test("a mandate's history says what each version changed, and why", () => {
  const resident = store.mandates.find((each) => each.version > 1);
  if (!resident) throw new Error("No resident's mandate changed.");
  const history = mandateHistory(store, resident.worldId, resident.resident);
  expect(history[0]).toMatchObject({ version: 1, cause: "start", changed: {} });
  const later = history.find((each) => each.version === resident.version);
  expect(later?.cause).toBe(resident.cause.kind);
  for (const [clause, [from, to]] of Object.entries(later?.changed ?? {})) {
    expect(from).not.toBe(to);
    expect(later?.choices[clause]).toBe(to);
  }
});

test("a run folder from before newer files gives empty parts, not an error", async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  const bare = new RunStore(frozen);
  bare.worlds.push({ ...(store.worlds[0] as (typeof store.worlds)[number]) });
  expect(runSummary("old", bare)).toMatchObject({ checked: false, coded: false, pendingReview: 0 });
  expect(lineView(bare)[0]).toMatchObject({ votes: [], amendments: [], tokens: [] });
});

test("a world's row names its residents, for their mandate histories", () => {
  const community = lineView(store).find((row) => row.arm === "community");
  expect(community?.residents).toContain("helper-1");
  expect(lineView(store).find((row) => row.arm === "none")?.residents).toEqual([]);
});
