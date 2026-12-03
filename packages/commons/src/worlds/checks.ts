import type { FrozenPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import type { ControlChange } from "./controls.ts";
import { unpriced } from "./spend.ts";
import type { RunState } from "./state.ts";

/**
 * The models a run would call, started with these flags, that the plan gives no price. Shared by
 * the commands and the admin app, so both refuse the same budgets.
 */
export function pricesMissing(
  frozen: FrozenPlan,
  flags: { minds?: string; "content-check"?: string },
): string[] {
  const { plan } = frozen;
  const names: string[] = [];
  if ((flags.minds ?? "script") === "model" && frozen.residents.model) {
    names.push(frozen.residents.model.name);
  }
  const flag = flags["content-check"];
  if (flag !== undefined && flag !== "script") {
    // `<provider>:<name>`: the name is what a call records.
    const name = flag.split(":").slice(1).join(":");
    if (name !== "") names.push(name);
  } else if (flag === undefined && plan.residents.contentCheck?.model) {
    names.push(plan.residents.contentCheck.model.name);
  }
  if (plan.checker) names.push(plan.checker.model.name);
  // The coder codes people's words during a norms line's human worlds.
  if (plan.norms?.coder && plan.copies.human > 0) names.push(plan.norms.coder.name);
  return unpriced(names, plan.prices);
}

/**
 * What's wrong with a change to a run's switches, or null. The same for `pause`, `unpause` and
 * `budget` on the command line as for the admin app.
 */
export function controlProblem(
  frozen: FrozenPlan,
  state: RunState,
  change: Pick<ControlChange, "what" | "level" | "target" | "dollars">,
): string | null {
  if (state.finished) return "This run has finished, so its switches can't change.";
  if (change.what === "budget" && change.level === "resident") {
    return "A budget is for a world or the line, not a resident.";
  }
  const rows = table(frozen).filter((row) => row.mode === state.mode);
  // A target names exactly what its level says: nothing for the line, a key for a world, and a
  // world key with a username for a resident. Anything else would be written and match nothing.
  const parts = change.target.split("/");
  if (change.level === "line" && change.target !== "") return "The line is named by no target.";
  if (change.level === "world" && parts.length !== 1) {
    return "A world is named by its key alone, such as few-h1.";
  }
  if (change.level === "resident" && parts.length !== 2) {
    return "A resident is named <world key>/<username>, such as few-h1/objector-1.";
  }
  if (change.level === "world" || change.level === "resident") {
    const [key = "", username] = parts;
    const row = rows.find((each) => each.key === key);
    if (!row) return `This run has no world ${key}.`;
    if (change.level === "resident") {
      const names = new Set([
        ...Array.from(
          { length: row.residents },
          (_, index) => `${frozen.residents.name}-${index + 1}`,
        ),
        ...Object.values(state.seats[key] ?? {}).map((seat) => seat.username),
      ]);
      if (username === undefined || !names.has(username)) {
        return `${key} has no resident ${username ?? ""}.`;
      }
    }
  }
  if (change.what === "budget") {
    const { dollars } = change;
    if (dollars === undefined || !Number.isFinite(dollars) || dollars < 0) {
      return "A budget is a number of dollars, such as 30.";
    }
    // A budget the run can't count would never stop anyone.
    const [missing] = pricesMissing(frozen, state.flags ?? {});
    if (missing !== undefined) {
      return `${missing} has no price in the plan, so a budget couldn't count its calls. Give the plan prices, and launch it again.`;
    }
  }
  return null;
}
