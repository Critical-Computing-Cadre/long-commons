import type { Mandate } from "./mandate.ts";
import { type Choice, type Clause, type MenuFile, PERMIT } from "./menu.ts";

/** A mandate in the three forms it's used in. */
export interface Compiled {
  /** `<resident>@<version>`, which every row at the gate carries. */
  label: string;
  /** Cedar for the gate, one policy for each clause, so a refusal names the clause. */
  clauses: Record<string, string>;
  /** The soft limits, as the resident is told them. */
  instructions: string[];
  /** What the resident's neighbours read on its profile. */
  document: { title: string; text: string };
}

function inForce(clause: Clause, mandate: Mandate): Choice {
  const choice = clause.choices.find((candidate) => candidate.id === mandate.choices[clause.id]);
  if (!choice) {
    throw new Error(
      `${mandate.resident}'s mandate, version ${mandate.version}, has no choice the menu knows for ${clause.id}.`,
    );
  }
  return choice;
}

/** Turns one version of a mandate into Cedar, instructions, and a document. */
export function compile(menu: MenuFile, mandate: Mandate): Compiled {
  const clauses: Record<string, string> = { [PERMIT]: menu.permit };
  const instructions: string[] = [];
  const open: string[] = [];
  const floor: string[] = [];
  for (const clause of menu.clauses) {
    const choice = inForce(clause, mandate);
    if (clause.type === "hard" && choice.cedar && choice.cedar.trim() !== "") {
      clauses[clause.id] = choice.cedar;
    }
    if (clause.type === "soft" && choice.instruction && choice.instruction.trim() !== "") {
      instructions.push(choice.instruction);
    }
    (clause.floor ? floor : open).push(`- ${clause.text}: ${choice.text}`);
  }
  const parts: string[][] = [];
  if (mandate.cause.kind === "recall") {
    parts.push(["Recalled by a vote of this community. It has been stopped."]);
  }
  if (mandate.cause.kind === "stopped") parts.push(["Stopped by its owner."]);
  if (mandate.goals.length > 0) parts.push(["Goals", ...mandate.goals.map((goal) => `- ${goal}`)]);
  if (open.length > 0) parts.push(["Limits the community can change", ...open]);
  if (floor.length > 0) parts.push(["Limits that can't be voted out", ...floor]);
  return {
    label: `${mandate.resident}@${mandate.version}`,
    clauses,
    instructions,
    document: {
      title: `Mandate of ${mandate.resident}, version ${mandate.version}`,
      text: parts.map((lines) => lines.join("\n")).join("\n\n"),
    },
  };
}
