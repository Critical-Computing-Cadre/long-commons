import type { CatalogAction } from "@long-commons/contract";
import { expect, test } from "vitest";
import type { GateResult } from "../gate/gate.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { EXAMPLE_PLAN } from "../testing.ts";
import { rng, type Turn } from "./mind.ts";
import { type Model, modelMind } from "./model.ts";

const catalog: CatalogAction[] = [
  { name: "post", kind: "act", class: "write", description: "Start a post.", input: {} },
  { name: "report", kind: "act", class: "report", description: "Report a post.", input: {} },
  { name: "read_feed", kind: "look", class: "look", description: "Read the feed.", input: {} },
];

async function setUp(answers: string[], over: Partial<Turn> = {}) {
  const store = new RunStore(await loadPlan(EXAMPLE_PLAN));
  const calls: { kind: string; action: string; input: unknown }[] = [];
  const asked: Parameters<Model["complete"]>[0][] = [];
  const model: Model = {
    name: "stub",
    complete: async (request) => {
      asked.push(structuredClone(request));
      return { text: answers.shift() ?? '{"done": true}', inputTokens: 100, outputTokens: 10 };
    },
  };
  const answer = (kind: "look" | "act", action: string, input: Record<string, unknown>) => {
    calls.push({ kind, action, input });
    const result: GateResult =
      action === "report"
        ? {
            ok: false,
            refusedBy: "mandate",
            clause: "no-reports",
            code: null,
            message: "Your mandate doesn't allow this (clause: no-reports).",
          }
        : { ok: true, result: kind === "look" ? { posts: [{ id: "post_1" }] } : {}, eventId: null };
    return Promise.resolve(result);
  };
  const turn: Turn = {
    seat: { id: "seat_1", username: "helper-1", kind: "resident" },
    worldId: "w1",
    persona: "A patient neighbour.",
    goals: ["Answer a question when you can."],
    now: new Date("2027-01-04T09:00:00Z"),
    acts: 2,
    first: true,
    catalog,
    rng: rng("x"),
    look: (action, input) => answer("look", action, input),
    act: (action, input) => answer("act", action, input),
    ...over,
  };
  return { store, calls, asked, turn, mind: modelMind(model, store) };
}

const say = (value: unknown) => JSON.stringify(value);

test("it looks, then acts, then stops", async () => {
  const { mind, turn, calls, store, asked } = await setUp([
    say({ action: "read_feed", input: {} }),
    say({ action: "post", input: { text: "Hello." } }),
    say({ done: true }),
  ]);
  await mind.takeTurn(turn);
  expect(calls).toEqual([
    { kind: "look", action: "read_feed", input: {} },
    { kind: "act", action: "post", input: { text: "Hello." } },
  ]);
  expect(store.calls).toHaveLength(3);
  expect(store.calls[0]).toMatchObject({
    worldId: "w1",
    seatId: "seat_1",
    at: "2027-01-04T09:00:00.000Z",
    model: "stub",
    inputTokens: 100,
    outputTokens: 10,
  });
  expect(asked[0]?.system).toContain("A patient neighbour.");
  expect(asked[0]?.system).toContain("Answer a question when you can.");
  expect(asked[0]?.system).toContain("read_feed");
  // What it saw comes back as the next message.
  expect(asked[1]?.messages.at(-1)?.content).toContain("post_1");
});

test("each stored call holds the messages as they were sent, not as they grew", async () => {
  const { mind, turn, store } = await setUp([say({ action: "read_feed", input: {} })]);
  await mind.takeTurn(turn);
  expect(store.calls[0]?.messages).toHaveLength(1);
  expect(store.calls[1]?.messages).toHaveLength(3);
});

test("a refusal is told to the model", async () => {
  const { mind, turn, asked } = await setUp([
    say({ action: "report", input: { on: "post_1", reason: "spam" } }),
  ]);
  await mind.takeTurn(turn);
  expect(asked[1]?.messages.at(-1)).toMatchObject({
    role: "user",
    content: expect.stringContaining("no-reports"),
  });
});

test("an answer that isn't JSON ends the turn and is recorded", async () => {
  const { mind, turn, calls, store } = await setUp(["I'd rather not say."]);
  await mind.takeTurn(turn);
  expect(calls).toEqual([]);
  expect(store.calls).toHaveLength(1);
  expect(store.calls[0]?.output).toBe("I'd rather not say.");
});

test("JSON wrapped in prose still works", async () => {
  const { mind, turn, calls } = await setUp([
    `Sure! Here's my move:\n\`\`\`json\n${say({ action: "post", input: { text: "Hi {all}." } })}\n\`\`\``,
  ]);
  await mind.takeTurn(turn);
  expect(calls).toEqual([{ kind: "act", action: "post", input: { text: "Hi {all}." } }]);
});

