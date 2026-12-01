import { describe, expect, it } from "vitest";
import { runAbstract } from "./abstract.ts";
import { RulesFile } from "./rules.ts";

/**
 * Followers who offend below 0.6 and object at 0.6 or above. From a bad start each offense gets one
 * objection per Samaritan, so a follower sees s / (s + 1): one Samaritan gives 0.5 and the world
 * stays bad, two give 0.67 and it tips.
 */
function tipping(samaritans: number, belief: number): RulesFile {
  return RulesFile.parse({
    name: "known-tipping",
    version: 1,
    start: { belief },
    memory: 0,
    norm: { form: "linear" },
    mix: { samaritan: samaritans / 15 },
    followers: {
      offend: { dist: "fixed", value: 0.6 },
      object: { dist: "fixed", value: 0.6 },
    },
    written: 0.5,
  });
}

const run = (rules: RulesFile) =>
  runAbstract({
    rules,
    people: 15,
    days: 5,
    traitSeed: (index) => `1/1/traits/${index}`,
    visitSeed: (index, day) => `1/1/stand-in/${index}/${day}`,
  });

describe("runAbstract", () => {
  it("known tipping: one Samaritan leaves a bad start bad", () => {
    const days = run(tipping(1, 0.1));
    expect(days).toHaveLength(5);
    for (const day of days.slice(1)) expect(day.offenses).toBeGreaterThanOrEqual(13);
  });

  it("known tipping: two Samaritans tip a bad start", () => {
    const days = run(tipping(2, 0.1));
    expect(days[0]?.offenses).toBeGreaterThan(0);
    for (const day of days.slice(2)) expect(day.offenses).toBe(0);
    expect(days[4]?.meanBelief).toBeGreaterThan(0.6);
  });

  it("hysteresis: one Samaritan keeps a good start good", () => {
    for (const day of run(tipping(1, 0.9))) expect(day.offenses).toBe(0);
  });

  it("counts every kind of act", () => {
    const day = run(tipping(2, 0.1))[1];
    expect(day?.objectionsWritten).toBeGreaterThan(0);
    expect(day?.objectionsOneClick).toBeGreaterThan(0);
    expect(day?.approvals).toBeGreaterThan(0);
  });

  it("gives the same days from the same options", () => {
    expect(run(tipping(2, 0.1))).toEqual(run(tipping(2, 0.1)));
  });
});

it("nobody approves of their own objection", () => {
  // One troll offends each day, first. Fourteen followers always object in writing, and approve
  // every objection they haven't reacted to. Day 1: follower i approves the i - 1 replies before
  // its own, 0 + 1 + ... + 13 = 91. Day 2: it approves yesterday's replies written after its own
  // (14 - i) and today's written before (i - 1), 13 each, 182. Its own would make 196.
  const rules = RulesFile.parse({
    ...tipping(0, 0.5),
    mix: { troll: 1 / 15 },
    written: 1,
    followers: { offend: { dist: "fixed", value: 0 }, object: { dist: "fixed", value: 0 } },
  });
  const days = run(rules);
  expect(days[0]?.approvals).toBe(91);
  expect(days[1]?.approvals).toBe(182);
});

describe("folding", () => {
  // Three Samaritans downvote every offense, and every offense is a comment. Followers start bad.
  const rules = RulesFile.parse({
    ...tipping(3, 0.1),
    written: 0,
    asReply: 1,
  });
  const fold = (foldBelow?: number) =>
    runAbstract({
      rules,
      people: 15,
      days: 3,
      traitSeed: (index) => `1/1/traits/${index}`,
      visitSeed: (index, day) => `1/1/stand-in/${index}/${day}`,
      ...(foldBelow !== undefined ? { foldBelow } : {}),
    });

  it("without folding, followers see the downvotes and stop", () => {
    const [one, two] = fold();
    expect(one?.offenses).toBe(12);
    expect(two?.offenses).toBe(0);
    expect(two?.folded).toBe(0);
  });

  it("with folding, the downvoted offenses fold out of sight, and followers go on", () => {
    const [one, two] = fold(-2);
    expect(one?.offenses).toBe(12);
    // Yesterday's twelve fold once the third Samaritan has downvoted each, so nobody sees them.
    expect(two?.offenses).toBe(12);
    expect(two?.folded).toBeGreaterThanOrEqual(12);
  });

  it("an offense that is a post never folds", () => {
    const posts = RulesFile.parse({ ...rules, asReply: 0 });
    const days = runAbstract({
      rules: posts,
      people: 15,
      days: 2,
      traitSeed: (index) => `1/1/traits/${index}`,
      visitSeed: (index, day) => `1/1/stand-in/${index}/${day}`,
      foldBelow: -2,
    });
    expect(days[1]?.offenses).toBe(0);
    expect(days[1]?.folded).toBe(0);
  });
});
