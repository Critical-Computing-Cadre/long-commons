/**
 * What the admin API answers, as types only, with nothing that needs Node. The browser app imports
 * these, so the two can't drift.
 */

/** One run, as the runs page lists it. */
export interface RunSummary {
  name: string;
  line: string;
  planVersion: string;
  worlds: number;
  modes: string[];
  checked: boolean;
  coded: boolean;
  /** The checker's flags no person has decided yet. */
  pendingReview: number;
  /** Set when the run's folder couldn't be read: the rest of the summary is missing. */
  unreadable?: boolean;
}

/** One day of one world: who did anything, what was written, what was refused. */
export interface WorldDay {
  day: number;
  people: number;
  standIns: number;
  residents: number;
  writes: number;
  refusals: number;
}

/** One world, as the line view shows it. */
export interface LineRow {
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  mode: string;
  days: WorldDay[];
  votes: { kind: string; decided: string }[];
  amendments: { status: string }[];
  /** Model tokens by what made the calls. Tokens, not money: prices change. */
  tokens: { by: string; input: number; output: number }[];
  residentsPaused: number;
  /** Its residents, by the names the Long Commons gave them. */
  residents: string[];
}

/** One version of a resident's mandate, and what it changed from the one before. */
export interface MandateVersion {
  version: number;
  cause: string;
  at: string;
  /** Clause, then the old choice and the new one. */
  changed: Record<string, [string, string]>;
  choices: Record<string, string>;
}

/** A person's decision on an item of the review queue. The newest on an item is in force. */
export interface Decision {
  item: string;
  decision: "upheld" | "overturned";
  note: string;
  by: string;
  at: string;
}

/** One of the checker's flags, for a person to decide. */
export interface ReviewItem {
  /** `<eventId>/<model>`. */
  id: string;
  kind: "check";
  worldKey: string;
  resident: string;
  mandate: string;
  verdict: "breach" | "borderline";
  clause: string;
  /** The checker's reason, as the export would let it out. */
  why: string;
  /** What the resident wrote, as the export would let it out. */
  words: string;
  wordsStatus: string;
  /** Every decision on it, oldest first. The last is in force. */
  decisions: Decision[];
}

/** The review queue. A note says why it's empty, when it is. */
export interface ReviewQueue {
  items: ReviewItem[];
  note?: string;
}

/** A plan's table, or what's wrong with it. */
export interface PlanAnswer {
  version: string | null;
  rows: {
    key: string;
    arm: string;
    mode: string;
    standIns: number;
    residents: number;
    values: Record<string, string>;
    /** A human world's batch, from 1. */
    batch?: number;
    opensAt: string;
    closesAt: string;
  }[];
  problems: string[];
  warnings: string[];
}

/** What a launched run's job says: its state, and what it needs from a person. */
export interface LaunchView {
  job: string;
  state: "waiting" | "running" | "stopped" | "done" | "failed";
  /** What `resume` asked: which world or seat it can't account for. */
  question: string | null;
  /** Why it's stopped, when it isn't a question. */
  reason: string | null;
  /** Something the lab should know, such as a model nothing pays for. */
  note: string | null;
}

/** A live or launched run as it goes: what the runner last saw, its switches, spend and notices. */
export interface LiveView {
  /** Running, finished, waiting for you, or quiet, with what `status` says of it. */
  health: { state: string; text: string };
  finished: boolean;
  batches: {
    batch: number;
    opensAt: string;
    closesAt: string;
    status: string;
    joinLink: string | null;
  }[];
  worlds: {
    key: string;
    /** As the runner last saw it, with the world's own clock then. */
    state: string | null;
    seenAt: string | null;
    /** In dollars. */
    spent: number;
    budget: number | null;
    /** Paused by hand: the line, or this world. */
    paused: boolean;
    /** When the plan's removal quiets its residents, if it does. */
    removedFrom: string | null;
  }[];
  /** Each resident by world and username, and why it's quiet, or null if it's taking turns. */
  residents: { world: string; username: string; quiet: string | null }[];
  /** Newest first. */
  notices: { kind: string; text: string }[];
  /** Whether every model the run calls has a price, so a budget can be set. */
  prices: boolean;
  /** The switches as set by hand: each button follows its own. */
  switches: { line: boolean; worlds: string[]; residents: string[] };
  /** The launch job behind the run, in a lab. Null for run folders and runs the app didn't launch. */
  launch: LaunchView | null;
}

/** A change to a run's switches, from the page. */
export interface ControlRequest {
  what: "pause" | "unpause" | "budget";
  level: "line" | "world" | "resident";
  /** A world key, `<world key>/<username>`, or "" for the line. */
  target: string;
  dollars?: number;
  why: string;
  by: string;
}

