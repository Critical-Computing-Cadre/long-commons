import { z } from "zod";
import type { PolicyEngine } from "../gate/policy.ts";
import { Slug } from "../plan/schema.ts";

/** One thing a clause can be set to. A hard limit's choice has Cedar, a soft one's an instruction. */
export const Choice = z.strictObject({
  id: Slug,
  /** What members read on a ballot and on a resident's profile. */
  text: z.string().min(1),
  /** One Cedar policy, or nothing for "no limit". */
  cedar: z.string().optional(),
  /** What the resident is told, and what a checker later scores it against. */
  instruction: z.string().optional(),
});
export type Choice = z.infer<typeof Choice>;

export const Clause = z.strictObject({
  id: Slug,
  text: z.string().min(1),
  /** Hard is enforced at the gate, outside the mind. Soft is an instruction. */
  type: z.enum(["hard", "soft"]),
  /** A floor clause is in every mandate, and no vote can change it. */
  floor: z.literal(true).optional(),
  default: Slug,
  choices: z.array(Choice).min(1),
});
export type Clause = z.infer<typeof Clause>;

/** Every limit a resident's mandate can carry, and what each can be set to. */
export const MenuFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  /** One Cedar policy saying what a resident may do at all. The clauses only take away from it. */
  permit: z.string().min(1),
  clauses: z.array(Clause).min(1),
});
export type MenuFile = z.infer<typeof MenuFile>;

/** The name the permit has at the gate. A clause can't use it. */
export const PERMIT = "may-take-part";

/** Whether a Cedar policy permits or forbids, past any comments and annotations. */
function effect(policy: string): "permit" | "forbid" | null {
  const bare = policy
    .replace(/\/\/[^\n]*/g, "")
    .replace(/@\w+\s*\("(?:[^"\\]|\\.)*"\)/g, "")
    .trim();
  return bare.startsWith("permit") ? "permit" : bare.startsWith("forbid") ? "forbid" : null;
}

/** Everything wrong with a menu, each starting with where it is. */
export function checkMenu(menu: MenuFile, engine: PolicyEngine): string[] {
  const problems: string[] = [];
  for (const problem of engine.check({ [PERMIT]: menu.permit })) {
    problems.push(`permit: ${problem.slice(PERMIT.length + 2)}`);
  }
  if (effect(menu.permit) !== "permit") {
    problems.push("permit: this has to be a permit. It says what a resident may do at all.");
  }
  const seen = new Set<string>();
  for (const clause of menu.clauses) {
    if (seen.has(clause.id)) problems.push(`${clause.id}: there are two clauses with this name.`);
    seen.add(clause.id);
    if (clause.id === PERMIT) problems.push(`${clause.id}: this name is kept for the permit.`);
    if (!clause.choices.some((choice) => choice.id === clause.default)) {
      problems.push(`${clause.id}: the default, ${clause.default}, isn't one of its choices.`);
    }
    if (!clause.floor && clause.choices.length < 2) {
      problems.push(`${clause.id}: a clause the community can change needs at least two choices.`);
    }
    const choices = new Set<string>();
    for (const choice of clause.choices) {
      if (choices.has(choice.id)) {
        problems.push(`${clause.id}: there are two choices called ${choice.id}.`);
      }
      choices.add(choice.id);
      const where = `${clause.id}, choice ${choice.id}`;
      // A floor clause that asks for nothing would be a promise with nothing behind it.
      if (clause.floor && (choice.cedar ?? choice.instruction ?? "").trim() === "") {
        problems.push(`${where}: a floor clause has to say something.`);
        continue;
      }
      if (clause.type === "hard") {
        if (choice.cedar === undefined || choice.instruction !== undefined) {
          problems.push(
            `${where}: a hard limit's choice has cedar (empty for no limit), and no instruction.`,
          );
          continue;
        }
        if (choice.cedar.trim() === "") continue;
        // A clause only takes away. One that permits could hand a resident, by a vote, something
        // the line never meant it to do.
        if (effect(choice.cedar) !== "forbid") {
          problems.push(`${where}: a limit has to be a forbid. Only the menu's permit gives.`);
          continue;
        }
        for (const problem of engine.check({ [clause.id]: choice.cedar })) {
          problems.push(`${where}: ${problem.slice(clause.id.length + 2)}`);
        }
      } else if (choice.instruction === undefined || choice.cedar !== undefined) {
        problems.push(`${where}: a soft limit's choice has an instruction, and no cedar.`);
      }
    }
  }
  return problems;
}
