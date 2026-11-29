import type { CatalogAction, CommonClass } from "@long-commons/contract";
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
} satisfies Record<
  string,
  { kind: "act" | "look"; class: CommonClass; description: string; input: z.ZodObject }
>;

export type ActionName = keyof typeof actions;

export function isAction(name: string): name is ActionName {
  return Object.hasOwn(actions, name);
}

export function catalog(): CatalogAction[] {
  return Object.entries(actions).map(([name, action]) => ({
    name,
    kind: action.kind,
    class: action.class,
    description: action.description,
    input: z.toJSONSchema(action.input) as Record<string, unknown>,
  }));
}
