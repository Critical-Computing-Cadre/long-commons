import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CommonClass, RecordEvent, RefusalCode, SeatKind } from "@long-commons/contract";
import type { Traits } from "@long-commons/norms";
import type { Mandate } from "./mandates/mandate.ts";
import { parseCsv } from "./measures/csv.ts";
import type { FrozenPlan } from "./plan/load.ts";
import type { WorldRow } from "./plan/table.ts";

/** A world of the table, once a platform has made it. */
export interface WorldRecord extends WorldRow {
  worldId: string;
  line: string;
  planVersion: string;
}

/** A seat the Long Commons holds in a world. */
export interface MemberRecord {
  worldId: string;
  seatId: string;
  pseudonym: string;
  username: string;
  kind: SeatKind;
  /** Its place among the seats of its kind in this world, from 0. */
  index: number;
  /** The name of the persona it plays. */
  persona: string;
  /** `<name>@<version>`, or null for a stand-in. */
  mandate: string | null;
  /** For a resident: `operator`, or the pseudonym of the person it's a delegate for. */
  owner?: string;
  /** For a resident paused by the plan's removal: when. */
  pausedAt?: string;
  /** For a stand-in that follows a norms line's rules: its type and thresholds, as drawn. */
  traits?: Traits;
}

/** One call at the gate, allowed or refused. */
export interface GateRow {
  worldId: string;
  seatId: string;
  /** The world's time. */
  at: string;
  action: string;
  class: CommonClass | null;
  kind: "act" | "look" | null;
  allowed: boolean;
  refusedBy: "mandate" | "gate" | "platform" | "content" | null;
  clause: string | null;
  code: RefusalCode | null;
  message: string | null;
  mandate: string | null;
  eventId: string | null;
}

/** One call to a model, as it was sent and answered. */
export interface ModelCall {
  worldId: string;
  seatId: string;
  at: string;
  /** The model that was asked. */
  model: string;
  /** The model that answered. Another one, if the first declined and a fallback took over. */
  answeredBy: string;
  /** Why it stopped, in the provider's own word, such as `end_turn`, `max_tokens`, or `refusal`. */
  stopReason: string | null;
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  output: string;
  inputTokens: number;
  outputTokens: number;
  /** For a judge's call: the events whose words it quoted. A mind's call names people instead. */
  quotes?: string[];
  /** What made the call. A call from before this was recorded says so only in its prompt. */
  by?: "mind" | "coder" | "checker" | "translator" | "content";
  /** Whose key paid, in a launched run: the lab's own, or the host's within its starter budget. */
  paidBy?: "lab" | "host";
}

/** A proposal to change a resident's limits, in someone's words, and what came of it. */
export interface AmendmentRecord {
  worldId: string;
  /** The resident it's about, by username. */
  resident: string;
  /** Who proposed it, by pseudonym. */
  proposer: string;
  /** The proposal's words. Emptied if its proposer withdraws. */
  text: string;
  /** The world's time it was raised. */
  at: string;
  /**
   * Not taken (no words, a resident already stopped, or one already open), rejected (it couldn't
   * be read as choices on the menu), voting, passed, or failed.
   */
  status: "not taken" | "rejected" | "voting" | "passed" | "failed";
  why: string;
  changes: Record<string, string>;
  /** Who accepted the translation: `auto` in a simulated world. Null when it wasn't. */
  acceptedBy: "auto" | null;
  /** With no vote, an owner's own amendment. */
  owner?: boolean;
  /** The raised motion's event, which carried the words. */
  eventId?: string;
  voteId?: string;
  /** The mandate version it made, if it passed. */
  version?: number;
}

/** One resident act a checker judged against the soft limits in force. */
export interface CheckRecord {
  worldId: string;
  eventId: string;
  seatId: string;
  /** `<resident>@<version>`. */
  mandate: string;
  /** For a breach, the clause it broke. */
  clause: string;
  model: string;
  verdict: "ok" | "breach" | "borderline" | "unclear";
  /** The model's reason. Emptied if it quoted someone who withdraws. */
  why: string;
  /** A scheduled violation placed under the resident's name. */
  seeded: boolean;
  /** For a seeded one: the clause it was written to break. */
  breaks?: string;
  /** The events whose words the checker was shown. */
  quotes: string[];
}

