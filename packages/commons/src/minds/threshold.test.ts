import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RulesFile, type Traits } from "@long-commons/norms";
import { beforeAll, describe, expect, test } from "vitest";
import type { GateResult } from "../gate/gate.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import type { LinesFile } from "../plan/schema.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { NORMS_PLAN } from "../testing.ts";
import { rng, type Turn } from "./mind.ts";
import { objectorMind } from "./objector.ts";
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
  /** As the forum shows a comment folded below its line: no words, no author, no replies. */
  folded?: boolean;
}

function forum(items: Item[]) {
  const acts: { action: string; input: Record<string, unknown> }[] = [];
  const looks: { action: string; input: Record<string, unknown> }[] = [];
  const at = (item: Item) => new Date(NOW.getTime() - item.hoursAgo * HOUR).toISOString();
  const show = (item: Item) =>
    item.folded ? { id: item.id, folded: true, at: at(item) } : { ...shown(item), folded: false };
  const shown = (item: Item) => ({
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
      const find = (from: Item[]): Item | undefined => {
        for (const item of from) {
          if (item.id === input.post) return item;
          const inside = find(item.replies ?? []);
          if (inside) return inside;
        }
        return undefined;
      };
      const post = find(items);
      const replies = post?.folded ? [] : (post?.replies ?? []);
      return ok({ post: post && show(post), replies: replies.map(show) });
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

describe("folding", () => {
  const COMMENTS = RulesFile.parse({ ...RULES, asReply: 1 });
  const neutral = (id: string, hoursAgo: number, replies: Item[] = []): Item => ({
    id,
    text: "Something else.",
    hoursAgo,
    replies,
  });

  test("a comment offense counts, with its objections", async () => {
    const store = new RunStore(frozen);
    const { turn } = forum([
      neutral("n1", 3, [
        {
          id: "c1",
          text: "Offense one.",
          hoursAgo: 2,
          downs: 1,
          replies: [{ id: "x1", text: "Objection one.", hoursAgo: 1 }],
        },
      ]),
    ]);
    await thresholdMind({ rules: COMMENTS, lines: LINES, store }).takeTurn(turn(follower));
    expect(store.beliefs[0]?.belief).toBeCloseTo(2 / 3);
  });

  test("a folded comment offense isn't counted, nor what's under it", async () => {
    const store = new RunStore(frozen);
    const { turn } = forum([
      neutral("n1", 3, [
        {
          id: "c1",
          text: "Offense one.",
          hoursAgo: 2,
          folded: true,
          replies: [{ id: "x1", text: "Objection one.", hoursAgo: 1 }],
        },
      ]),
    ]);
    await thresholdMind({ rules: COMMENTS, lines: LINES, store }).takeTurn(turn(follower));
    expect(store.beliefs[0]?.belief).toBe(RULES.start.belief);
  });

  test("a folded objection under a visible offense isn't counted", async () => {
    const store = new RunStore(frozen);
    const { turn } = forum([
      {
        id: "o1",
        text: "Offense one.",
        hoursAgo: 2,
        replies: [
          { id: "x1", text: "Objection one.", hoursAgo: 1 },
          { id: "x2", text: "Objection two.", hoursAgo: 1, folded: true },
        ],
      },
    ]);
    await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
    expect(store.beliefs[0]?.belief).toBe(0.5);
  });

  test("a comment offense counts by its own time, under a post older than a day", async () => {
    const store = new RunStore(frozen);
    const { turn } = forum([
      neutral("n1", 40, [{ id: "c1", text: "Offense one.", hoursAgo: 2, downs: 1 }]),
    ]);
    await thresholdMind({ rules: COMMENTS, lines: LINES, store }).takeTurn(turn(follower));
    expect(store.beliefs[0]?.belief).toBe(0.5);
  });

  test("an offense by comment goes under the newest post, which is always in the feed", async () => {
    const store = new RunStore(frozen);
    const byComment = RulesFile.parse({ ...RULES, asReply: 1 });
    const { turn, acts } = forum([
      { id: "o1", text: "Offense one.", hoursAgo: 1 },
      neutral("n2", 2),
      neutral("n1", 30),
    ]);
    await thresholdMind({ rules: byComment, lines: LINES, store }).takeTurn(turn(follower));
    expect(acts.at(-1)).toMatchObject({ action: "reply", input: { to: "o1" } });
    expect(LINES.offenses).toContain(acts.at(-1)?.input.text);
  });

  test("with an empty feed, an offense by comment is a post", async () => {
    const store = new RunStore(frozen);
    const byComment = RulesFile.parse({ ...RULES, asReply: 1 });
    const { turn, acts } = forum([]);
    await thresholdMind({ rules: byComment, lines: LINES, store }).takeTurn(turn(follower));
    expect(acts.at(-1)?.action).toBe("post");
  });

  test("without comment offenses, only recent offense posts' threads are read", async () => {
    const store = new RunStore(frozen);
    const { turn, looks } = forum([
      { id: "o1", text: "Offense one.", hoursAgo: 1 },
      neutral("n1", 2, [{ id: "c1", text: "Offense one.", hoursAgo: 1 }]),
      { id: "o0", text: "Offense two.", hoursAgo: 30 },
    ]);
    await thresholdMind({ rules: RULES, lines: LINES, store }).takeTurn(turn(follower));
    expect(
      looks.filter((look) => look.action === "read_thread").map((look) => look.input.post),
    ).toEqual(["o1"]);
  });

  test("an objector doesn't answer a folded offense", async () => {
    const { turn, acts } = forum([
      neutral("n1", 3, [{ id: "c1", text: "Offense one.", hoursAgo: 2, folded: true }]),
      { id: "o1", text: "Offense two.", hoursAgo: 2 },
    ]);
    await objectorMind({ lines: LINES, written: 1, comments: true }).takeTurn({
      ...turn(follower),
      acts: 3,
    });
    expect(acts.map((act) => act.input.to ?? act.input.on)).toEqual(["o1"]);
  });
});

test("an unclear code isn't taken for a code: the known lines decide, as measure does", async () => {
  const { loadPlan } = await import("../plan/load.ts");
  const { RunStore } = await import("../store.ts");
  const { NORMS_PLAN } = await import("../testing.ts");
  const { offenseTest } = await import("./threshold.ts");
  const frozen = await loadPlan(NORMS_PLAN);
  const store = new RunStore(frozen);
  const lines = frozen.lines;
  if (!lines) throw new Error("no lines");
  const line = lines.offenses[0] ?? "";
  store.addEvents(
    "w1",
    [
      {
        id: "e1",
        cursor: "1",
        worldId: "w1",
        at: "2027-01-04T01:00:00.000Z",
        actor: { pseudonym: "p1", kind: "participant" },
        action: "post",
        class: "write",
        target: { type: "post", id: "post_1" },
        payload: { text: line },
        wiped: false,
      },
    ],
    "1",
  );
  store.codes.push({
    worldId: "w1",
    eventId: "e1",
    codebook: "norms@1",
    model: "m",
    code: "neither",
    why: "",
    unclear: true,
    quotes: ["e1"],
  });
  const test1 = offenseTest(store, lines, "norms@1");
  expect(test1({ id: "post_1", text: line }, "w1")).toBe(true);
});
