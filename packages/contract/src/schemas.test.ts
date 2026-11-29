import { expect, test } from "vitest";
import { ActRequest, CommonClass, NewWorld, RecordEvent, Seat, World } from "./index.ts";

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

test("a time can carry an offset, as OpenAPI's date-time allows", () => {
  const w = NewWorld.safeParse({
    studyVersion: "commons@1",
    arm: "none",
    size: 12,
    opensAt: "2027-01-01T00:00:00+00:00",
    arrivalsCloseAt: "2027-01-01T07:00:00-05:00",
    closesAt: "2027-01-04T00:00:00.000Z",
  });
  expect(w.success).toBe(true);
});

const event = {
  id: "e1",
  cursor: "1",
  worldId: "w1",
  at: "2027-01-01T00:00:00Z",
  actor: { pseudonym: "p_1", kind: "participant" },
  action: "post",
  class: "write",
  payload: {},
  wiped: false,
};

test("an event that says more about a person than a pseudonym is refused", () => {
  expect(RecordEvent.safeParse(event).success).toBe(true);
  const leaky = { ...event, actor: { ...event.actor, email: "someone@example.org" } };
  expect(RecordEvent.safeParse(leaky).success).toBe(false);
  expect(RecordEvent.safeParse({ ...event, prolificId: "abc" }).success).toBe(false);
});

test("a seat or a world with fields the contract doesn't have is refused", () => {
  const seat = {
    id: "s1",
    worldId: "w1",
    pseudonym: "r_1",
    paused: false,
    username: "helper",
    profile: {},
    kind: "resident",
  };
  expect(Seat.safeParse(seat).success).toBe(true);
  expect(Seat.safeParse({ ...seat, ownerEmail: "someone@example.org" }).success).toBe(false);
  const world = {
    id: "w1",
    studyVersion: "commons@1",
    arm: "none",
    values: {},
    size: 2,
    opensAt: "2027-01-01T00:00:00Z",
    arrivalsCloseAt: "2027-01-01T12:00:00Z",
    closesAt: "2027-01-04T00:00:00Z",
    simulated: false,
    state: "open",
    people: 0,
    seats: 0,
    now: "2027-01-01T00:00:00Z",
  };
  expect(World.safeParse(world).success).toBe(true);
  expect(World.safeParse({ ...world, participants: ["a@example.org"] }).success).toBe(false);
});
