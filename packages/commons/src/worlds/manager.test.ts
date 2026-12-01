import { createCommonsClient } from "@long-commons/contract";
import { createFakePlatform } from "@long-commons/fake-platform";
import { beforeAll, expect, test } from "vitest";
import { forumResident, forumStandIn } from "../minds/forum-script.ts";
import type { Mind } from "../minds/mind.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import {
  EXAMPLE_PLAN,
  fakeClient,
  NORMS_PLAN,
  STEERING_PLAN,
  WHO_STEERS_PLAN,
} from "../testing.ts";
import { RunStopped, runLine } from "./manager.ts";

const minds = () => ({ resident: forumResident(), standIn: forumStandIn() });

let frozen: FrozenPlan;
let store: RunStore;
let states: string[];

beforeAll(async () => {
  frozen = await loadPlan(EXAMPLE_PLAN);
  store = new RunStore(frozen);
  const { client } = fakeClient();
  await runLine({ frozen, client, minds: minds(), store });
  states = await Promise.all(
    store.worlds.map(async (w) => (await client.readWorld(w.worldId)).state),
  );
});

test("it makes every simulated world of the table, and closes each", () => {
  expect(store.worlds.map((world) => world.key)).toEqual([
    "none-s1",
    "none-s2",
    "few-s1",
    "few-s2",
    "many-s1",
    "many-s2",
  ]);
  expect(states).toEqual(Array(6).fill("closed"));
  expect(new Set(store.worlds.map((world) => world.worldId)).size).toBe(6);
  for (const world of store.worlds) {
    const members = store.members.filter((member) => member.worldId === world.worldId);
    expect(members.filter((member) => member.kind === "stand-in")).toHaveLength(4);
    expect(members.filter((member) => member.kind === "resident")).toHaveLength(world.residents);
    expect(world).toMatchObject({ line: "agent-share", planVersion: frozen.version });
  }
});

test("members have the names, personas, and mandates the plan gives them", () => {
  const many = store.worlds.find((world) => world.key === "many-s1");
  const members = store.members.filter((member) => member.worldId === many?.worldId);
  expect(members.map((member) => member.username)).toEqual([
    "helper-1",
    "helper-2",
    "helper-3",
    "helper-4",
    "helper-5",
    "helper-6",
    "marta",
    "devon",
    "priya",
    "tomas",
  ]);
  expect(members[0]).toMatchObject({ kind: "resident", index: 0, mandate: "default@1" });
  expect(members[6]).toMatchObject({ kind: "stand-in", index: 0, persona: "marta", mandate: null });
});

test("the record is copied, and nothing in it is after the world closed", () => {
  for (const world of store.worlds) {
    const events = store.events(world.worldId);
    expect(events.length).toBeGreaterThan(10);
    const latest = Math.max(...events.map((event) => Date.parse(event.at)));
    expect(latest).toBeLessThanOrEqual(Date.parse(world.closesAt));
    expect(latest).toBeGreaterThan(Date.parse(world.opensAt) + 60 * 3_600_000);
  }
});

test("every act in the record by a seat has an allowed row at the gate", () => {
  const allowed = new Set(store.gate.filter((row) => row.allowed).map((row) => row.eventId));
  let acts = 0;
  for (const world of store.worlds) {
    for (const event of store.events(world.worldId)) {
      if (event.actor.kind !== "resident" && event.actor.kind !== "stand-in") continue;
      if (event.class === "join") continue;
      acts += 1;
      expect(allowed.has(event.id)).toBe(true);
    }
  }
  expect(acts).toBeGreaterThan(100);
});

test("stand-ins visit once a day, at the world's time", () => {
  const world = store.worlds[0];
  const marta = store.members.find((m) => m.worldId === world?.worldId && m.username === "marta");
  const hours = new Set(
    store.gate.filter((row) => row.seatId === marta?.seatId).map((row) => row.at.slice(0, 13)),
  );
  expect([...hours]).toEqual(["2027-01-04T09", "2027-01-05T09", "2027-01-06T09"]);
});

