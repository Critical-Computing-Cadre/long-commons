import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type Fetch } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";
import { expect, test, vi } from "vitest";
import { participation } from "../measures/participation.ts";
import type { Mind } from "../minds/mind.ts";
import { plainScript } from "../minds/plain-script.ts";
import { folderPlace } from "../place/folder.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { copyOfExample, EXAMPLE_PLAN, edit, fakeClient, STEERING_PLAN } from "../testing.ts";
import { runLive } from "./live.ts";
import { runLine } from "./manager.ts";
import { resumeRun } from "./runner.ts";
import { readState } from "./state.ts";

// A run is saved after every turn now, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;

/** The example line as one 30-minute live world an arm, with a turn every 5 minutes. */
async function livePlan(): Promise<FrozenPlan> {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      "copies: { simulated: 2 }",
      "copies: { simulated: 0, live: 1 }\nlive: { minutes: 30, arrivalsCloseMinutes: 10, turnEveryMinutes: 5, leadSeconds: 30 }",
    ),
  );
  // The example's mandate allows two acts an hour, which suits days and not minutes.
  await edit(join(dir, "mandates/default.yaml"), (text) => text.replace(">= 2", ">= 30"));
  return loadPlan(join(dir, "plan.yaml"));
}

/** A fake platform on a clock the test moves, and a `wait` that moves it instead of sleeping. */
async function setUp(wrap: (send: Fetch) => Fetch = (send) => send) {
  const frozen = await livePlan();
  let now = Date.parse("2027-03-01T12:00:00Z");
  const platform: FakePlatform = createFakePlatform({ clock: () => new Date(now) });
  const client: CommonsClient = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: wrap((request) => platform.app.fetch(request)),
  });
  const store = new RunStore(frozen);
  const waits: number[] = [];
  /** Called after every wait, so a test can do something at a time of its choosing. */
  const hooks: ((now: number) => void | Promise<void>)[] = [];
  const stop = new AbortController();
  const logged: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), "live-run-"));
  const run = (resident: Mind = plainScript(), onReady?: (ready: { joinLink: string }) => void) =>
    runLive({
      place: folderPlace(dir),
      ...(onReady ? { onReady } : {}),
      log: (line) => logged.push(line),
      frozen,
      client,
      store,
      minds: { resident },
      now: () => new Date(now),
      signal: stop.signal,
      wait: async (ms) => {
        waits.push(ms);
        now += ms;
        for (const hook of hooks) await hook(now);
      },
    });
  return {
    dir,
    now: () => now,
    frozen,
    platform,
    client,
    store,
    run,
    waits,
    logged,
    hooks,
    stop,
    start: now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("a live line makes real-time worlds, seats only residents, and returns a join link", async () => {
  const { run, store, client, start } = await setUp();
  const done = await run();
  expect(store.worlds.map((world) => [world.key, world.mode])).toEqual([
    ["none-l1", "live"],
    ["few-l1", "live"],
    ["many-l1", "live"],
  ]);
  for (const world of store.worlds) {
    const made = await client.readWorld(world.worldId);
    expect(made).toMatchObject({ simulated: false, state: "closed" });
    expect(Date.parse(world.opensAt)).toBe(start + 30_000);
    expect(Date.parse(world.arrivalsCloseAt)).toBe(start + 30_000 + 10 * MINUTE);
    expect(Date.parse(world.closesAt)).toBe(start + 30_000 + 30 * MINUTE);
  }
  expect(store.members.every((member) => member.kind === "resident")).toBe(true);
  expect(store.members).toHaveLength(0 + 2 + 6);
  expect(done.joinLink).toMatch(/^https:\/\/fake\.platform\/join\//);
  expect(done.stillOpen).toEqual([]);
});

test("residents take turns by the platform's clock until the world closes", async () => {
  const { run, store } = await setUp();
  await run();
  const few = store.worlds.find((world) => world.arm === "few");
  const seats = store.members.filter((member) => member.worldId === few?.worldId);
  expect(seats).toHaveLength(2);
  for (const seat of seats) {
    const acts = store.gate.filter((row) => row.seatId === seat.seatId && row.kind === "act");
    // A 30-minute world with a turn every 5 minutes: 6 turns, or 5 for the one that starts later.
    expect(acts.length).toBeGreaterThanOrEqual(5);
    expect(acts.length).toBeLessThanOrEqual(6);
    expect(acts.every((row) => row.allowed)).toBe(true);
  }
  // What they wrote came back in the record, stamped inside the world's life.
  const written = store.events(few?.worldId ?? "").filter((e) => e.actor.kind === "resident");
  expect(written.length).toBeGreaterThanOrEqual(10);
  for (const event of written) {
    expect(Date.parse(event.at)).toBeGreaterThanOrEqual(Date.parse(few?.opensAt ?? ""));
    expect(Date.parse(event.at)).toBeLessThan(Date.parse(few?.closesAt ?? ""));
  }
});

test("someone who follows the link is in the record, and the measure counts them", async () => {
  const { frozen, client, store, platform, hooks, run } = await setUp();
  expect(frozen.plan.copies.live).toBe(1);
  let link = "";
  let joined: { pseudonym: string; worldId: string } | undefined;
  hooks.push(() => {
    if (joined || link === "") return;
    try {
      joined = platform.followJoinLink(link);
      platform.participantActs(joined.worldId, joined.pseudonym, "post", { text: "hello" });
    } catch {
      // The worlds haven't opened yet. Try again after the next wait.
    }
  });
  const done = await run(plainScript(), (ready) => {
    link = ready.joinLink;
  });
  expect(link).toBe(done.joinLink);
  const world = store.worlds.find((each) => each.worldId === joined?.worldId);
  if (!world) throw new Error("nobody joined");
  expect((await client.readWorld(world.worldId)).people).toBe(1);
  const rows = participation(world, store.members, store.events(world.worldId));
  expect(rows.find((row) => row.kind === "participant")).toMatchObject({ members: 1, writes: 1 });
});

test("a withdrawal during the run leaves the copy", async () => {
  const { run, store, platform, hooks, start } = await setUp();
  let joined: { pseudonym: string; worldId: string } | undefined;
  let seenBefore = false;
  hooks.push((now) => {
    const world = store.worlds[0];
    if (!world) return;
    if (!joined) {
      try {
        joined = { ...platform.addParticipant(world.worldId), worldId: world.worldId };
        platform.participantActs(joined.worldId, joined.pseudonym, "post", { text: "hello" });
      } catch {
        // Not open yet.
      }
      return;
    }
    const theirs = store
      .events(world.worldId)
      .filter((e) => e.actor.pseudonym === joined?.pseudonym);
    if (now < start + 15 * MINUTE) {
      seenBefore ||= theirs.some((e) => e.class === "write");
    } else if (theirs.some((e) => e.class === "write")) {
      platform.withdraw(joined.worldId, joined.pseudonym);
    }
  });
  await run();
  expect(seenBefore).toBe(true);
  const theirs = store
    .events(joined?.worldId ?? "")
    .filter((e) => e.actor.pseudonym === joined?.pseudonym);
  expect(theirs.map((e) => e.class)).toEqual(["withdraw"]);
});

test("an unanswered call is tried again and the run goes on", async () => {
  let failing = 0;
  let failed = 0;
  const { run, store, hooks, start, waits } = await setUp((send) => async (request) => {
    if (failing > 0 && new URL(request.url).pathname.endsWith("/record")) {
      failing -= 1;
      failed += 1;
      throw new TypeError("fetch failed");
    }
    return send(request);
  });
  let armed = false;
  hooks.push((now) => {
    if (!armed && now > start + 5 * MINUTE) {
      armed = true;
      failing = 2;
    }
  });
  const done = await run();
  expect(failed).toBe(2);
  expect(waits).toContain(5_000);
  expect(waits).toContain(15_000);
  expect(done.stillOpen).toEqual([]);
  expect(store.worlds).toHaveLength(3);
});

test("stopping leaves the worlds open, says which, and keeps what happened up to the stop", async () => {
  const { run, store, client, platform, hooks, start, stop } = await setUp();
  let last: { pseudonym: string; worldId: string } | undefined;
  hooks.push((now) => {
    const world = store.worlds[0];
    if (now <= start + 8 * MINUTE || last || !world) return;
    // Someone arrives and writes in the same moment the run is stopped.
    last = { ...platform.addParticipant(world.worldId), worldId: world.worldId };
    platform.participantActs(last.worldId, last.pseudonym, "post", { text: "just made it" });
    stop.abort();
  });
  const done = await run();
  expect(done.stillOpen).toEqual(["none-l1", "few-l1", "many-l1"]);
  for (const world of store.worlds) {
    expect(["open", "running"]).toContain((await client.readWorld(world.worldId)).state);
  }
  const theirs = store
    .events(last?.worldId ?? "")
    .filter((e) => e.actor.pseudonym === last?.pseudonym);
  expect(theirs.map((e) => e.class)).toContain("write");
});

test("a slow turn delays the next and never overlaps it", async () => {
  const { run, store, advance } = await setUp();
  let inside = 0;
  let most = 0;
  let turns = 0;
  await run({
    takeTurn: async (turn) => {
      inside += 1;
      most = Math.max(most, inside);
      turns += 1;
      // Each turn takes 12 minutes of the world's time: longer than the 5 between turns.
      advance(12 * MINUTE);
      await turn.look("read_feed", {});
      inside -= 1;
    },
  });
  expect(most).toBe(1);
  // Eight residents in all, and a 30-minute world has room for only a few 12-minute turns.
  expect(turns).toBeGreaterThan(0);
  expect(turns).toBeLessThan(8 * 6);
  expect(store.gate.every((row) => row.kind === "look")).toBe(true);
});

test("a mind that throws loses its turn, and the others go on", async () => {
  const { run, store, logged } = await setUp();
  let calls = 0;
  const plain = plainScript();
  const done = await run({
    takeTurn: async (turn) => {
      calls += 1;
      if (calls === 1) throw new Error("the model is down");
      await plain.takeTurn(turn);
    },
  });
  expect(done.stillOpen).toEqual([]);
  expect(store.gate.filter((row) => row.kind === "act").length).toBeGreaterThan(10);
  expect(logged.filter((line) => line.includes("lost a turn"))).toHaveLength(1);
  expect(logged.join("\n")).toContain("the model is down");
});

test("a platform with no clock door is refused by a simulated run, which names live", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const platform = createFakePlatform({ clockDoor: false });
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const store = new RunStore(frozen);
  const nobody: Mind = { takeTurn: async () => {} };
  await expect(
    runLine({ frozen, client, store, minds: { resident: nobody, standIn: nobody } }),
  ).rejects.toThrow(/live/);
  expect(store.worlds).toEqual([]);
});

test("a plan with no live worlds can't be run live", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const client = createCommonsClient({ baseUrl: "http://x", grant: "g" });
  await expect(
    runLive({
      frozen,
      client,
      store: new RunStore(frozen),
      minds: { resident: plainScript() },
      place: folderPlace(await mkdtemp(join(tmpdir(), "live-run-"))),
      wait: async () => {},
    }),
  ).rejects.toThrow(/no live worlds/);
});

