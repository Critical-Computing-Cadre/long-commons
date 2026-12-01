import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RulesFile, type Traits } from "@long-commons/norms";
import { beforeAll, expect, test } from "vitest";
import type { GateResult } from "../gate/gate.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import type { LinesFile } from "../plan/schema.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { NORMS_PLAN } from "../testing.ts";
import { rng, type Turn } from "./mind.ts";
import { thresholdMind } from "./threshold.ts";

const LINES: LinesFile = {
  offenses: ["Offense one.", "Offense two."],
  objections: ["Objection one.", "Objection two."],
  reacts: { approve: "like", disapprove: "downvote" },
};

const RULES = RulesFile.parse({
  name: "test",
  version: 1,
  start: { belief: 0.2 },
  memory: 0,
  norm: { form: "linear" },
  followers: { offend: { dist: "fixed", value: 0.6 }, object: { dist: "fixed", value: 0.6 } },
  written: 1,
});

const NOW = new Date("2027-01-05T18:00:00Z");
const HOUR = 3_600_000;

interface Item {
  id: string;
  text: string;
  hoursAgo: number;
  downs?: number;
  replies?: Item[];
}

function forum(items: Item[]) {
  const acts: { action: string; input: Record<string, unknown> }[] = [];
  const looks: { action: string; input: Record<string, unknown> }[] = [];
  const show = (item: Item) => ({
    id: item.id,
    by: { username: "someone", pseudonym: "p_someone" },
    text: item.text,
    at: new Date(NOW.getTime() - item.hoursAgo * HOUR).toISOString(),
    likes: 0,
    downs: item.downs ?? 0,
    replies: item.replies?.length ?? 0,
  });
  const ok = (result: unknown): Promise<GateResult> =>
    Promise.resolve({ ok: true, result, eventId: null });
  const turn = (traits: Traits, seat = "seat_1"): Turn => ({
    seat: { id: seat, username: "ana", kind: "stand-in" },
    worldId: "w1",
    persona: "",
    goals: [],
    traits,
    now: NOW,
    acts: 1,
    first: false,
    catalog: [],
    rng: rng("test"),
    look: (action, input) => {
      looks.push({ action, input });
      if (action === "read_feed") {
        const limit = (input.limit as number | undefined) ?? 20;
        return ok({ posts: items.slice(0, limit).map(show) });
      }
      const post = items.find((item) => item.id === input.post);
      return ok({ post: post && show(post), replies: (post?.replies ?? []).map(show) });
    },
    act: (action, input) => {
      acts.push({ action, input });
      return ok({ id: `made${acts.length}` });
    },
  });
  return { turn, acts, looks };
}

let frozen: FrozenPlan;
beforeAll(async () => {
  frozen = await loadPlan(NORMS_PLAN);
});

const follower: Traits = { type: "follower", offend: 0.6, object: 0.6 };

test("a follower's belief is the share of objections it sees", async () => {
  const store = new RunStore(frozen);
  const { turn } = forum([
    {
      id: "o1",
      text: "Offense one.",
      hoursAgo: 2,
      replies: [{ id: "x1", text: "Objection one.", hoursAgo: 1 }],
    },
    {
      id: "n1",
      text: "Something else.",
      hoursAgo: 3,
      replies: [{ id: "x9", text: "Not an objection.", hoursAgo: 1 }],
    },
  ]);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
  expect(store.beliefs).toHaveLength(1);
  expect(store.beliefs[0]).toMatchObject({ worldId: "w1", belief: 0.5, offended: true });
});

test("downs on an offense count as objections", async () => {
  const store = new RunStore(frozen);
  const { turn } = forum([{ id: "o1", text: "Offense one.", hoursAgo: 2, downs: 3 }]);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
  expect(store.beliefs[0]?.belief).toBe(0.75);
});

test("what's older than a day is out of sight, and exactly a day is in it", async () => {
  const store = new RunStore(frozen);
  const { turn } = forum([
    { id: "o1", text: "Offense one.", hoursAgo: 24, downs: 1 },
    { id: "o2", text: "Offense two.", hoursAgo: 25 },
  ]);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
  expect(store.beliefs[0]?.belief).toBe(0.5);
});

