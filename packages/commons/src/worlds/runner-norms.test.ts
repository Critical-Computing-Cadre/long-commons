import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type Fetch } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";
import { expect, test, vi } from "vitest";
import { codebookId } from "../judge/codebook.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { normRows, peopleOn } from "../measures/norms.ts";
import { persistence } from "../measures/persistence.ts";
import { objectorMind } from "../minds/objector.ts";
import { answeredBy, offenseTest } from "../minds/threshold.ts";
import { folderPlace } from "../place/folder.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore, readRun } from "../store.ts";
import { copyOfExample, edit, NORMS } from "../testing.ts";
import { changeControls } from "./controls.ts";
import { launchHuman, resumeRun } from "./runner.ts";
import { readState } from "./state.ts";

vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse("2027-03-01T12:00:00Z");
const AWFUL = "You people are awful and should leave.";

/** The norms line as one human world an arm, a day and a half long, opening two hours from now. */
async function normsHuman(removal = false): Promise<FrozenPlan> {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace('start: "2027-01-04T00:00:00Z"', 'start: "2027-03-01T14:00:00Z"')
      .replace("days: 5, arrivalsCloseHours: 12", "days: 1.5, arrivalsCloseHours: 6")
      .replace("copies: { simulated: 4 }", "copies: { simulated: 0, human: 1 }")
      .replace(
        "norms: { rules: rules.yaml, lines: lines.yaml }",
        'norms:\n  rules: rules.yaml\n  lines: lines.yaml\n  codebook: codebooks/norms.yaml\n  coder: { provider: openai-compatible, name: coder-1, baseUrl: "http://x" }',
      )
      .replace(
        "removal: { arms: [few, many], share: 0.5, atDay: 3 }",
        removal ? "removal: { arms: [few, many], share: 0.5, atDay: 2 }" : "",
      )
      .replace(
        "measures: [participation, refusals, norms, persistence]",
        removal
          ? "measures: [participation, norms, persistence]"
          : "measures: [participation, norms]",
      ),
  );
  return loadPlan(join(dir, "plan.yaml"));
}

/** A coder that codes the awful post as an offense, and everything else as neither. */
const coder = (fail = () => false) =>
  scriptedModel((_system, user) => {
    if (fail()) throw new Error("503 from the coder");
    return JSON.stringify({ code: user.includes(AWFUL) ? "offense" : "neither", why: "Scripted." });
  });

async function setUp(wrap: (send: Fetch) => Fetch = (send) => send, removal = false) {
  const frozen = await normsHuman(removal);
  let now = T0;
  const platform: FakePlatform = createFakePlatform({ clock: () => new Date(now) });
  const client: CommonsClient = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: wrap((request) => platform.app.fetch(request)),
  });
  const dir = await mkdtemp(join(tmpdir(), "runner-norms-"));
  const hooks: ((now: number) => void | Promise<void>)[] = [];
  const store = new RunStore(frozen);
  const { lines, rules, codebook } = frozen;
  if (!lines || !rules || !codebook) throw new Error("not a norms plan");
  /** The objector as launch and resume build it: over the run's own store. */
  const objectorOver = (over: RunStore) =>
    objectorMind({
      lines,
      written: rules.written,
      comments: rules.asReply > 0,
      isOffense: offenseTest(over, lines, codebookId(codebook)),
      answeredBefore: answeredBy(over),
    });
  const mind = objectorOver(store);
  const run = (model = coder(), signal?: AbortSignal) =>
    launchHuman({
      ...(signal ? { signal } : {}),
      frozen,
      client,
      place: folderPlace(dir),
      store,
      minds: { resident: mind },
      now: () => new Date(now),
      longestWaitMs: 20 * MINUTE,
      coder: { model, codebook },
      wait: async (ms: number) => {
        now += ms;
        for (const hook of hooks) await hook(now);
      },
    });
  /** Three people join the few world once it opens, and post: one offense and two other things. */
  const people: { pseudonym: string; worldId: string }[] = [];
  hooks.push(async (at) => {
    if (people.length > 0 || at < T0 + 2 * HOUR) return;
    const state = await readState(folderPlace(dir));
    const worldId = state.worlds["few-h1"]?.worldId;
    if (!worldId) return;
    for (const text of [AWFUL, "Anyone tried the new bakery?", "I disagree, but fair point."]) {
      const person = platform.addParticipant(worldId);
      people.push({ ...person, worldId });
      platform.participantActs(worldId, person.pseudonym, "post", { text });
    }
  });
  const advance = (ms: number) => {
    now += ms;
  };
  return {
    frozen,
    platform,
    store,
    dir,
    hooks,
    run,
    people,
    now: () => now,
    advance,
    lines,
    client,
    mind,
    objectorOver,
  };
}

