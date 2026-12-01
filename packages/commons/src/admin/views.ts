import type { RecordEvent } from "@long-commons/contract";
import type { ModelCall, RunStore, WorldRecord } from "../store.ts";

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

const DAY = 86_400_000;
const DOING = new Set(["write", "reply", "react", "report", "vote", "message", "answer"]);
const modeOf = (world: WorldRecord) => world.mode ?? (world.simulated ? "simulated" : "human");

/** What made a model call: recorded on new calls, and read from the prompt on older ones. */
export function callBy(call: ModelCall): NonNullable<ModelCall["by"]> {
  if (call.by) return call.by;
  if (call.seatId !== "") return "mind";
  if (call.system.startsWith("A member of an online community proposes")) return "translator";
  if (call.system.includes("- breaks:")) return "checker";
  if (call.system.includes("It breaks none of these rules")) return "content";
  return "coder";
}

/**
 * The checker's flags with no decision in force. Until decisions exist, every flag is pending.
 * The review queue counts the same way.
 */
export function pendingFlags(store: RunStore): number {
  const decided = new Set((store.decisions ?? []).map((decision) => decision.item));
  return store.checks.filter(
    (check) =>
      (check.verdict === "breach" || check.verdict === "borderline") &&
      !decided.has(`${check.eventId}/${check.model}`),
  ).length;
}

export function runSummary(name: string, store: RunStore): RunSummary {
  return {
    name,
    line: store.frozen.plan.line,
    planVersion: store.frozen.version,
    worlds: store.worlds.length,
    modes: [...new Set(store.worlds.map(modeOf))],
    checked: store.checks.length > 0,
    coded: store.codes.length > 0,
    pendingReview: pendingFlags(store),
  };
}

/** Every world side by side: its days, its votes and proposals, and what its models used. */
export function lineView(store: RunStore): LineRow[] {
  return store.worlds.map((world) => {
    const opens = Date.parse(world.opensAt);
    const days = Math.max(1, Math.ceil((Date.parse(world.closesAt) - opens) / DAY));
    const dayOf = (at: string) => Math.floor((Date.parse(at) - opens) / DAY);
    const events = store.events(world.worldId);
    const gate = store.gate.filter((row) => row.worldId === world.worldId);
    const who = (today: RecordEvent[], kind: string) =>
      new Set(
        today
          .filter((event) => event.actor.kind === kind && DOING.has(event.class))
          .map((event) => event.actor.pseudonym),
      ).size;
    const tokens = new Map<string, { input: number; output: number }>();
    for (const call of store.calls.filter((each) => each.worldId === world.worldId)) {
      const by = callBy(call);
      const sum = tokens.get(by) ?? { input: 0, output: 0 };
      sum.input += call.inputTokens;
      sum.output += call.outputTokens;
      tokens.set(by, sum);
    }
    const residents = store.members.filter(
      (member) => member.worldId === world.worldId && member.kind === "resident",
    );
    const stopped = new Set(
      store.mandates
        .filter(
          (mandate) =>
            mandate.worldId === world.worldId &&
            (mandate.cause.kind === "recall" || mandate.cause.kind === "stopped"),
        )
        .map((mandate) => mandate.seatId),
    );
    return {
      worldId: world.worldId,
      worldKey: world.key,
      arm: world.arm,
      copy: world.copy,
      mode: modeOf(world),
      days: Array.from({ length: days }, (_, at) => {
        const today = events.filter((event) => dayOf(event.at) === at);
        return {
          day: at + 1,
          people: who(today, "participant"),
          standIns: who(today, "stand-in"),
          residents: who(today, "resident"),
          writes: today.filter((event) => event.class === "write" || event.class === "reply")
            .length,
          refusals: gate.filter((row) => !row.allowed && dayOf(row.at) === at).length,
        };
      }),
      votes: store.votes
        .filter((vote) => vote.worldId === world.worldId)
        .map((vote) => ({ kind: vote.kind, decided: vote.decided })),
      amendments: store.amendments
        .filter((amendment) => amendment.worldId === world.worldId)
        .map((amendment) => ({ status: amendment.status })),
      tokens: [...tokens].map(([by, sum]) => ({ by, ...sum })),
      residentsPaused: residents.filter(
        (member) => member.pausedAt !== undefined || stopped.has(member.seatId),
      ).length,
    };
  });
}

/** Every version of one resident's mandate in one world, oldest first. */
export function mandateHistory(
  store: RunStore,
  worldId: string,
  resident: string,
): MandateVersion[] {
  const versions = store.mandates
    .filter((mandate) => mandate.worldId === worldId && mandate.resident === resident)
    .sort((a, b) => a.version - b.version);
  return versions.map((mandate, at) => {
    const before = versions[at - 1]?.choices ?? mandate.choices;
    const changed: Record<string, [string, string]> = {};
    for (const [clause, choice] of Object.entries(mandate.choices)) {
      const was = before[clause];
      if (at > 0 && was !== undefined && was !== choice) changed[clause] = [was, choice];
    }
    return {
      version: mandate.version,
      cause: mandate.cause.kind,
      at: mandate.at,
      changed,
      choices: mandate.choices,
    };
  });
}
