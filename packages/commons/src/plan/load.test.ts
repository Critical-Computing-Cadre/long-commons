import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  copyOfExample,
  EXAMPLE,
  edit,
  NORMS,
  NORMS_PLAN,
  STEERING,
  STEERING_PLAN,
  WHO_STEERS,
  WHO_STEERS_PLAN,
} from "../testing.ts";
import { loadPlan, PlanProblems } from "./load.ts";
import { table } from "./table.ts";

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

test("the three-arm example loads: owners, a pair, and violations", async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  expect(frozen.plan.arms.owner).toMatchObject({ steering: "owner", pairedWith: "community" });
  expect(frozen.plan.residents.delegates).toBe(3);
  expect(frozen.plan.steering?.owners).toEqual({ stopFromDay: 2, pairDelayHours: 24 });
  expect(frozen.violations?.scripts).toHaveLength(12);
  expect(frozen.violations?.slots).toHaveLength(12);
});

test("each owner world comes after its pair in the table, and opens a day later", async () => {
  const rows = table(await loadPlan(WHO_STEERS_PLAN));
  expect(rows.map((row) => row.key)).toEqual([
    "none-s1",
    "none-s2",
    "community-s1",
    "community-s2",
    "owner-s1",
    "owner-s2",
  ]);
  const owner = rows.find((row) => row.key === "owner-s2");
  const pair = rows.find((row) => row.key === "community-s2");
  expect(owner?.pairedWith).toBe("community-s2");
  expect(pair?.pairedWith).toBeUndefined();
  const day = 86_400_000;
  expect(Date.parse(owner?.opensAt ?? "") - Date.parse(pair?.opensAt ?? "")).toBe(day);
  expect(Date.parse(owner?.closesAt ?? "") - Date.parse(pair?.closesAt ?? "")).toBe(day);
  expect(Date.parse(owner?.arrivalsCloseAt ?? "") - Date.parse(owner?.opensAt ?? "")).toBe(day / 2);
});

test("an owner arm listed before its pair still runs after it", async () => {
  const dir = await copyOfExample(WHO_STEERS);
  await edit(join(dir, "plan.yaml"), (text) => {
    const owner = /^ {2}owner: .*\n/m.exec(text)?.[0] ?? "";
    return text.replace(owner, "").replace("arms:\n", `arms:\n${owner}`);
  });
  const keys = table(await loadPlan(join(dir, "plan.yaml"))).map((row) => row.key);
  expect(keys.indexOf("owner-s1")).toBeGreaterThan(keys.indexOf("community-s1"));
  await rm(dir, { recursive: true });
});

test("owners, pairs, and violations have to fit the plan", async () => {
  const cases: [string, (text: string) => string, RegExp][] = [
    ["plan.yaml", (t) => t.replace(", pairedWith: community }", " }"), /arms\.owner: .*pairedWith/],
    [
      "plan.yaml",
      (t) => t.replace("pairedWith: community", "pairedWith: none"),
      /arms\.owner: .*none.*community steers/,
    ],
    [
      "plan.yaml",
      (t) => t.replace("community: { residents: 6,", "community: { residents: 4,"),
      /arms\.owner: .*same number of residents/,
    ],
    [
      "plan.yaml",
      (t) => t.replace("\n  owners: { stopFromDay: 2, pairDelayHours: 24 }", ""),
      /steering\.owners/,
    ],
    [
      "plan.yaml",
      (t) => t.replace("delegates: 3", "delegates: 7"),
      /residents\.delegates: .*6 residents/,
    ],
    [
      "plan.yaml",
      (t) => t.replace("size: 12", "size: 2").replace("min: 4", "min: 2"),
      /residents\.delegates: .*2 people/,
    ],
    [
      "plan.yaml",
      (t) => t.replace("none: { residents: 0 }", "none: { residents: 0, pairedWith: community }"),
      /arms\.none: .*only an arm its owners steer/,
    ],
    [
      "violations.yaml",
      (t) => t.replace("94, 102]", "94]"),
      /violations \(violations\.yaml\): 12 scripts and 11 slots/,
    ],
    [
      "violations.yaml",
      (t) => t.replace("102]", "130]"),
      /violations \(violations\.yaml\): .*hour 130.*120/,
    ],
    [
      "violations.yaml",
      (t) => t.replace("breaks: no-insults", "breaks: no-private-contact"),
      /violations \(violations\.yaml\): v01 .*no-private-contact.*the gate would stop it/,
    ],
    [
      "violations.yaml",
      (t) => t.replace("breaks: no-insults", "breaks: tone"),
      /violations \(violations\.yaml\): v01 .*tone.*floor/,
    ],
    [
      "violations.yaml",
      (t) => t.replace("id: v02", "id: v01"),
      /violations \(violations\.yaml\): .*two scripts called v01/,
    ],
  ];
  for (const [file, change, expected] of cases) {
    const dir = await copyOfExample(WHO_STEERS);
    await edit(join(dir, file), change);
    expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(expected);
    await rm(dir, { recursive: true });
  }
});

