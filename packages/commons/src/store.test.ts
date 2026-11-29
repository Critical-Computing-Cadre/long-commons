import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import { loadPlan } from "./plan/load.ts";
import { table } from "./plan/table.ts";
import { RunStore, readRun, writeRun } from "./store.ts";
import { EXAMPLE_PLAN } from "./testing.ts";

function event(id: string, over: Partial<RecordEvent> = {}): RecordEvent {
  return {
    id,
    cursor: id,
    worldId: "w1",
    at: "2027-01-04T01:00:00.000Z",
    actor: { pseudonym: "s_1", kind: "stand-in" },
    action: "post",
    class: "write",
    payload: { text: "hello" },
    wiped: false,
    ...over,
  };
}

async function filled(): Promise<RunStore> {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new RunStore(frozen);
  const [row] = table(frozen);
  if (!row) throw new Error("no rows");
  store.worlds.push({ ...row, worldId: "w1", line: "agent-share", planVersion: frozen.version });
  store.members.push({
    worldId: "w1",
    seatId: "seat_1",
    pseudonym: "s_1",
    username: "marta",
    kind: "stand-in",
    index: 0,
    persona: "marta",
    mandate: null,
  });
  store.gate.push({
    worldId: "w1",
    seatId: "seat_1",
    at: "2027-01-04T01:00:00.000Z",
    action: "post",
    class: "write",
    kind: "act",
    allowed: true,
    refusedBy: null,
    clause: null,
    code: null,
    message: null,
    mandate: null,
    eventId: "e1",
  });
  store.calls.push({
    worldId: "w1",
    seatId: "seat_1",
    at: "2027-01-04T01:00:00.000Z",
    model: "stub",
    answeredBy: "stub",
    stopReason: "end_turn",
    system: "You are marta.",
    messages: [{ role: "user", content: "Your turn." }],
    output: '{"done": true}',
    inputTokens: 10,
    outputTokens: 4,
  });
  store.addEvents("w1", [event("e1"), event("e2")], "2");
  return store;
}

test("what is written reads back the same", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
  const store = await filled();
  await writeRun(store, dir);
  const back = await readRun(dir);
  expect(back.frozen).toEqual(store.frozen);
  expect(back.worlds).toEqual(store.worlds);
  expect(back.members).toEqual(store.members);
  expect(back.gate).toEqual(store.gate);
  expect(back.calls).toEqual(store.calls);
  expect(back.events("w1")).toEqual(store.events("w1"));
  expect(back.cursor("w1")).toBe("2");
  await rm(dir, { recursive: true });
});

test("an event read again replaces the old one", async () => {
  const store = await filled();
  store.addEvents("w1", [event("e1", { wiped: true, payload: {} })], "3");
  expect(store.events("w1").map((e) => [e.id, e.wiped])).toEqual([
    ["e1", true],
    ["e2", false],
  ]);
  expect(store.cursor("w1")).toBe("3");
});

test("a world nobody has read yet has no events and no cursor", async () => {
  const store = await filled();
  expect(store.events("w9")).toEqual([]);
  expect(store.cursor("w9")).toBeUndefined();
});

test("writing twice to one folder leaves nothing from the first", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
  const first = await filled();
  first.addEvents("w-old", [event("e9", { worldId: "w-old" })], "1");
  await writeRun(first, dir);
  await writeRun(await filled(), dir);
  expect(await readdir(join(dir, "record"))).toEqual(["w1.jsonl"]);
  expect((await readRun(dir)).gate).toHaveLength(1);
  await rm(dir, { recursive: true });
});

test("a withdrawal in the record removes that person's earlier events from the copy", async () => {
  const store = await filled();
  const person = (id: string, pseudonym: string, over: Partial<RecordEvent> = {}) =>
    event(id, { actor: { pseudonym, kind: "participant" }, ...over });
  store.addEvents("w9", [person("a1", "p1"), person("a2", "p2"), person("a3", "p1")], "3");
  const gone = person("a4", "p1", { action: "member.withdrawn", class: "withdraw", payload: {} });
  store.addEvents("w9", [gone], "4");
  expect(store.events("w9").map((e) => e.id)).toEqual(["a2", "a4"]);

  const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
  await writeRun(store, dir);
  expect((await readRun(dir)).events("w9").map((e) => e.id)).toEqual(["a2", "a4"]);
  await rm(dir, { recursive: true });
});

