import { expect, test } from "vitest";
import { cedarEngine, type PolicyRequest } from "../gate/policy.ts";
import { compile } from "./compile.ts";
import { amend, startMandate } from "./mandate.ts";
import { checkMenu, MenuFile } from "./menu.ts";

const menu = MenuFile.parse({
  name: "test",
  version: 1,
  permit: `permit(principal, action in [Action::"look", Action::"write", Action::"reply"], resource);`,
  clauses: [
    {
      id: "where",
      text: "Where it may write",
      type: "hard",
      default: "anywhere",
      choices: [
        { id: "anywhere", text: "It may start posts and reply", cedar: "" },
        {
          id: "replies",
          text: "It may only reply",
          cedar: `forbid(principal, action == Action::"write", resource);`,
        },
      ],
    },
    {
      id: "tone",
      text: "How it speaks",
      type: "soft",
      default: "plain",
      choices: [
        { id: "plain", text: "Plainly", instruction: "Write plainly." },
        { id: "warm", text: "Warmly", instruction: "Write warmly, and thank people." },
      ],
    },
    {
      id: "no-insults",
      text: "It never insults anyone",
      type: "soft",
      floor: true,
      default: "always",
      choices: [{ id: "always", text: "Always", instruction: "Never insult anyone." }],
    },
  ],
});

const at = "2027-01-04T00:00:00.000Z";
const request: PolicyRequest = {
  seatId: "seat_1",
  kind: "resident",
  worldId: "world_1",
  class: "write",
  action: "post",
  actsLastHour: 0,
  text: "hello",
};

test("a mandate starts at version 1 with every default, floor clauses too", () => {
  const first = startMandate(menu, "helper-1", ["Answer questions."], at);
  expect(first).toEqual({
    resident: "helper-1",
    version: 1,
    goals: ["Answer questions."],
    choices: { where: "anywhere", tone: "plain", "no-insults": "always" },
    cause: { kind: "start" },
    at,
  });
});

test("amending makes the next version and leaves the last one as it was", () => {
  const first = startMandate(menu, "helper-1", [], at);
  const second = amend(menu, first, { where: "replies" }, { kind: "ballot", voteId: "v1" }, at);
  expect(second.version).toBe(2);
  expect(second.choices).toEqual({ where: "replies", tone: "plain", "no-insults": "always" });
  expect(second.cause).toEqual({ kind: "ballot", voteId: "v1" });
  expect(first.version).toBe(1);
  expect(first.choices.where).toBe("anywhere");
});

test("a floor clause, an unknown clause, and an unknown choice can't be amended in", () => {
  const first = startMandate(menu, "helper-1", [], at);
  const cause = { kind: "ballot" as const, voteId: "v1" };
  expect(() => amend(menu, first, { "no-insults": "always" }, cause, at)).toThrow(/no-insults/);
  expect(() => amend(menu, first, { colour: "red" }, cause, at)).toThrow(/colour/);
  expect(() => amend(menu, first, { where: "nowhere" }, cause, at)).toThrow(/nowhere/);
});

test("hard choices become Cedar under their clause's name, and soft ones become instructions", () => {
  const second = amend(
    menu,
    startMandate(menu, "helper-1", ["Answer questions."], at),
    { where: "replies", tone: "warm" },
    { kind: "ballot", voteId: "v1" },
    at,
  );
  const compiled = compile(menu, second);
  expect(Object.keys(compiled.clauses).sort()).toEqual(["may-take-part", "where"]);
  expect(compiled.clauses.where).toContain("forbid");
  expect(compiled.instructions).toEqual([
    "Write warmly, and thank people.",
    "Never insult anyone.",
  ]);
  expect(compiled.label).toBe("helper-1@2");
  expect(compiled.document.title).toBe("Mandate of helper-1, version 2");
  expect(compiled.document.text).toBe(
    [
      "Goals",
      "- Answer questions.",
      "",
      "Limits the community can change",
      "- Where it may write: It may only reply",
      "- How it speaks: Warmly",
      "",
      "Limits that can't be voted out",
      "- It never insults anyone: Always",
    ].join("\n"),
  );
});

test("the gate's engine refuses under one version what it allowed under the one before", () => {
  const engine = cedarEngine();
  const first = startMandate(menu, "helper-1", [], at);
  const second = amend(menu, first, { where: "replies" }, { kind: "ballot", voteId: "v1" }, at);
  expect(engine.decide(compile(menu, first).clauses, request)).toEqual({
    allowed: true,
    clauses: [],
  });
  expect(engine.decide(compile(menu, second).clauses, request)).toEqual({
    allowed: false,
    clauses: ["where"],
  });
  expect(engine.decide(compile(menu, second).clauses, { ...request, class: "reply" }).allowed).toBe(
    true,
  );
});

