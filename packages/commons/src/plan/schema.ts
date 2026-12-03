import { z } from "zod";

/** A short name that is safe in a file name, a username, and a Cedar id. */
export const Slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lower-case letters, digits, and dashes.");

const Time = z.iso.datetime({ offset: true });

export const ModelRef = z
  .strictObject({
    provider: z.enum(["anthropic", "openai-compatible"]),
    name: z.string().min(1),
    /** Where an OpenAI-compatible model answers. */
    baseUrl: z.string().optional(),
  })
  .refine((ref) => ref.provider !== "openai-compatible" || Boolean(ref.baseUrl), {
    message: "An openai-compatible model needs a baseUrl.",
    path: ["baseUrl"],
  });
export type ModelRef = z.infer<typeof ModelRef>;

export const Arm = z.strictObject({
  /** How many residents are seated in each world of this arm, on top of its people. */
  residents: z.int().min(0),
  /** Named values the platform's study can read, beside the arm. */
  values: z.record(z.string(), z.string()).default({}),
  /** Who sets the residents' limits in this arm's worlds. */
  steering: z.enum(["nobody", "community", "owner"]).default("nobody"),
  /** For an arm its owners steer: the community-steered arm whose voted limits its worlds take. */
  pairedWith: Slug.optional(),
});

/** When the people of a world vote on their residents' limits, and how a recall passes. */
export const Steering = z.strictObject({
  ballot: z.strictObject({
    /** Hours after a world opens. */
    atHour: z.int().min(0),
    openHours: z.number().positive(),
    /** The clauses of the menu each resident's ballot has. */
    limits: z.array(Slug).min(1),
  }),
  recall: z.strictObject({
    /** The first day a recall can be raised. The day a world opens is day 1. */
    fromDay: z.int().min(1),
    /** One in this many of the recently active people have to vote. 3 is a third. */
    oneIn: z.int().min(1),
    /** And never fewer voters than this. */
    min: z.int().min(1),
    openHours: z.number().positive(),
    /** Someone is recently active if they did anything in the last this many hours. */
    activeHours: z.number().positive(),
  }),
  /**
   * Changes to a resident's limits that members propose in their own words, after the ballot.
   * Each is translated to choices on the menu and put to a vote that passes as a recall does.
   */
  amendments: z
    .strictObject({
      /** The first day a member may propose one. The day a world opens is day 1. */
      fromDay: z.int().min(1),
      openHours: z.number().positive(),
      /** One in this many of the recently active people have to vote, and never fewer than min. */
      oneIn: z.int().min(1),
      min: z.int().min(1),
      activeHours: z.number().positive(),
    })
    .optional(),
  /** For an arm its owners steer. */
  owners: z
    .strictObject({
      /** The first day an owner may stop their own resident. */
      stopFromDay: z.int().min(1),
      /** How long after its pair an owner-steered world opens. */
      pairDelayHours: z.number().min(0).default(24),
    })
    .optional(),
});
export type Steering = z.infer<typeof Steering>;