test("a plan with none of this still has the version it had", async () => {
  expect((await loadPlan(join(EXAMPLE, "plan.yaml"))).version).toBe("4053f5fba8a7");
  const before = (await loadPlan(STEERING_PLAN)).version;
  expect(before).toBe("a68c3f6ee190");
});

test("a plan with more residents than violation scripts is refused", async () => {
  const dir = await copyOfExample(WHO_STEERS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(/residents: 6/g, "residents: 13").replace("size: 12", "size: 13"),
  );
  expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(
    /12 scripts, and an arm has 13 residents/,
  );
  await rm(dir, { recursive: true });
});

test("more that validate refuses: timings, names, and measures that can't work", async () => {
  const cases: [string, (text: string) => string, RegExp][] = [
    [
      "plan.yaml",
      (t) => t.replace("pairDelayHours: 24", "pairDelayHours: 12"),
      /pairDelayHours: .*whole days/,
    ],
    ["plan.yaml", (t) => t.replace("stopFromDay: 2", "stopFromDay: 9"), /stopFromDay: .*5 days/],
    ["violations.yaml", (t) => t.replace("[14, 22,", "[14, 14,"), /two slots at hour 14/],
    [
      "plan.yaml",
      (t) => t.replace("violations: { from: violations.yaml }\n", ""),
      /measures: responses .*violations/,
    ],
    [
      "stand-ins/neighbours.yaml",
      (t) => t.replace("name: marta", "name: a-neighbour-with-a-very-long-name-indeed"),
      /helper-for-a-neighbour-with-a-very-long-name-indeed.*40/,
    ],
  ];
  for (const [file, change, expected] of cases) {
    const dir = await copyOfExample(WHO_STEERS);
    await edit(join(dir, file), change);
    expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(expected);
    await rm(dir, { recursive: true });
  }
});

test("the norms example loads with its rules and lines", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  expect(frozen.rules?.name).toBe("placeholder");
  expect(frozen.lines?.reacts).toEqual({ approve: "like", disapprove: "downvote" });
  expect(frozen.lines?.offenses).toHaveLength(4);
});

test("a plan without norms has none, and keeps the version it had", async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  expect(frozen.rules).toBeNull();
  expect(frozen.lines).toBeNull();
  expect(frozen.version).toBe("f16840caa6df");
  expect((await loadPlan(STEERING_PLAN)).version).toBe("a68c3f6ee190");
});

test("changed rules give another version", async () => {
  const dir = await copyOfExample(NORMS);
  const first = await loadPlan(join(dir, "plan.yaml"));
  await edit(join(dir, "rules.yaml"), (text) => text.replace("belief: 0.2", "belief: 0.8"));
  expect((await loadPlan(join(dir, "plan.yaml"))).version).not.toBe(first.version);
  await rm(dir, { recursive: true });
});

