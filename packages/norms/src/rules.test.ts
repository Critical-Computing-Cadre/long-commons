import { describe, expect, it } from "vitest";
import { rng } from "./rng.ts";
import { drawTraits, RulesFile } from "./rules.ts";
import { RULES } from "./testing.ts";

describe("drawTraits", () => {
  it("gives types by index: trolls first, then Samaritans, then followers", () => {
    const types = Array.from(
      { length: 15 },
      (_, i) => drawTraits(RULES, 15, i, rng(`t/${i}`)).type,
    );
    expect(types.slice(0, 2)).toEqual(["troll", "troll"]);
    expect(types.slice(2, 5)).toEqual(["samaritan", "samaritan", "samaritan"]);
    expect(types.slice(5).every((type) => type === "follower")).toBe(true);
  });

  it("clips a wide normal to 0 and 1, so always and never stay reachable", () => {
    const wide = RulesFile.parse({
      ...RULES,
      mix: {},
      followers: {
        offend: { dist: "normal", mean: 0.5, sd: 5 },
        object: { dist: "fixed", value: 0.5 },
      },
    });
    const drawn = Array.from(
      { length: 200 },
      (_, i) => drawTraits(wide, 1, 0, rng(`w/${i}`)).offend,
    );
    expect(drawn.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(drawn).toContain(0);
    expect(drawn).toContain(1);
  });

  it("draws the same traits from the same seed, and others from another", () => {
    const a = drawTraits(RULES, 15, 9, rng("same"));
    expect(drawTraits(RULES, 15, 9, rng("same"))).toEqual(a);
    expect(drawTraits(RULES, 15, 9, rng("other")).offend).not.toBe(a.offend);
  });

  it("gives trolls and Samaritans their ends of the scale", () => {
    expect(drawTraits(RULES, 15, 0, rng("x"))).toEqual({ type: "troll", offend: 1, object: 1 });
    expect(drawTraits(RULES, 15, 2, rng("x"))).toEqual({
      type: "samaritan",
      offend: 0,
      object: 0,
    });
  });
});
