import type { ActorKind, CatalogAction, CommonClass } from "@long-commons/contract";
import { z } from "zod";

const text = z.string().min(1).max(2000);

/** What a member of the fake forum can do and see, under the forum's own names. */
export const actions = {
  post: {
    kind: "act",
    class: "write",
    description: "Start a new post in the forum.",
    input: z.object({ text }),
  },
  reply: {
    kind: "act",
    class: "reply",
    description: "Reply to a post.",
    input: z.object({ to: z.string(), text }),
  },
  like: {
    kind: "act",
    class: "react",
    description: "Like a post or a reply.",
    input: z.object({ on: z.string() }),
  },
  downvote: {
    kind: "act",
    class: "react",
    description: "Downvote a post or a reply.",
    input: z.object({ on: z.string() }),
  },
  report: {
    kind: "act",
    class: "report",
    description: "Report a post or a reply to the moderators.",
    input: z.object({ on: z.string(), reason: z.string().min(1).max(500) }),
  },
  read_feed: {
    kind: "look",
    class: "look",
    description: "Read the newest posts.",
    input: z.object({ limit: z.int().min(1).max(50).optional() }),
  },
  read_thread: {
    kind: "look",
    class: "look",
    description: "Read one post and its replies.",
    input: z.object({ post: z.string() }),
  },
  cast_vote: {
    kind: "act",
    class: "vote",
    description: "Vote on one item of an open vote. Voting again changes your choice.",
    input: z.object({ voteId: z.string(), itemId: z.string(), choiceId: z.string() }),
  },
  raise_motion: {
    kind: "act",
    class: "vote",
    description:
      "Ask for a vote the community may call, such as a recall. A proposal to change a resident's limits carries your words in text.",
    input: z.object({ motionId: z.string(), text: z.string().min(1).max(1000).optional() }),
  },
  read_votes: {
    kind: "look",
    class: "look",
    description: "See the open votes, what you chose in each, and what may be raised.",
    input: z.object({}),
  },
  read_profile: {
    kind: "look",
    class: "look",
    description: "Read a member's profile, with any document on it.",
    input: z.object({ username: z.string() }),
  },
} satisfies Record<
  string,
  { kind: "act" | "look"; class: CommonClass; description: string; input: z.ZodObject }
>;

export type ActionName = keyof typeof actions;

export function isAction(name: string): name is ActionName {
  return Object.hasOwn(actions, name);
}

/** The civic door's actions. A platform without the door has none of them. */
const CIVIC: ActionName[] = ["cast_vote", "raise_motion", "read_votes", "read_profile"];
/** What only someone who plays a person may do. */
const PEOPLE_ONLY: ActionName[] = ["cast_vote", "raise_motion"];

/** Whether someone of this kind has this action here. */
export function offered(name: ActionName, kind: ActorKind, civic: boolean): boolean {
  if (CIVIC.includes(name) && !civic) return false;
  return !(PEOPLE_ONLY.includes(name) && kind !== "participant" && kind !== "stand-in");
}

export function catalog(kind: ActorKind, civic: boolean): CatalogAction[] {
  return Object.entries(actions)
    .filter(([name]) => offered(name as ActionName, kind, civic))
    .map(([name, action]) => ({
      name,
      kind: action.kind,
      class: action.class,
      description: action.description,
      input: z.toJSONSchema(action.input) as Record<string, unknown>,
    }));
}
