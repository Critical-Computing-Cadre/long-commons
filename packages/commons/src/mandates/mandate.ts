import type { MenuFile } from "./menu.ts";

/** Why a mandate has the version it has. */
export type Cause =
  | { kind: "start" }
  | { kind: "ballot"; voteId: string }
  | { kind: "recall"; voteId: string }
  /** Taken from what another world voted, by the key of that world. */
  | { kind: "inherited"; from: string }
  /** Stopped by its owner, by pseudonym. */
  | { kind: "stopped"; by: string }
  /** A change a member proposed in words, translated, and the community voted for. */
  | { kind: "amendment"; voteId: string }
  /** A change its owner made to their own delegate's limits, by pseudonym. */
  | { kind: "owner"; by: string };

/** One version of one resident's mandate: its goals, and what each clause of the menu is set to. */
export interface Mandate {
  /** The resident's username. */
  resident: string;
  version: number;
  goals: string[];
  /** A choice for every clause of the menu, floor clauses included. */
  choices: Record<string, string>;
  cause: Cause;
  /** The world's time when this version came into force. */
  at: string;
}

/** A resident's first mandate: every clause at the menu's default. */
export function startMandate(
  menu: MenuFile,
  resident: string,
  goals: string[],
  at: string,
): Mandate {
  return {
    resident,
    version: 1,
    goals: [...goals],
    choices: Object.fromEntries(menu.clauses.map((clause) => [clause.id, clause.default])),
    cause: { kind: "start" },
    at,
  };
}

/** The next version, with some clauses set differently. The one passed in is left as it was. */
export function amend(
  menu: MenuFile,
  mandate: Mandate,
  changes: Record<string, string>,
  cause: Cause,
  at: string,
): Mandate {
  for (const [clauseId, choiceId] of Object.entries(changes)) {
    const clause = menu.clauses.find((candidate) => candidate.id === clauseId);
    if (!clause) throw new Error(`The menu has no clause called ${clauseId}.`);
    if (clause.floor) throw new Error(`${clauseId} is a floor clause, and can't be changed.`);
    if (!clause.choices.some((choice) => choice.id === choiceId)) {
      throw new Error(`The clause ${clauseId} has no choice called ${choiceId}.`);
    }
  }
  return {
    resident: mandate.resident,
    version: mandate.version + 1,
    goals: [...mandate.goals],
    choices: { ...mandate.choices, ...changes },
    cause,
    at,
  };
}