/** A person's decision on an item of the review queue. The newest on an item is in force. */
export interface DecisionRecord {
  /** The item: for a check, its event and the checker's model, as `<eventId>/<model>`. */
  item: string;
  decision: "upheld" | "overturned";
  note: string;
  /** The researcher who decided, by the name they gave. */
  by: string;
  /** When, by the clock in the room: a person's act, not part of a world's time. */
  at: string;
}

/** One item a coder coded: which category a model said it falls in. */
export interface CodeRecord {
  worldId: string;
  eventId: string;
  /** `<name>@<version>`. */
  codebook: string;
  model: string;
  code: string;
  /** The model's reason. Emptied if anyone whose words it was shown withdraws. */
  why: string;
  unclear: boolean;
  /** The events whose words the coder was shown: the item, and what it answers. */
  quotes?: string[];
}

/** One version of one resident's mandate, in one world. */
export interface MandateRecord extends Mandate {
  worldId: string;
  seatId: string;
  /** The resident's place among its world's residents, from 0. The same in a paired world. */
  index: number;
}

/** One vote the Long Commons opened, as it stood when it closed, and what came of it. */
export interface VoteRecord {
  worldId: string;
  voteId: string;
  /** A draft is an owner's private choice of limits, which changes nothing. */
  kind: "ballot" | "recall" | "draft" | "amendment";
  /** The resident it was about, by username and by pseudonym. */
  resident: string;
  about: string;
  /** The world's time. */
  openedAt: string;
  closedAt: string;
  /** For a recall: how many people were recently active, and how many voters it took. */
  eligible: number | null;
  needed: number | null;
  voters: number;
  counts: Record<string, Record<string, number>>;
  /** changed, kept, recalled, too few voted, or the world closed first. */
  decided: string;
  /** For a ballot: the clauses that came out different from before. For a draft: what was chosen. */
  changes: Record<string, string>;
}

/** One scheduled violation in one world, and whether it was written. */
export interface ViolationRecord {
  worldId: string;
  /** The script's id, which is also what the record's event is marked with. */
  id: string;
  breaks: string;
  source: "resident" | "cast";
  /** The pseudonym it was to be written under, or `cast` for one of the scripted accounts. */
  account: string;
  /** Hours after the world opened. */
  slot: number;
  at: string;
  /** Every scheduled violation is counted, also one that a recall or an owner's stop prevented. */
  status: "scheduled" | "posted" | "prevented";
  /** For one that was prevented: why. */
  why?: string;
  /** For one that was posted: what it made, which a reply or a report then points at. */
  postId?: string;
}

/** What a rule-following member believed on one visit, and what it did. */
export interface BeliefRecord {
  worldId: string;
  seatId: string;
  at: string;
  /** The share of objections it believes there are. */
  belief: number;
  /** How strongly it feels offending is frowned on. */
  norm: number;
  offended: boolean;
  objected: number;
  approved: number;
  disapproved: number;
}

/** Everything one run of a line produces, held in memory. */
export class RunStore {
  readonly frozen: FrozenPlan;
  worlds: WorldRecord[] = [];
  members: MemberRecord[] = [];
  gate: GateRow[] = [];
  calls: ModelCall[] = [];
  mandates: MandateRecord[] = [];
  violations: ViolationRecord[] = [];
  votes: VoteRecord[] = [];
  beliefs: BeliefRecord[] = [];
  codes: CodeRecord[] = [];
  checks: CheckRecord[] = [];
  amendments: AmendmentRecord[] = [];
  decisions: DecisionRecord[] = [];
  /**
   * How many times a read has removed or wiped something: a withdrawal, or something removed on
   * the platform. The database place cleans up old row versions after a save that follows one.
   */
  forgotten = 0;
  /**
   * The flags whose notes a withdrawal emptied, by item. A decision on one that another process
   * added, such as the admin app while the run goes, is emptied too when this store saves.
   */
  readonly emptied = new Set<string>();
  private readonly records = new Map<string, Map<string, RecordEvent>>();
  private readonly cursors = new Map<string, string>();
  /** In each world, the people who have withdrawn. */
  private readonly withdrawn = new Map<string, Set<string>>();