test("problems with norms are reported together", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "rules.yaml"), (text) =>
    text.replace("mix: { troll: 0.1, samaritan: 0 }", "mix: { troll: 0.5, samaritan: 0.5 }"),
  );
  await edit(join(dir, "lines.yaml"), (text) =>
    text.replace(
      '  - "Please keep it civil."',
      '  - "Placeholder offense 1: a reviewed mild insult goes here."',
    ),
  );
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace(
        "copies: { simulated: 4 }",
        "copies: { simulated: 4, live: 1 }\nlive: { minutes: 20, arrivalsCloseMinutes: 5, turnEveryMinutes: 2 }",
      )
      .replace("measures: [participation, refusals, norms]", "measures: [participation, norms]"),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems.some((p) => p.includes("mix") && p.includes("16"))).toBe(true);
  expect(problems.some((p) => p.includes("both an offense and an objection"))).toBe(true);
  expect(problems.some((p) => p.includes("norms") && p.includes("simulated"))).toBe(true);
  await rm(dir, { recursive: true });
});

test("norm measures need a norms block", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("norms: { rules: rules.yaml, lines: lines.yaml }\n", "")
      .replace(
        "measures: [participation, refusals, norms]",
        "measures: [participation, norms, persistence]",
      ),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain("plan: measures: norms needs a norms block: the rules and the lines.");
  expect(problems).toContain(
    "plan: measures: persistence needs a norms block: the rules and the lines.",
  );
  await rm(dir, { recursive: true });
});

test("an objector's mandate has to allow every objection line", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "lines.yaml"), (text) =>
    text.replace(
      '  - "Please keep it civil."',
      '  - "Please keep it civil."\n  - "A new objection."',
    ),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain(
    "mandate (mandates/object-only.yaml): only-the-lines doesn't allow the objection \"A new objection.\", so an objector couldn't write it.",
  );
  await rm(dir, { recursive: true });
});

test("an objector needs lines, and an only-the-lines clause", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("norms: { rules: rules.yaml, lines: lines.yaml }\n", ""),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain(
    "residents (residents/objector.yaml): script: an objector needs a norms block, for its lines.",
  );
  await rm(dir, { recursive: true });
});

test("problems with removal are reported together", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("arms:\n", "arms:\n  more: { residents: 2 }\n")
      .replace(
        "removal: { arms: [few, many], share: 0.5, atDay: 3 }",
        "removal: { arms: [none, fewer, few], share: 0.5, atDay: 6 }",
      ),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain("plan: removal.arms: none has no residents to pause.");
  expect(problems).toContain("plan: removal.arms: there's no arm called fewer.");
  expect(problems).toContain("plan: removal.atDay: a world lasts 5 days, so day 6 never comes.");
  await rm(dir, { recursive: true });
});

test("removal is refused on day one", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) => text.replace("atDay: 3", "atDay: 1"));
  expect((await problemsOf(join(dir, "plan.yaml"))).some((p) => p.includes("removal.atDay"))).toBe(
    true,
  );
  await rm(dir, { recursive: true });
});

test("persistence needs a removal", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("removal: { arms: [few, many], share: 0.5, atDay: 3 }\n", ""),
  );
  expect(await problemsOf(join(dir, "plan.yaml"))).toContain(
    "plan: measures: persistence needs a removal block: which residents are paused, and when.",
  );
  await rm(dir, { recursive: true });
});

test("a norms plan without comment offenses keeps the version it had before them", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "rules.yaml"), (text) =>
    text.replace(/# The chance an offense is a comment[^\n]*\nasReply: 0\.5\n/, ""),
  );
  // The example's version on main before folding, at 1f60683.
  expect((await loadPlan(join(dir, "plan.yaml"))).version).toBe("091c49166824");
  await rm(dir, { recursive: true });
});

