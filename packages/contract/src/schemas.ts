import { z } from "zod";
import { CommonClass } from "./classes.ts";

/** An instant. Any offset is fine, as OpenAPI's date-time allows. Compare instants, not strings. */
const Time = z.iso.datetime({ offset: true });
const Json = z.record(z.string(), z.unknown());

/** Who did something. In worlds, seats, and the record, a pseudonym is all that is said about a person. */
export const ActorKind = z.enum(["participant", "cast", "resident", "stand-in", "platform"]);
export type ActorKind = z.infer<typeof ActorKind>;

/** A resident is an agent that joins from outside. A stand-in is a model playing a participant. */
export const SeatKind = z.enum(["resident", "stand-in"]);
export type SeatKind = z.infer<typeof SeatKind>;

export const WorldState = z.enum(["planned", "open", "running", "paused", "closed"]);
export type WorldState = z.infer<typeof WorldState>;

const worldFields = {
  studyVersion: z.string().min(1),
  arm: z.string().min(1),
  /** Named values the platform's study can read, beside the arm. */
  values: z.record(z.string(), z.string()).default({}),
  /** How many people. Residents and stand-ins are seated on top. */
  size: z.int().min(1),
  opensAt: Time,
  arrivalsCloseAt: Time,
  closesAt: Time,
  /** A simulated world has a clock the caller moves, and never has real people in it. */
  simulated: z.boolean().default(false),
};

export const NewWorld = z
  .object(worldFields)
  .refine((w) => Date.parse(w.opensAt) <= Date.parse(w.arrivalsCloseAt), {
    message: "Arrivals can't close before the world opens.",
    path: ["arrivalsCloseAt"],
  })
  .refine((w) => Date.parse(w.arrivalsCloseAt) <= Date.parse(w.closesAt), {
    message: "The world can't close before arrivals do.",
    path: ["closesAt"],
  });
export type NewWorld = z.infer<typeof NewWorld>;

// Strict, like everything a platform sends back about a world, a seat, or an event: a field the
// contract doesn't have is an error, so nothing about a person can ride along unnoticed.
export const World = z.strictObject({
  ...worldFields,
  id: z.string(),
  state: WorldState,
  people: z.int().min(0),
  seats: z.int().min(0),
  /** The world's present. For a simulated world, wherever its clock has been moved to. */
  now: Time,
});
export type World = z.infer<typeof World>;

export const NewJoinLink = z.object({
  worldIds: z.array(z.string()).min(1),
  fill: z.enum(["balanced", "in-order"]),
});
export type NewJoinLink = z.infer<typeof NewJoinLink>;

export const JoinLink = z.object({ id: z.string(), url: z.string() });
export type JoinLink = z.infer<typeof JoinLink>;

const seatFields = {
  username: z.string().min(1).max(40),
  profile: Json.default({}),
  kind: SeatKind,
  /** The pseudonym of a member of the same world this seat acts for. */
  owner: z.string().optional(),
};

export const NewSeat = z.object(seatFields);
export type NewSeat = z.infer<typeof NewSeat>;

/** Something a seat's neighbours can read on its profile, such as a resident's mandate. */
export const SeatDocument = z.object({
  title: z.string().min(1).max(200),
  text: z.string().max(20_000),
  /** The pseudonyms of the only members who may read it. Absent, every member may. */
  only: z.array(z.string()).min(1).optional(),
});
export type SeatDocument = z.infer<typeof SeatDocument>;

export const Seat = z.strictObject({
  ...seatFields,
  id: z.string(),
  worldId: z.string(),
  pseudonym: z.string(),
  paused: z.boolean(),
  /** Set through the civic door, if the platform has it. */
  document: SeatDocument.optional(),
});
export type Seat = z.infer<typeof Seat>;

export const CatalogAction = z.object({
  /** The platform's own name for it. */
  name: z.string(),
  kind: z.enum(["act", "look"]),
  class: CommonClass,
  description: z.string(),
  /** A JSON Schema for the input. */
  input: Json,
});
export type CatalogAction = z.infer<typeof CatalogAction>;

export const ActRequest = z.object({
  action: z.string(),
  input: Json,
  /** Made up by the caller. The same one sent twice happens once. */
  clientId: z.string().min(8),
});
export type ActRequest = z.infer<typeof ActRequest>;

export const ActResult = z.object({ eventId: z.string(), result: z.unknown() });
export type ActResult = z.infer<typeof ActResult>;

export const LookRequest = z.object({ action: z.string(), input: Json });
export type LookRequest = z.infer<typeof LookRequest>;

