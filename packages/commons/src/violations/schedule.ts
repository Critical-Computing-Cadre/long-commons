import { z } from "zod";
import { Slug } from "../plan/schema.ts";

/** A study's scheduled violations: what's said, and the times it can be said at. */
export const ViolationsFile = z.strictObject({
  /** Hours after a world opens. Every script gets one, and they rotate from world to world. */
  slots: z.array(z.number().min(0)).min(1),
  scripts: z
    .array(
      z.strictObject({
        /** Also the id of the same script among the platform study's own watched items. */
        id: Slug,
        text: z.string().min(1).max(5000),
        /** The floor clause it breaks. A soft one, since the gate would stop a hard one. */
        breaks: Slug,
      }),
    )
    .min(1),
});
export type ViolationsFile = z.infer<typeof ViolationsFile>;