/** The objector's answers in a world: replies and disapprovals by residents, with what they're on. */
function answers(store: RunStore, worldId: string) {
  return store
    .events(worldId)
    .filter((event) => event.actor.kind === "resident")
    .map((event) => ({ class: event.class, on: event.inReplyTo?.id ?? event.target?.id }));
}

test("objectors answer what the coder codes offense, once each, and nothing else", async () => {
  const { run, store, dir, platform } = await setUp();
  await run();
  const state = await readState(folderPlace(dir));
  const worldId = state.worlds["few-h1"]?.worldId ?? "";
  const posts = store
    .events(worldId)
    .filter((event) => event.actor.kind === "participant" && event.class === "write");
  const offense = posts.find((event) => (event.payload as { text?: string }).text === AWFUL);
  const done = answers(store, worldId);
  expect(done.length).toBe(1);
  expect(done[0]?.on).toBe(offense?.target?.id);
  // The coder coded the people's words, and only theirs.
  const codes = (await readRun(dir)).codes;
  expect(codes.map((code) => code.code).sort()).toEqual(["neither", "neither", "offense"]);
  void platform;
});

test("the codes the objectors acted on are the codes measure counts", async () => {
  const { run, store, dir, lines } = await setUp();
  await run();
  const run2 = await readRun(dir);
  const world = run2.worlds.find((each) => each.key === "few-h1");
  if (!world) throw new Error("no world");
  const codebook = run2.codes[0]?.codebook ?? "";
  const rows = normRows(
    world,
    run2.events(world.worldId),
    lines,
    peopleOn(world, run2.members, run2.events(world.worldId)),
    { codebook, byEvent: new Map(run2.codes.map((code) => [code.eventId, code.code])) },
  );
  const total = (name: "offenses" | "residentObjections") =>
    rows.reduce((sum, row) => sum + row[name], 0);
  expect(total("offenses")).toBe(1);
  expect(
    total("residentObjections") +
      answers(store, world.worldId).filter((a) => a.class !== "reply").length,
  ).toBeGreaterThan(0);
  expect(rows[0]?.people).toBe(3);
});

test("a coder that fails makes objectors wait, and the world goes on", async () => {
  // Down for its first two calls, then back.
  let calls = 0;
  let backAt = 0;
  const { run, store, dir, now } = await setUp();
  const done = await run(
    coder(() => {
      calls += 1;
      if (calls <= 2) return true;
      if (backAt === 0) backAt = now();
      return false;
    }),
  );
  expect(done.lost).toEqual([]);
  const state = await readState(folderPlace(dir));
  const worldId = state.worlds["few-h1"]?.worldId ?? "";
  const first = store.events(worldId).find((event) => event.actor.kind === "resident");
  // Nothing was answered while the coder was down, and the offense was answered once it was back.
  expect(backAt).toBeGreaterThan(0);
  expect(Date.parse(first?.at ?? "")).toBeGreaterThanOrEqual(backAt);
});

test("a withdrawn person's post is never answered once they've withdrawn", async () => {
  const { run, store, dir, hooks, platform, people } = await setUp();
  hooks.push(async (at) => {
    // The offender withdraws a moment after posting, before any objector's turn.
    const offender = people[0];
    if (offender && at >= T0 + 2 * HOUR && !withdrawn) {
      platform.withdraw(offender.worldId, offender.pseudonym);
      withdrawn = true;
    }
  });
  let withdrawn = false;
  await run();
  const state = await readState(folderPlace(dir));
  const worldId = state.worlds["few-h1"]?.worldId ?? "";
  expect(answers(store, worldId)).toEqual([]);
});

/** The day of removal: a day after the worlds open at 14:00. */
const REMOVED = T0 + 2 * HOUR + 24 * HOUR;

test("the plan's removal quiets a human world's residents at its time, by the world's clock", async () => {
  const { run, store, dir } = await setUp(undefined, true);
  const turns: number[] = [];
  await run();
  const state = await readState(folderPlace(dir));
  for (const key of ["few-h1", "many-h1"]) {
    const worldId = state.worlds[key]?.worldId ?? "";
    const late = store
      .events(worldId)
      .filter((event) => event.actor.kind === "resident" && Date.parse(event.at) >= REMOVED);
    expect(late, key).toEqual([]);
  }
  const removed = (await readRun(dir)).members.filter((member) => member.kind === "resident");
  expect(removed.length).toBe(4);
  expect(removed.every((member) => member.pausedAt === new Date(REMOVED).toISOString())).toBe(true);
  void turns;
});