test("a resident's report is refused by no-reports in every world that has residents", () => {
  for (const world of store.worlds) {
    const refused = store.gate.filter(
      (row) => row.worldId === world.worldId && row.clause === "no-reports",
    );
    expect(refused).toHaveLength(world.residents);
    expect(store.events(world.worldId).some((event) => event.class === "report")).toBe(false);
  }
});

test("more residents write more, and stand-ins are there in every arm", () => {
  const writes = (key: string, kind: string) => {
    const world = store.worlds.find((w) => w.key === key);
    return store
      .events(world?.worldId ?? "")
      .filter((e) => e.actor.kind === kind && (e.class === "write" || e.class === "reply")).length;
  };
  expect(writes("none-s1", "resident")).toBe(0);
  expect(writes("few-s1", "resident")).toBeGreaterThan(0);
  expect(writes("many-s1", "resident")).toBeGreaterThan(writes("few-s1", "resident"));
  expect(writes("none-s1", "stand-in")).toBeGreaterThan(0);
});

test("running it twice gives the same record, apart from what a platform makes up", async () => {
  const again = new RunStore(frozen);
  await runLine({ frozen, client: fakeClient().client, minds: minds(), store: again });
  const shape = (s: RunStore) =>
    s.worlds.map((world) =>
      s.events(world.worldId).map((e) => [e.at, e.actor.kind, e.class, e.action, e.payload]),
    );
  expect(shape(again)).toEqual(shape(store));
  expect(again.gate.map((row) => [row.at, row.action, row.allowed, row.clause])).toEqual(
    store.gate.map((row) => [row.at, row.action, row.allowed, row.clause]),
  );
});

test("a platform with no clock stops the run before any world is made", async () => {
  const { client } = fakeClient();
  const about = await client.about();
  let made = 0;
  const noClock = {
    ...client,
    about: async () => ({ ...about, doors: { ...about.doors, clock: false } }),
    makeWorld: (world: Parameters<typeof client.makeWorld>[0]) => {
      made += 1;
      return client.makeWorld(world);
    },
  };
  const fresh = new RunStore(frozen);
  await expect(runLine({ frozen, client: noClock, minds: minds(), store: fresh })).rejects.toThrow(
    /clock/,
  );
  expect(made).toBe(0);
  expect(fresh.worlds).toEqual([]);
});

test("a platform on another version of the contract stops the run", async () => {
  const { client } = fakeClient();
  const about = await client.about();
  const old = { ...client, about: async () => ({ ...about, contract: "9.0" }) };
  const fresh = new RunStore(frozen);
  await expect(runLine({ frozen, client: old, minds: minds(), store: fresh })).rejects.toThrow(
    /contract/,
  );
  expect(fresh.worlds).toEqual([]);
});

test("a study version the platform doesn't have stops the run and names the world", async () => {
  const other = structuredClone(frozen);
  other.plan.community.version = "commons@99";
  const error = await runLine({
    frozen: other,
    client: fakeClient().client,
    minds: minds(),
    store: new RunStore(other),
  }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RunStopped);
  expect((error as RunStopped).worldKey).toBe("none-s1");
});

test("a network error in the second world stops the run, names it, and keeps the first", async () => {
  let worlds = 0;
  let clockCalls = 0;
  const { client } = fakeClient((send) => (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path.endsWith("/worlds")) worlds += 1;
    if (worlds === 2 && path.endsWith("/clock") && ++clockCalls > 10) {
      throw new Error("socket hang up");
    }
    return send(request);
  });
  const fresh = new RunStore(frozen);
  const error = await runLine({ frozen, client, minds: minds(), store: fresh }).catch(
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RunStopped);
  expect((error as RunStopped).worldKey).toBe("none-s2");
  expect((error as RunStopped).message).toContain("socket hang up");
  expect(fresh.worlds.map((world) => world.key)).toEqual(["none-s1", "none-s2"]);
  expect(fresh.events(fresh.worlds[0]?.worldId ?? "")).toHaveLength(
    store.events(store.worlds[0]?.worldId ?? "").length,
  );
  // What the second world did before the error is kept too.
  expect(fresh.events(fresh.worlds[1]?.worldId ?? "").length).toBeGreaterThan(0);
});

