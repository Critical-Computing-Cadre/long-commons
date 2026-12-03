import {
  bigint,
  bigserial,
  index,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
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
