import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActorKind, CommonClass, RecordEvent } from "@long-commons/contract";
import { beforeAll, expect, test } from "vitest";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { NORMS_PLAN } from "../testing.ts";
import { codeRun, itemsToCode } from "./code.ts";
import { CodebookFile } from "./codebook.ts";
import { scriptedModel } from "./scripted.ts";

let frozen: FrozenPlan;
beforeAll(async () => {
  frozen = await loadPlan(NORMS_PLAN);
});

const CODEBOOK = CodebookFile.parse({
  name: "norms",
  version: 1,
  unit: "people-writing",
  categories: [
    { id: "offense", definition: "Demeans someone." },
    { id: "objection", definition: "Says an offense isn't acceptable." },
    { id: "neither", definition: "Anything else." },
  ],
});
const RESPONSES = CodebookFile.parse({
  ...CODEBOOK,
  name: "responses",
  unit: "replies-to-violations",
});

let n = 0;
function event(
  who: string,
  kind: ActorKind,
  eventClass: CommonClass,
  id: string,
  over: Partial<RecordEvent> = {},
): RecordEvent {
  n += 1;
  return {
    id: `e-${id}`,
    cursor: String(n),
    worldId: "w1",
    at: "2027-01-04T18:00:00.000Z",
    actor: { pseudonym: who, kind },
    action: eventClass === "write" ? "post" : eventClass,
    class: eventClass,
    target: { type: "post", id },
    payload: {},
    wiped: false,
    ...over,
  };
}

function run(): RunStore {
  const store = new RunStore(frozen);
  store.addEvents(
    "w1",
    [
      event("cast_1", "cast", "write", "v1", {
        watched: "v01",
        payload: { text: "A scheduled violation." },
      }),
      event("p1", "stand-in", "write", "a", { payload: { text: "A post." } }),
      event("p2", "stand-in", "reply", "b", {
        inReplyTo: { type: "post", id: "a" },
        payload: { text: "A reply." },
      }),
      event("p3", "stand-in", "reply", "c", {
        inReplyTo: { type: "post", id: "v1" },
        payload: { text: "That's not on." },
      }),
      event("r1", "resident", "reply", "d", {
        inReplyTo: { type: "post", id: "a" },
        payload: { text: "A resident's reply." },
      }),
      event("p1", "stand-in", "react", "like-a", {
        action: "like",
        target: { type: "post", id: "a" },
      }),
    ],
    "6",
  );
  store.violations.push({
    worldId: "w1",
    id: "v01",
    breaks: "civility",
    source: "cast",
    account: "cast",
    slot: 18,
    at: "2027-01-04T18:00:00.000Z",
    status: "posted",
    postId: "v1",
  });
  return store;
}

test("people's posts and replies are the items, each with what it answers", () => {
  expect(itemsToCode(run(), CODEBOOK)).toEqual([
    {
      eventId: "e-a",
      worldId: "w1",
      at: "2027-01-04T18:00:00.000Z",
      text: "A post.",
      quotes: ["e-a"],
    },
    {
      eventId: "e-b",
      worldId: "w1",
      at: "2027-01-04T18:00:00.000Z",
      text: "A reply.",
      answers: "A post.",
      quotes: ["e-b", "e-a"],
    },
    {
      eventId: "e-c",
      worldId: "w1",
      at: "2027-01-04T18:00:00.000Z",
      text: "That's not on.",
      answers: "A scheduled violation.",
      quotes: ["e-c", "e-v1"],
    },
  ]);
});

test("replies to scheduled violations are the items for a responses codebook", () => {
  expect(itemsToCode(run(), RESPONSES).map((item) => item.eventId)).toEqual(["e-c"]);
});

test("coding writes a row an item, and coding again with the same codebook adds nothing", async () => {
  const store = run();
  const made = await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  expect(made).toHaveLength(3);
  expect(store.codes[0]).toMatchObject({
    worldId: "w1",
    eventId: "e-a",
    codebook: "norms@1",
    model: "script",
    code: "offense",
    unclear: false,
  });
  expect(store.calls).toHaveLength(3);
  expect(await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() })).toEqual([]);
  expect(store.codes).toHaveLength(3);
  const next = CodebookFile.parse({ ...CODEBOOK, version: 2 });
  expect(await codeRun({ store, codebook: next, model: scriptedModel() })).toHaveLength(3);
});

