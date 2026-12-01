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
  /** Over every member, after the day. */
  meanBelief: number;
}

interface Offense {
  id: string;
  day: number;
  /** Who objected, by a reply or a disapproval. */
  objectors: Set<number>;
  /** Its written objections. */
  replies: Objection[];
}

interface Objection {
  id: string;
  reactors: Set<number>;
}

/**
 * The rules with nothing else in the way: every member visits once a day, in index order, and
 * sees every offense of yesterday and today so far, with every objection to it. This is what a
 * simulated forum does when everyone visits at the same hour and the feed holds a whole day, so
 * the two give the same counts. Drew's model is a richer version of this.
 */
export function runAbstract(opts: {
  rules: RulesFile;
  people: number;
  days: number;
  /** The seed of member i's traits. */
  traitSeed: (index: number) => string;
  /** The seed of member i's visit on day d, from 1. */
  visitSeed: (index: number, day: number) => string;
}): AbstractDay[] {
  const { rules, people, days } = opts;
  const members = Array.from({ length: people }, (_, index) =>
    drawTraits(rules, people, index, rng(opts.traitSeed(index))),
  );
  const beliefs = members.map(() => rules.start.belief);
  const offenses: Offense[] = [];
  let made = 0;
  const result: AbstractDay[] = [];

  for (let day = 1; day <= days; day++) {
    const row: AbstractDay = {
      day,
      offenses: 0,
      objectionsWritten: 0,
      objectionsOneClick: 0,
      approvals: 0,
      disapprovals: 0,
      meanBelief: 0,
    };
    for (let index = 0; index < people; index++) {
      // Newest day first, and in the order written within a day, as the forum's feed lists them.
      const visible = offenses
        .filter((offense) => offense.day >= day - 1)
        .sort((a, b) => b.day - a.day);
      const seen: Seen = {
        offenses: visible.map((offense) => ({
          id: offense.id,
          objections: offense.objectors.size,
          mineObjected: offense.objectors.has(index),
        })),
        objections: visible.flatMap((offense) =>
          offense.replies.map((reply) => ({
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
        visible.flatMap((offense) => offense.replies.map((reply) => [reply.id, reply] as const)),
      );
      for (const objection of choice.object) {
        const offense = byId.get(objection.id);
        if (!offense) continue;
        offense.objectors.add(index);
        if (objection.written) {
          // Its author doesn't react to it later: nobody approves of their own objection.
          offense.replies.push({ id: `x${made++}`, reactors: new Set([index]) });
          row.objectionsWritten += 1;
        } else {
          row.objectionsOneClick += 1;
        }
      }
      for (const id of choice.approve) replies.get(id)?.reactors.add(index);
      for (const id of choice.disapprove) replies.get(id)?.reactors.add(index);
      row.approvals += choice.approve.length;
      row.disapprovals += choice.disapprove.length;
      if (choice.offend) {
        offenses.push({ id: `o${made++}`, day, objectors: new Set(), replies: [] });
        row.offenses += 1;
      }
    }
    row.meanBelief = beliefs.reduce((sum, belief) => sum + belief, 0) / people;
    result.push(row);
  }
  return result;
}
