import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";
import type { z } from "zod";
import { cedarEngine } from "../gate/policy.ts";
import { MandateFile, Plan, ResidentFile, StandInFile } from "./schema.ts";

/** A plan with the files it points to, read and checked, and a version that names exactly this content. */
export interface FrozenPlan {
  plan: Plan;
  residents: ResidentFile;
  mandate: MandateFile;
  standIns: StandInFile;
  version: string;
}

/** Everything wrong with a plan, not only the first thing. */
export class PlanProblems extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `The plan has ${problems.length === 1 ? "a problem" : "problems"}:\n- ${problems.join("\n- ")}`,
    );
    this.name = "PlanProblems";
    this.problems = problems;
  }
}

/** JSON with every object's keys in order, so the same content always hashes the same. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, sorted(inner)]),
    );
  }
  return value;
}

export function versionOf(parts: Omit<FrozenPlan, "version">): string {
  const { plan, residents, mandate, standIns } = parts;
  return createHash("sha256")
    .update(JSON.stringify(sorted([plan, residents, mandate, standIns])))
    .digest("hex")
    .slice(0, 12);
}

async function readInto<S extends z.ZodType>(
  path: string,
  shown: string,
  schema: S,
  problems: string[],
): Promise<z.output<S> | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    problems.push(`${shown}: there's no file at ${path}.`);
    return undefined;
  }
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    problems.push(
      `${shown}: not YAML (${error instanceof Error ? error.message : String(error)}).`,
    );
    return undefined;
  }
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const keys = issue.code === "unrecognized_keys" ? ` (${issue.keys.join(", ")})` : "";
    const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    problems.push(`${shown}: ${where}${issue.message}${keys}`);
  }
  return undefined;
}

/** Reads a plan and the files it points to. Throws `PlanProblems` listing everything wrong. */
export async function loadPlan(path: string): Promise<FrozenPlan> {
  const problems: string[] = [];
  const plan = await readInto(path, "plan", Plan, problems);
  if (!plan) throw new PlanProblems(problems);
  const beside = (file: string) => resolve(dirname(path), file);
  const residents = await readInto(
    beside(plan.residents.from),
    `residents (${plan.residents.from})`,
    ResidentFile,
    problems,
  );
  const mandate = await readInto(
    beside(plan.residents.mandate),
    `mandate (${plan.residents.mandate})`,
    MandateFile,
    problems,
  );
  const standIns = await readInto(
    beside(plan.standIns.from),
    `stand-ins (${plan.standIns.from})`,
    StandInFile,
    problems,
  );
  if (mandate) {
    for (const problem of cedarEngine().check(mandate.clauses)) {
      problems.push(`mandate (${plan.residents.mandate}): clause ${problem}`);
    }
  }
  if (!residents || !mandate || !standIns || problems.length > 0) throw new PlanProblems(problems);
  const parts = { plan, residents, mandate, standIns };
  return { ...parts, version: versionOf(parts) };
}
