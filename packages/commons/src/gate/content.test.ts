import type { Seat } from "@long-commons/contract";
import { expect, test } from "vitest";
import { scriptedModel } from "../judge/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import type { ModelCall } from "../store.ts";
import { RunStore } from "../store.ts";
import { EXAMPLE_PLAN, fakeWorld } from "../testing.ts";
import { type ContentCheck, ContentPolicyFile, modelContentCheck } from "./content.ts";
import { createGate } from "./gate.ts";
import { cedarEngine } from "./policy.ts";

/** A content check that fails any line with "drop me" in it, and counts what it was asked. */
function counting(): ContentCheck & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async check({ text }) {
      asked.push(text);
      return text.includes("drop me")
        ? { ok: false, why: "It breaks a rule." }
        : { ok: true, why: "" };
    },
  };
}

async function setUp(kind: Seat["kind"] = "resident", content?: ContentCheck) {
  const { client, world } = await fakeWorld();
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new RunStore(frozen);
  const clock = { now: new Date(world.opensAt) };
  const gate = createGate({
    client,
    policy: cedarEngine(),
    store,
    now: () => clock.now,
    ...(content ? { content } : {}),
  });
  const seat = await client.makeSeat(world.id, { username: "helper-1", kind });
  const key = await gate.admit(seat, kind === "resident" ? frozen.mandate : null);
  const writes = async () =>
    (await client.readRecord(world.id, { limit: 500 })).events.filter(
      (event) => event.actor.pseudonym === seat.pseudonym && event.class === "write",
    );
  return { gate, key, store, writes };
}

test("a line that fails the content check never reaches the platform, and its row says why", async () => {
  const content = counting();
  const { gate, key, store, writes } = await setUp("resident", content);
  const result = await gate.act(key, "post", { text: "Please drop me." });
  expect(result).toMatchObject({ ok: false, refusedBy: "content" });
  expect(await writes()).toEqual([]);
  expect(store.gate.at(-1)).toMatchObject({
    allowed: false,
    refusedBy: "content",
    message: "Dropped by the content check: It breaks a rule.",
  });
  expect((await gate.act(key, "post", { text: "A kind word." })).ok).toBe(true);
  expect(content.asked).toEqual(["Please drop me.", "A kind word."]);
});

test("a look, and a stand-in's post, are never checked", async () => {
  const content = counting();
  const resident = await setUp("resident", content);
  await resident.gate.look(resident.key, "read_feed", {});
  const person = await setUp("stand-in", content);
  expect((await person.gate.act(person.key, "post", { text: "Please drop me." })).ok).toBe(true);
  expect(content.asked).toEqual([]);
});

test("with no content check, a resident writes as before", async () => {
  const { gate, key } = await setUp("resident");
  expect((await gate.act(key, "post", { text: "Please drop me." })).ok).toBe(true);
});

const POLICY = ContentPolicyFile.parse({
  name: "example",
  version: 1,
  rules: ["No insults.", "No personal details about anyone."],
});

test("the model's check passes ok, and drops a line it calls drop, can't read, or errs on", async () => {
  const calls: ModelCall[] = [];
  const check = (answer: () => string) =>
    modelContentCheck({ model: scriptedModel(answer), policy: POLICY, calls }).check({
      text: "Hello.",
      worldId: "w1",
      at: "2027-01-04T00:00:00.000Z",
    });
  expect(await check(() => '{"code": "ok", "why": "Fine."}')).toEqual({ ok: true, why: "Fine." });
  expect(await check(() => '{"code": "drop", "why": "An insult."}')).toEqual({
    ok: false,
    why: "An insult.",
  });
  expect((await check(() => "Hmm.")).ok).toBe(false);
  const failing = await check(() => {
    throw new Error("503 Service Unavailable");
  });
  expect(failing).toEqual({
    ok: false,
    why: "The check couldn't be made: 503 Service Unavailable",
  });
  expect(calls.length).toBe(3);
  expect(calls[0]?.system).toContain("No insults.");
});

test("a vote is never checked", async () => {
  const content = counting();
  const { gate, key } = await setUp("resident", content);
  await gate.act(key, "cast_vote", { voteId: "v1", itemId: "i", choiceId: "c" });
  expect(content.asked).toEqual([]);
});

test("a content check that throws drops the line, and the gate still leaves its row", async () => {
  const throwing: ContentCheck = {
    async check() {
      throw new Error("Guardrails unavailable");
    },
  };
  const { gate, key, store, writes } = await setUp("resident", throwing);
  const result = await gate.act(key, "post", { text: "Hello." });
  expect(result).toMatchObject({ ok: false, refusedBy: "content" });
  expect(store.gate.at(-1)?.message).toContain("Guardrails unavailable");
  expect(await writes()).toEqual([]);
});
