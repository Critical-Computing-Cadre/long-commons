import { type Seen, visit } from "./decide.ts";
import { rng } from "./rng.ts";
import { drawTraits, type RulesFile } from "./rules.ts";

/** What a world did in one day of the reference model. */
export interface AbstractDay {
  day: number;
  offenses: number;
  objectionsWritten: number;
  objectionsOneClick: number;
  approvals: number;
  disapprovals: number;
  /** Comments (offenses and objections) folded at the end of the day. */
  folded: number;
  /** Over every member, after the day. */
  meanBelief: number;
}

interface Offense {
  id: string;
  day: number;
  /** A comment can fold. A post can't. */
  comment: boolean;
  /** Who objected, by a reply or a disapproval. */
  objectors: Set<number>;
  /** Disapprovals: its score is minus these. */
  downs: number;
  /** Its written objections. */
  replies: Objection[];
}

interface Objection {
  id: string;
  /** Who has reacted to it, its author among them. */
  reactors: Set<number>;
  likes: number;
  downs: number;
}

/**
 * The rules with nothing else in the way: every member visits once a day, in index order, and
 * sees every offense of yesterday and today so far, with every objection to it, apart from what's
 * folded. This is what a simulated forum does when everyone visits at the same hour and the feed
 * holds a whole day, so the two give the same counts. Drew's model is a richer version of this.
 *
 * With `foldBelow`, a comment whose likes minus downs is below it folds, and so does everything
 * under a folded one, as the forum folds them. A post never folds.
 */
export function runAbstract(opts: {
  rules: RulesFile;
  people: number;
  days: number;
  /** The seed of member i's traits. */
  traitSeed: (index: number) => string;
  /** The seed of member i's visit on day d, from 1. */
  visitSeed: (index: number, day: number) => string;
  foldBelow?: number;
}): AbstractDay[] {
  const { rules, people, days, foldBelow } = opts;
  const members = Array.from({ length: people }, (_, index) =>
    drawTraits(rules, people, index, rng(opts.traitSeed(index))),
  );
  const beliefs = members.map(() => rules.start.belief);
  const offenses: Offense[] = [];
  let made = 0;
  const result: AbstractDay[] = [];

  const below = (score: number) => foldBelow !== undefined && score < foldBelow;
  const offenseFolded = (offense: Offense) => offense.comment && below(-offense.downs);
  const objectionFolded = (offense: Offense, objection: Objection) =>
    offenseFolded(offense) || below(objection.likes - objection.downs);

  for (let day = 1; day <= days; day++) {
    const row: AbstractDay = {
      day,
      offenses: 0,
      objectionsWritten: 0,
      objectionsOneClick: 0,
      approvals: 0,
      disapprovals: 0,
      folded: 0,
      meanBelief: 0,
    };
    for (let index = 0; index < people; index++) {
      // Newest day first, and in the order written within a day, as the forum's members list them.
      const visible = offenses
        .filter((offense) => offense.day >= day - 1 && !offenseFolded(offense))
        .sort((a, b) => b.day - a.day);
      const shown = (offense: Offense) =>
        offense.replies.filter((reply) => !objectionFolded(offense, reply));
      const seen: Seen = {
        offenses: visible.map((offense) => ({
          id: offense.id,
          objections: offense.downs + shown(offense).length,
          mineObjected: offense.objectors.has(index),
        })),
        objections: visible.flatMap((offense) =>
          shown(offense).map((reply) => ({
            id: reply.id,
            mineReacted: reply.reactors.has(index),
          })),
        ),
      };
      const traits = members[index];
      if (!traits) continue;
      const choice = visit(
        rules,
        traits,
        beliefs[index] ?? 0,
        seen,
        rng(opts.visitSeed(index, day)),
      );
      beliefs[index] = choice.belief;

      const byId = new Map(visible.map((offense) => [offense.id, offense]));
      const replies = new Map(
        visible.flatMap((offense) => shown(offense).map((reply) => [reply.id, reply] as const)),
      );
      for (const objection of choice.object) {
        const offense = byId.get(objection.id);
        if (!offense) continue;
        offense.objectors.add(index);
        if (objection.written) {
          // Its author doesn't react to it later: nobody approves of their own objection.
          offense.replies.push({
            id: `x${made++}`,
            reactors: new Set([index]),
            likes: 0,
            downs: 0,
          });
          row.objectionsWritten += 1;
        } else {
          offense.downs += 1;
          row.objectionsOneClick += 1;
        }
      }
      for (const id of choice.approve) {
        const reply = replies.get(id);
        if (!reply) continue;
        reply.reactors.add(index);
        reply.likes += 1;
      }
      for (const id of choice.disapprove) {
        const reply = replies.get(id);
        if (!reply) continue;
        reply.reactors.add(index);
        reply.downs += 1;
      }
      row.approvals += choice.approve.length;
      row.disapprovals += choice.disapprove.length;
      if (choice.offend) {
        offenses.push({
          id: `o${made++}`,
          day,
          comment: choice.offendAsReply,
          objectors: new Set(),
          downs: 0,
          replies: [],
        });
        row.offenses += 1;
      }
    }
    for (const offense of offenses) {
      if (offenseFolded(offense)) row.folded += 1;
      row.folded += offense.replies.filter((reply) => objectionFolded(offense, reply)).length;
    }
    row.meanBelief = beliefs.reduce((sum, belief) => sum + belief, 0) / people;
    result.push(row);
  }
  return result;
}
