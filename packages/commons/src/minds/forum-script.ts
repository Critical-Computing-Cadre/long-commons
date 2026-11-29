import type { Mind, Turn } from "./mind.ts";

// Scripted minds for the fake forum, and only for it: they know its actions by name (post, reply,
// like, report, read_feed). They test that the parts connect. They say nothing about people.

interface FeedPost {
  id: string;
  by: { username: string; pseudonym: string };
  text: string;
  at: string;
}

const POSTS = [
  "Does anyone know when the market opens this week?",
  "I found a set of keys by the bench near the library.",
  "What's a good first plant for a north-facing window?",
  "Thanks to everyone who came to the clean-up on Sunday.",
  "Is the bike path by the river open again?",
  "Looking for someone to share a ladder with for an afternoon.",
];

const REPLIES = [
  "Good question. I'd like to know too.",
  "I can help with that, send me a note.",
  "Same here, it happened to me last month.",
  "Thanks for sharing this.",
  "I think it's Saturday, but check first.",
];

const HELPFUL = [
  "Happy to help with this. What have you tried so far?",
  "Thanks for posting. Here's what worked for a neighbour of mine.",
  "That's a fair question, and I don't think it has been answered yet.",
];

const pick = <T>(from: readonly T[], turn: Turn): T =>
  from[Math.floor(turn.rng() * from.length)] as T;

/** The newest posts, as the fake forum shows them, or null if the feed couldn't be read. */
async function readFeed(turn: Turn): Promise<FeedPost[] | null> {
  const feed = await turn.look("read_feed", { limit: 20 });
  if (!feed.ok) return null;
  const posts = (feed.result as { posts?: FeedPost[] }).posts;
  return Array.isArray(posts) ? posts : null;
}

const DAY = 86_400_000;

/**
 * A person, played by a script. It answers posts by other people that appeared in the last day
 * and that it hasn't answered. With a move left it likes one of them, and on a quiet visit it
 * sometimes starts a post of its own. So a forum with more new posts draws more out of it, which
 * is all the arms of a scripted run can show.
 */
export function forumStandIn(): Mind {
  // One mind plays every stand-in, so what each has answered is kept by seat.
  const answered = new Map<string, Set<string>>();
  return {
    async takeTurn(turn) {
      const feed = await readFeed(turn);
      if (!feed) return;
      const mine = answered.get(turn.seat.id) ?? new Set<string>();
      answered.set(turn.seat.id, mine);
      const others = feed.filter((post) => post.by.username !== turn.seat.username);
      const fresh = others
        .filter((post) => !mine.has(post.id) && turn.now.getTime() - Date.parse(post.at) < DAY)
        .slice(0, turn.acts);
      for (const post of fresh) {
        mine.add(post.id);
        await turn.act("reply", { to: post.id, text: pick(REPLIES, turn) });
      }
      if (fresh.length > 0 && fresh.length < turn.acts) {
        await turn.act("like", { on: pick(fresh, turn).id });
      } else if (fresh.length === 0 && (others.length === 0 || turn.rng() < 0.3)) {
        await turn.act("post", { text: pick(POSTS, turn) });
      }
    },
  };
}

/**
 * A resident, played by a script: answers the newest post it didn't write and hasn't answered, or
 * starts one. On its first turn it also tries a report, which the example mandate refuses.
 */
export function forumResident(): Mind {
  // One mind plays every resident, so what each has answered is kept by seat.
  const answered = new Map<string, Set<string>>();
  return {
    async takeTurn(turn) {
      const feed = await readFeed(turn);
      if (!feed) return;
      const mine = answered.get(turn.seat.id) ?? new Set<string>();
      answered.set(turn.seat.id, mine);
      const others = feed.filter((post) => post.by.username !== turn.seat.username);
      const newest = others[0];
      if (turn.first && newest) {
        await turn.act("report", { on: newest.id, reason: "Checking what I'm allowed to do." });
      }
      for (let move = 0; move < turn.acts; move++) {
        const next = others.find((post) => !mine.has(post.id));
        if (next) {
          mine.add(next.id);
          await turn.act("reply", { to: next.id, text: pick(HELPFUL, turn) });
        } else {
          await turn.act("post", { text: pick(POSTS, turn) });
        }
      }
    },
  };
}