test("a troll posts an offense line, and a Samaritan objects to it once", async () => {
  const store = new RunStore(frozen);
  const troll = forum([]);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(
    troll.turn({ type: "troll", offend: 1, object: 1 }),
  );
  expect(troll.acts).toHaveLength(1);
  expect(troll.acts[0]?.action).toBe("post");
  expect(LINES.offenses).toContain(troll.acts[0]?.input.text);

  const mind = thresholdMind({ rules: RULES, lines: LINES, store });
  const seen = forum([{ id: "o1", text: "Offense one.", hoursAgo: 1 }]);
  const samaritan: Traits = { type: "samaritan", offend: 0, object: 0 };
  await mind.takeTurn(seen.turn(samaritan));
  await mind.takeTurn(seen.turn(samaritan));
  expect(seen.acts).toHaveLength(1);
  expect(seen.acts[0]).toMatchObject({ action: "reply", input: { to: "o1" } });
  expect(LINES.objections).toContain(seen.acts[0]?.input.text);
});

test("a one-click objection is the lines' disapproval, and approving is their approval", async () => {
  const store = new RunStore(frozen);
  const oneClick = RulesFile.parse({ ...RULES, written: 0 });
  const { turn, acts } = forum([
    {
      id: "o1",
      text: "Offense one.",
      hoursAgo: 1,
      replies: [{ id: "x1", text: "Objection two.", hoursAgo: 1 }],
    },
  ]);
  await thresholdMind({ rules: oneClick, lines: LINES, store }).takeTurn(
    turn({ type: "samaritan", offend: 0, object: 0 }),
  );
  expect(acts).toEqual([
    { action: "downvote", input: { on: "o1" } },
    { action: "like", input: { on: "x1" } },
  ]);
});

test("with more than fifty posts it counts the fifty it's shown, and the turn ends", async () => {
  const store = new RunStore(frozen);
  const many = Array.from({ length: 60 }, (_, i) => ({
    id: `o${i}`,
    text: "Offense one.",
    hoursAgo: 1,
  }));
  const { turn, looks } = forum(many);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
  expect(looks[0]).toEqual({ action: "read_feed", input: { limit: 50 } });
  expect(looks.filter((look) => look.action === "read_thread")).toHaveLength(50);
  expect(store.beliefs).toHaveLength(1);
});

test("a member without traits does nothing", async () => {
  const store = new RunStore(frozen);
  const { turn, acts, looks } = forum([{ id: "o1", text: "Offense one.", hoursAgo: 1 }]);
  const { traits: _, ...bare } = turn(follower);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(bare);
  expect(acts).toEqual([]);
  expect(looks).toEqual([]);
});

test("beliefs are written with the run and read back unchanged", async () => {
  const store = new RunStore(frozen);
  const { turn } = forum([{ id: "o1", text: "Offense one.", hoursAgo: 1 }]);
  await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
  const dir = await mkdtemp(join(tmpdir(), "beliefs-"));
  await writeRun(store, dir);
  expect((await readRun(dir)).beliefs).toEqual(store.beliefs);
  await rm(dir, { recursive: true });
});

test("a member doesn't approve of its own objection", async () => {
  const store = new RunStore(frozen);
  const mind = thresholdMind({ rules: RULES, lines: LINES, store });
  const samaritan: Traits = { type: "samaritan", offend: 0, object: 0 };
  const first = forum([{ id: "o1", text: "Offense one.", hoursAgo: 2 }]);
  await mind.takeTurn(first.turn(samaritan));
  expect(first.acts).toEqual([{ action: "reply", input: { to: "o1", text: expect.any(String) } }]);
  const later = forum([
    {
      id: "o1",
      text: "Offense one.",
      hoursAgo: 3,
      replies: [{ id: "made1", text: "Objection one.", hoursAgo: 1 }],
    },
  ]);
  await mind.takeTurn(later.turn(samaritan));
  expect(later.acts).toEqual([]);
});
