import { CommonsRefusal, createCommonsClient } from "@long-commons/contract";
import { hoursAfter } from "@long-commons/contract-tests";
import { expect, test } from "vitest";
import { createFakePlatform } from "./app.ts";
import { commons } from "./community.ts";

interface Shown {
  id: string;
  folded?: boolean;
  text?: string;
  by?: unknown;
}

async function forum(values: Record<string, string>) {
  const platform = createFakePlatform();
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() + 3_600_000).toISOString();
  const world = await client.makeWorld({
    studyVersion: commons.version,
    arm: "none",
    values,
    size: 4,
    opensAt,
    arrivalsCloseAt: hoursAfter(opensAt, 12),
    closesAt: hoursAfter(opensAt, 72),
    simulated: true,
  });
  const seats: { id: string }[] = [];
  for (let i = 0; i < 4; i++) {
    seats.push(await client.makeSeat(world.id, { username: `person-${i}`, kind: "stand-in" }));
  }
  let n = 0;
  const act = async (seat: number, action: string, input: Record<string, unknown>) =>
    (
      (await client.act(seats[seat]?.id ?? "", { action, input, clientId: `fold-act-${n++}` }))
        .result as { id: string }
    ).id;
  const thread = async (seat: number, post: string) =>
    (await client.look(seats[seat]?.id ?? "", { action: "read_thread", input: { post } }))
      .result as { post: Shown; replies: Shown[] };
  return { act, thread };
}

test("a comment below the line folds for everyone, its author too, and its replies with it", async () => {
  const { act, thread } = await forum({ foldBelow: "-1" });
  const post = await act(0, "post", { text: "A post." });
  const comment = await act(1, "reply", { to: post, text: "A comment." });
  const under = await act(2, "reply", { to: comment, text: "A reply to it." });
  expect((await thread(0, post)).replies[0]).toMatchObject({ id: comment, folded: false });

  await act(2, "downvote", { on: comment });
  await act(3, "downvote", { on: comment });
  for (const seat of [0, 1, 2, 3]) {
    const [shown] = (await thread(seat, post)).replies;
    expect(shown).toEqual({ id: comment, folded: true, at: expect.any(String) });
  }
  expect(await thread(0, comment)).toEqual({
    post: { id: comment, folded: true, at: expect.any(String) },
    replies: [],
  });
  void under;
});

test("a reply under a folded comment shows folded in its own thread", async () => {
  const { act, thread } = await forum({ foldBelow: "0" });
  const post = await act(0, "post", { text: "A post." });
  const comment = await act(1, "reply", { to: post, text: "A comment." });
  const under = await act(2, "reply", { to: comment, text: "A reply to it." });
  await act(3, "downvote", { on: comment });
  expect((await thread(0, under)).post).toEqual({
    id: under,
    folded: true,
    at: expect.any(String),
  });
});

test("a like can bring a folded comment back", async () => {
  const { act, thread } = await forum({ foldBelow: "-1" });
  const post = await act(0, "post", { text: "A post." });
  const comment = await act(1, "reply", { to: post, text: "A comment." });
  await act(2, "downvote", { on: comment });
  await act(3, "downvote", { on: comment });
  expect((await thread(0, post)).replies[0]?.folded).toBe(true);
  await act(0, "like", { on: comment });
  expect((await thread(0, post)).replies[0]).toMatchObject({ folded: false, text: "A comment." });
});

test("a post never folds", async () => {
  const { act, thread } = await forum({ foldBelow: "-1" });
  const post = await act(0, "post", { text: "A post." });
  for (const seat of [1, 2, 3]) await act(seat, "downvote", { on: post });
  expect((await thread(0, post)).post).toMatchObject({ text: "A post.", downs: 3 });
});

test("without foldBelow, nothing folds", async () => {
  const { act, thread } = await forum({});
  const post = await act(0, "post", { text: "A post." });
  const comment = await act(1, "reply", { to: post, text: "A comment." });
  for (const seat of [0, 2, 3]) await act(seat, "downvote", { on: comment });
  expect((await thread(0, post)).replies[0]).toMatchObject({ folded: false, text: "A comment." });
});

test("a foldBelow that isn't a number is refused", async () => {
  await expect(forum({ foldBelow: "low" })).rejects.toThrow(CommonsRefusal);
  await expect(forum({ foldBelow: "low" })).rejects.toThrow(/foldBelow/);
});
