import type { DecisionRecord, RunStore } from "../store.ts";

/**
 * Where a run is kept: a folder, or Postgres (ADR 28). Every command, the runner and the admin app
 * read and save a run through this, so both places hold the same run.
 */
export interface RunPlace {
  /** How a person names this run: a folder's path, or a database run's name. */
  readonly name: string;
  readonly kind: "folder" | "database";
  /** Whether people's typed decisions in review.csv count: a folder's do, a database run's don't. */
  readonly handEdits: boolean;
  /**
   * Refuses, saying why, if this run's lab may not run now: waiting for approval, or suspended
   * (ADR 29). A folder has no lab, and always may.
   */
  mayRun?(): Promise<void>;
  /** Whether a run is here. */
  exists(): Promise<boolean>;
  read(): Promise<RunStore>;
  /**
   * Saves what this store holds. Rows another process added since (decisions, checks, codes) are
   * never removed.
   */
  save(store: RunStore): Promise<void>;
  /**
   * A file of the run that isn't rows, by its path in a run folder: `state.json`,
   * `controls.json`, `controls.jsonl`, `alerts.json`, `review.csv`, `measures/norms.csv`. Null when
   * there's none.
   */
  readText(path: string): Promise<string | null>;
  /** Replaces a file whole. A reader sees the old text or the new. */
  writeText(path: string, text: string): Promise<void>;
  /** Adds to the end of a file, safely beside other writers. */
  appendText(path: string, text: string): Promise<void>;
  /** The paths of the run's files under a prefix, such as `measures/`, sorted. */
  listFiles(prefix: string): Promise<string[]>;
  /** The decisions made so far, including any another process added after this run was read. */
  readDecisions(): Promise<DecisionRecord[]>;
  appendDecision(record: DecisionRecord): Promise<void>;
  /**
   * Takes the run's lock, so two processes never give the same residents turns. Throws "Another
   * process (<who>) is running this run. Stop it first." Returns the function that lets it go.
   */
  lock(): Promise<() => Promise<void>>;
  /** Who holds the lock, in words, or null. */
  holder(): Promise<string | null>;
}