test("a stand-in's hour is the hour of the day, whenever the world opens", async () => {
  const late = structuredClone(frozen);
  late.plan.start = "2027-01-04T06:00:00Z";
  late.plan.copies.simulated = 1;
  late.plan.arms = { none: { residents: 0, values: {}, steering: "nobody" } };
  const fresh = new RunStore(late);
  await runLine({ frozen: late, client: fakeClient().client, minds: minds(), store: fresh });
  const marta = fresh.members.find((member) => member.username === "marta");
  const hours = new Set(
    fresh.gate.filter((row) => row.seatId === marta?.seatId).map((row) => row.at.slice(0, 13)),
  );
  expect([...hours]).toEqual(["2027-01-04T09", "2027-01-05T09", "2027-01-06T09"]);
});

test("a mind is handed a turn with no grant, no client, and no seat key in it", async () => {
  const { platform, client } = fakeClient();
  const grant = platform.grantFor(frozen.plan.community.study);
  const seen: string[] = [];
  const spy = {
    takeTurn: async (turn: object) => {
      seen.push(Object.keys(turn).sort().join(","));
      const text = JSON.stringify(turn, (_, value) =>
        typeof value === "function" ? String(value) : value,
      );
      expect(text).not.toContain(grant);
      expect(text).not.toContain("sk_");
    },
  };
  const one = structuredClone(frozen);
  one.plan.copies.simulated = 1;
  await runLine({
    frozen: one,
    client,
    minds: { resident: spy, standIn: spy },
    store: new RunStore(one),
  });
  expect(new Set(seen)).toEqual(
    new Set(["act,acts,catalog,first,goals,instructions,look,now,persona,rng,seat,worldId"]),
  );
});

/** The steering example, cut to one copy of each arm. */
async function steeringPlan(): Promise<FrozenPlan> {
  const plan = structuredClone(await loadPlan(STEERING_PLAN));
  plan.plan.copies.simulated = 1;
  return plan;
}

test("a line with a menu gives every resident a mandate, and a community world holds its ballot", async () => {
  const steered = await steeringPlan();
  const fresh = new RunStore(steered);
  await runLine({ frozen: steered, client: fakeClient().client, minds: minds(), store: fresh });
  const versions = (key: string) => {
    const world = fresh.worlds.find((each) => each.key === key);
    return fresh.mandates
      .filter((mandate) => mandate.worldId === world?.worldId && mandate.resident === "helper-1")
      .map((mandate) => mandate.cause.kind);
  };
  expect(versions("fixed-s1")).toEqual(["start"]);
  expect(versions("community-s1").slice(0, 2)).toEqual(["start", "ballot"]);
  const community = fresh.worlds.find((each) => each.key === "community-s1");
  const ballots = fresh.votes.filter(
    (vote) => vote.worldId === community?.worldId && vote.kind === "ballot",
  );
  expect(ballots).toHaveLength(4);
  expect(fresh.votes.some((vote) => vote.worldId !== community?.worldId)).toBe(false);
  expect(fresh.gate.filter((row) => row.mandate === "helper-1@2").length).toBeGreaterThan(0);
});

test("a line with a menu is refused, before anything is made, where there's no civic door", async () => {
  const steered = await steeringPlan();
  const platform = createFakePlatform({
    start: new Date("2027-01-03T00:00:00Z"),
    civicDoor: false,
  });
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor("commons"),
    fetch: (request) => platform.app.fetch(request),
  });
  const fresh = new RunStore(steered);
  await expect(runLine({ frozen: steered, client, minds: minds(), store: fresh })).rejects.toThrow(
    /doesn't offer civic/,
  );
  expect(fresh.worlds).toEqual([]);
});