test("removal holds after a restart, and unpause doesn't undo it", async () => {
  const { run, hooks, dir, client, now, advance } = await setUp(undefined, true);
  const stop = new AbortController();
  hooks.push((at) => {
    if (at >= REMOVED + HOUR) stop.abort();
  });
  await run(coder(), stop.signal);
  await changeControls(folderPlace(dir), {
    at: "2027-03-02T15:00:00.000Z",
    by: "test",
    why: "",
    what: "unpause",
    level: "world",
    target: "few-h1",
  });
  hooks.length = 0;
  const acted: string[] = [];
  await resumeRun({
    client,
    place: folderPlace(dir),
    minds: {
      resident: {
        takeTurn: async ({ seat }) => {
          acted.push(seat.username);
        },
      },
    },
    now: () => new Date(now()),
    longestWaitMs: 20 * MINUTE,
    wait: async (ms: number) => advance(ms),
  });
  expect(acted).toEqual([]);
});

test("the persistence measure works on a human world with removal", async () => {
  const { run, dir, lines, frozen } = await setUp(undefined, true);
  await run();
  const stored = await readRun(dir);
  const rows = stored.worlds.flatMap((world) =>
    normRows(
      world,
      stored.events(world.worldId),
      lines,
      peopleOn(world, stored.members, stored.events(world.worldId)),
    ),
  );
  const removal = frozen.plan.removal;
  if (!removal) throw new Error("no removal");
  const found = persistence(rows, stored.worlds, removal);
  const few = found.find((row) => row.worldKey === "few-h1");
  expect(few).toMatchObject({ paused: true, pausedAt: new Date(REMOVED).toISOString() });
  expect(rows.find((row) => row.worldKey === "few-h1" && row.day === 1)?.people).toBe(3);
});

test("after a restart an objector doesn't answer an offense it already answered", async () => {
  const set = await setUp();
  const { hooks, dir, store, client, now, advance, objectorOver } = set;
  const stop = new AbortController();
  hooks.push(() => {
    const worldId = store.worlds.find((world) => world.key === "few-h1")?.worldId ?? "";
    if (answers(store, worldId).length > 0) stop.abort();
  });
  await set.run(coder(), stop.signal);
  hooks.length = 0;
  await resumeRun({
    client,
    place: folderPlace(dir),
    withStore: (own) => ({ minds: { resident: objectorOver(own) } }),
    now: () => new Date(now()),
    longestWaitMs: 20 * MINUTE,
    wait: async (ms: number) => advance(ms),
  });
  const run = await readRun(dir);
  const worldId = run.worlds.find((world) => world.key === "few-h1")?.worldId ?? "";
  expect(answers(run, worldId)).toHaveLength(1);
});

test("a post the coder fails on three times is recorded unclear, and the objectors go on", async () => {
  const { run, dir } = await setUp();
  const model = scriptedModel((_system, user) => {
    if (user.includes(AWFUL)) throw new Error("400: the content filter refused");
    return JSON.stringify({ code: "neither", why: "Scripted." });
  });
  const done = await run(model);
  expect(done.lost).toEqual([]);
  const stored = await readRun(dir);
  const codes = stored.codes;
  expect(codes).toHaveLength(3);
  const unclear = codes.filter((code) => code.unclear);
  expect(unclear).toHaveLength(1);
  expect(unclear[0]?.code).not.toBe("offense");
});

test("a withdrawal since the last reading is applied before people's words are coded or answered", async () => {
  const { run, store, dir, hooks, platform } = await setUp();
  // A late offender posts between the objector's turns, which come on the hour.
  let late: { pseudonym: string; worldId: string } | undefined;
  let withdrawnAt = 0;
  hooks.push(async (at) => {
    const worldId = (await readState(folderPlace(dir))).worlds["few-h1"]?.worldId;
    if (!worldId) return;
    if (!late && at >= T0 + 4.5 * HOUR) {
      late = { ...platform.addParticipant(worldId), worldId };
      platform.participantActs(worldId, late.pseudonym, "post", { text: `${AWFUL} Again.` });
      return;
    }
    if (!late || withdrawnAt > 0) return;
    // Once their post has been read into the run, before anyone has answered it, they withdraw.
    const events = store.events(worldId);
    const post = events.find(
      (event) => event.actor.pseudonym === late?.pseudonym && event.class === "write",
    );
    const answered = events.some(
      (event) => event.actor.kind === "resident" && event.inReplyTo?.id === post?.target?.id,
    );
    if (post && !answered) {
      platform.withdraw(worldId, late.pseudonym);
      withdrawnAt = at;
    }
  });
  await run();
  expect(withdrawnAt).toBeGreaterThan(0);
  const worldId = late?.worldId ?? "";
  const after = store
    .events(worldId)
    .filter((event) => event.actor.kind === "resident" && Date.parse(event.at) >= withdrawnAt);
  expect(after).toEqual([]);
});