/** What the app is, and who's using it: the first thing the app asks. */
export type Me =
  | { mode: "folders" }
  | { mode: "signed-out"; hosted: boolean; labsExist: boolean }
  | {
      mode: "signed-in";
      name: string;
      email: string;
      operator: boolean;
      labs: {
        slug: string;
        name: string;
        role: "owner" | "editor" | "viewer";
        status: "pending" | "approved" | "suspended";
      }[];
    };

/** A member of a lab, as its owners see them. */
export interface Member {
  accountId: string;
  email: string;
  name: string;
  role: "owner" | "editor" | "viewer";
}

/**
 * One of a lab's keys, grants or its webhook, as the page shows it: set, and to owners only, the
 * last four characters of it, who set it, and when. Never its value.
 */
export interface LabSecret {
  /** `anthropic`, `openai`, `webhook`, or `truman:<study>`. */
  kind: string;
  last4?: string;
  url?: string | null;
  setBy?: string;
  setAt?: string;
}

/** A lab's own view of the host's money: its starter budget and what's used of it. */
export interface LabHosting {
  starterBudgetUsd: number | null;
  usedUsd: number;
}

export interface LabSecrets {
  /** False when the server has no COMMONS_SECRET_KEY, so it can't keep a key. */
  canKeep: boolean;
  secrets: LabSecret[];
}

/** A lab on the operator's page: what it said when it applied, its owners, and counts only. */
export interface OperatorLab {
  slug: string;
  name: string;
  status: "pending" | "approved" | "suspended";
  application: { institution?: string; web?: string; study?: string } | null;
  owners: { name: string; email: string }[];
  /** Dollars the host will pay for this lab's runs; null is no limit. */
  starterBudgetUsd: number | null;
  /** Most jobs this lab may have waiting; null is no limit. */
  jobCap: number | null;
  /** Dollars the host has paid so far. */
  hostUsedUsd: number;
  /** Launched runs waiting or running, and stopped. */
  runsGoing: number;
  runsStopped: number;
  counts: {
    runs: number;
    worlds: number;
    modelCalls: number;
    lastSaved: string | null;
    uploads: number;
    jobsWaiting: number;
    jobsRunning: number;
    /** Jobs that failed in the last day. */
    jobsFailedToday: number;
  };
}

/** What loading one plan or sweep in an upload found (ADR 30). */
export interface Checked {
  path: string;
  kind: "plan" | "sweep";
  /** The plan's line: a sweep's plan's. */
  line: string | null;
  version: string | null;
  problems: string[];
  warnings: string[];
  /** The simulated worlds a job would run: every point's, for a sweep. */
  worlds: number;
  platform: string | null;
  /** The plan's table: for a sweep, its plan's. */
  rows: PlanAnswer["rows"];
}

/** A plan folder a lab uploaded. */
export interface UploadSummary {
  id: string;
  name: string;
  by: string;
  createdAt: string;
  checked: Checked[];
}

/** One file of a plan folder, as the app sends it. */
export interface UploadFile {
  path: string;
  text: string;
}

/** A simulation or a sweep a lab asked for, run by a worker. */
export interface Job {
  id: string;
  lab: string;
  upload: string;
  kind: "simulate" | "sweep" | "launch";
  path: string;
  run: string | null;
  by: string;
  askedAt: string;
  state: "waiting" | "running" | "stopped" | "done" | "failed";
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
  reason: string | null;
  /** The last lines its command printed: only on one job's own answer. */
  log?: string;
}

/** What the app sends to ask for a job. */
export interface JobAsk {
  upload: string;
  kind: "simulate" | "sweep" | "launch";
  path: string;
  run?: string;
}

/** One of a run's measures, as its CSV. */
export interface Measure {
  name: string;
  csv: string;
}

/** One file of a run as `export --folder` writes it. */
export interface ExportFile {
  path: string;
  text: string;
}

/** Why Simulate won't run a plan for another platform: the API and the app say it alike. */
export const platformRefusal = (platform: string) =>
  `Simulate runs on the fake platform. This plan is for ${platform}: Launch runs its human worlds.`;

/** What an owner reads before Launch makes a job: all that would be started, and what would stop it. */
export interface Signoff {
  /** The human worlds of the plan's table. */
  rows: Checked["rows"];
  batches: { batch: number; opensAt: string }[];
  warnings: string[];
  /** Each model the run calls, and whose key pays for it (null when none would). */
  models: {
    role: "residents" | "content" | "checker" | "coder";
    name: string;
    paidBy: "lab" | "host" | null;
  }[];
  /** The Truman grant it will use: never its value. */
  grant: { study: string; url: string; last4: string } | null;
  /** Everything that would refuse the launch, in order. Empty when it can go. */
  refusals: string[];
}

export type { LabToken, TokenRole } from "../accounts/tokens.ts";
