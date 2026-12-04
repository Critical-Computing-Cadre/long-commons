import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type FrozenPlan, loadPlan, PlanProblems, withChanges } from "../plan/load.ts";
import { copyOfExample, edit, fakeClient, NORMS, NORMS_PLAN } from "../testing.ts";
import { loadSweep, points, runSweep, SweepFile } from "./sweep.ts";

/** For a test that runs worlds: seconds on a laptop, and more on a busy CI machine. */
const LINE = 30_000;

test("withChanges sets values at dotted paths, and versions the result", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  const changed = withChanges(frozen, { "rules.mix.samaritan": 0.2, "plan.arms.few.residents": 2 });
  expect(changed.rules?.mix.samaritan).toBe(0.2);
  expect(changed.plan.arms.few?.residents).toBe(2);
  expect(changed.version).not.toBe(frozen.version);
  expect(frozen.rules?.mix.samaritan).toBe(0);
  expect(withChanges(frozen, {}).version).toBe(frozen.version);
});

test("withChanges leaves out a key set to null", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  const changed = withChanges(frozen, {
    "plan.removal": null,
    "plan.measures": ["participation", "norms"],
  });
  expect(changed.plan.removal).toBeUndefined();
  expect("removal" in changed.plan).toBe(false);
});

test("withChanges refuses a path that names a file, whose contents it wouldn't read", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  for (const path of [
    "plan.norms",
    "plan.norms.rules",
    "plan.residents.from",
    "plan.residents.mandate",
    "plan.residents.menu",
    "plan.standIns.from",
    "plan.violations",
  ]) {
    expect(() => withChanges(frozen, { [path]: null })).toThrow(PlanProblems);
    try {
      withChanges(frozen, { [path]: "other.yaml" });
    } catch (error) {
      expect((error as PlanProblems).problems).toEqual([
        `${path}: a sweep can't change which files a plan reads. Change what's in them instead, such as rules.mix.samaritan.`,
      ]);
    }
  }
});

test("withChanges reports a path that isn't there and a value that doesn't fit", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  const problems = (changes: Record<string, unknown>) => {
    try {
      withChanges(frozen, changes);
    } catch (error) {
      if (error instanceof PlanProblems) return error.problems;
      throw error;
    }
    return [];
  };
  expect(problems({ "rules.mixx.troll": 0.1 })).toEqual([
    "rules.mixx.troll: there's nothing at rules.mixx.",
  ]);
  expect(problems({ "rules.mix.samritan": 0.1 }).join("\n")).toContain("samritan");
  expect(problems({ "plan.arms.none.residents": -1 }).join("\n")).toContain("arms.none.residents");
  expect(problems({ "rules.mix.troll": 0.9, "rules.mix.samaritan": 0.2 }).join("\n")).toContain(
    "mix",
  );
  expect(problems({ "nothing.at.all": 1 })).toEqual([
    "nothing.at.all: a path starts with plan, residents, mandate, menu, standIns, violations, rules or lines.",
  ]);
});

const sweep = (grid: Record<string, unknown[]>) => SweepFile.parse({ plan: "plan.yaml", grid });

test("every combination is a point, the last path changing fastest", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  const made = points(
    sweep({ "rules.start.belief": [0.1, 0.9], "rules.mix.samaritan": [0, 0.1, 0.2] }),
    frozen,
  );
  expect(made.map((point) => point.changes)).toEqual([
    { "rules.start.belief": 0.1, "rules.mix.samaritan": 0 },
    { "rules.start.belief": 0.1, "rules.mix.samaritan": 0.1 },
    { "rules.start.belief": 0.1, "rules.mix.samaritan": 0.2 },
    { "rules.start.belief": 0.9, "rules.mix.samaritan": 0 },
    { "rules.start.belief": 0.9, "rules.mix.samaritan": 0.1 },
    { "rules.start.belief": 0.9, "rules.mix.samaritan": 0.2 },
  ]);
  expect(made.map((point) => point.index)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(new Set(made.map((point) => point.frozen.version)).size).toBe(6);
  const same = points(sweep({ "rules.start.belief": [0.2] }), frozen);
  expect(same[0]?.frozen.version).toBe(frozen.version);
});

test("bad points are all reported, naming the point and the path, before anything runs", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  let problems: string[] = [];
  try {
    points(sweep({ "rules.mix.samritan": [0.1], "plan.arms.none.residents": [0, -1] }), frozen);
  } catch (error) {
    if (error instanceof PlanProblems) problems = error.problems;
  }
  expect(
    problems.filter((p) => p.startsWith("point 1 ") && p.includes("rules.mix.samritan")).length,
  ).toBeGreaterThan(0);
  expect(problems.some((p) => p.startsWith("point 2 ") && p.includes("arms.none.residents"))).toBe(
    true,
  );
});

/** A two-day norms plan with one copy, and a sweep of two points beside it. */
async function smallSweep(): Promise<{ dir: string; frozen: FrozenPlan }> {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("days: 5", "days: 2")
      .replace("copies: { simulated: 4 }", "copies: { simulated: 1 }")
      .replace("atDay: 3", "atDay: 2"),
  );
  await writeFile(
    join(dir, "small-sweep.yaml"),
    'plan: plan.yaml\ngrid:\n  "rules.mix.samaritan": [0, 0.2]\n',
  );
  return { dir, frozen: await loadPlan(join(dir, "plan.yaml")) };
}

