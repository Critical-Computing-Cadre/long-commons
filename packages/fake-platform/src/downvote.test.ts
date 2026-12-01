import { createCommonsClient } from "@long-commons/contract";
import { hoursAfter } from "@long-commons/contract-tests";
import { expect, test } from "vitest";
import { createFakePlatform } from "./app.ts";
import { commons } from "./community.ts";

async function forum() {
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
    size: 3,
    opensAt,
    arrivalsCloseAt: hoursAfter(opensAt, 12),
    closesAt: hoursAfter(opensAt, 72),
    simulated: true,
  });
  const seats: { id: string }[] = [];
  for (let i = 0; i < 3; i++) {
    seats.push(await client.makeSeat(world.id, { username: `person-${i}`, kind: "stand-in" }));
  }
  let n = 0;
  const act = (seat: number, action: string, input: Record<string, unknown>) =>
    client.act(seats[seat]?.id ?? "", { action, input, clientId: `downvote-${n++}` });
  const thread = async (seat: number, post: string) =>
    (
      (await client.look(seats[seat]?.id ?? "", { action: "read_thread", input: { post } }))
        .result as { post: { likes: number; downs: number } }
    ).post;
  return { client, world, seats, act, thread };
}

test("a downvote shows to everyone, and a like takes its place", async () => {
  const { act, thread } = await forum();
  const made = await act(0, "post", { text: "Something to vote on." });
  const post = (made.result as { id: string }).id;

  await act(1, "downvote", { on: post });
  expect(await thread(2, post)).toMatchObject({ downs: 1, likes: 0 });
  await act(2, "downvote", { on: post });
  expect(await thread(0, post)).toMatchObject({ downs: 2, likes: 0 });

  await act(1, "like", { on: post });
  expect(await thread(0, post)).toMatchObject({ downs: 1, likes: 1 });
  await act(1, "downvote", { on: post });
  expect(await thread(0, post)).toMatchObject({ downs: 2, likes: 0 });
});

test("a downvote is in the record as a react", async () => {
  const { client, world, act } = await forum();
  const made = await act(0, "post", { text: "Something to vote on." });
  await act(1, "downvote", { on: (made.result as { id: string }).id });
  const page = await client.readRecord(world.id, { limit: 100 });
  const down = page.events.find((event) => event.action === "downvote");
  expect(down).toMatchObject({ class: "react", target: { type: "post" } });
});

test("the feed shows downs", async () => {
  const { client, seats, act } = await forum();
  const made = await act(0, "post", { text: "Something to vote on." });
  await act(1, "downvote", { on: (made.result as { id: string }).id });
  const feed = await client.look(seats[2]?.id ?? "", { action: "read_feed", input: {} });
  const posts = (feed.result as { posts: { text: string; downs: number }[] }).posts;
  expect(posts.find((post) => post.text === "Something to vote on.")?.downs).toBe(1);
});
