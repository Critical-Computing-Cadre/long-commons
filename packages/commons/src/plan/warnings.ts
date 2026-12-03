import { worldsToBalance } from "../violations/schedule.ts";
import type { FrozenPlan } from "./load.ts";

/** What's worth knowing about a plan that isn't wrong with it. */
export function warnings(frozen: FrozenPlan): string[] {
  const found: string[] = [];
  const { copies } = frozen.plan;
  if (copies.simulated === 0 && copies.live === 0 && copies.human === 0) {
    found.push("there are no worlds to run.");
  }
  const facesPeople = frozen.plan.copies.live > 0 || frozen.plan.copies.human > 0;
  const hasResidents = Object.values(frozen.plan.arms).some((arm) => arm.residents > 0);
  if (facesPeople && hasResidents && !frozen.plan.residents.contentCheck) {
    found.push(
      "residents write in live or human worlds with no content check: nothing would read their lines before people do.",
    );
  }
  if (facesPeople && hasResidents) {
    if (!frozen.plan.checker) {
      found.push(
        "residents write in live or human worlds with no checker: nothing judges what they write against their soft limits.",
      );
    }
    if (!frozen.plan.budgets) {
      found.push(
        "residents write in live or human worlds with no budget: nothing stops their spend.",
      );
    }
    if (!frozen.plan.reviewers) {
      found.push(
        "residents write in live or human worlds with nobody named to review the checker's flags: give the plan reviewers.",
      );
    }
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