test(
  "a sweep writes its points, every world-day, and one steady row a world",
  async () => {
    const { dir } = await smallSweep();
    const out = await mkdtemp(join(tmpdir(), "sweep-"));
    const loaded = await loadSweep(join(dir, "small-sweep.yaml"));
    await runSweep({ ...loaded, connect: () => fakeClient().client, out });
    const read = async (file: string) =>
      (await readFile(join(out, file), "utf8")).trim().split("\n");
    expect(await read("points.jsonl")).toHaveLength(2);
    const norms = await read("norms.csv");
    expect(norms[0]?.startsWith("point,rules.mix.samaritan,")).toBe(true);
    expect(norms).toHaveLength(1 + 2 * 3 * 2);
    const steady = await read("steady.csv");
    expect(steady[0]).toContain("settled");
    expect(steady).toHaveLength(1 + 2 * 3);
    await rm(out, { recursive: true });
    await rm(dir, { recursive: true });
  },
  LINE,
);

test(
  "a sweep run twice gives the same tables, byte for byte",
  async () => {
    const { dir } = await smallSweep();
    const loaded = await loadSweep(join(dir, "small-sweep.yaml"));
    const outs = [await mkdtemp(join(tmpdir(), "sweep-")), await mkdtemp(join(tmpdir(), "sweep-"))];
    for (const out of outs) await runSweep({ ...loaded, connect: () => fakeClient().client, out });
    for (const file of ["points.jsonl", "norms.csv", "steady.csv"]) {
      const [a, b] = await Promise.all(outs.map((out) => readFile(join(out, file), "utf8")));
      expect(a).toBe(b);
    }
    for (const out of outs) await rm(out, { recursive: true });
    await rm(dir, { recursive: true });
  },
  LINE,
);

test("the example sweep has sixteen points, every one valid", async () => {
  const { sweep, frozen } = await loadSweep(join(NORMS, "sweep.yaml"));
  const made = points(sweep, frozen);
  expect(made).toHaveLength(16);
  for (const point of made) {
    expect(point.frozen.plan.removal).toBeUndefined();
    // One arm: with no residents, every arm's worlds would be the same worlds again.
    expect(Object.keys(point.frozen.plan.arms)).toEqual(["none"]);
  }
});

test(
  "a grid value that is an object is written as JSON in the tables",
  async () => {
    const { dir } = await smallSweep();
    await writeFile(
      join(dir, "one-arm.yaml"),
      'plan: plan.yaml\ngrid:\n  "plan.arms": [{ none: { residents: 0 } }]\n  "plan.removal": [null]\n  "plan.measures": [[participation, norms]]\n',
    );
    const out = await mkdtemp(join(tmpdir(), "sweep-"));
    await runSweep({
      ...(await loadSweep(join(dir, "one-arm.yaml"))),
      connect: () => fakeClient().client,
      out,
    });
    const steady = (await readFile(join(out, "steady.csv"), "utf8")).trim().split("\n");
    expect(steady).toHaveLength(2);
    expect(steady[1]).toContain('"{""none"":{""residents"":0');
    expect(steady[1]).not.toContain("[object Object]");
    await rm(out, { recursive: true });
    await rm(dir, { recursive: true });
  },
  LINE,
);

test("withChanges keeps a plan's content policy, and refuses a path to its file", async () => {
  const { WHO_STEERS } = await import("../testing.ts");
  const frozen = await loadPlan(join(WHO_STEERS, "amendments.yaml"));
  expect(frozen.contentPolicy).toBeDefined();
  expect(withChanges(frozen, { "plan.seed": 2 }).contentPolicy).toEqual(frozen.contentPolicy);
  expect(() => withChanges(frozen, { "plan.residents.contentCheck": null })).toThrow(PlanProblems);
});

test("a grid path through __proto__, prototype or constructor is a problem, and changes nothing else", async () => {
  const frozen = await loadPlan(join(NORMS, "plan.yaml"));
  for (const path of [
    "plan.__proto__.polluted",
    "plan.constructor.prototype.polluted",
    "rules.__proto__",
  ]) {
    expect(() => withChanges(frozen, { [path]: "yes" }), path).toThrow(PlanProblems);
  }
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test("a grid value is the point's own: a later path doesn't change the value another point shows", async () => {
  const frozen = await loadPlan(join(NORMS, "plan.yaml"));
  const sweep = {
    plan: "plan.yaml",
    grid: {
      "plan.arms": [{ none: { residents: 0 } }],
      "plan.arms.none.values": [{}, { foldBelow: "-1" }],
      "plan.removal": [null],
      "plan.measures": [["participation", "norms"]],
    },
  };
  const all = points(sweep, frozen);
  expect(all.map((point) => point.changes["plan.arms"])).toEqual([
    { none: { residents: 0 } },
    { none: { residents: 0 } },
  ]);
  expect(all[0]?.frozen.plan.arms.none?.values).toEqual({});
  expect(all[1]?.frozen.plan.arms.none?.values).toEqual({ foldBelow: "-1" });
});