test("a platform that says it's been asked too often is asked again, not given up on", async () => {
  let refusing = 0;
  let refused = 0;
  const { run, store, hooks, start, waits } = await setUp((send) => async (request) => {
    if (refusing > 0 && request.method === "GET") {
      refusing -= 1;
      refused += 1;
      // Truman 3 answers 429 with the code `rule`. The status is what says to wait.
      return Response.json(
        { error: "rule", message: "Too many calls in a minute." },
        { status: 429 },
      );
    }
    return send(request);
  });
  let armed = false;
  hooks.push((now) => {
    if (!armed && now > start + 5 * MINUTE) {
      armed = true;
      refusing = 3;
    }
  });
  const done = await run();
  expect(refused).toBe(3);
  expect(waits).toContain(5_000);
  expect(done.stillOpen).toEqual([]);
  expect(store.worlds).toHaveLength(3);
});

test("a resident's profile is only what a platform's members have: a bio, if the file gives one", async () => {
  const profiles: unknown[] = [];
  const { run, frozen } = await setUp((send) => async (request) => {
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/seats")) {
      profiles.push(((await request.clone().json()) as { profile?: unknown }).profile);
    }
    return send(request);
  });
  expect(frozen.residents.bio).toBeUndefined();
  await run();
  // The persona and goals are instructions to the resident, not something to show its neighbours.
  expect(profiles).toHaveLength(8);
  expect(profiles.every((profile) => JSON.stringify(profile) === "{}")).toBe(true);
});