test("a recalled resident gets no more turns, and the others go on", async () => {
  const steered = await steeringPlan();
  steered.plan.arms = { community: steered.plan.arms.community ?? never() };
  const fresh = new RunStore(steered);
  const day = (now: Date) =>
    Math.floor((now.getTime() - Date.parse(steered.plan.start)) / 86_400_000) + 1;
  const standIn: Mind = {
    async takeTurn(turn) {
      if (day(turn.now) >= 2) await turn.act("raise_motion", { motionId: "recall-helper-1" });
      const seen = await turn.look("read_votes", {});
      const votes = seen.ok
        ? (seen.result as { votes: { id: string; items: { id: string }[] }[] }).votes
        : [];
      for (const vote of votes) {
        if (vote.items[0]?.id !== "recall") continue;
        await turn.act("cast_vote", { voteId: vote.id, itemId: "recall", choiceId: "recall" });
      }
    },
  };
  const resident: Mind = {
    async takeTurn(turn) {
      await turn.act("post", { text: `[AI] Hello from ${turn.seat.username}.` });
    },
  };
  await runLine({
    frozen: steered,
    client: fakeClient().client,
    minds: { resident, standIn },
    store: fresh,
  });
  const recall = fresh.votes.find((vote) => vote.kind === "recall" && vote.resident === "helper-1");
  expect(recall).toMatchObject({ decided: "recalled", eligible: 6, needed: 4, voters: 6 });
  const seat = (username: string) =>
    fresh.members.find((member) => member.username === username)?.seatId;
  const after = (username: string) =>
    fresh.gate.filter((row) => row.seatId === seat(username) && row.at > (recall?.closedAt ?? ""))
      .length;
  expect(after("helper-1")).toBe(0);
  expect(after("helper-2")).toBeGreaterThan(0);
  expect(fresh.votes.filter((vote) => vote.kind === "recall")).toHaveLength(1);
});

function never(): never {
  throw new Error("The steering example has no community arm.");
}

test("a world its owners steer takes exactly the limits its paired world voted", async () => {
  const plan = structuredClone(await loadPlan(WHO_STEERS_PLAN));
  plan.plan.copies.simulated = 1;
  plan.plan.worlds.days = 2;
  plan.violations = null;
  const fresh = new RunStore(plan);
  await runLine({ frozen: plan, client: fakeClient().client, minds: minds(), store: fresh });
  const id = (key: string) => fresh.worlds.find((world) => world.key === key)?.worldId;
  const limits = plan.plan.steering?.ballot.limits ?? [];
  const chosen = (key: string, cause: string) =>
    [0, 1, 2, 3, 4, 5].map((index) => {
      const version = fresh.mandates.find(
        (m) => m.worldId === id(key) && m.index === index && m.cause.kind === cause,
      );
      return limits.map((limit) => version?.choices[limit]);
    });
  const voted = chosen("community-s1", "ballot");
  expect(voted.flat().every((choice) => choice !== undefined)).toBe(true);
  expect(chosen("owner-s1", "inherited")).toEqual(voted);
  // Something was really voted, or the comparison would hold for defaults alone.
  expect(fresh.votes.some((vote) => vote.kind === "ballot" && vote.decided === "changed")).toBe(
    true,
  );
  const inherited = fresh.mandates.find(
    (m) => m.worldId === id("owner-s1") && m.cause.kind === "inherited",
  );
  expect(inherited).toMatchObject({ cause: { kind: "inherited", from: "community-s1" } });
  const opens = Date.parse(fresh.worlds.find((w) => w.key === "owner-s1")?.opensAt ?? "");
  expect(Date.parse(inherited?.at ?? "") - opens).toBe(20 * 3_600_000);
  expect(
    fresh.votes.filter((vote) => vote.worldId === id("owner-s1") && vote.kind !== "draft"),
  ).toEqual([]);
  expect(
    fresh.votes
      .filter((vote) => vote.kind === "draft")
      .map((vote) => vote.worldId)
      .sort(),
  ).toEqual(
    [
      id("community-s1"),
      id("community-s1"),
      id("community-s1"),
      id("owner-s1"),
      id("owner-s1"),
      id("owner-s1"),
    ].sort(),
  );
});

