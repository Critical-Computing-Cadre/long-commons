import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { copyOfExample, NORMS } from "../testing.ts";
import { checkFolder, cleanFiles, UploadProblem } from "./uploads.ts";

const file = (path: string, text = "x: 1\n") => ({ path, text });

test("cleanFiles takes off a top folder every path shares", () => {
  expect(
    cleanFiles([file("norms-tipping/plan.yaml"), file("norms-tipping/rules.yaml")]).map(
      (each) => each.path,
    ),
  ).toEqual(["plan.yaml", "rules.yaml"]);
  expect(cleanFiles([file("a/plan.yaml"), file("b/rules.yaml")]).map((each) => each.path)).toEqual([
    "a/plan.yaml",
    "b/rules.yaml",
  ]);
});

test("cleanFiles refuses a path that leaves the folder", () => {
  for (const path of ["../x.yaml", "/x.yaml", "a//b.yaml", "a/./b.yaml", "a\\b.yaml", ""]) {
    expect(() => cleanFiles([file(path)]), path).toThrow(UploadProblem);
  }
});

test("cleanFiles refuses the same path twice", () => {
  expect(() => cleanFiles([file("a.yaml"), file("a.yaml")])).toThrow(UploadProblem);
});

test("cleanFiles refuses too many or too big", () => {
  const many = Array.from({ length: 201 }, (_, at) => file(`f${at}.yaml`));
  expect(() => cleanFiles(many)).toThrow(/at most 200 files/);
  expect(() => cleanFiles([file("big.yaml", "x".repeat(1_000_001))])).toThrow(/at most 1 MB/);
  const heavy = Array.from({ length: 6 }, (_, at) => file(`f${at}.yaml`, "x".repeat(900_000)));
  expect(() => cleanFiles(heavy)).toThrow(/at most 5 MB/);
});

test("checkFolder finds the plan and the sweep in the norms example", async () => {
  const dir = await copyOfExample(NORMS);
  const checked = await checkFolder(dir);
  expect(checked.map((each) => [each.path, each.kind])).toEqual([
    ["pilot.yaml", "plan"],
    ["plan.yaml", "plan"],
    ["sweep.yaml", "sweep"],
  ]);
  const plan = checked.find((each) => each.path === "plan.yaml");
  expect(plan).toMatchObject({ problems: [], platform: "fake", worlds: 12 });
  expect(plan?.version).toMatch(/^[0-9a-f]{12}$/);
  expect(plan?.rows.length).toBe(12);
  expect(checked.find((each) => each.path === "pilot.yaml")?.platform).toBe("truman3");
  // 2 folding values × 4 Samaritan shares × 2 starts, each with 4 copies of one arm.
  expect(checked.find((each) => each.path === "sweep.yaml")?.worlds).toBe(64);
});

test("checkFolder shows a plan's problems relative to its folder", async () => {
  const dir = await copyOfExample(NORMS);
  const plan = join(dir, "plan.yaml");
  await writeFile(
    plan,
    (await readFile(plan, "utf8")).replace(/rules: [^,}\n]+/, "rules: missing.yaml"),
  );
  const checked = await checkFolder(dir);
  const problems = checked.find((each) => each.path === "plan.yaml")?.problems ?? [];
  expect(problems.join("\n")).toContain("missing.yaml");
  expect(problems.join("\n")).not.toContain(dir);
  expect(await readdir(dir)).toContain("plan.yaml");
});

test("checkFolder refuses a sweep of too many points without building them", async () => {
  const dir = await copyOfExample(NORMS);
  const values = (n: number) => `[${Array.from({ length: n }, (_, at) => at + 1).join(", ")}]`;
  await writeFile(
    join(dir, "huge.yaml"),
    `plan: plan.yaml\ngrid:\n${[
      "seed",
      "worlds.size",
      "worlds.days",
      "batches",
      "worlds.arrivalsCloseHours",
      "copies.simulated",
    ]
      .map((path) => `  "plan.${path}": ${values(10)}`)
      .join("\n")}\n`,
  );
  const started = performance.now();
  const checked = await checkFolder(dir);
  expect(performance.now() - started).toBeLessThan(5_000);
  expect(checked.find((each) => each.path === "huge.yaml")?.problems).toEqual([
    "This sweep has 1000000 points. An upload's sweep may have at most 1,000.",
  ]);
});

test("checkFolder refuses a plan of too many worlds without building its table", async () => {
  const dir = await copyOfExample(NORMS);
  const plan = join(dir, "plan.yaml");
  await writeFile(
    plan,
    (await readFile(plan, "utf8")).replace(
      "copies: { simulated: 4 }",
      "copies: { simulated: 10000000 }",
    ),
  );
  const started = performance.now();
  const checked = await checkFolder(dir);
  expect(performance.now() - started).toBeLessThan(5_000);
  expect(checked.find((each) => each.path === "plan.yaml")?.problems).toEqual([
    "This plan has 30000000 worlds. An upload's plan may have at most 10,000.",
  ]);
});
