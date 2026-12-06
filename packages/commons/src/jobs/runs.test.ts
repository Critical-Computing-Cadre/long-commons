import { expect, test } from "vitest";
import { loadPlan } from "../plan/load.ts";
import { EXAMPLE_PLAN, NORMS_PLAN } from "../testing.ts";
import { maxRuns, runArgv, TOO_MANY_TAKES, tooManyTakes } from "./runs.ts";

const job = (more: { ask?: "stop" | "end" | null; nextFlags?: string[] } = {}) => ({
  path: "lines/plan.yaml",
  run: "pilot-1",
  ask: more.ask ?? null,
  nextFlags: more.nextFlags ?? [],
});
const URL = "https://truman.example.org";

test("a first take launches the plan with model minds at the grant's address", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  expect(runArgv(job(), frozen, "/tmp/up", { first: true, platformUrl: URL })).toEqual([
    "launch",
    "/tmp/up/lines/plan.yaml",
    "--out",
    "pilot-1",
    "--yes",
    "--platform-url",
    URL,
    "--minds",
    "model",
  ]);
});

test("an objector plan is launched without --minds: the script plays its residents", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  expect(runArgv(job(), frozen, "/tmp/up", { first: true, platformUrl: URL })).toEqual([
    "launch",
    "/tmp/up/lines/plan.yaml",
    "--out",
    "pilot-1",
    "--yes",
    "--platform-url",
    URL,
  ]);
});

test("a later take resumes the run with the person's answer", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  expect(runArgv(job(), frozen, "/tmp/up", { first: false, platformUrl: URL })).toEqual([
    "resume",
    "pilot-1",
  ]);
  expect(
    runArgv(job({ nextFlags: ["--made-nothing"] }), frozen, "/tmp/up", {
      first: false,
      platformUrl: URL,
    }),
  ).toEqual(["resume", "pilot-1", "--made-nothing"]);
});

test("a run asked to end is ended", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  for (const first of [true, false]) {
    expect(runArgv(job({ ask: "end" }), frozen, "/tmp/up", { first, platformUrl: URL })).toEqual([
      "end",
      "pilot-1",
      "--yes",
    ]);
  }
});

const now = new Date("2027-01-04T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

test("two takes are never too many", () => {
  expect(tooManyTakes([ago(10), ago(5)], null, now)).toBe(false);
});

test("three takes within an hour, with no save after the first, are too many", () => {
  expect(tooManyTakes([ago(50), ago(20), ago(0)], null, now)).toBe(true);
  expect(tooManyTakes([ago(50), ago(20), ago(0)], ago(55), now)).toBe(true);
  expect(tooManyTakes([ago(500), ago(50), ago(20), ago(0)], ago(55), now)).toBe(true);
});

test("three takes over more than an hour are not too many", () => {
  expect(tooManyTakes([ago(61), ago(20), ago(0)], null, now)).toBe(false);
});

test("a save after the first of three takes is progress", () => {
  expect(tooManyTakes([ago(50), ago(20), ago(0)], ago(30), now)).toBe(false);
});

test("the three takes' copy", () => {
  expect(TOO_MANY_TAKES).toBe(
    "This run was started 3 times in an hour without saving, so it waits for you. Carry on when the cause is fixed.",
  );
});

test("the most runs a runs worker holds: COMMONS_MAX_RUNS, else 20", () => {
  expect(maxRuns({})).toBe(20);
  expect(maxRuns({ COMMONS_MAX_RUNS: "" })).toBe(20);
  expect(maxRuns({ COMMONS_MAX_RUNS: "5" })).toBe(5);
  for (const bad of ["0", "-1", "2.5", "many"])
    expect(maxRuns({ COMMONS_MAX_RUNS: bad })).toBeNull();
});