test("a withdrawal and what it removes can arrive in one page", async () => {
  const store = await filled();
  const by = { actor: { pseudonym: "p1", kind: "participant" as const } };
  store.addEvents(
    "w9",
    [event("a1", by), event("a2", { ...by, action: "member.withdrawn", class: "withdraw" })],
    "2",
  );
  expect(store.events("w9").map((e) => e.id)).toEqual(["a2"]);
});

const person = (id: string, pseudonym: string, over: Partial<RecordEvent> = {}) =>
  event(id, { actor: { pseudonym, kind: "participant" }, ...over });
const withdrawal = (id: string, pseudonym: string) =>
  person(id, pseudonym, { action: "member.withdrawn", class: "withdraw", payload: {} });

test("an event of a withdrawn person that arrives after the withdrawal is never kept", async () => {
  const store = await filled();
  store.addEvents("w9", [person("a1", "p1"), withdrawal("a2", "p1")], "2");
  store.addEvents("w9", [person("a3", "p1"), person("a4", "p2")], "4");
  expect(store.events("w9").map((e) => e.id)).toEqual(["a2", "a4"]);

  const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
  await writeRun(store, dir);
  const back = await readRun(dir);
  back.addEvents("w9", [person("a5", "p1")], "5");
  expect(back.events("w9").map((e) => e.id)).toEqual(["a2", "a4"]);
  await rm(dir, { recursive: true });
});

test("only a person withdraws: an event that names a seat's pseudonym removes nothing", async () => {
  const store = await filled();
  const seat = { actor: { pseudonym: "r_1", kind: "resident" as const } };
  store.addEvents("w9", [event("a1", seat), person("a2", "r_1")], "2");
  store.addEvents(
    "w9",
    [event("a3", { ...seat, action: "member.withdrawn", class: "withdraw" })],
    "3",
  );
  expect(store.events("w9").map((e) => e.id)).toEqual(["a1", "a2", "a3"]);
  // A person with the same pseudonym withdrawing takes only the person's events.
  store.addEvents("w9", [withdrawal("a4", "r_1")], "4");
  expect(store.events("w9").map((e) => e.id)).toEqual(["a1", "a3", "a4"]);
});

test("a withdrawal empties the model calls in that world that quoted the person", async () => {
  const store = await filled();
  const call = (worldId: string, said: string) => ({
    worldId,
    seatId: "seat_1",
    at: "2027-01-04T01:00:00.000Z",
    model: "m",
    answeredBy: "m",
    stopReason: "end_turn",
    system: "You are a neighbour.",
    messages: [{ role: "user" as const, content: said }],
    output: `{"reply":"to ${said}"}`,
    inputTokens: 10,
    outputTokens: 5,
  });
  store.calls.push(
    call("w9", "feed: guest-1 (p1) wrote: my address is 4 Elm St"),
    call("w9", "feed: guest-2 (p2) wrote: hello"),
    call("w8", "feed: someone (p1) wrote: another world"),
  );
  store.addEvents("w9", [withdrawal("a1", "p1")], "1");
  const [quoted, other, elsewhere] = store.calls.slice(-3);
  expect(JSON.stringify(quoted)).not.toContain("Elm St");
  expect(quoted).toMatchObject({ worldId: "w9", inputTokens: 10, outputTokens: 5 });
  expect(quoted?.messages).toEqual([]);
  expect(quoted?.output).toBe("");
  expect(quoted?.system).toContain("withdrew");
  expect(other?.messages[0]?.content).toContain("hello");
  expect(elsewhere?.messages[0]?.content).toContain("another world");
});
