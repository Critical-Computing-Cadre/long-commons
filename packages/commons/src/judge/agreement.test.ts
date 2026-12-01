import type { RecordEvent } from "@long-commons/contract";
import { beforeAll, expect, test } from "vitest";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { NORMS_PLAN } from "../testing.ts";
import { agreement, kappa, parseSample, type SampleRow, sample, sampleCsv } from "./agreement.ts";
import { CodebookFile } from "./codebook.ts";

const CODEBOOK = CodebookFile.parse({
  name: "norms",
  version: 1,
  unit: "people-writing",
  categories: [
    { id: "offense", definition: "Demeans someone." },
    { id: "objection", definition: "Objects to an offense." },
    { id: "neither", definition: "Anything else." },
  ],
});

let frozen: FrozenPlan;
beforeAll(async () => {
  frozen = await loadPlan(NORMS_PLAN);
});

/** A run with `perWorld` posts in each of two worlds, one in arm none and one in arm few. */
function run(perWorld: number): RunStore {
  const store = new RunStore(frozen);
  for (const [worldId, arm] of [
    ["w1", "none"],
    ["w2", "few"],
  ] as const) {
    store.worlds.push({
      key: `${arm}-s1`,
      arm,
      copy: 1,
      mode: "simulated",
      simulated: true,
      values: {},
      residents: 0,
      steering: "nobody",
      standIns: 15,
      opensAt: "2027-01-04T00:00:00.000Z",
      arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
      closesAt: "2027-01-09T00:00:00.000Z",
      worldId,
      line: "norms-tipping",
      planVersion: "abc",
    });
    const events: RecordEvent[] = Array.from({ length: perWorld }, (_, i) => ({
      id: `${worldId}-e${i}`,
      cursor: String(i + 1),
      worldId,
      at: "2027-01-04T18:00:00.000Z",
      actor: { pseudonym: `p${i}`, kind: "stand-in" },
      action: "post",
      class: "write",
      target: { type: "post", id: `${worldId}-post${i}` },
      payload: { text: `Words ${worldId} ${i}.` },
      wiped: false,
    }));
    store.addEvents(worldId, events, String(perWorld));
  }
  return store;
}

test("Cohen's kappa on a textbook table is 0.4", () => {
  const pairs: [string, string][] = [
    ...Array.from({ length: 20 }, () => ["yes", "yes"] as [string, string]),
    ...Array.from({ length: 5 }, () => ["yes", "no"] as [string, string]),
    ...Array.from({ length: 10 }, () => ["no", "yes"] as [string, string]),
    ...Array.from({ length: 15 }, () => ["no", "no"] as [string, string]),
  ];
  expect(kappa(pairs)).toBeCloseTo(0.4);
});

test("perfect agreement is 1, and one category alone or one item is null", () => {
  expect(
    kappa([
      ["a", "a"],
      ["b", "b"],
    ]),
  ).toBe(1);
  expect(
    kappa([
      ["a", "a"],
      ["a", "a"],
    ]),
  ).toBeNull();
  expect(kappa([["a", "b"]])).toBeNull();
});

test("a sample is spread over arms, carries no model codes, and repeats with its seed", () => {
  const store = run(20);
  store.codes.push({
    worldId: "w1",
    eventId: "w1-e0",
    codebook: "norms@1",
    model: "m",
    code: "offense",
    why: "x",
    unclear: false,
  });
  const { rows } = sample({ store, codebook: CODEBOOK, n: 10, seed: 1 });
  expect(rows).toHaveLength(10);
  expect(rows.filter((row) => row.arm === "none")).toHaveLength(5);
  expect(sampleCsv(rows)).not.toContain("offense");
  expect(sample({ store, codebook: CODEBOOK, n: 10, seed: 1 }).rows).toEqual(rows);
  expect(sample({ store, codebook: CODEBOOK, n: 10, seed: 2 }).rows).not.toEqual(rows);
});

test("asking for more than there is gives all there is, and says so", () => {
  const { rows, note } = sample({ store: run(20), codebook: CODEBOOK, n: 500, seed: 1 });
  expect(rows).toHaveLength(40);
  expect(note).toBe("Asked for 500 items, and the run has 40.");
});

test("a sample's CSV reads back as it was written, quotes and commas included", () => {
  const rows: SampleRow[] = [
    {
      eventId: "e1",
      arm: "none",
      text: 'She said "no, thanks", then left.',
      answers: "",
      coderA: "",
      coderB: "",
    },
  ];
  expect(parseSample(sampleCsv(rows))).toEqual(rows);
});

test("agreement leaves out blank, unknown and stray rows, and counts them", () => {
  const store = run(20);
  const filled: SampleRow[] = [];
  for (let i = 0; i < 20; i++) {
    const code = i % 2 === 0 ? "offense" : "neither";
    filled.push({
      eventId: `w1-e${i}`,
      arm: "none",
      text: "",
      answers: "",
      coderA: code,
      coderB: code,
    });
    store.codes.push({
      worldId: "w1",
      eventId: `w1-e${i}`,
      codebook: "norms@1",
      model: "m",
      code,
      why: "",
      unclear: false,
    });
  }
  filled.push({
    eventId: "w2-e0",
    arm: "few",
    text: "",
    answers: "",
    coderA: "",
    coderB: "offense",
  });
  filled.push({
    eventId: "w2-e1",
    arm: "few",
    text: "",
    answers: "",
    coderA: "rude",
    coderB: "offense",
  });
  filled.push({
    eventId: "nowhere",
    arm: "few",
    text: "",
    answers: "",
    coderA: "offense",
    coderB: "offense",
  });
  const made = agreement({ store, codebook: CODEBOOK, filled });
  expect(made.items).toBe(20);
  expect(made.left).toEqual({ blank: 1, unknown: 1, notInRun: 1 });
  expect(made).toMatchObject({ aB: 1, modelA: 1, modelB: 1, modelConsensus: 1 });
  expect(made.confusion.offense?.offense).toBe(10);
  expect(made.warning).toBe(
    "Only 20 items were coded by both people. Kappa means little below 30.",
  );
});

test("a sample saved by Excel, with a byte-order mark and spaces in the header, reads", () => {
  const text = "\uFEFFeventId, arm ,text,answers,coderA,coderB\r\ne1,none,Hi,,offense,offense\r\n";
  expect(parseSample(text)).toEqual([
    { eventId: "e1", arm: "none", text: "Hi", answers: "", coderA: "offense", coderB: "offense" },
  ]);
});