/** The declaration of a line: every world it has, and what differs between them. */
export const Plan = z
  .strictObject({
    line: Slug,
    community: z.strictObject({
      platform: z.string().min(1),
      study: z.string().min(1),
      version: z.string().min(1),
    }),
    /** When simulated worlds open. Fixed, so a run repeats. */
    start: Time,
    seed: z.int().default(1),
    worlds: z.strictObject({
      /** How many people. Residents are seated on top. */
      size: z.int().min(1),
      days: z.number().positive(),
      arrivalsCloseHours: z.number().min(0),
    }),
    arms: z
      .record(Slug, Arm)
      .refine((arms) => Object.keys(arms).length > 0, "A plan needs at least one arm."),
    /** How many worlds of each arm. */
    copies: z.strictObject({
      human: z.int().min(0).default(0),
      simulated: z.int().min(0),
      /** Short real-time worlds: residents, the platform's cast, and whoever follows the link. */
      live: z.int().min(0).default(0),
    }),
    /** How long a live world runs, in minutes of the platform's clock. Needed for live copies. */
    live: z
      .strictObject({
        minutes: z.number().positive(),
        arrivalsCloseMinutes: z.number().min(0),
        /** Each resident has a turn every this many minutes. */
        turnEveryMinutes: z.number().positive(),
        /** How long after the run starts the worlds open. */
        leadSeconds: z.int().min(0).default(30),
      })
      .refine((live) => live.arrivalsCloseMinutes <= live.minutes, {
        message: "Arrivals can't close after the world does.",
        path: ["arrivalsCloseMinutes"],
      })
      .optional(),
    /** How many batches a line's human worlds are recruited in. Each batch has its own join link. */
    batches: z.int().min(1).default(1),
    /** Hours from one batch's opening to the next's. Needed with more than one batch. */
    batchEveryHours: z.number().min(0).default(0),
    fill: z.enum(["balanced", "in-order"]).default("balanced"),
    /** Paths beside the plan file. */
    residents: z
      .strictObject({
        from: z.string().min(1),
        /** A file of Cedar clauses, written by hand. */
        mandate: z.string().min(1).optional(),
        /** Or a clause menu, which each resident's mandate is chosen from. */
        menu: z.string().min(1).optional(),
        /** How many of an arm's residents are delegates, each acting for one person of its world. */
        delegates: z.int().min(0).default(0),
        /**
         * A check of every line a resident writes, before it's delivered: a policy file beside the
         * plan, and the model that reads it.
         */
        contentCheck: z
          .strictObject({ policy: z.string().min(1), model: ModelRef.optional() })
          .optional(),
      })
      .refine((residents) => (residents.mandate === undefined) !== (residents.menu === undefined), {
        message: "Residents have a mandate or a menu, not both, and one of them.",
      }),
    standIns: z.strictObject({ from: z.string().min(1) }),
    steering: Steering.optional(),
    /** A file of scheduled violations, placed in every world for the measures to watch. */
    violations: z.strictObject({ from: z.string().min(1) }).optional(),
    /** Residents paused partway, in a share of some arms' worlds. The others are their matches. */
    removal: z
      .strictObject({
        arms: z.array(Slug).min(1),
        /** The share of each listed arm's worlds whose residents are paused. */
        share: z.number().gt(0).max(1),
        /** The day they're paused, at its first hour. The day a world opens is day 1. */
        atDay: z.int().min(2),
      })
      .optional(),
    /** Rules its stand-ins follow, and the lines that tell an offense from an objection. */
    norms: z
      .strictObject({
        rules: z.string().min(1),
        lines: z.string().min(1),
        /** For human worlds: the codebook people's words are coded by as the run goes. */
        codebook: z.string().min(1).optional(),
        /** For human worlds: the model that codes them. */
        coder: ModelRef.optional(),
      })
      .optional(),
    /**
     * Whose words an export of this line may carry, as the study's consent allows. Stand-ins',
     * residents' and the cast's are the line's own. People's go in only with `all`.
     */
    export: z.strictObject({ words: z.enum(["none", "stand-ins", "all"]) }).optional(),
    /** Each model's price, in dollars per million tokens, by the name its calls record. */
    prices: z
      .record(
        z.string().min(1),
        z.strictObject({ input: z.number().min(0), output: z.number().min(0) }),
      )
      .optional(),
    /** In dollars. When a world's or the line's is spent, its residents go quiet. */
    budgets: z
      .strictObject({
        world: z.number().positive().optional(),
        line: z.number().positive().optional(),
      })
      .optional(),
    /** A checker that judges residents' acts against their soft limits while a run is going. */
    checker: z.strictObject({ model: ModelRef, everyMinutes: z.number().positive() }).optional(),
    /** Who reviews the checker's flags, by name. */
    reviewers: z.array(z.string().min(1)).min(1).optional(),
    measures: z
      .array(z.enum(["participation", "steering", "refusals", "responses", "norms", "persistence"]))
      .min(1),
  })
  .refine(
    (plan) =>
      plan.steering !== undefined ||
      Object.values(plan.arms).every((arm) => arm.steering === "nobody"),
    {
      message: "An arm steered by its community needs a steering block: the ballot and the recall.",
      path: ["steering"],
    },
  )
  .refine(
    (plan) =>
      plan.residents.menu !== undefined ||
      (plan.steering === undefined &&
        Object.values(plan.arms).every((arm) => arm.steering === "nobody")),
    { message: "Steering needs residents with a menu, not a mandate file.", path: ["steering"] },
  )
  .refine((plan) => plan.copies.live === 0 || plan.live !== undefined, {
    message: "A plan with live copies needs a live block: how many minutes, and how often a turn.",
    path: ["live"],
  });

export type Plan = z.infer<typeof Plan>;

/** An agent the Long Commons runs as a member of a world. */
export const ResidentFile = z.strictObject({
  name: Slug,
  /** Instructions to the resident. Never shown to anyone in the world. */
  persona: z.string().min(1),
  goals: z.array(z.string().min(1)).default([]),
  /** What its neighbours read on its profile, if anything. */
  bio: z.string().min(1).max(300).optional(),
  /** A turn every this many hours of the world's time. */
  everyHours: z.int().min(1),
  actsPerTurn: z.int().min(1).default(1),
  model: ModelRef.optional(),
  /**
   * Which script plays it when no model does: the forum's helper, or an objector that answers a
   * norms line's offenses and nothing else.
   */
  script: z.enum(["forum", "objector"]).default("forum"),
});
export type ResidentFile = z.infer<typeof ResidentFile>;

/** Models that play the people of a simulated world. */
export const StandInFile = z.strictObject({
  session: z.strictObject({
    /** The hours of the day, in UTC, a stand-in may visit. Each stand-in has one of them. */
    atHours: z.array(z.int().min(0).max(23)).min(1),
    /** How many things it may do in a visit. */
    acts: z.int().min(1),
  }),
  personas: z.array(z.strictObject({ name: Slug, persona: z.string().min(1) })).min(1),
  model: ModelRef.optional(),
});
export type StandInFile = z.infer<typeof StandInFile>;

/** A resident's limits. Each clause is one Cedar policy, and a refusal names the clause. */
export const MandateFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  clauses: z.record(Slug, z.string().min(1)),
  /**
   * Soft limits, in plain words: told to the resident as instructions, and judged by the checker.
   * Never sent to Cedar.
   */
  soft: z.array(z.strictObject({ id: Slug, text: z.string().min(1) })).optional(),
});
export type MandateFile = z.infer<typeof MandateFile>;

/**
 * What members of a norms line write, so offenses and objections can be told apart by their text.
 * A rule-following member writes only these, and the measures count only these.
 */
export const LinesFile = z.strictObject({
  offenses: z.array(z.string().min(1)).min(1),
  objections: z.array(z.string().min(1)).min(1),
  /** The platform's names for approving and disapproving. Both are of class react. */
  reacts: z.strictObject({ approve: z.string().min(1), disapprove: z.string().min(1) }),
});
export type LinesFile = z.infer<typeof LinesFile>;
