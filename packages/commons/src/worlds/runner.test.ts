import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type Fetch } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";
import { expect, test } from "vitest";
import type { Mind } from "../minds/mind.ts";
import { plainScript } from "../minds/plain-script.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore, readRun } from "../store.ts";
import { copyOfExample, edit } from "../testing.ts";
import { launchHuman } from "./runner.ts";
import { readState } from "./state.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse("2027-03-01T12:00:00Z");

/**
 * The example line as human worlds: one copy an arm in each of two batches, two hours apart. The
 * first opens two hours after the test's clock starts, and each lasts twelve hours.
 */
async function humanPlan(): Promise<FrozenPlan> {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace('start: "2027-01-04T00:00:00Z"', 'start: "2027-03-01T14:00:00Z"')
      .replace("days: 3, arrivalsCloseHours: 12", "days: 0.5, arrivalsCloseHours: 1")
      .replace(
        "copies: { simulated: 2 }",
        "copies: { simulated: 0, human: 2 }\nbatches: 2\nbatchEveryHours: 2",
      ),
  );
  return loadPlan(join(dir, "plan.yaml"));
}

/** A fake platform on a clock the test moves, and a `wait` that moves it instead of sleeping. */
async function setUp(wrap: (send: Fetch) => Fetch = (send) => send) {
  const frozen = await humanPlan();
  let now = T0;
  const platform: FakePlatform = createFakePlatform({ clock: () => new Date(now) });
  const client: CommonsClient = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: wrap((request) => platform.app.fetch(request)),
  });
  const dir = await mkdtemp(join(tmpdir(), "runner-"));
  const hooks: ((now: number) => void | Promise<void>)[] = [];
  const stop = new AbortController();
  const logged: string[] = [];
  const links: { batch: number; joinLink: string }[] = [];
  const options = (resident: Mind = plainScript()) => ({
    frozen,
    client,
    dir,
    minds: { resident },
    now: () => new Date(now),
    signal: stop.signal,
    log: (line: string) => logged.push(line),
    onLink: (link: { batch: number; joinLink: string }) => links.push(link),
    longestWaitMs: 10 * MINUTE,
    wait: async (ms: number) => {
      now += ms;
      for (const hook of hooks) await hook(now);
    },
  });
  const launch = (resident?: Mind) =>
    launchHuman({ ...options(resident), store: new RunStore(frozen) });
  return {
    frozen,
    platform,
    client,
    dir,
    hooks,
    stop,
    logged,
    links,
    options,
    launch,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("launch makes each batch within an hour of its opening, with a link each", async () => {
  const { launch, hooks, dir, links, client } = await setUp();
  const madeAt: Record<string, number> = {};
  hooks.push(async (now) => {
    const state = await readState(dir).catch(() => null);
    for (const key of Object.keys(state?.worlds ?? {})) madeAt[key] ??= now;
  });
  await launch();
  expect(links.map((link) => link.batch)).toEqual([1, 2]);
  expect(new Set(links.map((link) => link.joinLink)).size).toBe(2);
  // Batch 1 opens at 14:00, batch 2 at 16:00. Neither is made more than an hour early.
  expect(madeAt["few-h1"]).toBeGreaterThanOrEqual(T0 + 1 * HOUR);
  expect(madeAt["few-h2"]).toBeGreaterThanOrEqual(T0 + 3 * HOUR);
  const state = await readState(dir);
  expect(state.batches.map((batch) => batch.status)).toEqual(["made", "made"]);
  expect(state.finished).toBe(true);
  for (const { worldId } of Object.values(state.worlds)) {
    expect((await client.readWorld(worldId)).state).toBe("closed");
  }
});

test("residents take turns every everyHours of the world's clock, and only residents are seated", async () => {
  const { launch, dir } = await setUp();
  const turns = new Map<string, number>();
  await launch({
    takeTurn: async ({ seat }) => {
      turns.set(seat.id, (turns.get(seat.id) ?? 0) + 1);
    },
  });
  const run = await readRun(dir);
  expect(run.members.every((member) => member.kind === "resident")).toBe(true);
  expect(run.members).toHaveLength(2 * (0 + 2 + 6));
  // A twelve-hour world with a turn every four hours: three turns for each resident.
  expect(run.members.map((member) => turns.get(member.seatId))).toEqual(run.members.map(() => 3));
});

test("the folder is current after every turn", async () => {
  const { options, frozen, dir, advance, now } = await setUp();
  const found: [number, number][] = [];
  let turnsSoFar = 0;
  // Once both batches are made, four hours at a time, so every resident of a world takes a turn
  // in the same pass.
  const launch = (resident: Mind) =>
    launchHuman({
      ...options(resident),
      store: new RunStore(frozen),
      wait: async (ms) => advance(now() >= T0 + 4 * HOUR ? 4 * HOUR : ms),
    });
  await launch({
    takeTurn: async ({ act }) => {
      // The runner catches what a turn throws, so what's found is kept and checked after.
      const run = await readRun(dir).catch(() => null);
      if (run) {
        found.push([
          run.gate.filter((row) => row.allowed && row.kind === "act").length,
          turnsSoFar,
        ]);
      }
      const done = await act("post", { text: "A turn." });
      if (done.ok) turnsSoFar += 1;
    },
  });
  expect(found.length).toBeGreaterThan(5);
  expect(found.filter(([onDisk, made]) => onDisk !== made)).toEqual([]);
});

test("a withdrawal is wiped on disk at the next save", async () => {
  const { launch, platform, hooks, dir, now } = await setUp();
  let joined: { pseudonym: string; worldId: string } | undefined;
  let withdrewAt = 0;
  let checked = false;
  hooks.push(async (at) => {
    const state = await readState(dir).catch(() => null);
    const worldId = state?.worlds["few-h1"]?.worldId;
    if (!worldId) return;
    if (!joined) {
      try {
        joined = { ...platform.addParticipant(worldId), worldId };
        platform.participantActs(worldId, joined.pseudonym, "post", { text: "Mine." });
      } catch {
        // Not open yet.
      }
      return;
    }
    if (!withdrewAt && at > T0 + 4 * HOUR) {
      platform.withdraw(worldId, joined.pseudonym);
      withdrewAt = at;
      return;
    }
    if (withdrewAt && !checked) {
      // One pass later: the folder holds nothing they did but the withdrawal.
      const run = await readRun(dir);
      const theirs = run.events(worldId).filter((e) => e.actor.pseudonym === joined?.pseudonym);
      expect(theirs.map((e) => e.class)).toEqual(["withdraw"]);
      expect(JSON.stringify(run.events(worldId))).not.toContain("Mine.");
      checked = true;
    }
  });
  await launch();
  expect(joined).toBeDefined();
  expect(checked).toBe(true);
  expect(now()).toBeGreaterThan(withdrewAt);
});

test("every make is noted before it's asked for", async () => {
  const seen: unknown[] = [];
  let dir = "";
  const { launch, dir: folder } = await setUp((send) => async (request) => {
    const url = new URL(request.url);
    if (request.method === "POST" && /\/seats$/.test(url.pathname)) {
      seen.push((await readState(dir)).making);
    }
    return send(request);
  });
  dir = folder;
  await launch();
  expect(seen.length).toBe(2 * (2 + 6));
  expect(seen.every((making) => (making as { what: string }).what === "seat")).toBe(true);
  expect((await readState(dir)).making).toBeNull();
});

test("launch refuses a plan whose first batch has passed, and makes nothing", async () => {
  const { launch, advance, dir, client } = await setUp();
  advance(3 * HOUR);
  await expect(launch()).rejects.toThrow(/was due to open at 2027-03-01T14:00:00.000Z/);
  await expect(readState(dir)).rejects.toThrow();
  void client;
});

test("the run ends when every world of every batch has closed, and releases the lock", async () => {
  const { launch, dir } = await setUp();
  const done = await launch();
  expect(done.stillOpen).toEqual([]);
  expect(done.skipped).toEqual([]);
  await expect(readFile(join(dir, "run.lock"), "utf8")).rejects.toThrow();
});

test("a folder that holds a run can't be launched into again", async () => {
  const { launch } = await setUp();
  await launch();
  await expect(launch()).rejects.toThrow(/already holds a run/);
});
