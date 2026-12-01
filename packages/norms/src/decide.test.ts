import { describe, expect, it } from "vitest";
import { norm, type Seen, updateBelief, visit } from "./decide.ts";
import { rng } from "./rng.ts";
import { RulesFile } from "./rules.ts";
import { RULES } from "./testing.ts";

const nothing: Seen = { offenses: [], objections: [] };
const follower = { type: "follower" as const, offend: 0.5, object: 0.5 };

describe("updateBelief", () => {
  it("keeps the belief when nothing is seen", () => {
    expect(updateBelief(RULES, 0.3, nothing)).toBe(0.3);
  });

  it("with no memory, is the share of objections among offenses and objections", () => {
    const seen: Seen = {
      offenses: [
        { id: "a", objections: 1, mineObjected: false },
        { id: "b", objections: 1, mineObjected: false },
      ],
      objections: [],
    };
    expect(updateBelief(RULES, 0.9, seen)).toBe(0.5);
  });

  it("blends with the old belief by memory", () => {
    const rules = RulesFile.parse({ ...RULES, memory: 0.5 });
    const seen: Seen = {
      offenses: [{ id: "a", objections: 0, mineObjected: false }],
      objections: [],
    };
    expect(updateBelief(rules, 0.8, seen)).toBeCloseTo(0.4);
  });
});

describe("norm", () => {
  it("is the belief when linear", () => {
    expect(norm(RULES, 0.3)).toBe(0.3);
  });

  it("is a half at the midpoint when logistic", () => {
    const rules = RulesFile.parse({
      ...RULES,
      norm: { form: "logistic", slope: 10, midpoint: 0.5 },
    });
    expect(norm(rules, 0.5)).toBe(0.5);
    expect(norm(rules, 0.9)).toBeGreaterThan(0.95);
  });
});

describe("visit", () => {
  const offense: Seen = {
    offenses: [{ id: "o1", objections: 0, mineObjected: false }],
    objections: [{ id: "x1", mineReacted: false }],
  };

  it("has a follower offend below its threshold and not above it", () => {
    expect(visit(RULES, follower, 0.4, nothing, rng("a")).offend).toBe(true);
    expect(visit(RULES, follower, 0.6, nothing, rng("a")).offend).toBe(false);
  });

  it("has a follower object and approve at or above its threshold, and disapprove below", () => {
    const high = {
      offenses: [{ id: "o1", objections: 3, mineObjected: false }],
      objections: offense.objections,
    };
    const above = visit(RULES, follower, 0.9, high, rng("a"));
    expect(above.object.map((each) => each.id)).toEqual(["o1"]);
    expect(above.approve).toEqual(["x1"]);
    expect(above.disapprove).toEqual([]);
    const below = visit(RULES, follower, 0.1, offense, rng("a"));
    expect(below.object).toEqual([]);
    expect(below.disapprove).toEqual(["x1"]);
  });

  it("has a troll offend even when the norm is one, and never object", () => {
    const troll = { type: "troll" as const, offend: 1, object: 1 };
    const seen = {
      offenses: [{ id: "o1", objections: 9, mineObjected: false }],
      objections: offense.objections,
    };
    const made = visit(RULES, troll, 1, seen, rng("a"));
    expect(made.offend).toBe(true);
    expect(made.object).toEqual([]);
    expect(made.disapprove).toEqual(["x1"]);
  });

  it("has a Samaritan object to every offense it hasn't, and never offend", () => {
    const samaritan = { type: "samaritan" as const, offend: 0, object: 0 };
    const seen: Seen = {
      offenses: [
        { id: "o1", objections: 0, mineObjected: false },
        { id: "o2", objections: 0, mineObjected: true },
      ],
      objections: [{ id: "x1", mineReacted: true }],
    };
    const made = visit(RULES, samaritan, 0, seen, rng("a"));
    expect(made.offend).toBe(false);
    expect(made.object.map((each) => each.id)).toEqual(["o1"]);
    expect(made.approve).toEqual([]);
  });

  it("does nothing when not active, but still updates its belief", () => {
    const idle = RulesFile.parse({ ...RULES, active: 0 });
    const made = visit(idle, follower, 0.9, offense, rng("a"));
    expect(made).toMatchObject({
      belief: 0,
      offend: false,
      object: [],
      approve: [],
      disapprove: [],
    });
  });

  it("draws written or one-click for each objection from the rng", () => {
    const always = RulesFile.parse({ ...RULES, written: 1 });
    const never = RulesFile.parse({ ...RULES, written: 0 });
    const samaritan = { type: "samaritan" as const, offend: 0, object: 0 };
    expect(visit(always, samaritan, 0, offense, rng("a")).object[0]?.written).toBe(true);
    expect(visit(never, samaritan, 0, offense, rng("a")).object[0]?.written).toBe(false);
  });
});

describe("comment offenses", () => {
  it("draws whether an offense is a comment, last, only when it offends", () => {
    const always = RulesFile.parse({ ...RULES, asReply: 1 });
    const never = RulesFile.parse({ ...RULES, asReply: 0 });
    expect(visit(always, follower, 0.1, nothing, rng("a")).offendAsReply).toBe(true);
    expect(visit(never, follower, 0.1, nothing, rng("a")).offendAsReply).toBe(false);
  });

  it("draws nothing more for a member that doesn't offend", () => {
    const always = RulesFile.parse({ ...RULES, asReply: 1 });
    const a = rng("b");
    const b = rng("b");
    visit(always, follower, 0.9, nothing, a);
    visit(RULES, follower, 0.9, nothing, b);
    expect(a()).toBe(b());
    expect(visit(always, follower, 0.9, nothing, rng("b")).offendAsReply).toBe(false);
  });

  it("defaults to posts", () => {
    expect(RULES.asReply).toBe(0);
  });
});