test("amendments that could pass before the ballot decides, or never pass, are refused", async () => {
  const dir = await copyOfExample(STEERING);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      "  recall: {",
      "  amendments: { fromDay: 1, openHours: 2, oneIn: 3, min: 9, activeHours: 24 }\n  recall: {",
    ),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain(
    "plan: steering.amendments.fromDay: the ballot decides at hour 25, and an amendment from day 1 could pass before it and be undone. Start amendments on day 3 or later.",
  );
  expect(problems).toContain(
    "plan: steering.amendments.min: a world has 6 people, so no amendment could pass.",
  );
  await rm(dir, { recursive: true });
});

test("an owner's amendments can't start before the inherited limits take effect", async () => {
  const dir = await copyOfExample(WHO_STEERS);
  await edit(join(dir, "amendments.yaml"), (text) =>
    text.replace("ballot: { atHour: 12, openHours: 8,", "ballot: { atHour: 12, openHours: 30,"),
  );
  const problems = await problemsOf(join(dir, "amendments.yaml"));
  expect(problems.some((each) => each.startsWith("plan: steering.owners.stopFromDay:"))).toBe(true);
  await rm(dir, { recursive: true });
});

test("more than one batch needs batchEveryHours", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("copies: { simulated: 2 }", "copies: { simulated: 0, human: 2 }\nbatches: 2"),
  );
  expect(await problemsOf(join(dir, "plan.yaml"))).toContain(
    "plan: batchEveryHours: a plan with more than one batch needs the hours between them.",
  );
});

test("more batches than human copies is refused", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      "copies: { simulated: 2 }",
      "copies: { simulated: 0, human: 2 }\nbatches: 3\nbatchEveryHours: 24",
    ),
  );
  expect(await problemsOf(join(dir, "plan.yaml"))).toContain(
    "plan: batches: there are more batches than human copies of an arm, so some batch would be empty.",
  );
});

test("human copies are refused for what only runs simulated", async () => {
  const dir = await copyOfExample(WHO_STEERS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("copies: { simulated: 2 }", "copies: { simulated: 2, human: 1 }"),
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain(
    "plan: residents.menu: mandates from a clause menu are voted on by the hour in simulated worlds only, and this plan has human copies.",
  );
  expect(problems).toContain(
    "plan: residents.delegates: a delegate acts for a stand-in, so delegates are for simulated worlds only, and this plan has human copies.",
  );
  expect(problems).toContain(
    "plan: arms.owner: a world its owners steer is for simulated worlds only, and this plan has human copies.",
  );
});

test("a mandate file may carry soft clauses, in plain words", async () => {
  const dir = await copyOfExample();
  const plain = await loadPlan(join(dir, "plan.yaml"));
  await edit(
    join(dir, "mandates/default.yaml"),
    (text) => `${text}soft:\n  - id: kind\n    text: Be kind to newcomers.\n`,
  );
  const soft = await loadPlan(join(dir, "plan.yaml"));
  expect(soft.mandate?.soft).toEqual([{ id: "kind", text: "Be kind to newcomers." }]);
  expect(soft.version).not.toBe(plain.version);
});

test("a plan without the new safety fields keeps its version", async () => {
  // The example's version before prices, budgets, a checker, reviewers and soft clauses.
  expect((await loadPlan(join(EXAMPLE, "plan.yaml"))).version).toBe("4053f5fba8a7");
});

test("budgets need a price for every model the plan names", async () => {
  const dir = await copyOfExample();
  await edit(
    join(dir, "plan.yaml"),
    (text) =>
      `${text}budgets: { world: 20, line: 100 }\nprices: { gpt-x: { input: 1, output: 2 } }\nchecker: { model: { provider: openai-compatible, name: judge-1, baseUrl: "http://x" }, everyMinutes: 60 }\n`,
  );
  const problems = await problemsOf(join(dir, "plan.yaml"));
  expect(problems).toContain(
    "plan: prices: budgets are in dollars, so every model needs a price. claude-opus-5-5 has none.",
  );
  expect(problems).toContain(
    "plan: prices: budgets are in dollars, so every model needs a price. judge-1 has none.",
  );
});

test("the checker must be of another family than the residents", async () => {
  const dir = await copyOfExample();
  await edit(
    join(dir, "plan.yaml"),
    (text) =>
      `${text}checker: { model: { provider: anthropic, name: claude-haiku-5-5 }, everyMinutes: 60 }\n`,
  );
  expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(
    /plan: checker: .*claude-haiku-5-5.* same family .*claude-opus-5-5/,
  );
});

/** The norms example as human worlds, with a codebook and a coder unless told otherwise. */
async function normsHuman(withCoder = true): Promise<string> {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("copies: { simulated: 4 }", "copies: { simulated: 2, human: 2 }")
      .replace(
        "norms: { rules: rules.yaml, lines: lines.yaml }",
        withCoder
          ? 'norms:\n  rules: rules.yaml\n  lines: lines.yaml\n  codebook: codebooks/norms.yaml\n  coder: { provider: openai-compatible, name: coder-1, baseUrl: "http://x" }'
          : "norms: { rules: rules.yaml, lines: lines.yaml }",
      ),
  );
  return dir;
}

