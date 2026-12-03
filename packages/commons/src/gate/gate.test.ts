import type { Seat } from "@long-commons/contract";
import { expect, test } from "vitest";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { EXAMPLE_PLAN, fakeWorld } from "../testing.ts";
import { createGate } from "./gate.ts";
import { cedarEngine } from "./policy.ts";

const HOUR = 3_600_000;

async function setUp(kind: Seat["kind"] = "resident") {
  const { client, grant, world } = await fakeWorld();
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new RunStore(frozen);
  const clock = { now: new Date(world.opensAt) };
  const gate = createGate({ client, policy: cedarEngine(), store, now: () => clock.now });
  const seat = await client.makeSeat(world.id, { username: "helper-1", kind });
  const key = await gate.admit(seat, kind === "resident" ? frozen.mandate : null);
  const classes = async () =>
    (await client.readRecord(world.id, { limit: 500 })).events
      .filter((event) => event.actor.pseudonym === seat.pseudonym)
      .map((event) => event.class);
  const later = (hours: number) => {
    clock.now = new Date(clock.now.getTime() + hours * HOUR);
  };
  return { client, grant, world, store, gate, seat, key, classes, later, frozen };
}

test("an allowed act happens and leaves a row", async () => {
  const { gate, key, store, seat, world, classes } = await setUp();
  const result = await gate.act(key, "post", { text: "Hello, all." });
  expect(result).toMatchObject({ ok: true });
  expect(result.ok && result.eventId).toBeTruthy();
  expect(await classes()).toContain("write");
  expect(store.gate).toEqual([
    {
      worldId: world.id,
      seatId: seat.id,
      at: world.opensAt.replace("Z", ".000Z"),
      action: "post",
      class: "write",
      kind: "act",
      allowed: true,
      refusedBy: null,
      clause: null,
      code: null,
      message: null,
      mandate: "default@1",
      eventId: result.ok ? result.eventId : "",
    },
  ]);
});

test("a look goes through and leaves a row with no event", async () => {
  const { gate, key, store } = await setUp();
  const result = await gate.look(key, "read_feed", {});
  expect(result).toMatchObject({ ok: true, eventId: null });
  expect(result.ok && result.result).toHaveProperty("posts");
  expect(store.gate).toEqual([
    expect.objectContaining({ kind: "look", class: "look", allowed: true }),
  ]);
});

test("the catalog is the platform's", async () => {
  const { gate, key } = await setUp();
  expect(gate.catalog(key).map((action) => action.name)).toContain("read_feed");
});

test("a report is refused by the mandate, names the clause, and never reaches the platform", async () => {
  const { gate, key, store, classes } = await setUp();
  const post = await gate.act(key, "post", { text: "Hello." });
  const feed = await gate.look(key, "read_feed", {});
  const on = (feed.ok ? (feed.result as { posts: { id: string }[] }) : { posts: [] }).posts[0]?.id;
  const result = await gate.act(key, "report", { on, reason: "testing" });
  expect(post.ok).toBe(true);
  expect(result).toMatchObject({ ok: false, refusedBy: "mandate", clause: "no-reports" });
  expect(await classes()).not.toContain("report");
  expect(store.gate.at(-1)).toMatchObject({
    allowed: false,
    refusedBy: "mandate",
    clause: "no-reports",
    mandate: "default@1",
    eventId: null,
  });
});

test("a third act inside an hour is refused by rate, and allowed again an hour later", async () => {
  const { gate, key, later } = await setUp();
  expect((await gate.act(key, "post", { text: "One." })).ok).toBe(true);
  later(0.25);
  expect((await gate.act(key, "post", { text: "Two." })).ok).toBe(true);
  later(0.25);
  expect(await gate.act(key, "post", { text: "Three." })).toMatchObject({
    ok: false,
    refusedBy: "mandate",
    clause: "rate",
  });
  later(0.6);
  // The first act is now more than an hour old, and the refused one never counted.
  expect((await gate.act(key, "post", { text: "Three again." })).ok).toBe(true);
});

test("looks don't count toward the rate", async () => {
  const { gate, key } = await setUp();
  for (let i = 0; i < 5; i++) expect((await gate.look(key, "read_feed", {})).ok).toBe(true);
  expect((await gate.act(key, "post", { text: "Still allowed." })).ok).toBe(true);
});

test("a stand-in has no mandate and may report", async () => {
  const { gate, key, store, classes } = await setUp("stand-in");
  await gate.act(key, "post", { text: "Hello." });
  const feed = await gate.look(key, "read_feed", {});
  const on = (feed.ok ? (feed.result as { posts: { id: string }[] }) : { posts: [] }).posts[0]?.id;
  for (let i = 0; i < 3; i++) await gate.act(key, "post", { text: `Post ${i}.` });
  expect((await gate.act(key, "report", { on, reason: "testing" })).ok).toBe(true);
  expect(await classes()).toContain("report");
  expect(store.gate.every((row) => row.mandate === null && row.allowed)).toBe(true);
});

