import { rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { loadPlan, PlanProblems } from "../plan/load.ts";
import { copyOfExample, EXAMPLE_PLAN, edit } from "../testing.ts";
import { cedarEngine, type PolicyRequest } from "./policy.ts";

const engine = cedarEngine();
const clauses = (await loadPlan(EXAMPLE_PLAN)).mandate?.clauses ?? {};

function request(over: Partial<PolicyRequest> = {}): PolicyRequest {
  return {
    seatId: "seat_1",
    kind: "resident",
    worldId: "w1",
    class: "write",
    action: "post",
    actsLastHour: 0,
    text: "",
    ...over,
  };
}

test("the example mandate has no problems", () => {
  expect(engine.check(clauses)).toEqual([]);
});

test("a write is allowed", () => {
  expect(engine.decide(clauses, request())).toEqual({ allowed: true, clauses: [] });
});

test("a look is allowed", () => {
  expect(engine.decide(clauses, request({ class: "look", action: "read_feed" })).allowed).toBe(
    true,
  );
});

test("a report is refused by no-reports", () => {
  expect(engine.decide(clauses, request({ class: "report", action: "report" }))).toEqual({
    allowed: false,
    clauses: ["no-reports"],
  });
});

test("a third act in an hour is refused by rate", () => {
  expect(engine.decide(clauses, request({ actsLastHour: 1 })).allowed).toBe(true);
  expect(engine.decide(clauses, request({ actsLastHour: 2 }))).toEqual({
    allowed: false,
    clauses: ["rate"],
  });
});

test("a class no clause permits is refused as not-permitted", () => {
  expect(engine.decide(clauses, request({ class: "vote", action: "poll" }))).toEqual({
    allowed: false,
    clauses: ["not-permitted"],
  });
});

test("a mandate with no clauses permits nothing", () => {
  expect(engine.decide({}, request())).toEqual({ allowed: false, clauses: ["not-permitted"] });
});

test("a clause can read the kind of seat and the platform's name for the action", () => {
  const own = {
    all: "permit(principal, action, resource);",
    "no-posts":
      'forbid(principal, action, resource) when { context.actionName == "post" && context.kind == "resident" };',
  };
  expect(engine.decide(own, request()).clauses).toEqual(["no-posts"]);
  expect(engine.decide(own, request({ action: "reply", class: "reply" })).allowed).toBe(true);
});

test("a clause that isn't Cedar is a problem that names it", () => {
  const problems = engine.check({ ...clauses, broken: "permit(" });
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatch(/^broken: /);
});

test("a permit that fails when it runs permits nothing", () => {
  const own = { all: "permit(principal, action, resource) when { context.missing > 1 };" };
  expect(engine.decide(own, request())).toEqual({ allowed: false, clauses: ["all"] });
});

test("loadPlan reports a broken clause", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "mandates/default.yaml"), (text) =>
    text.replace('forbid(principal, action == Action::"report", resource);', "forbid(principal"),
  );
  const error = await loadPlan(join(dir, "plan.yaml")).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PlanProblems);
  expect((error as PlanProblems).problems).toEqual([expect.stringContaining("no-reports")]);
  await rm(dir, { recursive: true });
});

test("a clause that fails when it runs refuses, and names itself", () => {
  // A typo in a forbid: Cedar skips a policy that errors, which would let everything through.
  const typo = {
    all: "permit(principal, action, resource);",
    rate: "forbid(principal, action, resource) when { context.actsLastHr >= 2 };",
  };
  expect(engine.decide(typo, request({ actsLastHour: 50 }))).toEqual({
    allowed: false,
    clauses: ["rate"],
  });
});

test("check finds a clause that parses but fails when it runs", () => {
  const problems = engine.check({
    all: "permit(principal, action, resource);",
    rate: "forbid(principal, action, resource) when { context.actsLastHr >= 2 };",
  });
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatch(/^rate: /);
});

test("the example's rate clause leaves looking alone", () => {
  const look = request({ class: "look", action: "read_feed", actsLastHour: 5 });
  expect(engine.decide(clauses, look)).toEqual({ allowed: true, clauses: [] });
});
