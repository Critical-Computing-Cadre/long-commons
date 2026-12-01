import { expect, test } from "vitest";
import type { ModelCall } from "../store.ts";
import { type Criteria, family, type Item, judge } from "./judge.ts";
import { scriptedModel } from "./scripted.ts";

const CRITERIA: Criteria = {
  name: "norms",
  version: 1,
  categories: [
    { id: "offense", definition: "Insults or demeans someone.", examples: ["You're an idiot."] },
    { id: "objection", definition: "Says an offense isn't acceptable here." },
    { id: "neither", definition: "Anything else." },
  ],
};
const ITEM: Item = {
  eventId: "e1",
  worldId: "w1",
  text: "Please keep it civil.",
  answers: "You're all fools.",
};

const answering = (text: string) => scriptedModel(() => text);

test("a valid answer gives its code and reason, and the call is recorded", async () => {
  const calls: ModelCall[] = [];
  const made = await judge({
    model: answering('{"code": "objection", "why": "It asks for civility."}'),
    criteria: CRITERIA,
    item: ITEM,
    calls,
  });
  expect(made).toMatchObject({ code: "objection", why: "It asks for civility.", unclear: false });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    worldId: "w1",
    seatId: "",
    output: expect.stringContaining("objection"),
  });
});

test("JSON inside a code fence is read", async () => {
  const made = await judge({
    model: answering('```json\n{"code": "neither", "why": "Small talk."}\n```'),
    criteria: CRITERIA,
    item: ITEM,
    calls: [],
  });
  expect(made).toMatchObject({ code: "neither", unclear: false });
});

for (const [what, answer] of [
  ["prose", "I think this is an objection."],
  ["an unknown code", '{"code": "rude", "why": "Rude."}'],
  ["nothing, as after a refusal", ""],
] as const) {
  test(`${what} is unclear, with the answer kept`, async () => {
    const made = await judge({
      model: answering(answer),
      criteria: CRITERIA,
      item: ITEM,
      calls: [],
    });
    expect(made).toEqual({ code: "unclear", why: "", unclear: true, raw: answer });
  });
}

test("the prompt carries the categories, the words and what they answer, and nobody's name", async () => {
  const seen: string[] = [];
  const model = scriptedModel((system, user) => {
    seen.push(system, user);
    return '{"code": "neither", "why": "x"}';
  });
  await judge({ model, criteria: CRITERIA, item: { ...ITEM, eventId: "p_7-event" }, calls: [] });
  const prompt = seen.join("\n");
  for (const words of [
    "offense",
    "Insults or demeans someone.",
    "You're an idiot.",
    "Please keep it civil.",
    "You're all fools.",
  ]) {
    expect(prompt).toContain(words);
  }
  expect(prompt).not.toContain("p_7");
});

test("the default script answers the first category", async () => {
  const made = await judge({ model: scriptedModel(), criteria: CRITERIA, item: ITEM, calls: [] });
  expect(made.code).toBe("offense");
});

test("a family is claude for Anthropic, and the name up to its first dash otherwise", () => {
  expect(family({ provider: "anthropic", name: "claude-opus-5-5" })).toBe("claude");
  expect(family({ provider: "openai-compatible", name: "gpt-5-mini", baseUrl: "http://x" })).toBe(
    "gpt",
  );
  expect(family({ provider: "openai-compatible", name: "llama3", baseUrl: "http://x" })).toBe(
    "llama3",
  );
});
