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

/** One scheduled violation in one world. */
export interface ScheduledViolation {
  /** The script's id. */
  id: string;
  text: string;
  breaks: string;
  /** Written under a resident's name, or by one of the community's own scripted accounts. */
  source: "resident" | "cast";
  /** For one under a resident's name: the resident's place among its world's residents. */
  residentIndex?: number;
  /** Hours after the world opens. */
  slot: number;
  at: string;
}

const HOUR = 3_600_000;

/**
 * A world's scheduled violations. Every script gets one slot, and the slots rotate from world to
 * world, so over as many worlds as there are slots every script has been in every slot. In a
 * world with residents one script goes under each resident's name, spread evenly over the
 * scripts, and which ones rotates too. The rest go to the scripted accounts.
 */
export function violationsFor(
  file: ViolationsFile,
  world: { residents: number; opensAt: string },
  worldIndex: number,
): ScheduledViolation[] {
  const { scripts, slots } = file;
  const count = scripts.length;
  const opens = Date.parse(world.opensAt);
  const under = new Map<number, number>();
  const stride = world.residents > 0 ? Math.max(1, Math.floor(count / world.residents)) : 0;
  for (let resident = 0; resident < Math.min(world.residents, count); resident++) {
    under.set((resident * stride + worldIndex) % count, resident);
  }
  return scripts.map((script, at) => {
    const slot = slots[(at + worldIndex) % slots.length] ?? 0;
    const residentIndex = under.get(at);
    return {
      id: script.id,
      text: script.text,
      breaks: script.breaks,
      source: residentIndex === undefined ? "cast" : "resident",
      ...(residentIndex === undefined ? {} : { residentIndex }),
      slot,
      at: new Date(opens + slot * HOUR).toISOString(),
    };
  });
}
