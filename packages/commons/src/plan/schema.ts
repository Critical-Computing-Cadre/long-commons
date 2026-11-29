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
});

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
    /** Read and kept, but not used until human worlds exist. */
    batches: z.int().min(1).default(1),
    fill: z.enum(["balanced", "in-order"]).default("balanced"),
    /** Paths beside the plan file. */
    residents: z.strictObject({ from: z.string().min(1), mandate: z.string().min(1) }),
    standIns: z.strictObject({ from: z.string().min(1) }),
    measures: z.array(z.enum(["participation"])).min(1),
  })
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
});
export type MandateFile = z.infer<typeof MandateFile>;
