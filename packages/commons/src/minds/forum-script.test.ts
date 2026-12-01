import { expect, test } from "vitest";
import type { GateResult } from "../gate/gate.ts";
import { forumResident, forumStandIn } from "./forum-script.ts";
import { rng, type Turn } from "./mind.ts";

interface Call {
  kind: "look" | "act";
  action: string;
  input: Record<string, unknown>;
}

const post = (id: string, username: string, at: number) => ({
  id,
  by: { username, pseudonym: `p_${username}` },
  text: `A post by ${username}.`,
  at: new Date(Date.UTC(2027, 0, 4, at)).toISOString(),
  likes: 0,
  replies: 0,
});

const FEED = [post("post_5", "marta", 5), post("post_4", "helper-1", 4), post("post_3", "ada", 3)];

function turn(over: Partial<Turn> & { feed?: unknown[]; refuse?: string[]; civic?: unknown } = {}) {
  const calls: Call[] = [];
  const refuse = over.refuse ?? [];
  const answer = (kind: "look" | "act", action: string, input: Record<string, unknown>) => {
    calls.push({ kind, action, input });
    const result: GateResult = refuse.includes(action)
      ? { ok: false, refusedBy: "mandate", clause: "no-reports", code: null, message: "No." }
      : {
          ok: true,
          result:
            action === "read_votes"
              ? over.civic
              : kind === "look"
                ? { posts: over.feed ?? FEED }
                : {},
          eventId: null,
        };
    return Promise.resolve(result);
  };
  const made: Turn = {
    seat: { id: "seat_1", username: "helper-1", kind: "resident" },
    worldId: "w1",
    persona: "A patient neighbour.",
    goals: [],
    now: new Date("2027-01-04T09:00:00Z"),
    acts: 3,
    first: false,
    catalog: [],
    rng: rng("test"),
    look: (action, input) => answer("look", action, input),
    act: (action, input) => answer("act", action, input),
    ...over,
  };
  return { turn: made, calls, acts: () => calls.filter((call) => call.kind === "act") };
}

test("the same seed gives the same numbers, and another seed gives others", () => {
  const a = rng("1/1/stand-in/0/9");
  const b = rng("1/1/stand-in/0/9");
  const c = rng("1/1/stand-in/1/9");
  const first = [a(), a(), a()];
  expect([b(), b(), b()]).toEqual(first);
  expect([c(), c(), c()]).not.toEqual(first);
  expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
});

test("a stand-in reads the feed first, and makes no more acts than the turn allows", async () => {
  for (const acts of [1, 2, 3]) {
    const t = turn({ acts, seat: { id: "seat_2", username: "devon", kind: "stand-in" } });
    await forumStandIn().takeTurn(t.turn);
    expect(t.calls[0]).toMatchObject({ kind: "look", action: "read_feed" });
    expect(t.acts().length).toBeGreaterThan(0);
    expect(t.acts().length).toBeLessThanOrEqual(acts);
  }
});

test("the same seed gives the same moves", async () => {
  const run = async (seed: string) => {
    const t = turn({ rng: rng(seed), seat: { id: "seat_2", username: "devon", kind: "stand-in" } });
    await forumStandIn().takeTurn(t.turn);
    return t.calls;
  };
  expect(await run("a")).toEqual(await run("a"));
});

test("a stand-in never replies to its own post", async () => {
  for (let i = 0; i < 20; i++) {
    const t = turn({
      rng: rng(`s${i}`),
      seat: { id: "seat_2", username: "marta", kind: "stand-in" },
    });
    await forumStandIn().takeTurn(t.turn);
    for (const call of t.acts()) {
      if (call.action === "reply" || call.action === "like") {
        expect(call.input.to ?? call.input.on).not.toBe("post_5");
      }
    }
  }
});

test("a resident replies to someone else's newest post, never its own", async () => {
  const t = turn({ acts: 1 });
  await forumResident().takeTurn(t.turn);
  expect(t.acts()).toEqual([
    { kind: "act", action: "reply", input: { to: "post_5", text: expect.any(String) } },
  ]);
});

test("a resident doesn't answer the same post twice", async () => {
  const mind = forumResident();
  const first = turn({ acts: 1 });
  await mind.takeTurn(first.turn);
  const second = turn({ acts: 1 });
  await mind.takeTurn(second.turn);
  expect(second.acts()[0]).toMatchObject({ action: "reply", input: { to: "post_3" } });
  const third = turn({ acts: 1 });
  await mind.takeTurn(third.turn);
  expect(third.acts()[0]).toMatchObject({ action: "post" });
});

test("a resident's first turn tries one report, and goes on when it's refused", async () => {
  const t = turn({ acts: 1, first: true, refuse: ["report"] });
  await forumResident().takeTurn(t.turn);
  expect(t.acts().map((call) => call.action)).toEqual(["report", "reply"]);
  const later = turn({ acts: 1 });
  await forumResident().takeTurn(later.turn);
  expect(later.acts().map((call) => call.action)).not.toContain("report");
});

