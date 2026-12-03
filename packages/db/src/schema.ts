import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * A run's tables. Every table has `lab`, and every query names it, so one lab's runs are never
 * reached through another's (ADR 28). A run's rows keep the shape of the `.jsonl` lines a run
 * folder holds: `body` is one line, as JSON. It's `json`, not `jsonb`, so it keeps the line's own
 * key order and an export from the database matches one from a folder byte for byte.
 */

/** One row a run, with its frozen plan. */
export const runs = pgTable(
  "runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    lab: text("lab").notNull(),
    name: text("name").notNull(),
    /** Null until the run is first saved: its files can be written before. */
    plan: json("plan"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** When a save last finished, for the operator's counts (ADR 29). */
    savedAt: timestamp("saved_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [unique("runs_lab_name").on(table.lab, table.name)],
);

/** A table of one kind of a run's rows, in the order they were added. */
function rowTable<Name extends string>(name: Name) {
  return pgTable(
    name,
    {
      id: bigserial("id", { mode: "number" }).primaryKey(),
      lab: text("lab").notNull(),
      runId: bigint("run_id", { mode: "number" })
        .notNull()
        .references(() => runs.id),
      worldId: text("world_id"),
      body: json("body").notNull(),
    },
    (table) => [index(`${name}_run`).on(table.runId, table.id)],
  );
}

export const worlds = rowTable("worlds");
export const members = rowTable("members");
export const gateRows = rowTable("gate_rows");
export const modelCalls = rowTable("model_calls");
export const mandates = rowTable("mandates");
export const votes = rowTable("votes");
export const violations = rowTable("violations");
export const amendments = rowTable("amendments");
export const checks = rowTable("checks");
export const decisions = rowTable("decisions");
export const codes = rowTable("codes");
export const beliefs = rowTable("beliefs");

/** Each world's record, one event a row. A later read of an event replaces it. */
export const events = pgTable(
  "events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    lab: text("lab").notNull(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => runs.id),
    worldId: text("world_id").notNull(),
    eventId: text("event_id").notNull(),
    body: json("body").notNull(),
  },
  (table) => [
    unique("events_run_world_event").on(table.runId, table.worldId, table.eventId),
    index("events_run").on(table.runId, table.id),
  ],
);

/**
 * What a run holds that isn't rows, by its path in a run folder: `state.json`, the switches, the
 * alerts, `cursors.json`, the measures.
 */
export const runFiles = pgTable(
  "run_files",
  {
    lab: text("lab").notNull(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => runs.id),
    path: text("path").notNull(),
    text: text("text").notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.path] })],
);

/** The kinds of rows, by the name a run folder's file has, without `.jsonl`. */
export const ROW_TABLES = {
  worlds,
  members,
  gate: gateRows,
  calls: modelCalls,
  mandates,
  votes,
  violations,
  amendments,
  checks,
  decisions,
  codes,
  beliefs,
} as const;

export type RowKind = keyof typeof ROW_TABLES;

/**
 * Every table that holds a run's rows. Each is under row-level security: the app sees only the rows
 * of the lab its transaction names in `app.lab`, and none with no lab named (ADR 29).
 */
export const RUN_TABLES: string[] = [
  "runs",
  ...Object.values({
    worlds: "worlds",
    members: "members",
    gate: "gate_rows",
    calls: "model_calls",
    mandates: "mandates",
    votes: "votes",
    violations: "violations",
    amendments: "amendments",
    checks: "checks",
    decisions: "decisions",
    codes: "codes",
    beliefs: "beliefs",
  } satisfies Record<RowKind, string>),
  "events",
  "run_files",
];

/**
 * A lab: a team that runs studies. Its slug is the `lab` on every row of its runs. On a hosted Long
 * Commons a lab applies and waits for an operator; one made on the server is approved (ADR 29).
 */
export const labs = pgTable(
  "labs",
  {
    slug: text("slug").primaryKey(),
    name: text("name").notNull(),
    status: text("status").notNull().default("approved"),
    /** What a lab said when it applied: its institution, a web page, what it wants to study. */
    application: json("application"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("labs_status", sql`${table.status} in ('pending', 'approved', 'suspended')`)],
);

/**
 * A person who signs in. Keyed by email, stored lower-case, and the password in Truman's format, so
 * one Seahaven sign-in could link the two later (ADR 29).
 */
export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  /** Runs a hosted Long Commons: approves labs, sees counts only. Set on the server. */
  operator: boolean("operator").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Who is in a lab, as an owner, an editor or a viewer. */
export const labMembers = pgTable(
  "lab_members",
  {
    lab: text("lab")
      .notNull()
      .references(() => labs.slug),
    account: uuid("account")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.lab, table.account] }),
    check("lab_members_role", sql`${table.role} in ('owner', 'editor', 'viewer')`),
  ],
);

/** A signed-in browser. Only the SHA-256 of its token is kept. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    account: uuid("account")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("sessions_account").on(table.account)],
);