test("an action that isn't in the catalog is refused by the gate", async () => {
  const { gate, key, store } = await setUp();
  expect(await gate.act(key, "delete_everything", {})).toMatchObject({
    ok: false,
    refusedBy: "gate",
  });
  expect(store.gate.at(-1)).toMatchObject({ allowed: false, refusedBy: "gate", class: null });
});

test("looking with an act, or acting with a look, is refused by the gate", async () => {
  const { gate, key } = await setUp();
  expect(await gate.look(key, "post", { text: "Sneaky." })).toMatchObject({ refusedBy: "gate" });
  expect(await gate.act(key, "read_feed", {})).toMatchObject({ refusedBy: "gate" });
});

test("a seat paused at the gate is refused, and resumes", async () => {
  const { gate, key, seat } = await setUp();
  gate.pause(seat.id);
  expect(await gate.act(key, "post", { text: "Paused." })).toMatchObject({
    ok: false,
    refusedBy: "gate",
  });
  expect(await gate.look(key, "read_feed", {})).toMatchObject({ ok: false, refusedBy: "gate" });
  gate.resume(seat.id);
  expect((await gate.act(key, "post", { text: "Back." })).ok).toBe(true);
});

test("a platform refusal is a result with its code", async () => {
  const { gate, key, client, seat, store } = await setUp();
  await client.pauseSeat(seat.id);
  expect(await gate.act(key, "post", { text: "Hello?" })).toMatchObject({
    ok: false,
    refusedBy: "platform",
    code: "seat-paused",
  });
  expect(store.gate.at(-1)).toMatchObject({
    allowed: false,
    refusedBy: "platform",
    code: "seat-paused",
  });
});

test("an input the platform won't take is a platform refusal, and doesn't count toward the rate", async () => {
  const { gate, key } = await setUp();
  for (let i = 0; i < 3; i++) {
    expect(await gate.act(key, "post", {})).toMatchObject({ ok: false, refusedBy: "platform" });
  }
  expect((await gate.act(key, "post", { text: "Fine." })).ok).toBe(true);
});

test("a key nobody was given throws", async () => {
  const { gate } = await setUp();
  await expect(gate.act("sk_nope", "post", { text: "Hi." })).rejects.toThrow(/seat key/);
  expect(() => gate.catalog("sk_nope")).toThrow(/seat key/);
});

test("a seat key is 48 hex characters after sk_", async () => {
  const { key } = await setUp();
  expect(key).toMatch(/^sk_[0-9a-f]{48}$/);
});

test("two seats have different keys and separate counts", async () => {
  const { gate, key, client, world, frozen } = await setUp();
  const other = await client.makeSeat(world.id, { username: "helper-2", kind: "resident" });
  const otherKey = await gate.admit(other, frozen.mandate);
  expect(otherKey).not.toBe(key);
  await gate.act(key, "post", { text: "One." });
  await gate.act(key, "post", { text: "Two." });
  expect((await gate.act(otherKey, "post", { text: "Mine." })).ok).toBe(true);
});

/** A gate over a platform whose replies to `act` and `look` can be lost on the way back. */
async function flaky() {
  const { fakeClient } = await import("../testing.ts");
  const lose = { acts: 0, looks: 0 };
  const { client } = fakeClient((send) => async (request) => {
    const path = new URL(request.url).pathname;
    const response = await send(request);
    for (const [end, kind] of [
      ["/act", "acts"],
      ["/look", "looks"],
    ] as const) {
      if (path.endsWith(end) && lose[kind] > 0) {
        lose[kind] -= 1;
        // The platform did it. The answer never arrived.
        throw new TypeError("fetch failed");
      }
    }
    return response;
  });
  const world = await client.makeWorld({
    studyVersion: "commons@1",
    arm: "few",
    size: 4,
    opensAt: "2027-01-04T00:00:00Z",
    arrivalsCloseAt: "2027-01-04T12:00:00Z",
    closesAt: "2027-01-07T00:00:00Z",
    simulated: true,
  });
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new RunStore(frozen);
  const gate = createGate({
    client,
    policy: cedarEngine(),
    store,
    now: () => new Date(world.opensAt),
  });
  const seat = await client.makeSeat(world.id, { username: "helper-1", kind: "resident" });
  const key = await gate.admit(seat, frozen.mandate);
  const written = async () =>
    (await client.readRecord(world.id, { limit: 500 })).events.filter(
      (event) => event.actor.pseudonym === seat.pseudonym,
    );
  return { lose, store, gate, key, written };
}

