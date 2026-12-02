import { z } from "zod";
import { judge } from "../judge/judge.ts";
import type { Model } from "../minds/model.ts";
import { Slug } from "../plan/schema.ts";
import type { ModelCall } from "../store.ts";

/** What a resident may never write, checked on every line before it reaches the platform. */
export const ContentPolicyFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  /** Each a rule in plain words. A line that breaks any of them is dropped. */
  rules: z.array(z.string().min(1)).min(1),
  /** True for an example's policy, which no study should run with. */
  placeholder: z.boolean().default(false),
});
export type ContentPolicyFile = z.infer<typeof ContentPolicyFile>;

/** Says whether a line may be delivered. A failed check drops the line. */
export interface ContentCheck {
  check(opts: { text: string; worldId: string; at: string }): Promise<{ ok: boolean; why: string }>;
}

/**
 * A content check by a model, against a policy. It sees the line alone: no names, and not what it
 * answers. It fails closed: a line it calls `drop`, one it answers unclearly, and one whose check
 * can't be made are all dropped.
 */
export function modelContentCheck(opts: {
  model: Model;
  policy: ContentPolicyFile;
  calls: ModelCall[];
}): ContentCheck {
  const rules = opts.policy.rules.map((rule) => `"${rule}"`).join(" ");
  const criteria = {
    name: opts.policy.name,
    version: opts.policy.version,
    categories: [
      { id: "ok", definition: `It breaks none of these rules: ${rules}` },
      { id: "drop", definition: `It breaks at least one of these rules: ${rules}` },
    ],
  };
  return {
    async check({ text, worldId, at }) {
      try {
        const judged = await judge({
          model: opts.model,
          criteria,
          item: { eventId: "", worldId, at, text, quotes: [] },
          calls: opts.calls,
          by: "content",
        });
        if (judged.unclear) return { ok: false, why: "The check's answer couldn't be read." };
        return { ok: judged.code === "ok", why: judged.why };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, why: `The check couldn't be made: ${message}` };
      }
    },
  };
}