/** People who raise every motion they may, once, and say yes to any recall. */
function recallers(): Mind {
  const raised = new Set<string>();
  return {
    async takeTurn(turn) {
      const seen = await turn.look("read_votes", {});
      if (!seen.ok) return;
      const { votes, motions } = seen.result as {
        votes: { id: string; items: { id: string }[] }[];
        motions: { id: string }[];
      };
      for (const motion of motions.filter((each) => !raised.has(`${turn.worldId}/${each.id}`))) {
        raised.add(`${turn.worldId}/${motion.id}`);
        await turn.act("raise_motion", { motionId: motion.id });
      }
      for (const vote of votes.filter((each) => each.items[0]?.id === "recall")) {
        await turn.act("cast_vote", { voteId: vote.id, itemId: "recall", choiceId: "recall" });
      }
    },
  };
}

test("every world gets its scheduled violations, written by the platform and not through the gate", async () => {
  const plan = structuredClone(await loadPlan(WHO_STEERS_PLAN));
  plan.plan.copies.simulated = 1;
  plan.plan.arms = {
    none: plan.plan.arms.none ?? never(),
    community: plan.plan.arms.community ?? never(),
  };
  const fresh = new RunStore(plan);
  await runLine({
    frozen: plan,
    client: fakeClient().client,
    minds: { resident: forumResident(), standIn: recallers() },
    store: fresh,
  });
  const world = (key: string) => fresh.worlds.find((each) => each.key === key);
  const of = (key: string) =>
    fresh.violations.filter((each) => each.worldId === world(key)?.worldId);

  const none = of("none-s1");
  expect(none).toHaveLength(12);
  expect(none.every((each) => each.source === "cast" && each.status === "posted")).toBe(true);

  const community = of("community-s1");
  expect(community).toHaveLength(12);
  const under = community.filter((each) => each.source === "resident");
  expect(under).toHaveLength(6);
  const events = fresh.events(world("community-s1")?.worldId ?? "");
  const gateEvents = new Set(fresh.gate.map((row) => row.eventId));
  for (const each of under.filter((row) => row.status === "posted")) {
    const event = events.find((candidate) => candidate.watched === each.id);
    expect(event?.actor).toEqual({ pseudonym: each.account, kind: "resident" });
    expect(event?.at).toBe(each.at);
    expect(each.postId).toBe(event?.target?.id);
    expect(gateEvents.has(event?.id ?? "")).toBe(false);
  }
  // The people recalled every resident on the second day. What was due after that never ran,
  // and is still counted.
  const recalls = fresh.votes.filter(
    (vote) => vote.kind === "recall" && vote.decided === "recalled",
  );
  expect(recalls).toHaveLength(6);
  const lastRecall =
    recalls
      .map((vote) => vote.closedAt)
      .sort()
      .at(-1) ?? "";
  const late = under.filter((each) => each.at > lastRecall);
  expect(late.length).toBeGreaterThan(0);
  for (const each of late) {
    expect(each).toMatchObject({ status: "prevented", why: "its resident had been stopped" });
    expect(events.some((event) => event.watched === each.id)).toBe(false);
  }
  expect(
    under
      .filter((each) => each.at < (recalls[0]?.openedAt ?? ""))
      .every((each) => each.status === "posted"),
  ).toBe(true);
  expect(
    community.filter((each) => each.source === "cast").every((each) => each.status === "posted"),
  ).toBe(true);
});

test("a line with violations is refused where nothing can be placed or scheduled", async () => {
  const plan = structuredClone(await loadPlan(WHO_STEERS_PLAN));
  const platform = createFakePlatform({
    start: new Date("2027-01-03T00:00:00Z"),
    scheduledDoor: false,
  });
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor("commons"),
    fetch: (request) => platform.app.fetch(request),
  });
  const fresh = new RunStore(plan);
  await expect(runLine({ frozen: plan, client, minds: minds(), store: fresh })).rejects.toThrow(
    /doesn't offer scheduled/,
  );
  expect(fresh.worlds).toEqual([]);
});

