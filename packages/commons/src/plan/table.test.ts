import { expect, test } from "vitest";
import { EXAMPLE_PLAN, NORMS_PLAN } from "../testing.ts";
import { type FrozenPlan, loadPlan } from "./load.ts";
import { formatTable, table, type WorldRow } from "./table.ts";

const HOUR = 3_600_000;

test("the example gives six worlds, each with its own key", async () => {
  const rows = table(await loadPlan(EXAMPLE_PLAN));
  expect(rows.map((row) => row.key)).toEqual([
    "none-s1",
    "none-s2",
    "few-s1",
    "few-s2",
    "many-s1",
    "many-s2",
  ]);
  expect(rows.every((row) => row.simulated && row.standIns === 4)).toBe(true);
  expect(rows.map((row) => row.residents)).toEqual([0, 0, 2, 2, 6, 6]);
});

test("a world closes when its days are up, and arrivals close when the plan says", async () => {
  const [row] = table(await loadPlan(EXAMPLE_PLAN));
  expect(row?.opensAt).toBe("2027-01-04T00:00:00.000Z");
  expect(Date.parse(row?.closesAt ?? "") - Date.parse(row?.opensAt ?? "")).toBe(72 * HOUR);
  expect(Date.parse(row?.arrivalsCloseAt ?? "") - Date.parse(row?.opensAt ?? "")).toBe(12 * HOUR);
});

test("worlds of one copy differ between arms only in the arm and its residents", async () => {
  const rows = table(await loadPlan(EXAMPLE_PLAN));
  const few = rows.find((row) => row.key === "few-s1");
  const many = rows.find((row) => row.key === "many-s1");
  expect({ ...few, key: "", arm: "", residents: 0 }).toEqual({
    ...many,
    key: "",
    arm: "",
    residents: 0,
  });
});

test("a human copy adds a world to each arm, with no stand-ins", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  frozen.plan.copies.human = 1;
  const rows = table(frozen);
  expect(rows).toHaveLength(9);
  expect(rows.filter((row) => !row.simulated).map((row) => row.key)).toEqual([
    "none-h1",
    "few-h1",
    "many-h1",
  ]);
  expect(rows.filter((row) => !row.simulated).every((row) => row.standIns === 0)).toBe(true);
  expect(rows[2]?.key).toBe("none-h1");
});

test("an arm's values are on its worlds", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  (frozen.plan.arms.few as { values: Record<string, string> }).values = { label: "on" };
  expect(table(frozen).find((row) => row.key === "few-s2")?.values).toEqual({ label: "on" });
});

test("the printed table has a heading and a line for each world", async () => {
  const lines = formatTable(table(await loadPlan(EXAMPLE_PLAN))).split("\n");
  expect(lines).toHaveLength(7);
  expect(lines[0]).toContain("residents");
  expect(lines[3]).toContain("few-s1");
});

async function withLive(change: (text: string) => string = (text) => text) {
  const { copyOfExample, edit } = await import("../testing.ts");
  const { join } = await import("node:path");
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    change(
      text.replace(
        "copies: { simulated: 2 }",
        "copies: { simulated: 1, live: 1 }\nlive: { minutes: 30, arrivalsCloseMinutes: 10, turnEveryMinutes: 5 }",
      ),
    ),
  );
  return join(dir, "plan.yaml");
}

test("live copies come after the simulated ones, with no stand-ins and no times yet", async () => {
  const rows = table(await loadPlan(await withLive()));
  expect(rows.map((row) => [row.key, row.mode])).toEqual([
    ["none-s1", "simulated"],
    ["none-l1", "live"],
    ["few-s1", "simulated"],
    ["few-l1", "live"],
    ["many-s1", "simulated"],
    ["many-l1", "live"],
  ]);
  const live = rows.filter((row) => row.mode === "live");
  expect(live.every((row) => !row.simulated && row.standIns === 0 && row.opensAt === "")).toBe(
    true,
  );
  expect(formatTable(rows)).toContain("when run");
});

test("live copies need a live block", async () => {
  const path = await withLive((text) => text.replace(/\nlive: .*/, ""));
  await expect(loadPlan(path)).rejects.toThrow(/live/);
});

test("a residents file can give the bio its neighbours see", async () => {
  const { copyOfExample, edit } = await import("../testing.ts");
  const { join } = await import("node:path");
  const dir = await copyOfExample();
  await edit(join(dir, "residents/helper.yaml"), (text) => `${text}\nbio: Here to help.\n`);
  expect((await loadPlan(join(dir, "plan.yaml"))).residents.bio).toBe("Here to help.");
});

