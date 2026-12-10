import { expect, test } from "vitest";
import { type BusyRow, busyReport } from "./busy.ts";

const row = (over: Partial<BusyRow>): BusyRow => ({
  lab: "ada",
  id: "11111111-1111-1111-1111-111111111111",
  kind: "launch",
  state: "running",
  run: "who-1",
  ...over,
});

test("with nothing going, the code is 0", () => {
  expect(busyReport([])).toEqual({ code: 0, lines: ["Nothing is going."] });
});

test("a launched run waiting or running gives code 10", () => {
  for (const state of ["waiting", "running"] as const) {
    expect(busyReport([row({ state })])).toEqual({
      code: 10,
      lines: [`Launched run who-1 (ada) is ${state}.`],
    });
  }
});

test("only simulations or sweeps going gives code 11, a line each", () => {
  const report = busyReport([
    row({ kind: "simulate", state: "waiting", run: "x-1" }),
    row({ kind: "sweep", id: "22222222-2222-2222-2222-222222222222", run: null }),
  ]);
  expect(report.code).toBe(11);
  expect(report.lines).toEqual([
    "A simulate (ada, 11111111-1111-1111-1111-111111111111) is waiting. It's taken again after a wake or a deploy.",
    "A sweep (ada, 22222222-2222-2222-2222-222222222222) is running. It's taken again after a wake or a deploy.",
  ]);
});

test("a stopped launched run alone gives code 0, and 11 with other jobs going", () => {
  const stopped = row({ state: "stopped" });
  const line = "Launched run who-1 (ada) is stopped, waiting for a person.";
  expect(busyReport([stopped])).toEqual({ code: 0, lines: [line] });
  const report = busyReport([stopped, row({ kind: "sweep", run: null })]);
  expect(report.code).toBe(11);
  expect(report.lines).toContain(line);
});

test("a launched run going and a simulation together give code 10, and list both", () => {
  const report = busyReport([row({ kind: "simulate" }), row({ kind: "launch" })]);
  expect(report.code).toBe(10);
  expect(report.lines).toHaveLength(2);
});
