import { rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { copyOfExample, EXAMPLE, edit, STEERING, STEERING_PLAN } from "../testing.ts";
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
  expect(frozen.menu).toBeNull();
  expect(Object.keys(frozen.mandate?.clauses ?? {})).toEqual([
    "may-take-part",
    "no-reports",
    "rate",
  ]);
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

test("the steering example loads, with its menu and no mandate file", async () => {
  const frozen = await loadPlan(STEERING_PLAN);
  expect(frozen.mandate).toBeNull();
  expect(frozen.menu?.clauses.map((clause) => clause.id)).toContain("no-insults");
  expect(frozen.plan.arms.fixed?.steering).toBe("nobody");
  expect(frozen.plan.arms.community?.steering).toBe("community");
  expect(frozen.plan.steering?.recall).toEqual({
    fromDay: 2,
    oneIn: 3,
    min: 4,
    openHours: 24,
    activeHours: 24,
  });
});

test("a changed menu gives another version", async () => {
  const dir = await copyOfExample(STEERING);
  const first = await loadPlan(join(dir, "plan.yaml"));
  await edit(join(dir, "menu.yaml"), (text) => text.replace("Twice an hour", "Two times an hour"));
  expect((await loadPlan(join(dir, "plan.yaml"))).version).not.toBe(first.version);
  await rm(dir, { recursive: true });
});

test("a plan's steering has to fit its menu", async () => {
  const cases: [string, (text: string) => string, RegExp][] = [
    [
      "plan.yaml",
      (text) => text.replace("menu: menu.yaml", "menu: menu.yaml, mandate: menu.yaml"),
      /residents: .*a mandate or a menu, not both/,
    ],
    [
      "plan.yaml",
      (text) => text.replace("limits: [where, rate, tag, tone]", "limits: [where, colour]"),
      /steering\.ballot\.limits: the menu has no clause called colour/,
    ],
    [
      "plan.yaml",
      (text) => text.replace("limits: [where, rate, tag, tone]", "limits: [where, no-insults]"),
      /steering\.ballot\.limits: no-insults is a floor clause/,
    ],
    [
      "plan.yaml",
      (text) => text.replace(/^steering:[\s\S]*?(?=^measures)/m, ""),
      /steering: .*community.*needs a steering block/,
    ],
    [
      "menu.yaml",
      (text) => text.replace("default: anywhere", "default: nowhere"),
      /menu \(menu\.yaml\): where: the default, nowhere/,
    ],
    [
      "menu.yaml",
      (text) => text.replace('action == Action::"write", resource);', "action == ;"),
      /menu \(menu\.yaml\): where, choice replies: /,
    ],
  ];
  for (const [file, change, expected] of cases) {
    const dir = await copyOfExample(STEERING);
    await edit(join(dir, file), change);
    const problems = await problemsOf(join(dir, "plan.yaml"));
    expect(problems.join("\n")).toMatch(expected);
    await rm(dir, { recursive: true });
  }
});

test("a plan with a mandate file can't have steering", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("many: { residents: 6 }", "many: { residents: 6, steering: community }"),
  );
  expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(/steering.*menu/);
  await rm(dir, { recursive: true });
});

test("a plan from before steering keeps the version it had", async () => {
  expect((await loadPlan(join(EXAMPLE, "plan.yaml"))).version).toBe("4053f5fba8a7");
  expect((await loadPlan(join(EXAMPLE, "truman/plan.yaml"))).version).toBe("27eb83eecba6");
});

test("steering that can't happen in the world's time is refused", async () => {
  const cases: [(text: string) => string, RegExp][] = [
    [
      (text) => text.replace("atHour: 1,", "atHour: 60,"),
      /steering\.ballot: .*closes at hour 84.*72/,
    ],
    [(text) => text.replace("fromDay: 2", "fromDay: 4"), /steering\.recall\.fromDay: .*3 days/],
    [
      (text) => text.replace("limits: [where, rate, tag, tone]", "limits: [where, rate, rate]"),
      /steering\.ballot\.limits: rate is there twice/,
    ],
    [(text) => text.replace("min: 4", "min: 7"), /steering\.recall\.min: .*6 people/],
  ];
  for (const [change, expected] of cases) {
    const dir = await copyOfExample(STEERING);
    await edit(join(dir, "plan.yaml"), change);
    expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(expected);
    await rm(dir, { recursive: true });
  }
});