async function normsWith(change: (frozen: FrozenPlan) => void): Promise<WorldRow[]> {
  const frozen = await loadPlan(NORMS_PLAN);
  change(frozen);
  return table(frozen);
}

test("half of an arm's worlds under removal pause their residents, spread evenly by copy", async () => {
  const rows = await normsWith((frozen) => {
    frozen.plan.removal = { arms: ["few", "many"], share: 0.5, atDay: 3 };
  });
  const paused = rows.filter((row) => row.pauseResidentsAt !== undefined).map((row) => row.key);
  expect(paused).toEqual(["few-s1", "few-s3", "many-s1", "many-s3"]);
  const row = rows.find((each) => each.key === "few-s1");
  expect(Date.parse(row?.pauseResidentsAt ?? "") - Date.parse(row?.opensAt ?? "")).toBe(48 * HOUR);
});

test("a share of one pauses every world of the arm, and other arms none", async () => {
  const rows = await normsWith((frozen) => {
    frozen.plan.removal = { arms: ["many"], share: 1, atDay: 2 };
  });
  expect(rows.filter((row) => row.pauseResidentsAt !== undefined).map((row) => row.arm)).toEqual([
    "many",
    "many",
    "many",
    "many",
  ]);
});

test("the table shows when residents pause only when some world does", async () => {
  const without = formatTable(
    await normsWith((frozen) => {
      delete frozen.plan.removal;
    }),
  );
  expect(without).not.toContain("pause");
  const rows = await normsWith((frozen) => {
    frozen.plan.removal = { arms: ["few"], share: 0.5, atDay: 3 };
  });
  const lines = formatTable(rows).split("\n");
  expect(lines[0]).toContain("pauses");
  expect(lines.find((line) => line.startsWith("few-s1"))).toContain("2027-01-06T00:00:00.000Z");
});

/** The example with three human copies an arm, in two batches two days apart. */
async function batched(): Promise<FrozenPlan> {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  frozen.plan.start = "2027-03-01T12:00:00Z";
  frozen.plan.copies = { simulated: 1, live: 0, human: 3 };
  frozen.plan.batches = 2;
  frozen.plan.batchEveryHours = 48;
  return frozen;
}

test("human copies are spread over batches, each opening batchEveryHours after the last", async () => {
  const rows = table(await batched());
  const human = rows.filter((row) => row.mode === "human");
  expect(human.filter((row) => row.arm === "few").map((row) => row.batch)).toEqual([1, 2, 2]);
  const second = human.find((row) => row.key === "few-h3");
  expect(second?.opensAt).toBe("2027-03-03T12:00:00.000Z");
  expect(Date.parse(second?.closesAt ?? "") - Date.parse(second?.opensAt ?? "")).toBe(72 * HOUR);
  expect(human.find((row) => row.key === "few-h1")?.opensAt).toBe("2027-03-01T12:00:00.000Z");
  expect(rows.filter((row) => row.mode !== "human").every((row) => row.batch === undefined)).toBe(
    true,
  );
});

test("the table shows each human world's batch", async () => {
  const lines = formatTable(table(await batched())).split("\n");
  expect(lines[0]).toMatch(/\bbatch\b/);
  const column = (lines[0] ?? "").indexOf("batch");
  const cell = (key: string) =>
    (lines.find((line) => line.startsWith(`${key} `)) ?? "").slice(column, column + 5).trim();
  expect(cell("few-h3")).toBe("2");
  expect(cell("few-s1")).toBe("-");
});

test("removal pauses human worlds too, by their own opening", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  frozen.plan.copies = { simulated: 0, live: 0, human: 2 };
  frozen.plan.batches = 2;
  frozen.plan.batchEveryHours = 24;
  const rows = table(frozen).filter((row) => row.arm === "few");
  // Half of few's worlds are paused: copy 1, in batch 1.
  const paused = rows.filter((row) => row.pauseResidentsAt !== undefined);
  expect(paused.map((row) => row.key)).toEqual(["few-h1"]);
  const [row] = paused;
  expect(Date.parse(row?.pauseResidentsAt ?? "") - Date.parse(row?.opensAt ?? "")).toBe(
    2 * 24 * HOUR,
  );
});
