import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type Fetch } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";
import { expect, test, vi } from "vitest";
import { scriptedModel } from "../judge/scripted.ts";
import type { Mind } from "../minds/mind.ts";
import { plainScript } from "../minds/plain-script.ts";
import { folderPlace } from "../place/folder.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore, readRun } from "../store.ts";
import { copyOfExample, edit } from "../testing.ts";
import { changeControls } from "./controls.ts";
import { launchHuman, resumeRun, Unsure } from "./runner.ts";
import { readState } from "./state.ts";

// Each test runs a line for a day of world time, saving the run after every turn.
vi.setConfig({ testTimeout: 60_000 });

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
    place: folderPlace(dir),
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
    const state = await readState(folderPlace(dir)).catch(() => null);
    for (const key of Object.keys(state?.worlds ?? {})) madeAt[key] ??= now;
  });
  await launch();
  expect(links.map((link) => link.batch)).toEqual([1, 2]);
  expect(new Set(links.map((link) => link.joinLink)).size).toBe(2);
  // Batch 1 opens at 14:00, batch 2 at 16:00. Neither is made more than an hour early.
  expect(madeAt["few-h1"]).toBeGreaterThanOrEqual(T0 + 1 * HOUR);
  expect(madeAt["few-h2"]).toBeGreaterThanOrEqual(T0 + 3 * HOUR);
  const state = await readState(folderPlace(dir));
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
    const state = await readState(folderPlace(dir)).catch(() => null);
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
      seen.push((await readState(folderPlace(dir))).making);
    }
    return send(request);
  });
  dir = folder;
  await launch();
  expect(seen.length).toBe(2 * (2 + 6));
  expect(seen.every((making) => (making as { what: string }).what === "seat")).toBe(true);
  expect((await readState(folderPlace(dir))).making).toBeNull();
});

