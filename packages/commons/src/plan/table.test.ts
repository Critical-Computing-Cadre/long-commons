import { expect, test } from "vitest";
import { EXAMPLE_PLAN } from "../testing.ts";
import { loadPlan } from "./load.ts";
import { formatTable, table } from "./table.ts";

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