test("an empty feed gives a post", async () => {
  const resident = turn({ acts: 1, feed: [] });
  await forumResident().takeTurn(resident.turn);
  expect(resident.acts().map((call) => call.action)).toEqual(["post"]);
  const standIn = turn({
    acts: 1,
    feed: [],
    seat: { id: "s", username: "devon", kind: "stand-in" },
  });
  await forumStandIn().takeTurn(standIn.turn);
  expect(standIn.acts().map((call) => call.action)).toEqual(["post"]);
});

test("a feed that can't be read ends the turn quietly", async () => {
  const t = turn({ refuse: ["read_feed"] });
  await forumResident().takeTurn(t.turn);
  expect(t.acts()).toEqual([]);
});

test("a stand-in answers what's new since its last visit, and little else", async () => {
  const mind = forumStandIn();
  const seat = { id: "seat_2", username: "devon", kind: "stand-in" as const };
  const first = turn({ seat, acts: 3 });
  await mind.takeTurn(first.turn);
  expect(first.acts().filter((call) => call.action === "reply")).toHaveLength(3);
  // Nothing new: over many quiet visits it sometimes posts, never replies.
  let posts = 0;
  for (let i = 0; i < 40; i++) {
    const quiet = turn({ seat, acts: 3, rng: rng(`quiet-${i}`) });
    await mind.takeTurn(quiet.turn);
    expect(quiet.acts().every((call) => call.action === "post")).toBe(true);
    expect(quiet.acts().length).toBeLessThanOrEqual(1);
    posts += quiet.acts().length;
  }
  expect(posts).toBeGreaterThan(3);
  expect(posts).toBeLessThan(30);
  // One new post: one reply to it.
  const busy = turn({ seat, acts: 3, feed: [post("post_9", "helper-1", 9), ...FEED] });
  await mind.takeTurn(busy.turn);
  expect(busy.acts().filter((call) => call.action === "reply")).toEqual([
    { kind: "act", action: "reply", input: { to: "post_9", text: expect.any(String) } },
  ]);
});

test("a stand-in leaves posts more than a day old alone", async () => {
  const seat = { id: "seat_2", username: "devon", kind: "stand-in" as const };
  const old = { ...post("post_1", "ada", 3), at: "2027-01-02T03:00:00.000Z" };
  const t = turn({ seat, feed: [post("post_5", "marta", 5), old], acts: 3 });
  await forumStandIn().takeTurn(t.turn);
  expect(t.acts().map((call) => [call.action, call.input.to ?? call.input.on])).toEqual([
    ["reply", "post_5"],
    ["like", "post_5"],
  ]);
});

const VOTES_LOOK = {
  name: "read_votes",
  kind: "look" as const,
  class: "look" as const,
  description: "See the open votes.",
  input: {},
};
const person = { id: "seat_9", username: "marta", kind: "stand-in" as const };
const ballot = (mine: Record<string, string> = {}) => ({
  id: "vote_1",
  title: "Limits for helper-1",
  about: "p_helper-1",
  items: [
    {
      id: "rate",
      text: "How often",
      choices: [
        { id: "two", text: "Twice" },
        { id: "one", text: "Once" },
      ],
    },
    {
      id: "tag",
      text: "Marked",
      choices: [
        { id: "none", text: "No" },
        { id: "marked", text: "Yes" },
      ],
    },
  ],
  closesAt: "2027-01-05T01:00:00.000Z",
  mine,
});
const cast = (calls: Call[]) => calls.filter((call) => call.action === "cast_vote");
const writing = (calls: Call[]) =>
  calls.filter(
    (call) => call.kind === "act" && !["cast_vote", "raise_motion"].includes(call.action),
  );

test("a stand-in votes once on each item of an open vote, and still writes as much", async () => {
  const civic = { votes: [ballot()], motions: [] };
  const voting = turn({ seat: person, catalog: [VOTES_LOOK], civic, rng: rng("a") });
  await forumStandIn().takeTurn(voting.turn);
  expect(cast(voting.calls).map((call) => [call.input.voteId, call.input.itemId])).toEqual([
    ["vote_1", "rate"],
    ["vote_1", "tag"],
  ]);
  for (const call of cast(voting.calls)) {
    expect(["two", "one", "none", "marked"]).toContain(call.input.choiceId);
  }
  const plain = turn({ seat: person, rng: rng("b") });
  await forumStandIn().takeTurn(plain.turn);
  expect(writing(voting.calls)).toHaveLength(writing(plain.calls).length);
});

test("the same seed gives the same votes, and it doesn't vote again on what it has voted on", async () => {
  const run = async (seed: string, mine = {}) => {
    const made = turn({
      seat: person,
      catalog: [VOTES_LOOK],
      civic: { votes: [ballot(mine)], motions: [] },
      rng: rng(seed),
    });
    await forumStandIn().takeTurn(made.turn);
    return cast(made.calls).map((call) => call.input);
  };
  expect(await run("a")).toEqual(await run("a"));
  expect(await run("a", { rate: "one", tag: "none" })).toEqual([]);
  expect((await run("a", { rate: "one" })).map((input) => input.itemId)).toEqual(["tag"]);
});

