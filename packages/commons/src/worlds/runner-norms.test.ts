import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type Fetch } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";
import { expect, test, vi } from "vitest";
import { codebookId } from "../judge/codebook.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { normRows, peopleOn } from "../measures/norms.ts";
import { objectorMind } from "../minds/objector.ts";
import { offenseTest } from "../minds/threshold.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore, readRun } from "../store.ts";
import { copyOfExample, edit, NORMS } from "../testing.ts";
import { launchHuman } from "./runner.ts";
import { readState } from "./state.ts";

vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse("2027-03-01T12:00:00Z");
const AWFUL = "You people are awful and should leave.";

/** The norms line as one human world an arm, a day and a half long, opening two hours from now. */
async function normsHuman(): Promise<FrozenPlan> {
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
      .replace("removal: { arms: [few, many], share: 0.5, atDay: 3 }", "")
      .replace(
        "measures: [participation, refusals, norms, persistence]",
        "measures: [participation, norms]",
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

async function setUp(wrap: (send: Fetch) => Fetch = (send) => send) {
  const frozen = await normsHuman();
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
  const mind = objectorMind({
    lines,
    written: rules.written,
    comments: rules.asReply > 0,
    isOffense: offenseTest(store, lines, codebookId(codebook)),
  });
  const run = (model = coder()) =>
    launchHuman({
      frozen,
      client,
      dir,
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
    const state = await readState(dir);
    const worldId = state.worlds["few-h1"]?.worldId;
    if (!worldId) return;
    for (const text of [AWFUL, "Anyone tried the new bakery?", "I disagree, but fair point."]) {
      const person = platform.addParticipant(worldId);
      people.push({ ...person, worldId });
      platform.participantActs(worldId, person.pseudonym, "post", { text });
    }
  });
  return { frozen, platform, store, dir, hooks, run, people, now: () => now, lines };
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
  const state = await readState(dir);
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
  let failing = true;
  const { run, store, dir, hooks } = await setUp();
  hooks.push((at) => {
    if (at >= T0 + 8 * HOUR) failing = false;
  });
  const done = await run(coder(() => failing));
  expect(done.lost).toEqual([]);
  const state = await readState(dir);
  const worldId = state.worlds["few-h1"]?.worldId ?? "";
  const first = store.events(worldId).find((event) => event.actor.kind === "resident");
  // Nothing was answered while the coder was down, and the offense was answered once it was back.
  expect(Date.parse(first?.at ?? "")).toBeGreaterThanOrEqual(T0 + 8 * HOUR);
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
  const state = await readState(dir);
  const worldId = state.worlds["few-h1"]?.worldId ?? "";
  expect(answers(store, worldId)).toEqual([]);
});
