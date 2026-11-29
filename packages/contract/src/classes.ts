import { z } from "zod";

/**
 * What kind of thing an action is, whatever the platform calls it. Measures are written against
 * these, so participation means the same on a forum and in a chat. See ADR 2.
 */
export const CommonClass = z.enum([
  "write",
  "reply",
  "react",
  "report",
  "vote",
  "message",
  "look",
  "answer",
  "join",
  "leave",
  "withdraw",
  "moderate",
]);
export type CommonClass = z.infer<typeof CommonClass>;