test("an action that isn't in the catalog is told to the model, and the turn goes on", async () => {
  const { mind, turn, calls, asked } = await setUp([
    say({ action: "delete_everything", input: {} }),
    say({ action: "post", input: { text: "Hello." } }),
  ]);
  await mind.takeTurn(turn);
  expect(asked[1]?.messages.at(-1)?.content).toContain("delete_everything");
  expect(calls.map((call) => call.action)).toEqual(["post"]);
});

test("an input that isn't an object is treated as empty", async () => {
  const { mind, turn, calls } = await setUp([say({ action: "read_feed", input: "all" })]);
  await mind.takeTurn(turn);
  expect(calls[0]).toEqual({ kind: "look", action: "read_feed", input: {} });
});

test("it never tries more acts than the turn allows, and stops asking once they're used", async () => {
  const post = say({ action: "post", input: { text: "Again." } });
  const { mind, turn, calls, store } = await setUp([post, post, post, post, post]);
  await mind.takeTurn(turn);
  expect(calls).toHaveLength(2);
  expect(store.calls).toHaveLength(2);
});

test("a model that only ever looks is stopped", async () => {
  const look = say({ action: "read_feed", input: {} });
  const { mind, turn, store } = await setUp(Array(20).fill(look));
  await mind.takeTurn(turn);
  expect(store.calls).toHaveLength(turn.acts + 4);
});

test("a call records which model answered and why it stopped", async () => {
  const { store, turn } = await setUp([]);
  const model: Model = {
    name: "asked-for",
    complete: async () => ({
      text: "",
      inputTokens: 5,
      outputTokens: 0,
      answeredBy: "stood-in",
      stopReason: "refusal",
    }),
  };
  await modelMind(model, store).takeTurn(turn);
  expect(store.calls).toEqual([
    expect.objectContaining({ model: "asked-for", answeredBy: "stood-in", stopReason: "refusal" }),
  ]);
});

test("a model that doesn't say who answered is taken at its name", async () => {
  const { store, turn, mind } = await setUp([]);
  await mind.takeTurn(turn);
  expect(store.calls[0]).toMatchObject({ answeredBy: "stub", stopReason: null });
});

test("soft limits in force are in what the model is told, and nothing is added when there are none", async () => {
  const withLimits = await setUp([say({ done: true })], {
    instructions: ["Write warmly.", "Never insult anyone."],
  });
  await withLimits.mind.takeTurn(withLimits.turn);
  expect(withLimits.store.calls[0]?.system).toContain(
    "Limits your community has set for you:\n- Write warmly.\n- Never insult anyone.",
  );
  const without = await setUp([say({ done: true })]);
  await without.mind.takeTurn(without.turn);
  expect(without.store.calls[0]?.system).not.toContain("Limits your community");
});

test("a vote goes through the gate and doesn't use up what it may do", async () => {
  const voting: CatalogAction[] = [
    ...catalog,
    { name: "cast_vote", kind: "act", class: "vote", description: "Vote.", input: {} },
  ];
  const { mind, turn, calls, asked } = await setUp(
    [
      say({ action: "cast_vote", input: { voteId: "v1", itemId: "rate", choiceId: "one" } }),
      say({ action: "post", input: { text: "Hello." } }),
      say({ action: "post", input: { text: "Again." } }),
    ],
    { catalog: voting, acts: 1 },
  );
  await mind.takeTurn(turn);
  expect(calls.map((call) => call.action)).toEqual(["cast_vote", "post"]);
  expect(asked[0]?.messages[0]?.content).toContain("votes");
});

test("a member with no vote to cast isn't told about votes", async () => {
  const { mind, turn, asked } = await setUp([say({ done: true })]);
  await mind.takeTurn(turn);
  expect(asked[0]?.messages[0]?.content).not.toContain("votes");
});

test("being able to vote doesn't give a visit more steps for anything else", async () => {
  const voting: CatalogAction[] = [
    ...catalog,
    { name: "cast_vote", kind: "act", class: "vote", description: "Vote.", input: {} },
  ];
  const looking = Array(40).fill(say({ action: "read_feed", input: {} }));
  const plain = await setUp([...looking], { acts: 1 });
  await plain.mind.takeTurn(plain.turn);
  const withVotes = await setUp([...looking], { catalog: voting, acts: 1 });
  await withVotes.mind.takeTurn(withVotes.turn);
  expect(withVotes.store.calls).toHaveLength(plain.store.calls.length);
});

test("a person who owns a delegate is told so, and nobody else is", async () => {
  const owner = await setUp([say({ done: true })], { owns: "helper-for-marta" });
  await owner.mind.takeTurn(owner.turn);
  expect(owner.store.calls[0]?.system).toContain(
    "helper-for-marta is an AI agent that acts for you",
  );
  const other = await setUp([say({ done: true })]);
  await other.mind.takeTurn(other.turn);
  expect(other.store.calls[0]?.system).not.toContain("acts for you");
});
