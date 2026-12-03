import { expect, test } from "vitest";
import { EXAMPLE_PLAN } from "../testing.ts";
import { loadPlan } from "./load.ts";
import { warnings } from "./warnings.ts";

test("residents facing people are warned about with no checker, no budget, or no reviewers", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  expect(warnings(frozen).join("\n")).not.toMatch(/checker|budget|review/);
  frozen.plan.copies.human = 1;
  const found = warnings(frozen).join("\n");
  expect(found).toContain("no checker");
  expect(found).toContain("no budget");
  expect(found).toContain("nobody named to review");
  frozen.plan.checker = {
    model: { provider: "openai-compatible", name: "judge-1", baseUrl: "http://x" },
    everyMinutes: 60,
  };
  frozen.plan.budgets = { world: 10 };
  frozen.plan.reviewers = ["Dominic"];
  expect(warnings(frozen).join("\n")).not.toMatch(/no checker|no budget|nobody named/);
});
