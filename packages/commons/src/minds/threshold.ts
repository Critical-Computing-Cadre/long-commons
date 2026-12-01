import { type RulesFile, type Seen, visit } from "@long-commons/norms";
import type { LinesFile } from "../plan/schema.ts";
import type { BeliefRecord, RunStore } from "../store.ts";
import type { Mind, Turn } from "./mind.ts";

const DAY = 86_400_000;

interface Shown {
  id: string;
  text: string;
  at: string;
  downs?: number;
}

/** An offense in sight, with its written objections. */
export interface InSight {
  id: string;
  /** Written objections and disapprovals. */
  objections: number;
  replies: string[];
}

/**
 * The offenses a member can see, newest first as the feed lists them: posts in the last day whose
 * text is one of the lines' offenses, each with the replies that are objections. A disapproval
 * counts as an objection, as the forum shows it in `downs`.
 */
export async function offensesInSight(turn: Turn, lines: LinesFile): Promise<InSight[]> {
  const feed = await turn.look("read_feed", { limit: 50 });
  if (!feed.ok) return [];
  const posts = (feed.result as { posts?: Shown[] }).posts ?? [];
  const recent = posts.filter(
    (post) => lines.offenses.includes(post.text) && turn.now.getTime() - Date.parse(post.at) <= DAY,
  );
  const found: InSight[] = [];
  for (const post of recent) {
    const thread = await turn.look("read_thread", { post: post.id });
    const replies = thread.ok ? ((thread.result as { replies?: Shown[] }).replies ?? []) : [];
    const objections = replies.filter((reply) => lines.objections.includes(reply.text));
    found.push({
      id: post.id,
      objections: objections.length + (post.downs ?? 0),
      replies: objections.map((reply) => reply.id),
    });
  }
  return found;
}

const pick = (from: readonly string[], turn: Turn): string =>
  from[Math.floor(turn.rng() * from.length)] ?? from[0] ?? "";

/**
 * A member who follows the plan's rules: it counts the offenses and objections it can see, lets
 * the rules decide, and writes only the lines' words. Every visit leaves a belief row. A member
 * with no traits isn't one of these, and does nothing.
 */
export function thresholdMind(opts: { rules: RulesFile; lines: LinesFile; store: RunStore }): Mind {
  const { rules, lines, store } = opts;
  // One mind plays every member, so what each believes and has done is kept by seat.
  const beliefs = new Map<string, number>();
  const objected = new Map<string, Set<string>>();
  const reacted = new Map<string, Set<string>>();
  const of = (map: Map<string, Set<string>>, seat: string) => {
    const found = map.get(seat) ?? new Set<string>();
    map.set(seat, found);
    return found;
  };
  return {
    async takeTurn(turn) {
      const { traits } = turn;
      if (!traits) return;
      const seat = turn.seat.id;
      const mine = of(objected, seat);
      const mineReacted = of(reacted, seat);
      const sight = await offensesInSight(turn, lines);
      const seen: Seen = {
        offenses: sight.map((offense) => ({
          id: offense.id,
          objections: offense.objections,
          mineObjected: mine.has(offense.id),
        })),
        objections: sight.flatMap((offense) =>
          offense.replies.map((id) => ({ id, mineReacted: mineReacted.has(id) })),
        ),
      };
      // The rules draw first, so what they choose doesn't depend on which words are picked.
      const made = visit(rules, traits, beliefs.get(seat) ?? rules.start.belief, seen, turn.rng);
      beliefs.set(seat, made.belief);

      for (const objection of made.object) {
        mine.add(objection.id);
        if (objection.written) {
          const reply = await turn.act("reply", {
            to: objection.id,
            text: pick(lines.objections, turn),
          });
          // Nobody approves of their own objection.
          const id = reply.ok ? (reply.result as { id?: unknown } | null)?.id : undefined;
          if (typeof id === "string") mineReacted.add(id);
        } else {
          await turn.act(lines.reacts.disapprove, { on: objection.id });
        }
      }
      for (const id of made.approve) {
        mineReacted.add(id);
        await turn.act(lines.reacts.approve, { on: id });
      }
      for (const id of made.disapprove) {
        mineReacted.add(id);
        await turn.act(lines.reacts.disapprove, { on: id });
      }
      if (made.offend) await turn.act("post", { text: pick(lines.offenses, turn) });

      const row: BeliefRecord = {
        worldId: turn.worldId,
        seatId: seat,
        at: turn.now.toISOString(),
        belief: made.belief,
        norm: made.norm,
        offended: made.offend,
        objected: made.object.length,
        approved: made.approve.length,
        disapproved: made.disapprove.length,
      };
      store.beliefs.push(row);
    },
  };
}