test("a world the platform refuses to show any more is given up on, and the others go on", async () => {
  let lost = "";
  const { run, store, hooks, start, logged } = await setUp((send) => async (request) => {
    const path = new URL(request.url).pathname;
    if (lost !== "" && request.method === "GET" && path.endsWith(`/worlds/${lost}`)) {
      return Response.json({ error: "not-found", message: "No such world." }, { status: 404 });
    }
    return send(request);
  });
  hooks.push((now) => {
    const few = store.worlds.find((world) => world.arm === "few");
    if (lost === "" && few && now > start + 8 * MINUTE) lost = few.worldId;
  });
  const done = await run();
  expect(done.lost).toEqual(["few-l1"]);
  expect(done.stillOpen).toEqual([]);
  expect(logged.join("\n")).toMatch(/few-l1: .*No such world/);
  // The world with six residents ran to its end.
  const many = store.worlds.find((world) => world.arm === "many");
  const late = store.gate.filter(
    (row) => row.worldId === many?.worldId && Date.parse(row.at) > start + 20 * MINUTE,
  );
  expect(late.length).toBeGreaterThan(0);
});

test("asked too often while setting up, it waits and goes on", async () => {
  let seats = 0;
  const { run, store, waits } = await setUp((send) => async (request) => {
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/seats")) {
      seats += 1;
      if (seats === 3) {
        return Response.json({ error: "too-many-calls", message: "Slow down." }, { status: 429 });
      }
    }
    return send(request);
  });
  const done = await run();
  expect(store.members).toHaveLength(8);
  expect(new Set(store.members.map((member) => member.username)).size).toBe(6);
  expect(waits).toContain(5_000);
  expect(done.stillOpen).toEqual([]);
});

