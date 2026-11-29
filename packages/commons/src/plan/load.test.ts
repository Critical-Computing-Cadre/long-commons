import { rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { copyOfExample, EXAMPLE, edit } from "../testing.ts";
import { loadPlan, PlanProblems } from "./load.ts";

async function problemsOf(path: string): Promise<string[]> {
  try {
    await loadPlan(path);
  } catch (error) {
    if (error instanceof PlanProblems) return error.problems;
    throw error;
  }
  return [];
}

test("the example plan loads", async () => {
  const frozen = await loadPlan(join(EXAMPLE, "plan.yaml"));
  expect(frozen.plan.line).toBe("agent-share");
  expect(Object.keys(frozen.plan.arms)).toEqual(["none", "few", "many"]);
  expect(frozen.version).toMatch(/^[0-9a-f]{12}$/);
  expect(frozen.residents.name).toBe("helper");
  expect(frozen.standIns.personas).toHaveLength(6);
  expect(Object.keys(frozen.mandate.clauses)).toEqual(["may-take-part", "no-reports", "rate"]);
});

test("the same files give the same version, and a changed mandate gives another", async () => {
  const dir = await copyOfExample();
  const first = await loadPlan(join(dir, "plan.yaml"));
  expect((await loadPlan(join(dir, "plan.yaml"))).version).toBe(first.version);
  expect((await loadPlan(join(EXAMPLE, "plan.yaml"))).version).toBe(first.version);
  await edit(join(dir, "mandates/default.yaml"), (text) => text.replace(">= 2", ">= 3"));
  expect((await loadPlan(join(dir, "plan.yaml"))).version).not.toBe(first.version);
  await rm(dir, { recursive: true });
});

test("every problem is reported at once", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace('"2027-01-04T00:00:00Z"', '"next Monday"')
      .replace(/arms:[\s\S]*?copies:/, "arms: {}\ncopies:"),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems.length).toBeGreaterThanOrEqual(2);
  expect(problems.some((p) => p.includes("start"))).toBe(true);
  expect(problems.some((p) => p.includes("arms"))).toBe(true);
  await rm(dir, { recursive: true });
});

test("a file the plan points to that isn't there is a problem that names the path", async () => {
  const dir = await copyOfExample();
  await rm(join(dir, "residents/helper.yaml"));
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("residents/helper.yaml");
  await rm(dir, { recursive: true });
});

test("an unknown field is a problem", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) => `${text}\nsurprise: true\n`);
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems.some((p) => p.includes("surprise"))).toBe(true);
  await rm(dir, { recursive: true });
});

test("a plan file that isn't there says so", async () => {
  expect(await problemsOf("/nowhere/plan.yaml")).toEqual([
    expect.stringContaining("/nowhere/plan.yaml"),
  ]);
});

test("an openai-compatible model with nowhere to call is a problem", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "residents/helper.yaml"), (text) =>
    text.replace("provider: anthropic", "provider: openai-compatible"),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toEqual([expect.stringContaining("baseUrl")]);
  await rm(dir, { recursive: true });
});
