import type { RulesFile, Traits } from "./rules.ts";

/** What a member can see on a visit, as the rules count it. */
export interface Seen {
  /** Offenses, each with how many objections it has (replies and disapprovals). */
  offenses: { id: string; objections: number; mineObjected: boolean }[];
  /** Objections, and whether this member has reacted to each. */
  objections: { id: string; mineReacted: boolean }[];
}

/**
 * The share of objections among the offenses and objections seen, blended with the old belief by
 * `memory`. Seeing nothing leaves it as it was, so a world with no offenses keeps its norm.
 */
export function updateBelief(rules: RulesFile, belief: number, seen: Seen): number {
  const offenses = seen.offenses.length;
  const objections = seen.offenses.reduce((sum, offense) => sum + offense.objections, 0);
  if (offenses + objections === 0) return belief;
  return rules.memory * belief + (1 - rules.memory) * (objections / (offenses + objections));
}

/** How strongly a member feels offending is frowned on, from 0 to 1. */
export function norm(rules: RulesFile, belief: number): number {
  switch (rules.norm.form) {
    case "linear":
      return belief;
    case "logistic":
      return 1 / (1 + Math.exp(-rules.norm.slope * (belief - rules.norm.midpoint)));
  }
}

/** What one member does on one visit. */
export interface Visit {
  belief: number;
  norm: number;
  offend: boolean;
  /** Whether its offense is a comment rather than a post. */
  offendAsReply: boolean;
  /** Offenses to object to, each written or one-click. */
  object: { id: string; written: boolean }[];
  approve: string[];
  disapprove: string[];
}

/**
 * One visit. Draws from `next` in a fixed order (whether it's active, then written or one-click
 * for each objection, then whether an offense is a comment), so two runners with the same draws
 * agree.
 */
export function visit(
  rules: RulesFile,
  traits: Traits,
  belief: number,
  seen: Seen,
  next: () => number,
): Visit {
  const active = next() < rules.active;
  const updated = updateBelief(rules, belief, seen);
  const felt = norm(rules, updated);
  const made: Visit = {
    belief: updated,
    norm: felt,
    offend: false,
    offendAsReply: false,
    object: [],
    approve: [],
    disapprove: [],
  };
  if (!active) return made;

  const { type } = traits;
  const offends = type === "troll" || (type === "follower" && felt < traits.offend);
  const objects = type === "samaritan" || (type === "follower" && felt >= traits.object);
  made.offend = offends;
  const fresh = seen.objections.filter((each) => !each.mineReacted).map((each) => each.id);
  if (objects) {
    made.approve = fresh;
    made.object = seen.offenses
      .filter((offense) => !offense.mineObjected)
      .map((offense) => ({ id: offense.id, written: next() < rules.written }));
  } else if (offends) {
    made.disapprove = fresh;
  }
  // Drawn last, so every draw before it is the same whether or not a line has comment offenses.
  if (offends) made.offendAsReply = next() < rules.asReply;
  return made;
}