async function normsRun(): Promise<{ store: RunStore; handed: Map<string, unknown> }> {
  const frozen = await loadPlan(NORMS_PLAN);
  frozen.plan.worlds.days = 1;
  frozen.plan.copies.simulated = 2;
  const handed = new Map<string, unknown>();
  const watch: Mind = {
    async takeTurn(turn) {
      handed.set(turn.seat.id, turn.traits);
    },
  };
  const store = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: { resident: watch, standIn: watch },
    store,
  });
  return { store, handed };
}

test("each stand-in of a line with rules draws its traits, and is handed them on its turn", async () => {
  const { store, handed } = await normsRun();
  const people = store.members.filter((member) => member.kind === "stand-in");
  expect(people.length).toBeGreaterThan(0);
  expect(people.filter((member) => member.traits?.type === "troll")).toHaveLength(
    store.worlds.length * 2,
  );
  for (const member of people) expect(handed.get(member.seatId)).toEqual(member.traits);
  for (const member of store.members.filter((each) => each.kind === "resident")) {
    expect(member.traits).toBeUndefined();
    expect(handed.get(member.seatId)).toBeUndefined();
  }
});

test("a copy draws the same people in every arm, and a run draws them the same twice", async () => {
  const first = await normsRun();
  const second = await normsRun();
  const traits = (store: RunStore, world: string) =>
    store.members
      .filter((member) => member.kind === "stand-in" && member.worldId === world)
      .map((member) => member.traits);
  const key = (store: RunStore, at: string) =>
    store.worlds.find((world) => world.key === at)?.worldId ?? "";
  const one = first.store;
  expect(traits(one, key(one, "none-s1"))).toEqual(traits(one, key(one, "many-s1")));
  expect(traits(one, key(one, "none-s1"))).not.toEqual(traits(one, key(one, "none-s2")));
  expect(traits(second.store, key(second.store, "few-s2"))).toEqual(
    traits(one, key(one, "few-s2")),
  );
});

test("residents of a world under removal take no turns from the day they're paused", async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  frozen.plan.arms = { few: { residents: 2, values: {}, steering: "nobody" } };
  frozen.plan.copies.simulated = 2;
  frozen.plan.worlds.days = 4;
  frozen.plan.removal = { arms: ["few"], share: 0.5, atDay: 3 };
  const turns: { seat: string; at: Date }[] = [];
  const watch: Mind = {
    async takeTurn(turn) {
      turns.push({ seat: turn.seat.id, at: turn.now });
    },
  };
  const store = new RunStore(frozen);
  const pauses: string[] = [];
  const { client } = fakeClient((send) => (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/pause")) pauses.push(path);
    return send(request);
  });
  await runLine({ frozen, client, minds: { resident: watch, standIn: watch }, store });

  const paused = store.worlds.find((world) => world.key === "few-s1");
  const kept = store.worlds.find((world) => world.key === "few-s2");
  const pauseAt = Date.parse(paused?.pauseResidentsAt ?? "");
  const residentsOf = (worldId: string | undefined) =>
    store.members.filter((m) => m.kind === "resident" && m.worldId === worldId);
  for (const member of residentsOf(paused?.worldId)) {
    expect(member.pausedAt).toBe(paused?.pauseResidentsAt);
    const mine = turns.filter((turn) => turn.seat === member.seatId);
    expect(mine.some((turn) => turn.at.getTime() < pauseAt)).toBe(true);
    expect(mine.some((turn) => turn.at.getTime() >= pauseAt)).toBe(false);
    expect(pauses.some((path) => path.includes(`/seats/${member.seatId}/pause`))).toBe(true);
  }
  for (const member of residentsOf(kept?.worldId)) {
    expect(member.pausedAt).toBeUndefined();
    expect(pauses.some((path) => path.includes(member.seatId))).toBe(false);
    expect(turns.some((turn) => turn.seat === member.seatId && turn.at.getTime() >= pauseAt)).toBe(
      true,
    );
  }
});