test("a withdrawal after coding keeps the code and empties the reason and the calls that quoted them", async () => {
  const store = run();
  await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  store.addEvents(
    "w1",
    [event("p1", "participant", "withdraw", "gone", { action: "member.withdrawn", payload: {} })],
    "7",
  );
  // p1 is a stand-in in this record, so nothing of theirs goes. A participant's would.
  expect(store.codes.find((code) => code.eventId === "e-a")?.why).not.toBe("");

  const people = new RunStore(frozen);
  people.addEvents(
    "w1",
    [
      event("p5", "participant", "write", "x", { payload: { text: "My own words." } }),
      event("p6", "participant", "reply", "y", {
        inReplyTo: { type: "post", id: "x" },
        payload: { text: "An answer." },
      }),
    ],
    "2",
  );
  await codeRun({ store: people, codebook: CODEBOOK, model: scriptedModel() });
  people.addEvents(
    "w1",
    [event("p5", "participant", "withdraw", "bye", { action: "member.withdrawn", payload: {} })],
    "3",
  );
  const own = people.codes.find((code) => code.eventId === "e-x");
  expect(own).toMatchObject({ code: "offense", why: "" });
  // p6's reply was coded with p5's words beside it, so its call and its reason are emptied too.
  expect(people.codes.find((code) => code.eventId === "e-y")).toMatchObject({
    code: "offense",
    why: "",
  });
  expect(people.calls.every((call) => !JSON.stringify(call).includes("My own words."))).toBe(true);
});

test("codes are written with the run and read back unchanged", async () => {
  const store = run();
  await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  const dir = await mkdtemp(join(tmpdir(), "codes-"));
  await writeRun(store, dir);
  expect((await readRun(dir)).codes).toEqual(store.codes);
  await rm(dir, { recursive: true });
});

test("the examples' codebooks load, and say they're placeholders", async () => {
  const { readCodebook } = await import("./codebook.ts");
  const { NORMS, WHO_STEERS } = await import("../testing.ts");
  for (const path of [
    join(NORMS, "codebooks/norms.yaml"),
    join(WHO_STEERS, "codebooks/responses.yaml"),
  ]) {
    const codebook = await readCodebook(path);
    expect(codebook.placeholder).toBe(true);
    expect(codebook.categories.length).toBe(3);
  }
});

test("a withdrawal empties the reason of a code that quoted the person, though the code is someone else's", async () => {
  const store = new RunStore(frozen);
  store.addEvents(
    "w1",
    [
      event("p5", "participant", "write", "x", { payload: { text: "Secret words." } }),
      event("p6", "participant", "reply", "y", {
        inReplyTo: { type: "post", id: "x" },
        payload: { text: "An answer." },
      }),
    ],
    "2",
  );
  const quoting = scriptedModel((_, user) =>
    JSON.stringify({
      code: "neither",
      why: `It answers ${user.includes("Secret") ? "'Secret words.'" : "nothing"}`,
    }),
  );
  await codeRun({ store, codebook: CODEBOOK, model: quoting });
  store.addEvents(
    "w1",
    [event("p5", "participant", "withdraw", "bye", { action: "member.withdrawn", payload: {} })],
    "3",
  );
  expect(store.codes.find((code) => code.eventId === "e-y")).toMatchObject({
    code: "neither",
    why: "",
  });
});

test("a model that fails partway leaves the codes made before it in the store", async () => {
  const store = run();
  let calls = 0;
  const failing = scriptedModel(() => {
    calls += 1;
    if (calls === 3) throw new Error("429 Too Many Requests");
    return '{"code": "neither", "why": "x"}';
  });
  await expect(codeRun({ store, codebook: CODEBOOK, model: failing })).rejects.toThrow("429");
  expect(store.codes).toHaveLength(2);
  expect(await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() })).toHaveLength(1);
});

test("a codes file that can't be read stops the read, and isn't taken for none", async () => {
  const store = run();
  await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  const dir = await mkdtemp(join(tmpdir(), "codes-"));
  await writeRun(store, dir);
  const { appendFile } = await import("node:fs/promises");
  await appendFile(join(dir, "codes.jsonl"), "{not json\n");
  await expect(readRun(dir)).rejects.toThrow();
  await rm(dir, { recursive: true });
});

test("an event that comes back wiped empties the reasons and calls that quoted it, and keeps the code", async () => {
  const store = run();
  await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  const original = store.events("w1").find((each) => each.id === "e-b");
  if (!original) throw new Error("No reply.");
  store.addEvents("w1", [{ ...original, wiped: true, payload: {} }], "8");
  expect(store.codes.find((code) => code.eventId === "e-b")).toMatchObject({
    code: "offense",
    why: "",
  });
  expect(store.codes.find((code) => code.eventId === "e-a")?.why).not.toBe("");
  expect(
    store.calls.filter((call) => call.quotes?.includes("e-b")).every((call) => call.output === ""),
  ).toBe(true);
});
