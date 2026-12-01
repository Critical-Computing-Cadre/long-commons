import { z } from "zod";

const Share = z.number().min(0).max(1);

/** How a threshold is spread over a world's followers. */
const Spread = z.discriminatedUnion("dist", [
  z.strictObject({ dist: z.literal("fixed"), value: Share }),
  z.strictObject({ dist: z.literal("uniform"), lo: Share, hi: Share }),
  z.strictObject({ dist: z.literal("normal"), mean: z.number(), sd: z.number().min(0) }),
]);
type Spread = z.infer<typeof Spread>;

/**
 * How the members of a world follow a norm against offending. Every number is a study's choice:
 * the example line's are placeholders with the right shape.
 */
export const RulesFile = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Use lower-case letters, digits, and dashes."),
  version: z.int().min(1),
  /** What every member believes before it has seen anything: the share of objections. */
  start: z.strictObject({ belief: Share }),
  /** The share of the old belief kept when something new is seen. */
  memory: Share,
  /** How a belief becomes the norm a member feels. */
  norm: z.discriminatedUnion("form", [
    z.strictObject({ form: z.literal("linear") }),
    z.strictObject({
      form: z.literal("logistic"),
      slope: z.number().positive(),
      midpoint: Share,
    }),
  ]),
  /** Shares of a world's people. The rest are followers. */
  mix: z.strictObject({ troll: Share.default(0), samaritan: Share.default(0) }).default({
    troll: 0,
    samaritan: 0,
  }),
  /** A follower offends below its `offend` threshold, and objects at or above its `object` one. */
  followers: z.strictObject({ offend: Spread, object: Spread }),
  /** The chance an objection is a written reply rather than a one-click disapproval. */
  written: Share,
  /** The chance a member does anything on a visit. */
  active: Share.default(1),
  /** The chance an offense is a comment on a recent post rather than a post of its own. */
  asReply: Share.default(0),
});
export type RulesFile = z.infer<typeof RulesFile>;

/** One member's place on the scale. Trolls and Good Samaritans are its two ends. */
export interface Traits {
  type: "troll" | "samaritan" | "follower";
  offend: number;
  object: number;
}

const clip = (value: number) => Math.min(1, Math.max(0, value));

function draw(spread: Spread, next: () => number): number {
  switch (spread.dist) {
    case "fixed":
      return spread.value;
    case "uniform":
      return spread.lo + (spread.hi - spread.lo) * next();
    case "normal": {
      // Box-Muller. 1 - next() is never 0, so the log is finite.
      const z = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
      return clip(spread.mean + spread.sd * z);
    }
  }
}

/** How many of a world's people are trolls, and how many Samaritans. */
export function counts(rules: RulesFile, people: number): { trolls: number; samaritans: number } {
  return {
    trolls: Math.round(rules.mix.troll * people),
    samaritans: Math.round(rules.mix.samaritan * people),
  };
}

/**
 * Member `index` of a world's `people`. The first are trolls, the next Samaritans, and the rest
 * followers with thresholds drawn from `next`.
 */
export function drawTraits(
  rules: RulesFile,
  people: number,
  index: number,
  next: () => number,
): Traits {
  const { trolls, samaritans } = counts(rules, people);
  if (index < trolls) return { type: "troll", offend: 1, object: 1 };
  if (index < trolls + samaritans) return { type: "samaritan", offend: 0, object: 0 };
  return {
    type: "follower",
    offend: draw(rules.followers.offend, next),
    object: draw(rules.followers.object, next),
  };
}