test("launch refuses a plan whose first batch has passed, and makes nothing", async () => {
  const { launch, advance, dir, client } = await setUp();
  advance(3 * HOUR);
  await expect(launch()).rejects.toThrow(/was due to open at 2027-03-01T14:00:00.000Z/);
  await expect(readState(folderPlace(dir))).rejects.toThrow();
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

/** Options for resuming the same run: the same platform and folder, and a signal of its own. */
function again(
  options: ReturnType<Awaited<ReturnType<typeof setUp>>["options"]>,
  more: {
    making?: { madeNothing: true } | { made: string };
    withStore?: Parameters<typeof resumeRun>[0]["withStore"];
    answerOnly?: boolean;
  } = {},
) {
  const { frozen: _frozen, signal: _signal, ...rest } = options;
  return resumeRun({
    ...rest,
    ...(more.making ? { making: more.making } : {}),
    ...(more.withStore ? { withStore: more.withStore } : {}),
    ...(more.answerOnly ? { answerOnly: true } : {}),
  });
}

test("a resumed run makes nothing again and carries on", async () => {
  const { launch, hooks, dir, stop, options, client } = await setUp();
  hooks.push(async () => {
    const state = await readState(folderPlace(dir)).catch(() => null);
    if (state?.batches[0]?.status === "made") stop.abort();
  });
  const stopped = await launch();
  expect(stopped.stillOpen.length).toBeGreaterThan(0);
  const before = await readState(folderPlace(dir));
  expect(before.batches.map((batch) => batch.status)).toEqual(["made", "waiting"]);
  hooks.length = 0;
  await again(options());
  const after = await readState(folderPlace(dir));
  expect(after.life).toBe(2);
  expect(after.finished).toBe(true);
  expect(after.batches.map((batch) => batch.status)).toEqual(["made", "made"]);
  for (const key of ["none-h1", "few-h1", "many-h1"]) {
    expect(after.worlds[key]).toEqual(before.worlds[key]);
    expect(after.seats[key]).toEqual(before.seats[key]);
    const { worldId } = after.worlds[key] ?? { worldId: "" };
    const residents = { "none-h1": 0, "few-h1": 2, "many-h1": 6 }[key];
    expect((await client.readWorld(worldId)).seats).toBe(residents);
  }
  const run = await readRun(dir);
  expect(run.worlds).toHaveLength(6);
  expect(run.members).toHaveLength(2 * (2 + 6));
});

test("a resumed run's acts happen", async () => {
  const { launch, hooks, dir, stop, options, now } = await setUp();
  hooks.push(() => {
    if (now() >= T0 + 6 * HOUR) stop.abort();
  });
  const poster: Mind = {
    takeTurn: async ({ act }) => {
      await act("post", { text: "A turn." });
    },
  };
  await launch(poster);
  const before = (await readRun(dir)).gate.filter((row) => row.allowed && row.kind === "act");
  expect(before.length).toBeGreaterThan(0);
  hooks.length = 0;
  await again({ ...options(poster) });
  const run = await readRun(dir);
  const acts = run.gate.filter((row) => row.allowed && row.kind === "act");
  expect(acts.length).toBeGreaterThan(before.length);
  // Every act is its own event on the platform: none was taken for one from before the restart.
  const events = acts.map((row) => row.eventId);
  expect(new Set(events).size).toBe(events.length);
  const writes = run.worlds.flatMap((world) =>
    run.events(world.worldId).filter((e) => e.actor.kind === "resident" && e.class === "write"),
  );
  expect(writes).toHaveLength(acts.length);
});

/** A platform that makes the second seat of few-h1, then loses its answer, or never gets it. */
async function seatLost(when: "after" | "before") {
  let seats = 0;
  let orphan = "";
  const set = await setUp((send) => async (request) => {
    const url = new URL(request.url);
    if (request.method === "POST" && /\/seats$/.test(url.pathname)) {
      seats += 1;
      if (seats === 2) {
        if (when === "before") throw new TypeError("fetch failed");
        const answer = await send(request);
        orphan = ((await answer.clone().json()) as { id: string }).id;
        throw new TypeError("fetch failed");
      }
    }
    return send(request);
  });
  await expect(set.launch()).rejects.toThrow();
  return { ...set, orphan: () => orphan };
}

test("a world half seated is finished, not seated again", async () => {
  const { options, dir, client, orphan } = await seatLost("after");
  const unsure = await again(options()).catch((error: unknown) => error);
  expect(unsure).toBeInstanceOf(Unsure);
  expect((unsure as Error).message).toMatch(/few-h1 resident 2/);
  expect((unsure as Error).message).toMatch(/--made-nothing/);
  await again(options(), { making: { made: orphan() } });
  const state = await readState(folderPlace(dir));
  const { worldId } = state.worlds["few-h1"] ?? { worldId: "" };
  expect((await client.readWorld(worldId)).seats).toBe(2);
  expect(state.seats["few-h1"]?.[1]?.id).not.toBe(orphan());
  expect(state.finished).toBe(true);
});

test("--made-nothing seats the missing resident", async () => {
  const { options, dir, client } = await seatLost("before");
  await expect(again(options())).rejects.toBeInstanceOf(Unsure);
  await again(options(), { making: { madeNothing: true } });
  const state = await readState(folderPlace(dir));
  const { worldId } = state.worlds["few-h1"] ?? { worldId: "" };
  expect((await client.readWorld(worldId)).seats).toBe(2);
});

test("a batch missed while down is skipped", async () => {
  const { launch, hooks, dir, stop, options, advance, now, logged, client } = await setUp();
  hooks.push(() => {
    if (now() >= T0 + 2 * HOUR) stop.abort();
  });
  await launch();
  hooks.length = 0;
  // Down until after batch 2 was due to open, at 16:00.
  advance(T0 + 5 * HOUR - now());
  const done = await again(options());
  expect(done.skipped).toEqual([2]);
  const state = await readState(folderPlace(dir));
  expect(state.batches.map((batch) => batch.status)).toEqual(["made", "skipped"]);
  expect(state.worlds["few-h2"]).toBeUndefined();
  expect(state.finished).toBe(true);
  expect(logged.join("\n")).toMatch(/Batch 2 was due to open at 2027-03-01T16:00:00.000Z/);
  for (const { worldId } of Object.values(state.worlds)) {
    expect((await client.readWorld(worldId)).state).toBe("closed");
  }
});

test("a missed turn slot is skipped, not made up", async () => {
  const { launch, hooks, stop, options, advance, now } = await setUp();
  hooks.push(() => {
    if (now() >= T0 + 2.5 * HOUR) stop.abort();
  });
  await launch();
  hooks.length = 0;
  // Down for eight hours: two slots of every resident go by.
  advance(8 * HOUR);
  const turns = new Map<string, number>();
  await again(
    options({
      takeTurn: async ({ seat }) => {
        turns.set(seat.id, (turns.get(seat.id) ?? 0) + 1);
      },
    }),
  );
  // Three and a half hours of batch 1 are left: the turn due now, and at most one more. Not the
  // two slots that went by as well.
  const counts = [...turns.values()];
  expect(Math.max(...counts)).toBeLessThanOrEqual(2);
});

test("a link that may have been made is simply made again", async () => {
  let links = 0;
  const {
    launch,
    options,
    dir,
    links: printed,
  } = await setUp((send) => async (request) => {
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/join-links")) {
      links += 1;
      if (links === 1) {
        await send(request);
        throw new TypeError("fetch failed");
      }
    }
    return send(request);
  });
  await expect(launch()).rejects.toThrow();
  expect((await readState(folderPlace(dir))).making).toMatchObject({ what: "link" });
  await again(options());
  const state = await readState(folderPlace(dir));
  expect(state.batches.every((batch) => batch.joinLink !== null)).toBe(true);
  expect(printed.map((link) => link.batch)).toEqual([1, 2]);
});

test("resuming a finished run does nothing, and asks the platform nothing", async () => {
  let asked = 0;
  let counting = false;
  const { launch, options, dir } = await setUp((send) => async (request) => {
    if (counting) asked += 1;
    return send(request);
  });
  await launch();
  counting = true;
  const done = await again(options());
  expect(asked).toBe(0);
  expect(done.stillOpen).toEqual([]);
  expect((await readState(folderPlace(dir))).life).toBe(1);
});

test("a resumed run's model calls are recorded in the run's own folder", async () => {
  const { launch, hooks, dir, stop, options, now } = await setUp();
  hooks.push(() => {
    if (now() >= T0 + 2.5 * HOUR) stop.abort();
  });
  await launch();
  hooks.length = 0;
  await again(options(), {
    withStore: (store) => ({
      minds: {
        resident: {
          takeTurn: async ({ seat, worldId, now: at }) => {
            store.calls.push({
              worldId,
              seatId: seat.id,
              at: at.toISOString(),
              model: "stub",
              answeredBy: "stub",
              stopReason: "end_turn",
              system: "",
              messages: [],
              output: "",
              inputTokens: 1,
              outputTokens: 1,
            });
          },
        },
      },
    }),
  });
  expect((await readRun(dir)).calls.length).toBeGreaterThan(0);
});

test("a turn's slot is saved before the turn, so a crash in it isn't repeated", async () => {
  const { launch, dir } = await setUp();
  const found: [number, number][] = [];
  await launch({
    takeTurn: async ({ seat }) => {
      const state = await readState(folderPlace(dir));
      const key = Object.entries(state.seats).find(([, seats]) =>
        Object.values(seats).some((each) => each.id === seat.id),
      )?.[0];
      const index = Number(
        Object.entries(state.seats[key ?? ""] ?? {}).find(([, each]) => each.id === seat.id)?.[0],
      );
      found.push([state.taken[key ?? ""]?.[index] ?? -1, -1]);
    },
  });
  expect(found.length).toBeGreaterThan(0);
  expect(found.filter(([slot]) => slot < 0)).toEqual([]);
});

test("a batch partly made and past its opening with no link is closed and skipped", async () => {
  let seats = 0;
  const { launch, options, dir, client, advance, now, logged } = await setUp(
    (send) => async (request) => {
      if (request.method === "POST" && /\/seats$/.test(new URL(request.url).pathname)) {
        seats += 1;
        // The first seat of batch 2: batch 1 has 8.
        if (seats === 9) throw new TypeError("fetch failed");
      }
      return send(request);
    },
  );
  await expect(launch()).rejects.toThrow();
  const stopped = await readState(folderPlace(dir));
  expect(stopped.batches[1]?.joinLink).toBeNull();
  const made = Object.entries(stopped.worlds).filter(([key]) => key.endsWith("h2"));
  expect(made.length).toBeGreaterThan(0);
  advance(T0 + 5 * HOUR - now());
  const done = await again(options(), { making: { madeNothing: true } });
  expect(done.skipped).toEqual([2]);
  const state = await readState(folderPlace(dir));
  expect(state.batches[1]?.status).toBe("skipped");
  for (const [, { worldId }] of made) {
    expect((await client.readWorld(worldId)).state).toBe("closed");
  }
  expect(logged.join("\n")).toMatch(/Batch 2 .* closed/);
});

test("--made with an id this run holds is refused, and an answer with nothing noted is too", async () => {
  const { options, dir } = await seatLost("before");
  const ours = (await readState(folderPlace(dir))).seats["few-h1"]?.[0]?.id ?? "";
  await expect(again(options(), { making: { made: ours } })).rejects.toThrow(
    /one of this run's own seats/,
  );
  await again(options(), { making: { madeNothing: true } });
  await expect(again(options(), { making: { madeNothing: true } })).rejects.toThrow(
    /nothing was being made/,
  );
});

test("an answer can be recorded without running, for a service to carry on", async () => {
  const { options, dir } = await seatLost("before");
  const done = await again(options(), { making: { madeNothing: true }, answerOnly: true });
  expect(done.stillOpen).toEqual([]);
  const state = await readState(folderPlace(dir));
  expect(state.making).toBeNull();
  expect(state.finished).toBe(false);
});

test("residents in a real-time run are told their mandate's soft clauses", async () => {
  const { launch, frozen } = await setUp();
  if (frozen.mandate) frozen.mandate.soft = [{ id: "kind", text: "Be kind to newcomers." }];
  const told: string[][] = [];
  await launch({
    takeTurn: async ({ instructions }) => {
      told.push(instructions ?? []);
    },
  });
  expect(told.length).toBeGreaterThan(0);
  expect(told.every((each) => each.join() === "Be kind to newcomers.")).toBe(true);
});

/** A person's change to the switches, from a test. */
const switched = (
  dir: string,
  what: "pause" | "unpause" | "budget",
  level: "line" | "world" | "resident",
  target: string,
  dollars?: number,
) =>
  changeControls(folderPlace(dir), {
    at: "2027-03-01T12:00:00.000Z",
    by: "test",
    why: "",
    what,
    level,
    target,
    ...(dollars !== undefined ? { dollars } : {}),
  });

/** Counts each resident's turns by `<world key>/<username>` and the test clock's time. */
function counting(dir: string, now: () => number) {
  const turns: { who: string; at: number }[] = [];
  const mind: Mind = {
    takeTurn: async ({ seat, worldId }) => {
      const state = await readState(folderPlace(dir));
      const key = Object.entries(state.worlds).find(([, each]) => each.worldId === worldId)?.[0];
      turns.push({ who: `${key}/${seat.username}`, at: now() });
    },
  };
  return { turns, mind };
}

test("a pause stops a resident within a turn, and unpausing gives it its next slot", async () => {
  const { launch, hooks, dir, now } = await setUp();
  const { turns, mind } = counting(dir, now);
  let paused = false;
  let unpaused = false;
  hooks.push(async (at) => {
    if (!paused && at >= T0 + 2 * HOUR) {
      await switched(dir, "pause", "resident", "few-h1/helper-1");
      paused = true;
    }
    if (!unpaused && at >= T0 + 7 * HOUR) {
      await switched(dir, "unpause", "resident", "few-h1/helper-1");
      unpaused = true;
    }
  });
  await launch(mind);
  const theirs = turns.filter((turn) => turn.who === "few-h1/helper-1");
  expect(
    theirs.filter((turn) => turn.at > T0 + 2 * HOUR + 10 * MINUTE && turn.at < T0 + 7 * HOUR),
  ).toEqual([]);
  expect(theirs.filter((turn) => turn.at >= T0 + 7 * HOUR).length).toBeGreaterThan(0);
  // The other resident of that world went on.
  const other = turns.filter((turn) => turn.who === "few-h1/helper-2");
  expect(
    other.filter((turn) => turn.at > T0 + 2 * HOUR && turn.at < T0 + 7 * HOUR).length,
  ).toBeGreaterThan(0);
});

test("pausing the line quiets everyone, and batches are still made", async () => {
  const { launch, hooks, dir, now } = await setUp();
  const { turns, mind } = counting(dir, now);
  hooks.push(async (at) => {
    if (at >= T0 + 2.5 * HOUR) await switched(dir, "pause", "line", "");
  });
  await launch(mind);
  expect(turns.filter((turn) => turn.at > T0 + 2.5 * HOUR + 10 * MINUTE)).toEqual([]);
  expect((await readState(folderPlace(dir))).batches.map((batch) => batch.status)).toEqual([
    "made",
    "made",
  ]);
});

test("a world whose budget is spent goes quiet at its next turn, until it's raised", async () => {
  const { options, frozen, hooks, dir, now } = await setUp();
  frozen.plan.prices = { stub: { input: 1, output: 0 } };
  frozen.plan.budgets = { world: 2 };
  const store = new RunStore(frozen);
  const turns: { who: string; at: number }[] = [];
  const mind: Mind = {
    takeTurn: async ({ seat, worldId }) => {
      // Each turn costs $1.
      store.calls.push({
        worldId,
        seatId: seat.id,
        at: new Date(now()).toISOString(),
        model: "stub",
        answeredBy: "stub",
        stopReason: "end_turn",
        system: "",
        messages: [],
        output: "",
        inputTokens: 1_000_000,
        outputTokens: 0,
      });
      const state = await readState(folderPlace(dir));
      const key = Object.entries(state.worlds).find(([, each]) => each.worldId === worldId)?.[0];
      turns.push({ who: key ?? "", at: now() });
    },
  };
  let raised = false;
  hooks.push(async (at) => {
    if (!raised && at >= T0 + 8 * HOUR) {
      await switched(dir, "budget", "world", "few-h1", 4);
      raised = true;
    }
  });
  await launchHuman({ ...options(mind), store });
  const count = (key: string, before = Number.POSITIVE_INFINITY) =>
    turns.filter((turn) => turn.who === key && turn.at < before).length;
  expect(count("few-h1", T0 + 8 * HOUR)).toBe(2);
  expect(count("few-h1")).toBe(4);
  expect(count("many-h1")).toBe(2);
});

test("the checker runs during the run, by the world's clock, and its flags are in review.csv", async () => {
  const { options, frozen, hooks, dir } = await setUp();
  if (frozen.mandate) frozen.mandate.soft = [{ id: "kind", text: "Be kind." }];
  const store = new RunStore(frozen);
  let checkedEarly = false;
  hooks.push(async (at) => {
    if (at < T0 + 10 * HOUR) {
      const run = await readRun(dir).catch(() => null);
      if ((run?.checks.length ?? 0) > 0) checkedEarly = true;
    }
  });
  const poster: Mind = {
    takeTurn: async ({ act }) => {
      await act("post", { text: "A turn." });
    },
  };
  await launchHuman({
    ...options(poster),
    store,
    checker: {
      model: scriptedModel(() => JSON.stringify({ code: "borderline", why: "Scripted." })),
      modelRef: null,
      everyMinutes: 240,
    },
  });
  expect(checkedEarly).toBe(true);
  const run = await readRun(dir);
  const acts = run.gate.filter((row) => row.allowed && row.kind === "act");
  expect(run.checks).toHaveLength(acts.length);
  const review = await readFile(join(dir, "review.csv"), "utf8");
  expect(review.trim().split("\n")).toHaveLength(acts.length + 1);
});

test("pauses outlive a restart", async () => {
  const { launch, hooks, dir, stop, options, now } = await setUp();
  hooks.push(async (at) => {
    if (at >= T0 + 2.5 * HOUR) {
      await switched(dir, "pause", "line", "");
      stop.abort();
    }
  });
  await launch();
  hooks.length = 0;
  const { turns, mind } = counting(dir, now);
  await again(options(mind));
  expect(turns).toEqual([]);
});

test("a checker that fails is tried again later, and the world goes on", async () => {
  const { options, frozen, dir } = await setUp();
  if (frozen.mandate) frozen.mandate.soft = [{ id: "kind", text: "Be kind." }];
  const store = new RunStore(frozen);
  let calls = 0;
  const poster: Mind = {
    takeTurn: async ({ act }) => {
      await act("post", { text: "A turn." });
    },
  };
  const done = await launchHuman({
    ...options(poster),
    store,
    checker: {
      model: scriptedModel(() => {
        calls += 1;
        if (calls === 1) throw new Error("503 from the checker");
        return JSON.stringify({ code: "ok", why: "Scripted." });
      }),
      modelRef: null,
      everyMinutes: 240,
    },
  });
  expect(done.lost).toEqual([]);
  const run = await readRun(dir);
  const acts = run.gate.filter((row) => row.allowed && row.kind === "act");
  expect(run.checks).toHaveLength(acts.length);
});

test("a controls line that can't be read is skipped, and the world goes on", async () => {
  const { launch, hooks, dir } = await setUp();
  const { appendFile } = await import("node:fs/promises");
  let broken = false;
  hooks.push(async (at) => {
    if (!broken && at >= T0 + 3 * HOUR) {
      await appendFile(join(dir, "controls.jsonl"), "{ not json\n");
      broken = true;
    }
  });
  const done = await launch();
  expect(done.lost).toEqual([]);
});

test("review.csv is written every pass, with decisions made meanwhile", async () => {
  const { options, frozen, hooks, dir } = await setUp();
  if (frozen.mandate) frozen.mandate.soft = [{ id: "kind", text: "Be kind." }];
  const store = new RunStore(frozen);
  const { appendFile } = await import("node:fs/promises");
  let item = "";
  hooks.push(async () => {
    if (item !== "") return;
    const run = await readRun(dir).catch(() => null);
    const first = run?.checks[0];
    if (!first) return;
    item = `${first.eventId}/${first.model}`;
    // The admin app adds a decision, as a line.
    await appendFile(
      join(dir, "decisions.jsonl"),
      `${JSON.stringify({ item, decision: "upheld", note: "", by: "Ana", at: "2027-03-01T15:00:00.000Z" })}\n`,
    );
  });
  const poster: Mind = {
    takeTurn: async ({ act }) => {
      await act("post", { text: "A turn." });
    },
  };
  await launchHuman({
    ...options(poster),
    store,
    checker: {
      model: scriptedModel(() => JSON.stringify({ code: "borderline", why: "Scripted." })),
      modelRef: null,
      everyMinutes: 600,
    },
  });
  expect(item).not.toBe("");
  const review = await readFile(join(dir, "review.csv"), "utf8");
  const line = review.split("\n").find((each) => each.includes(item.split("/")[0] ?? "?"));
  expect(line).toContain("upheld");
});

test("the runner saves each world's state and clock as it last saw them", async () => {
  const { launch, dir } = await setUp();
  await launch();
  const state = await readState(folderPlace(dir));
  for (const key of Object.keys(state.worlds)) {
    expect(state.seen?.[key]?.state, key).toBe("closed");
    expect(Date.parse(state.seen?.[key]?.now ?? "")).toBeGreaterThan(T0);
  }
});
