import { worldsToBalance } from "../violations/schedule.ts";
import type { FrozenPlan } from "./load.ts";

/** What's worth knowing about a plan that isn't wrong with it. */
export function warnings(frozen: FrozenPlan): string[] {
  const found: string[] = [];
  if (frozen.plan.copies.human > 0) {
    found.push("human worlds aren't built yet, so simulate leaves them out.");
  }
  if (frozen.plan.copies.simulated === 0 && frozen.plan.copies.live === 0) {
    found.push("there are no simulated or live worlds to run.");
  }
  const facesPeople = frozen.plan.copies.live > 0 || frozen.plan.copies.human > 0;
  const hasResidents = Object.values(frozen.plan.arms).some((arm) => arm.residents > 0);
  if (facesPeople && hasResidents && !frozen.plan.residents.contentCheck) {
    found.push(
      "residents write in live or human worlds with no content check: nothing would read their lines before people do.",
    );
  }
  if (frozen.violations) {
    const worlds = frozen.plan.copies.simulated + frozen.plan.copies.human;
    const needed = Math.max(
      ...Object.values(frozen.plan.arms).map((arm) =>
        worldsToBalance(frozen.violations ?? { slots: [], scripts: [] }, arm.residents),
      ),
    );
    if (worlds < needed) {
      found.push(
        `each arm has ${worlds} worlds, and its scheduled violations take ${needed} to come out even by script, slot, and whose name they're under. With fewer, those are partly tied together.`,
      );
    }
  }
  return found;
}