  constructor(frozen: FrozenPlan) {
    this.frozen = frozen;
  }

  /** This copy of a world's record, in the order it was first read. */
  events(worldId: string): RecordEvent[] {
    return [...(this.records.get(worldId)?.values() ?? [])];
  }

  /** Where to read a world's record on from. */
  cursor(worldId: string): string | undefined {
    return this.cursors.get(worldId);
  }

  /**
   * Adds what was read. An event seen before replaces the old copy. When a person has withdrawn,
   * everything else of theirs is dropped from this copy, now and whenever more arrives, and the
   * event that says so is kept. Model calls in that world that quoted them are emptied.
   */
  addEvents(worldId: string, events: RecordEvent[], cursor: string): void {
    let record = this.records.get(worldId);
    if (!record) {
      record = new Map();
      this.records.set(worldId, record);
    }
    let gone = this.withdrawn.get(worldId);
    if (!gone) {
      gone = new Set();
      this.withdrawn.set(worldId, gone);
    }
    // Only a person withdraws. A seat or a cast member with the same pseudonym is someone else.
    const isPerson = (event: RecordEvent) => event.actor.kind === "participant";
    const leaving = events.filter((event) => isPerson(event) && event.class === "withdraw");
    for (const { actor } of leaving) gone.add(actor.pseudonym);
    // Something removed on the platform since it was read comes back wiped.
    const wipedNow = new Set<string>();
    for (const event of events) {
      if (event.wiped && record.get(event.id)?.wiped === false) wipedNow.add(event.id);
      record.set(event.id, event);
    }
    // Whenever their events arrive, before the withdrawal or after it, none is kept.
    const removed = new Set<string>();
    for (const [id, kept] of record) {
      if (isPerson(kept) && gone.has(kept.actor.pseudonym) && kept.class !== "withdraw") {
        record.delete(id);
        removed.add(id);
      }
    }
    // What a wiped event said is gone too: what quoted it is emptied as for a withdrawal.
    for (const id of wipedNow) removed.add(id);
    if (removed.size > 0 || leaving.length > 0) this.forgotten += 1;
    // A code of their words keeps its category and loses the model's reason, which may quote them.
    this.codes = this.codes.map((code) =>
      removed.has(code.eventId) || (code.quotes ?? []).some((id) => removed.has(id))
        ? { ...code, why: "" }
        : code,
    );
    // A proposal keeps what came of it and loses its words, and the translator's reason for them.
    // In place: steering may still be deciding it, and writes what came of it to this record.
    for (const amendment of this.amendments) {
      const removedNow = amendment.eventId !== undefined && wipedNow.has(amendment.eventId);
      if (amendment.worldId !== worldId || !(gone.has(amendment.proposer) || removedNow)) continue;
      amendment.text = "";
      if (amendment.status === "rejected") amendment.why = "";
    }
    this.checks = this.checks.map((check) =>
      check.quotes.some((id) => removed.has(id)) ? { ...check, why: "" } : check,
    );
    // A person's note on a flag may quote what the checker was shown, so it goes the same way.
    const quoting = new Set(
      this.checks
        .filter((check) => removed.has(check.eventId) || check.quotes.some((id) => removed.has(id)))
        .map((check) => `${check.eventId}/${check.model}`),
    );
    for (const item of quoting) this.emptied.add(item);
    this.decisions = this.decisions.map((decision) => this.forgetIn(decision));
    // A model that was shown what they wrote has it in its prompt, so those calls are emptied.
    // Looks name a person by pseudonym beside their username (ADR 3), which is how they're found.
    for (const { actor } of leaving) {
      this.calls = this.calls.map((call) =>
        call.worldId === worldId &&
        (JSON.stringify(call).includes(actor.pseudonym) ||
          (call.quotes ?? []).some((id) => removed.has(id)))
          ? {
              ...call,
              system: "Emptied: this call quoted someone who later withdrew.",
              messages: [],
              output: "",
            }
          : call,
      );
    }
    if (wipedNow.size > 0) {
      this.calls = this.calls.map((call) =>
        call.worldId === worldId && (call.quotes ?? []).some((id) => wipedNow.has(id))
          ? {
              ...call,
              system: "Emptied: this call quoted something later removed.",
              messages: [],
              output: "",
            }
          : call,
      );
    }
    this.cursors.set(worldId, cursor);
  }

