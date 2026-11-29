import { expect, test } from "vitest";
import { ActRequest, CommonClass, NewWorld, RecordEvent } from "./index.ts";

test("a world can't close before it opens", () => {
  const r = NewWorld.safeParse({
    studyVersion: "commons@1",
    arm: "none",
    size: 12,
    opensAt: "2027-01-02T00:00:00Z",
    arrivalsCloseAt: "2027-01-02T12:00:00Z",
    closesAt: "2027-01-01T00:00:00Z",
  });
  expect(r.success).toBe(false);
});

test("defaults: no values, not simulated", () => {
  const w = NewWorld.parse({
    studyVersion: "commons@1",
    arm: "none",
    size: 12,
    opensAt: "2027-01-01T00:00:00Z",
    arrivalsCloseAt: "2027-01-01T12:00:00Z",
    closesAt: "2027-01-04T00:00:00Z",
  });
  expect(w.values).toEqual({});
  expect(w.simulated).toBe(false);
});

test("there are twelve classes, and look is one", () => {
  expect(CommonClass.options).toHaveLength(12);
  expect(CommonClass.options).toContain("look");
});

test("an event has no room for an email", () => {
  expect(Object.keys(RecordEvent.shape.actor.shape)).toEqual(["pseudonym", "kind"]);
});

test("a client id shorter than 8 is refused", () => {
  expect(ActRequest.safeParse({ action: "post", input: {}, clientId: "abc" }).success).toBe(false);
});
