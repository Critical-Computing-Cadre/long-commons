import { join } from "node:path";
import { expect, test } from "vitest";
import { loadPlan } from "../plan/load.ts";
import { NORMS } from "../testing.ts";
import { controlProblem, pricesMissing } from "./checks.ts";
import { newState } from "./runner.ts";

const PILOT = join(NORMS, "pilot.yaml");

async function pilot() {
  const frozen = await loadPlan(PILOT);
  const state = newState(frozen, "human", new Date("2027-05-01T00:00:00Z"));
  return { frozen, state };
}

test("controlProblem refuses an unknown world or resident, a budget the run can't count, and a finished run", async () => {
  const { frozen, state } = await pilot();
  const pause = { what: "pause" as const, level: "resident" as const, target: "few-h1/objector-1" };
  expect(controlProblem(frozen, state, pause)).toBeNull();
  expect(controlProblem(frozen, state, { ...pause, level: "world", target: "nope-h1" })).toBe(
    "This run has no world nope-h1.",
  );
  expect(controlProblem(frozen, state, { ...pause, target: "few-h1/objector-9" })).toBe(
    "few-h1 has no resident objector-9.",
  );
  expect(
    controlProblem(frozen, state, {
      what: "budget",
      level: "resident",
      target: "few-h1/objector-1",
      dollars: 5,
    }),
  ).toBe("A budget is for a world or the line, not a resident.");
  expect(
    controlProblem(frozen, state, { what: "budget", level: "line", target: "", dollars: -1 }),
  ).toBe("A budget is a number of dollars, such as 30.");
  expect(
    controlProblem(frozen, state, { what: "budget", level: "line", target: "", dollars: 50 }),
  ).toBeNull();
  frozen.plan.prices = {};
  expect(
    controlProblem(frozen, state, { what: "budget", level: "line", target: "", dollars: 50 }),
  ).toMatch(/has no price in the plan, so a budget couldn't count its calls/);
  state.finished = true;
  expect(controlProblem(frozen, state, pause)).toBe(
    "This run has finished, so its switches can't change.",
  );
});

test("pricesMissing names the models a run would call with no price", async () => {
  const { frozen } = await pilot();
  expect(pricesMissing(frozen, {})).toEqual([]);
  expect(pricesMissing(frozen, { "content-check": "openai-compatible:judge-9" })).toEqual([
    "judge-9",
  ]);
});

test("a target is refused unless it names exactly a world, a resident, or the line", async () => {
  const { frozen, state } = await pilot();
  expect(
    controlProblem(frozen, state, { what: "pause", level: "world", target: "few-h1/objector-1" }),
  ).toBe("A world is named by its key alone, such as few-h1.");
  expect(
    controlProblem(frozen, state, {
      what: "pause",
      level: "resident",
      target: "few-h1/objector-1/x",
    }),
  ).toBe("A resident is named <world key>/<username>, such as few-h1/objector-1.");
  expect(controlProblem(frozen, state, { what: "pause", level: "line", target: "few-h1" })).toBe(
    "The line is named by no target.",
  );
});