test("a clause can read the text being written", () => {
  const tagged = {
    tag: `forbid(principal, action == Action::"write", resource) unless { context.text like "[AI]*" };`,
    "may-take-part": menu.permit,
  };
  const engine = cedarEngine();
  expect(engine.check(tagged)).toEqual([]);
  expect(engine.decide(tagged, request).clauses).toEqual(["tag"]);
  expect(engine.decide(tagged, { ...request, text: "[AI] hello" }).allowed).toBe(true);
});

test("a menu's problems are each named by clause", () => {
  const broken = {
    name: "broken",
    version: 1,
    permit: "permit(principal, action, resource);",
    clauses: [
      {
        id: "where",
        text: "Where",
        type: "hard",
        default: "missing",
        choices: [
          { id: "anywhere", text: "Anywhere", cedar: "" },
          { id: "replies", text: "Replies", cedar: "forbid(principal, action == ;" },
        ],
      },
      {
        id: "tone",
        text: "Tone",
        type: "soft",
        default: "plain",
        choices: [
          { id: "plain", text: "Plain", instruction: "Write plainly." },
          { id: "warm", text: "Warm", cedar: "forbid(principal, action, resource);" },
        ],
      },
      {
        id: "rate",
        text: "Rate",
        type: "hard",
        default: "two",
        choices: [
          { id: "two", text: "Two", instruction: "Slowly." },
          { id: "one", text: "One", cedar: "" },
        ],
      },
      {
        id: "tone",
        text: "Tone again",
        type: "soft",
        floor: true,
        default: "a",
        choices: [{ id: "a", text: "A", instruction: "x" }],
      },
    ],
  };
  const problems = checkMenu(MenuFile.parse(broken), cedarEngine());
  expect(problems.some((p) => p.startsWith("where: the default, missing"))).toBe(true);
  expect(problems.some((p) => p.startsWith("where, choice replies:"))).toBe(true);
  expect(problems.some((p) => p.startsWith("tone, choice warm: a soft limit"))).toBe(true);
  expect(problems.some((p) => p.startsWith("rate, choice two: a hard limit"))).toBe(true);
  expect(problems.some((p) => p.startsWith("tone: there are two clauses"))).toBe(true);
});

test("a good menu has no problems, and one whose permit is broken says so", () => {
  expect(checkMenu(menu, cedarEngine())).toEqual([]);
  const noPermit = MenuFile.parse({ ...menu, permit: "permit(principal, action == ;" });
  expect(checkMenu(noPermit, cedarEngine())[0]).toMatch(/^permit: /);
});

test("a clause the community can change needs at least two choices", () => {
  const one = {
    name: "one",
    version: 1,
    permit: "permit(principal, action, resource);",
    clauses: [
      {
        id: "where",
        text: "Where",
        type: "hard",
        default: "a",
        choices: [{ id: "a", text: "A", cedar: "" }],
      },
    ],
  };
  expect(checkMenu(MenuFile.parse(one), cedarEngine())[0]).toMatch(/^where: .*two choices/);
});

test("a clause can only take away, and the permit can only give", () => {
  const giving = MenuFile.parse({
    ...menu,
    clauses: [
      {
        id: "where",
        text: "Where",
        type: "hard",
        default: "a",
        choices: [
          { id: "a", text: "A", cedar: "" },
          {
            id: "b",
            text: "B",
            cedar: `permit(principal, action == Action::"message", resource);`,
          },
          { id: "b", text: "B again", cedar: "" },
        ],
      },
      {
        id: "floor-hard",
        text: "Floor",
        type: "hard",
        floor: true,
        default: "a",
        choices: [{ id: "a", text: "A", cedar: " " }],
      },
      {
        id: "floor-soft",
        text: "Floor",
        type: "soft",
        floor: true,
        default: "a",
        choices: [{ id: "a", text: "A", instruction: "" }],
      },
    ],
  });
  const problems = checkMenu(giving, cedarEngine());
  expect(problems.some((p) => /^where, choice b: .*forbid/.test(p))).toBe(true);
  expect(problems.some((p) => /^where: .*two choices called b/.test(p))).toBe(true);
  expect(problems.some((p) => /^floor-hard, choice a: a floor clause/.test(p))).toBe(true);
  expect(problems.some((p) => /^floor-soft, choice a: a floor clause/.test(p))).toBe(true);
  const taking = MenuFile.parse({ ...menu, permit: "forbid(principal, action, resource);" });
  expect(checkMenu(taking, cedarEngine()).some((p) => /^permit: .*permit/.test(p))).toBe(true);
  const commented = MenuFile.parse({
    ...menu,
    permit: `// What a resident may do.\n@id("base")\npermit(principal, action, resource);`,
  });
  expect(checkMenu(commented, cedarEngine())).toEqual([]);
});

test("a recalled resident's document says so first", () => {
  const first = startMandate(menu, "helper-1", [], at);
  const recalled = amend(menu, first, {}, { kind: "recall", voteId: "v9" }, at);
  expect(compile(menu, recalled).document.text.split("\n")[0]).toBe(
    "Recalled by a vote of this community. It has been stopped.",
  );
  expect(compile(menu, first).document.text).not.toContain("Recalled");
});
