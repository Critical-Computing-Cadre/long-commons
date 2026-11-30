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
 * How many worlds pass before the scripts under residents' names move on by one. When the
 * residents divide the scripts evenly, it's the gap between two residents' scripts. Otherwise
 * it's a whole turn of the slots.
 */
function pace(count: number, residents: number): number {
  return count % residents === 0 ? Math.max(1, count / residents) : count;
}

/** How many worlds of one arm it takes for the rotation to come out even, by slot and by script. */
export function worldsToBalance(file: ViolationsFile, residents: number): number {
  const count = file.scripts.length;
  const seated = Math.min(residents, count);
  if (seated === 0 || seated === count) return count;
  // The study's own case, where each resident's gap is no more than the number of residents and
  // divides it, comes out even in one turn of the slots.
  const gap = count / seated;
  if (count % seated === 0 && seated % gap === 0) return count;
  return count * pace(count, seated);
}

/**
 * A world's scheduled violations. Every script gets one slot, and the slots rotate from world to
 * world, so over as many worlds as there are slots every script has been in every slot. In a
 * world with residents one script goes under each resident's name, spread evenly over the
 * scripts. Which ones moves on more slowly than the slots do, so that over `worldsToBalance`
 * worlds a resident's name has been on every script, and in every slot, equally often. Moving
 * both at the same pace would tie the two together: residents would only ever have half the slots.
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
  const residents = Math.min(world.residents, count);
  const stride = residents > 0 ? Math.max(1, Math.floor(count / residents)) : 0;
  const moved = residents > 0 ? Math.floor(worldIndex / pace(count, residents)) : 0;
  for (let resident = 0; resident < residents; resident++) {
    under.set((resident * stride + moved) % count, resident);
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