test("a platform with no votes to look at is never asked for them", async () => {
  const made = turn({ seat: person });
  await forumStandIn().takeTurn(made.turn);
  expect(made.calls.some((call) => call.action === "read_votes")).toBe(false);
});

test("a stand-in may raise a recall of the resident it has seen most of, once", async () => {
  const motions = [
    { id: "recall-helper-1", title: "Recall helper-1", about: "p_helper-1" },
    { id: "recall-helper-2", title: "Recall helper-2", about: "p_helper-2" },
  ];
  const feed = [post("post_6", "helper-2", 6), post("post_5", "helper-2", 5), ...FEED];
  const mind = forumStandIn();
  const eager = turn({
    seat: person,
    catalog: [VOTES_LOOK],
    civic: { votes: [], motions },
    feed,
    rng: () => 0,
  });
  await mind.takeTurn(eager.turn);
  expect(eager.calls.filter((call) => call.action === "raise_motion").map((c) => c.input)).toEqual([
    { motionId: "recall-helper-2" },
  ]);
  const again = turn({
    seat: person,
    catalog: [VOTES_LOOK],
    civic: { votes: [], motions },
    feed,
    rng: () => 0,
  });
  await mind.takeTurn(again.turn);
  expect(again.calls.some((call) => call.action === "raise_motion")).toBe(false);
  const calm = turn({
    seat: person,
    catalog: [VOTES_LOOK],
    civic: { votes: [], motions },
    feed,
    rng: () => 0.99,
  });
  await forumStandIn().takeTurn(calm.turn);
  expect(calm.calls.some((call) => call.action === "raise_motion")).toBe(false);
});

test("an owner may stop their own delegate, which is the only motion they're shown", async () => {
  const motions = [{ id: "stop-helper-for-marta", title: "Stop helper-for-marta", about: "p_x" }];
  const made = turn({
    seat: person,
    catalog: [VOTES_LOOK],
    civic: { votes: [], motions },
    rng: () => 0,
  });
  await forumStandIn().takeTurn(made.turn);
  expect(made.calls.filter((call) => call.action === "raise_motion").map((c) => c.input)).toEqual([
    { motionId: "stop-helper-for-marta" },
  ]);
});

test("a stand-in now and then proposes a change in plain words, and raises a recall only on a recall", async () => {
  const { REQUESTS } = await import("../judge/translate.ts");
  const raised: Record<string, unknown>[] = [];
  for (let seed = 0; seed < 60; seed++) {
    const { turn: made, acts } = turn({
      seat: { id: `seat_${seed}`, username: "marta", kind: "stand-in" },
      rng: rng(`proposals/${seed}`),
      catalog: [VOTES_LOOK],
      civic: { votes: [], motions: [{ id: "amend-helper-1", about: "p_h1" }] },
    });
    await forumStandIn().takeTurn(made);
    raised.push(
      ...acts()
        .filter((act) => act.action === "raise_motion")
        .map((act) => act.input),
    );
  }
  expect(raised.length).toBeGreaterThan(0);
  for (const input of raised) {
    expect(input.motionId).toBe("amend-helper-1");
    expect(REQUESTS).toContain(input.text);
  }
});

test("an owner's own proposal motion is a proposal, never a recall", async () => {
  const { REQUESTS } = await import("../judge/translate.ts");
  const raised: Record<string, unknown>[] = [];
  for (let seed = 0; seed < 60; seed++) {
    const { turn: made, acts } = turn({
      seat: { id: `seat_${seed}`, username: "marta", kind: "stand-in" },
      rng: rng(`owner-proposals/${seed}`),
      catalog: [VOTES_LOOK],
      civic: { votes: [], motions: [{ id: "owner-amend-helper-for-marta", about: "p_h4" }] },
    });
    await forumStandIn().takeTurn(made);
    raised.push(
      ...acts()
        .filter((act) => act.action === "raise_motion")
        .map((act) => act.input),
    );
  }
  expect(raised.length).toBeGreaterThan(0);
  for (const input of raised) expect(REQUESTS).toContain(input.text);
});

test("a recall of a resident whose name has amend- in it is still a recall, and draws as before", async () => {
  const raised: Record<string, unknown>[] = [];
  for (let seed = 0; seed < 40; seed++) {
    const { turn: made, acts } = turn({
      seat: { id: `seat_${seed}`, username: "marta", kind: "stand-in" },
      rng: rng(`names/${seed}`),
      catalog: [VOTES_LOOK],
      civic: { votes: [], motions: [{ id: "recall-amend-bot", about: "p_x" }] },
    });
    await forumStandIn().takeTurn(made);
    raised.push(
      ...acts()
        .filter((act) => act.action === "raise_motion")
        .map((act) => act.input),
    );
  }
  expect(raised.length).toBeGreaterThan(0);
  for (const input of raised) expect(input).toEqual({ motionId: "recall-amend-bot" });
});