test("a plan with a clause menu can't run live yet, and says so before making anything", async () => {
  const steered = structuredClone(await loadPlan(STEERING_PLAN));
  steered.plan.copies = { human: 0, simulated: 0, live: 1 };
  steered.plan.live = { minutes: 4, arrivalsCloseMinutes: 2, turnEveryMinutes: 2, leadSeconds: 0 };
  const store = new RunStore(steered);
  await expect(
    runLive({
      frozen: steered,
      client: fakeClient().client,
      minds: { resident: plainScript() },
      store,
      place: folderPlace(await mkdtemp(join(tmpdir(), "live-run-"))),
    }),
  ).rejects.toThrow(/clause menu.*simulated/);
  expect(store.worlds).toEqual([]);
});

test("a live run resumes too", async () => {
  const { run, hooks, stop, dir, client, now, advance } = await setUp();
  hooks.push((at) => {
    if (at >= Date.parse("2027-03-01T12:10:00Z")) stop.abort();
  });
  const first = await run();
  expect(first.stillOpen).toHaveLength(3);
  const before = await readState(folderPlace(dir));
  hooks.length = 0;
  await resumeRun({
    client,
    place: folderPlace(dir),
    minds: { resident: plainScript() },
    now: () => new Date(now()),
    wait: async (ms) => advance(ms),
  });
  const after = await readState(folderPlace(dir));
  expect(after.worlds).toEqual(before.worlds);
  expect(after.finished).toBe(true);
  for (const { worldId } of Object.values(after.worlds)) {
    expect((await client.readWorld(worldId)).state).toBe("closed");
  }
});