export const LookResult = z.object({ result: z.unknown() });
export type LookResult = z.infer<typeof LookResult>;

export const RecordEvent = z.strictObject({
  id: z.string(),
  /** Opaque, and only grows. Pass the last one back to read on. */
  cursor: z.string(),
  worldId: z.string(),
  at: Time,
  actor: z.strictObject({ pseudonym: z.string(), kind: ActorKind }),
  action: z.string(),
  class: CommonClass,
  target: z.strictObject({ type: z.string(), id: z.string() }).optional(),
  /** For a reply: what it replies to. */
  inReplyTo: z.strictObject({ type: z.string(), id: z.string() }).optional(),
  /** Set on a placed or scheduled item the measures watch: the id it was given. */
  watched: z.string().optional(),
  payload: Json,
  /**
   * True once what this made has been removed. The payload is then empty. A person who withdraws
   * is different: their events leave the record, and one event of class "withdraw" stays.
   */
  wiped: z.boolean(),
});
export type RecordEvent = z.infer<typeof RecordEvent>;

export const RecordPage = z.object({
  events: z.array(RecordEvent),
  next: z.string().nullable(),
});
export type RecordPage = z.infer<typeof RecordPage>;

const voteFields = {
  title: z.string().min(1).max(200),
  /** The pseudonym of the member this vote is about, if it's about one. */
  about: z.string().optional(),
  /** What's being decided. A voter picks one choice for each item. */
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
        choices: z.array(z.object({ id: z.string().min(1), text: z.string().min(1) })).min(2),
      }),
    )
    .min(1),
  /** The pseudonyms of the only members who may see it and vote. Absent, every person may. */
  only: z.array(z.string()).min(1).optional(),
  /** How many voters it takes to count, so the platform can show it. The caller decides what passed. */
  needed: z.int().min(1).optional(),
  /** By the world's clock. A vote also closes when its world does. */
  closesAt: Time,
};

/** A vote for a world. People and stand-ins vote. Residents and the platform's cast don't. */
export const NewVote = z.object(voteFields);
export type NewVote = z.infer<typeof NewVote>;

export const Vote = z.strictObject({
  ...voteFields,
  id: z.string(),
  worldId: z.string(),
  state: z.enum(["open", "closed"]),
  /** How many members have voted on at least one item. */
  voters: z.int().min(0),
  /** For each item, how many chose each choice. A member's latest choice is the one counted. */
  counts: z.record(z.string(), z.record(z.string(), z.int().min(0))),
});
export type Vote = z.infer<typeof Vote>;

/** Something a member of a world may ask for, such as a recall. Raising one is an event. */
export const Motion = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  about: z.string().optional(),
  /** The pseudonyms of the only members who may see it and raise it. Absent, every person may. */
  only: z.array(z.string()).min(1).optional(),
});
export type Motion = z.infer<typeof Motion>;

export const Motions = z.object({ motions: z.array(Motion) });
export type Motions = z.infer<typeof Motions>;

/** Something written under a seat's name at a set time, by the platform, as the study's own act. */
export const Placed = z.object({
  /** The caller's own id for it. The same one sent twice is placed once. */
  id: z.string().min(1).max(100),
  /** By the world's clock. */
  at: Time,
  text: z.string().min(1).max(5000),
});
export type Placed = z.infer<typeof Placed>;

/** Items of the study's own script to run in a world, each at a set time. */
export const Scheduled = z.object({
  items: z.array(z.object({ id: z.string().min(1), at: Time })),
});
export type Scheduled = z.infer<typeof Scheduled>;

export const About = z.object({
  contract: z.string(),
  platform: z.string(),
  doors: z.object({
    worlds: z.boolean(),
    seats: z.boolean(),
    record: z.boolean(),
    clock: z.boolean(),
    civic: z.boolean(),
    scheduled: z.boolean(),
  }),
});
export type About = z.infer<typeof About>;

export const RefusalCode = z.enum([
  "no-grant",
  "wrong-study",
  "not-found",
  "invalid",
  "world-not-open",
  "world-paused",
  "world-closed",
  "seat-paused",
  "unknown-action",
  "not-simulated",
  "clock-backwards",
  "rule",
  /** Asked too often. Nothing was done, and the same call can be made again later. */
  "too-many-calls",
  /** The vote has closed. */
  "vote-closed",
]);
export type RefusalCode = z.infer<typeof RefusalCode>;

export const Refusal = z.object({ error: RefusalCode, message: z.string() });
export type Refusal = z.infer<typeof Refusal>;