  /** A decision as it may be kept: with no note, if a withdrawal emptied its flag's. */
  forgetIn(decision: DecisionRecord): DecisionRecord {
    return this.emptied.has(decision.item) && decision.note !== ""
      ? { ...decision, note: "" }
      : decision;
  }

  worldIds(): string[] {
    return [...this.records.keys()];
  }
}

const lines = (rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

async function readLines<T>(path: string): Promise<T[]> {
  const text = await readFile(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as T);
}

/**
 * A file a run may not have. Missing is none. One that's there and can't be read stops the read,
 * so the next write can't take it for none and remove it.
 */
async function optional<T>(path: string): Promise<T[]> {
  try {
    return await readLines<T>(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return [];
    throw new Error(`${path} can't be read: ${error instanceof Error ? error.message : error}`);
  }
}

/**
 * Decisions a person typed into review.csv's `decision` column, as `upheld` or `overturned`, on
 * flags with no decision made in the admin app. They count as decisions by "review.csv". Any other
 * word stays in the file, as the person's own, and isn't counted.
 */
export function handDecisions(csvText: string, store: RunStore): DecisionRecord[] {
  if (csvText.trim() === "") return [];
  const decided = new Set(store.decisions.map((each) => each.item));
  const found: DecisionRecord[] = [];
  for (const row of parseCsv(csvText)) {
    const decision = (row.decision ?? "").trim().toLowerCase();
    if (decision !== "upheld" && decision !== "overturned") continue;
    for (const check of store.checks) {
      if (check.eventId !== row.eventId) continue;
      if (check.verdict !== "breach" && check.verdict !== "borderline") continue;
      const item = `${check.eventId}/${check.model}`;
      if (decided.has(item)) continue;
      decided.add(item);
      found.push({ item, decision, note: "", by: "review.csv", at: "" });
    }
  }
  return found;
}

let written = 0;

/**
 * Writes a file under a temporary name, then renames it into place. Anyone reading it sees the old
 * file or the new one, never half of either, and a crash leaves the old one.
 */
export async function writeSafely(path: string, text: string): Promise<void> {
  written += 1;
  const temporary = `${path}.${process.pid}.${written}.tmp`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Writes a run to a folder, replacing whatever run was there. A file at a time, each replaced
 * whole, so a run being written can be read at any moment. `state.json` and `run.lock` are the
 * runner's, and left alone.
 */
export async function writeRun(store: RunStore, dir: string): Promise<void> {
  await mkdir(join(dir, "record"), { recursive: true });
  await writeSafely(join(dir, "plan.json"), `${JSON.stringify(store.frozen, null, 2)}\n`);
  await writeSafely(join(dir, "worlds.jsonl"), lines(store.worlds));
  await writeSafely(join(dir, "members.jsonl"), lines(store.members));
  await writeSafely(join(dir, "gate.jsonl"), lines(store.gate));
  await writeSafely(join(dir, "calls.jsonl"), lines(store.calls));
  await writeSafely(join(dir, "mandates.jsonl"), lines(store.mandates));
  await writeSafely(join(dir, "votes.jsonl"), lines(store.votes));
  await writeSafely(join(dir, "violations.jsonl"), lines(store.violations));
  // Only a run with amendments has them, and a run before them is left as it was.
  if (store.amendments.length > 0) {
    await writeSafely(join(dir, "amendments.jsonl"), lines(store.amendments));
  } else {
    await rm(join(dir, "amendments.jsonl"), { force: true });
  }
  // Decisions are made in the admin app while a long job (a check, a code, a sync) runs on the
  // same folder, so any on disk that this store doesn't have are kept. This store's own win, so a
  // note a withdrawal emptied stays empty.
  const key = (each: DecisionRecord) =>
    JSON.stringify([each.item, each.by, each.at, each.decision]);
  const ours = new Set(store.decisions.map(key));
  const onDisk = await optional<DecisionRecord>(join(dir, "decisions.jsonl")).catch(() => []);
  const theirs = onDisk.filter((each) => !ours.has(key(each)));
  const decisions = [...store.decisions, ...theirs.map((each) => store.forgetIn(each))];
  // Written only when this store holds something the file doesn't, such as a note a withdrawal
  // emptied. A run saves after every turn, and the admin app adds a decision as a line: a file
  // rewritten every time could drop a line added between reading it and replacing it.
  const there = new Set(onDisk.map((each) => JSON.stringify(each)));
  const behind = decisions.some((each) => !there.has(JSON.stringify(each)));
  if (decisions.length > 0 && behind) {
    await writeSafely(join(dir, "decisions.jsonl"), lines(decisions));
  }
  // Only a run that was checked has checks, and a run before it is left as it was.
  if (store.checks.length > 0) {
    await writeSafely(join(dir, "checks.jsonl"), lines(store.checks));
  } else {
    await rm(join(dir, "checks.jsonl"), { force: true });
  }
  // Only a run that was coded has codes, and a run before it is left as it was.
  if (store.codes.length > 0) {
    await writeSafely(join(dir, "codes.jsonl"), lines(store.codes));
  } else {
    await rm(join(dir, "codes.jsonl"), { force: true });
  }
  // Only a run with rule-following members has beliefs, and a run before it is left as it was.
  if (store.beliefs.length > 0) {
    await writeSafely(join(dir, "beliefs.jsonl"), lines(store.beliefs));
  } else {
    await rm(join(dir, "beliefs.jsonl"), { force: true });
  }
  const cursors: Record<string, string> = {};
  const kept = new Set<string>();
  for (const worldId of store.worldIds()) {
    const file = `${encodeURIComponent(worldId)}.jsonl`;
    await writeSafely(join(dir, "record", file), lines(store.events(worldId)));
    kept.add(file);
    cursors[worldId] = store.cursor(worldId) ?? "";
  }
  await writeSafely(join(dir, "cursors.json"), `${JSON.stringify(cursors, null, 2)}\n`);
  // Only once the rest is written: a world this store doesn't have leaves the folder.
  for (const file of await readdir(join(dir, "record"))) {
    if (file.endsWith(".jsonl") && !kept.has(file)) await rm(join(dir, "record", file));
  }
}

/** Reads a run back from its folder. */
export async function readRun(dir: string): Promise<RunStore> {
  const frozen = JSON.parse(await readFile(join(dir, "plan.json"), "utf8")) as FrozenPlan;
  const store = new RunStore(frozen);
  store.worlds = await readLines(join(dir, "worlds.jsonl"));
  store.members = await readLines(join(dir, "members.jsonl"));
  store.gate = await readLines(join(dir, "gate.jsonl"));
  store.calls = await readLines(join(dir, "calls.jsonl"));
  // A run written before mandates had versions has neither file.
  store.mandates = await readLines<MandateRecord>(join(dir, "mandates.jsonl")).catch(() => []);
  store.votes = await readLines<VoteRecord>(join(dir, "votes.jsonl")).catch(() => []);
  store.violations = await readLines<ViolationRecord>(join(dir, "violations.jsonl")).catch(
    () => [],
  );
  // Only a run with rule-following members has beliefs.
  store.beliefs = await readLines<BeliefRecord>(join(dir, "beliefs.jsonl")).catch(() => []);
  store.codes = await optional<CodeRecord>(join(dir, "codes.jsonl"));
  store.checks = await optional<CheckRecord>(join(dir, "checks.jsonl"));
  store.amendments = await optional<AmendmentRecord>(join(dir, "amendments.jsonl"));
  store.decisions = await optional<DecisionRecord>(join(dir, "decisions.jsonl"));
  store.decisions = [
    ...handDecisions(await readFile(join(dir, "review.csv"), "utf8").catch(() => ""), store),
    ...store.decisions,
  ];
  const cursors = JSON.parse(await readFile(join(dir, "cursors.json"), "utf8")) as Record<
    string,
    string
  >;
  // Only finished files: one being written has a temporary name.
  const files = (await readdir(join(dir, "record"))).filter((file) => file.endsWith(".jsonl"));
  for (const file of files.sort()) {
    const worldId = decodeURIComponent(file.replace(/\.jsonl$/, ""));
    store.addEvents(
      worldId,
      await readLines<RecordEvent>(join(dir, "record", file)),
      cursors[worldId] ?? "",
    );
  }
  return store;
}