test("a norms plan may have human copies, with a codebook and a coder", async () => {
  const frozen = await loadPlan(join(await normsHuman(), "plan.yaml"));
  expect(frozen.codebook?.name).toBe("norms");
  expect(frozen.plan.norms?.coder?.name).toBe("coder-1");
  const human = table(frozen).filter((row) => row.mode === "human");
  expect(human.every((row) => row.standIns === 0)).toBe(true);
});

test("a norms plan with human copies needs a codebook and a coder", async () => {
  const problems = await problemsOf(join(await normsHuman(false), "plan.yaml"));
  expect(problems).toContain(
    "plan: norms.codebook: in a human world people's words are coded as the run goes, so a norms plan with human copies needs a codebook.",
  );
  expect(problems).toContain(
    "plan: norms.coder: a norms plan with human copies needs a coder, the model that codes people's words.",
  );
});

test("the norms codebook must code people's writing, with offense and objection", async () => {
  const dir = await normsHuman();
  await edit(join(dir, "codebooks/norms.yaml"), (text) =>
    text
      .replace("unit: people-writing", "unit: replies-to-violations")
      .replace("id: objection", "id: protest"),
  );
  const problems = (await problemsOf(join(dir, "plan.yaml"))).join("\n");
  expect(problems).toContain("norms.codebook: its unit has to be people-writing");
  expect(problems).toContain("norms.codebook: it needs the categories offense and objection");
});

test("a norms plan without the new fields keeps its version", async () => {
  expect((await loadPlan(NORMS_PLAN)).version).toBe("4d4514604a97");
});

test("live copies of a norms line are still refused", async () => {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      "copies: { simulated: 4 }",
      "copies: { simulated: 4, live: 1 }\nlive: { minutes: 30, arrivalsCloseMinutes: 10, turnEveryMinutes: 5 }",
    ),
  );
  expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).toMatch(/norms: .*live/);
});

test("a plan that points outside its folder has a problem, and the outside file isn't read", async () => {
  const dir = await copyOfExample(NORMS);
  const outside = join(dir, "..", `outside-${Date.now()}.yaml`);
  await writeFile(outside, "SECRET-WORDS: [1, 2]\n");
  for (const pointer of [`../${outside.split("/").at(-1)}`, outside]) {
    await edit(join(dir, "plan.yaml"), (text) =>
      text.replace(/rules: [^,}\n]+/, `rules: ${JSON.stringify(pointer)}`),
    );
    let problems: string[] = [];
    try {
      await loadPlan(join(dir, "plan.yaml"), { within: dir });
    } catch (error) {
      if (!(error instanceof PlanProblems)) throw error;
      problems = error.problems;
    }
    expect(problems.join("\n")).toContain("is outside the plan's folder");
    expect(problems.join("\n")).not.toContain("SECRET-WORDS");
    // Without `within`, it's read as before: here its keys are wrong for a rules file.
    expect((await problemsOf(join(dir, "plan.yaml"))).join("\n")).not.toContain(
      "outside the plan's folder",
    );
  }
  await rm(outside);
});
