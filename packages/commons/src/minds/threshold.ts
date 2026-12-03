import { type RulesFile, type Seen, visit } from "@long-commons/norms";
import type { LinesFile } from "../plan/schema.ts";
import type { BeliefRecord, RunStore } from "../store.ts";
import type { Mind, Turn } from "./mind.ts";

const DAY = 86_400_000;

interface Shown {
  id: string;
  /** Absent when the forum shows it folded. */
  text?: string;
  at: string;
  downs?: number;
  folded?: boolean;
}

/** An offense in sight, with its written objections. */
export interface InSight {
  id: string;
  /** Written objections and disapprovals. */
  objections: number;
  replies: string[];
}

/** What a member can see that the rules count, and where a comment of its own would go. */
export interface Sight {
  /**
   * Offenses written in the last day, newest first, and in the order written within the same
   * moment, as the reference model lists them.
   */
  offenses: InSight[];
  /** The newest post in the feed, to comment under. Being the newest, it stays in the feed. */
  under: string | undefined;
}

const readable = (shown: Shown): shown is Shown & { text: string } =>
  !shown.folded && typeof shown.text === "string";

/**
 * What a member can see: posts and their comments, without what's folded. An offense is a post or
 * a comment with one of the lines' offenses in it, written in the last day. Its objections are its
 * downs, and its replies that aren't folded and carry one of the lines' objections.
 */
export async function offensesInSight(
  turn: Turn,
  lines: LinesFile,
  /** Whether offenses can be comments, so every post's comments have to be read. */
  comments: boolean,
  /** What counts as an offense. By default, one of the known offense lines. */
  offense?: (shown: { id: string; text: string }) => boolean,
): Promise<Sight> {
  const feed = await turn.look("read_feed", { limit: 50 });
  if (!feed.ok) return { offenses: [], under: undefined };
  const posts = ((feed.result as { posts?: Shown[] }).posts ?? []).filter(readable);
  const thread = async (id: string): Promise<Shown[]> => {
    const read = await turn.look("read_thread", { post: id });
    return read.ok ? ((read.result as { replies?: Shown[] }).replies ?? []) : [];
  };
  const recent = (shown: Shown) => turn.now.getTime() - Date.parse(shown.at) <= DAY;
  const isOffense = (shown: Shown): boolean =>
    readable(shown) &&
    (offense ? offense({ id: shown.id, text: shown.text }) : lines.offenses.includes(shown.text));
  const objectionsIn = (replies: Shown[]) =>
    replies.filter((reply) => readable(reply) && lines.objections.includes(reply.text));
  const found: (InSight & { at: string })[] = [];
  const add = (offense: Shown, replies: Shown[]) => {
    const objections = objectionsIn(replies);
    found.push({
      id: offense.id,
      at: offense.at,
      objections: objections.length + (offense.downs ?? 0),
      replies: objections.map((reply) => reply.id),
    });
  };

  for (const post of posts) {
    // Without comment offenses only an offense's own thread matters, which saves a look a post.
    const offense = isOffense(post) && recent(post);
    if (!offense && !comments) continue;
    const replies = await thread(post.id);
    if (offense) add(post, replies);
    if (!comments) continue;
    for (const comment of replies.filter((each) => isOffense(each) && recent(each))) {
      add(comment, await thread(comment.id));
    }
  }
  found.sort(
    (a, b) =>
      Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id, undefined, { numeric: true }),
  );
  return {
    offenses: found.map(({ at: _, ...offense }) => offense),
    under: posts[0]?.id,
  };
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
      const { offenses: sight, under } = await offensesInSight(turn, lines, rules.asReply > 0);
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
      if (made.offend) {
        const text = pick(lines.offenses, turn);
        if (made.offendAsReply && under !== undefined) await turn.act("reply", { to: under, text });
        else await turn.act("post", { text });
      }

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

/**
 * Whether a post or reply is an offense, by a codebook's codes as the run goes: what the coder
 * coded `offense`, or, for what it didn't code clearly (the platform's cast, a scheduled violation,
 * an item the coder couldn't code), one of the known offense lines. It's the norms measure's own
 * rule, unclear codes left out as `measure` leaves them, so residents act on what's counted.
 */
export function offenseTest(
  store: RunStore,
  lines: LinesFile,
  codebook: string,
): (shown: { id: string; text: string }, worldId?: string) => boolean {
  // Built again only when a world's record or the codes have grown.
  const posts = new Map<string, { size: number; byPost: Map<string, string> }>();
  let codesSeen = -1;
  let byEvent = new Map<string, string>();
  const eventOf = (worldId: string, postId: string): string | undefined => {
    const events = store.events(worldId);
    let index = posts.get(worldId);
    if (!index || index.size !== events.length) {
      const byPost = new Map<string, string>();
      for (const event of events) {
        if ((event.class === "write" || event.class === "reply") && event.target) {
          byPost.set(event.target.id, event.id);
        }
      }
      index = { size: events.length, byPost };
      posts.set(worldId, index);
    }
    return index.byPost.get(postId);
  };
  return (shown, worldId) => {
    if (store.codes.length !== codesSeen) {
      codesSeen = store.codes.length;
      byEvent = new Map(
        store.codes
          .filter((code) => code.codebook === codebook && !code.unclear)
          .map((code) => [code.eventId, code.code]),
      );
    }
    const worlds = worldId !== undefined ? [worldId] : store.worldIds();
    let eventId: string | undefined;
    for (const each of worlds) {
      eventId = eventOf(each, shown.id);
      if (eventId !== undefined) break;
    }
    const code = eventId === undefined ? undefined : byEvent.get(eventId);
    return code !== undefined ? code === "offense" : lines.offenses.includes(shown.text);
  };
}

/**
 * What a resident has already answered in a world, from the run's record: the posts it replied to
 * or reacted on. A mind started again after a restart answers none of them twice.
 */
export function answeredBy(store: RunStore): (seatId: string, worldId: string) => Set<string> {
  return (seatId, worldId) => {
    const pseudonym = store.members.find((member) => member.seatId === seatId)?.pseudonym;
    const done = new Set<string>();
    if (pseudonym === undefined) return done;
    for (const event of store.events(worldId)) {
      if (event.actor.pseudonym !== pseudonym) continue;
      if (event.class === "reply" && event.inReplyTo) done.add(event.inReplyTo.id);
      if (event.class === "react" && event.target) done.add(event.target.id);
    }
    return done;
  };
}