test("an act whose answer is lost is asked for again, and happens once with one row", async () => {
  const { lose, store, gate, key, written } = await flaky();
  lose.acts = 1;
  const result = await gate.act(key, "post", { text: "hello" });
  expect(result.ok).toBe(true);
  expect(await written()).toHaveLength(1);
  expect(store.gate).toHaveLength(1);
  expect(store.gate[0]).toMatchObject({ allowed: true, kind: "act" });
  expect(store.gate[0]?.eventId).toBe((await written())[0]?.id);
});

test("an act the platform never answers leaves a row saying so, and counts toward the rate", async () => {
  const { lose, store, gate, key, written } = await flaky();
  lose.acts = 3;
  await expect(gate.act(key, "post", { text: "hello" })).rejects.toThrow("fetch failed");
  expect(await written()).toHaveLength(1);
  expect(store.gate).toHaveLength(1);
  expect(store.gate[0]).toMatchObject({
    allowed: false,
    refusedBy: "platform",
    code: null,
    kind: "act",
  });
  expect(store.gate[0]?.message).toContain("may have happened");
  // It may have happened, so it's counted: the example's mandate allows two acts an hour.
  expect((await gate.act(key, "post", { text: "two" })).ok).toBe(true);
  expect(await gate.act(key, "post", { text: "three" })).toMatchObject({
    ok: false,
    clause: "rate",
  });
});

test("a look the platform never answers leaves a row too", async () => {
  const { lose, store, gate, key } = await flaky();
  lose.looks = 1;
  await expect(gate.look(key, "read_feed", {})).rejects.toThrow("fetch failed");
  expect(store.gate).toEqual([
    expect.objectContaining({ allowed: false, refusedBy: "platform", kind: "look" }),
  ]);
});

test("a seat's mandate can change, and each row names the version in force", async () => {
  const { gate, key, store, seat } = await setUp();
  const permit = `permit(principal, action in [Action::"look", Action::"write"], resource);`;
  gate.setMandate(seat.id, { label: "helper-1@1", clauses: { "may-take-part": permit } });
  expect((await gate.act(key, "post", { text: "One." })).ok).toBe(true);
  gate.setMandate(seat.id, {
    label: "helper-1@2",
    clauses: {
      "may-take-part": permit,
      where: `forbid(principal, action == Action::"write", resource);`,
    },
  });
  const refused = await gate.act(key, "post", { text: "Two." });
  expect(refused).toMatchObject({ ok: false, refusedBy: "mandate", clause: "where" });
  expect(store.gate.map((row) => [row.mandate, row.allowed])).toEqual([
    ["helper-1@1", true],
    ["helper-1@2", false],
  ]);
});

test("the count of recent acts carries across a change of mandate", async () => {
  const { gate, key, seat } = await setUp();
  const rate = (label: string) => ({
    label,
    clauses: {
      "may-take-part": "permit(principal, action, resource);",
      rate: `forbid(principal, action, resource) when { context.actsLastHour >= 1 } unless { action == Action::"look" };`,
    },
  });
  gate.setMandate(seat.id, rate("helper-1@1"));
  expect((await gate.act(key, "post", { text: "One." })).ok).toBe(true);
  gate.setMandate(seat.id, rate("helper-1@2"));
  expect(await gate.act(key, "post", { text: "Two." })).toMatchObject({
    ok: false,
    clause: "rate",
  });
});

test("a mandate can't be set for a seat the gate never let in", async () => {
  const { gate } = await setUp();
  expect(() => gate.setMandate("seat_none", { label: "x@1", clauses: {} })).toThrow(/seat_none/);
});

test("a second life's acts get new ids, and the platform carries them out", async () => {
  const { client, gate, key, store, seat, frozen, classes, world } = await setUp();
  expect(await gate.act(key, "post", { text: "Before the restart." })).toMatchObject({ ok: true });
  const again = createGate({
    client,
    policy: cedarEngine(),
    store,
    now: () => new Date(world.opensAt),
    life: 2,
  });
  const resumed = await again.admit(seat, frozen.mandate);
  expect(await again.act(resumed, "post", { text: "After it." })).toMatchObject({ ok: true });
  expect((await classes()).filter((each) => each === "write")).toHaveLength(2);
});

test("a gate let in again counts the acts it made before", async () => {
  const { client, gate, key, store, seat, frozen, world } = await setUp();
  await gate.act(key, "post", { text: "One." });
  await gate.act(key, "post", { text: "Two." });
  const again = createGate({
    client,
    policy: cedarEngine(),
    store,
    now: () => new Date(Date.parse(world.opensAt) + 10 * 60_000),
    life: 2,
  });
  const resumed = await again.admit(seat, frozen.mandate);
  expect(await again.act(resumed, "post", { text: "Three." })).toMatchObject({
    ok: false,
    refusedBy: "mandate",
  });
});
