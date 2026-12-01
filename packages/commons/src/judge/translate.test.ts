import { beforeAll, expect, test } from "vitest";
import { type Mandate, startMandate } from "../mandates/mandate.ts";
import type { MenuFile } from "../mandates/menu.ts";
import { loadPlan } from "../plan/load.ts";
import type { ModelCall } from "../store.ts";
import { WHO_STEERS_PLAN } from "../testing.ts";
import { scriptedModel } from "./scripted.ts";
import { REQUESTS, scriptedTranslator, translate } from "./translate.ts";

let menu: MenuFile;
let mandate: Mandate;
beforeAll(async () => {
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  if (!frozen.menu) throw new Error("The example has no menu.");
  menu = frozen.menu;
  mandate = startMandate(menu, "helper-1", [], "2027-01-04T00:00:00.000Z");
});

const answering = (text: string) => scriptedModel(() => text);
const ask =
  (text: string, calls: ModelCall[] = []) =>
  (model = answering(text)) =>
    translate({
      model,
      menu,
      mandate,
      text: "Please change it.",
      worldId: "w1",
      quotes: ["e1"],
      calls,
    });

test("a valid answer gives its changes, and the call is recorded with what it quoted", async () => {
  const calls: ModelCall[] = [];
  const made = await ask(
    '{"changes": {"where": "replies", "tone": "warm"}, "why": "As asked."}',
    calls,
  )();
  expect(made).toMatchObject({ status: "accepted", changes: { where: "replies", tone: "warm" } });
  expect(calls[0]?.quotes).toEqual(["e1"]);
});

for (const [what, answer, why] of [
  ["a floor clause", '{"changes": {"no-insults": "always"}}', "no-insults is a floor clause"],
  ["an unknown clause", '{"changes": {"colour": "blue"}}', "There's no clause called colour"],
  ["an unknown choice", '{"changes": {"where": "nowhere"}}', "where has no choice called nowhere"],
  ["no change at all", '{"changes": {}}', "It asks for no change"],
  ["prose", "Make it reply only.", "not one the menu can read"],
] as const) {
  test(`${what} is rejected, with why`, async () => {
    const made = await ask(answer)();
    expect(made.status).toBe("rejected");
    expect(made.changes).toEqual({});
    expect(made.why).toContain(why);
  });
}

test("a floor clause beside a valid change rejects the whole proposal", async () => {
  const made = await ask('{"changes": {"where": "replies", "no-impersonation": "always"}}')();
  expect(made).toMatchObject({ status: "rejected", changes: {} });
});

test("a change to the choice already in force isn't a change", async () => {
  const made = await ask('{"changes": {"where": "anywhere"}}')();
  expect(made).toMatchObject({ status: "rejected" });
  expect(made.why).toContain("no change");
});

test("the prompt lists the clauses that can change, and no floor clause, and names nobody", async () => {
  const seen: string[] = [];
  const model = scriptedModel((system, user) => {
    seen.push(system, user);
    return '{"changes": {}}';
  });
  await translate({
    model,
    menu,
    mandate,
    text: "p_7 thinks it should reply only.",
    worldId: "w1",
    quotes: [],
    calls: [],
  });
  const prompt = seen.join("\n");
  expect(prompt).toContain("where");
  expect(prompt).toContain("replies");
  expect(prompt).not.toContain("no-insults");
  expect(prompt).not.toContain("helper-1");
});

test("the scripted translator maps each of the forum script's requests to a change on this menu", async () => {
  for (const request of REQUESTS) {
    const made = await translate({
      model: scriptedTranslator(),
      menu,
      mandate,
      text: request,
      worldId: "w1",
      quotes: [],
      calls: [],
    });
    expect(made.status).toBe("accepted");
  }
});
