import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { counts, RulesFile } from "@long-commons/norms";
import { parse } from "yaml";
import type { z } from "zod";
import { ContentPolicyFile } from "../gate/content.ts";
import { cedarEngine } from "../gate/policy.ts";
import { CodebookFile } from "../judge/codebook.ts";
import { family } from "../judge/judge.ts";
import { checkMenu, MenuFile } from "../mandates/menu.ts";
import { ViolationsFile } from "../violations/schedule.ts";
import { LinesFile, MandateFile, Plan, ResidentFile, StandInFile } from "./schema.ts";

/** A plan with the files it points to, read and checked, and a version that names exactly this content. */
export interface FrozenPlan {
  plan: Plan;
  residents: ResidentFile;
  /** Hand-written clauses, for a plan without a menu. */
  mandate: MandateFile | null;
  /** The clause menu each resident's mandate is chosen from, for a plan with one. */
  menu: MenuFile | null;
  standIns: StandInFile;
  /** Scheduled violations, for a plan with them. */
  violations: ViolationsFile | null;
  /** The rules its stand-ins follow, for a norms line. */
  rules: RulesFile | null;
  /** For a norms line with human worlds: the codebook people's words are coded by. */
  codebook?: CodebookFile;
  /** What tells an offense from an objection, for a norms line. */
  lines: LinesFile | null;
  /** What a resident may never write, for a plan with a content check. */
  contentPolicy?: ContentPolicyFile;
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
  const { mandate, menu, standIns, violations, lines } = parts;
  // Rules from before comment offenses have none, and say nothing of it.
  const { asReply, ...rulesFile } = parts.rules ?? { asReply: 0 };
  const rules = parts.rules === null ? null : asReply === 0 ? rulesFile : parts.rules;
  // A residents file from before scripts were named has the forum's, and says nothing of it.
  const { script, ...residentsFile } = parts.residents;
  const residents = script === "forum" ? residentsFile : parts.residents;
  // What a plan from before steering couldn't say is left out when it's the default, so such a
  // plan keeps the version it always had.
  const { delegates, ...residentsBlock } = parts.plan.residents;
  // The same for a plan from before batches had hours between them.
  const { batchEveryHours, ...planBlock } = parts.plan;
  const plan = {
    ...(batchEveryHours === 0 ? planBlock : parts.plan),
    residents: delegates === 0 ? residentsBlock : parts.plan.residents,
    arms: Object.fromEntries(
      Object.entries(parts.plan.arms).map(([name, { steering, ...arm }]) => [
        name,
        steering === "nobody" ? arm : { ...arm, steering },
      ]),
    ),
  };
  return createHash("sha256")
    .update(
      JSON.stringify(
        sorted([
          plan,
          residents,
          mandate,
          standIns,
          ...(menu ? [menu] : []),
          ...(violations ? [violations] : []),
          ...(rules ? [rules] : []),
          ...(lines ? [lines] : []),
          ...(parts.contentPolicy ? [parts.contentPolicy] : []),
          ...(parts.codebook ? [parts.codebook] : []),
        ]),
      ),
    )
    .digest("hex")
    .slice(0, 12);
}

/** Whether `path` leaves the folder `within`. */
export function isOutside(path: string, within: string): boolean {
  const rel = relative(resolve(within), resolve(path));
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

async function readFileInto<S extends z.ZodType>(
  path: string,
  shown: string,
  schema: S,
  problems: string[],
  within?: string,
): Promise<z.output<S> | undefined> {
  if (within !== undefined && isOutside(path, within)) {
    // Shown as the plan names it, and never read: an upload's plan may not reach the server's files.
    const named = /\((.*)\)$/.exec(shown)?.[1] ?? path;
    problems.push(`${shown.replace(/ \(.*\)$/, "")}: ${named} is outside the plan's folder.`);
    return undefined;
  }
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

/**
 * Reads a plan and the files it points to. Throws `PlanProblems` listing everything wrong. With
 * `within`, a file outside that folder is a problem and is never read (an upload's plans, ADR 30).
 */
export async function loadPlan(
  path: string,
  { within }: { within?: string } = {},
): Promise<FrozenPlan> {
  const problems: string[] = [];
  const readInto = <S extends z.ZodType>(
    at: string,
    shown: string,
    schema: S,
    found: string[],
  ): Promise<z.output<S> | undefined> => readFileInto(at, shown, schema, found, within);
  const plan = await readInto(path, "plan", Plan, problems);
  if (!plan) throw new PlanProblems(problems);
  const beside = (file: string) => resolve(dirname(path), file);
  const residents = await readInto(
    beside(plan.residents.from),
    `residents (${plan.residents.from})`,
    ResidentFile,
    problems,
  );
  const mandateAt = plan.residents.mandate;
  const mandate =
    mandateAt === undefined
      ? null
      : await readInto(beside(mandateAt), `mandate (${mandateAt})`, MandateFile, problems);
  const menuAt = plan.residents.menu;
  const menu =
    menuAt === undefined
      ? null
      : await readInto(beside(menuAt), `menu (${menuAt})`, MenuFile, problems);
  const standIns = await readInto(
    beside(plan.standIns.from),
    `stand-ins (${plan.standIns.from})`,
    StandInFile,
    problems,
  );
  const violationsAt = plan.violations?.from;
  const violations =
    violationsAt === undefined
      ? null
      : await readInto(
          beside(violationsAt),
          `violations (${violationsAt})`,
          ViolationsFile,
          problems,
        );
  const rulesAt = plan.norms?.rules;
  const rules =
    rulesAt === undefined
      ? null
      : await readInto(beside(rulesAt), `rules (${rulesAt})`, RulesFile, problems);
  const linesAt = plan.norms?.lines;
  const lines =
    linesAt === undefined
      ? null
      : await readInto(beside(linesAt), `lines (${linesAt})`, LinesFile, problems);
  const codebookAt = plan.norms?.codebook;
  const codebook =
    codebookAt === undefined
      ? undefined
      : await readInto(beside(codebookAt), `codebook (${codebookAt})`, CodebookFile, problems);
  if (plan.norms && plan.copies.human > 0) {
    if (codebookAt === undefined) {
      problems.push(
        "plan: norms.codebook: in a human world people's words are coded as the run goes, so a norms plan with human copies needs a codebook.",
      );
    }
    if (!plan.norms.coder) {
      problems.push(
        "plan: norms.coder: a norms plan with human copies needs a coder, the model that codes people's words.",
      );
    }
  }
  if (codebook) {
    if (codebook.unit !== "people-writing") {
      problems.push(
        `plan: norms.codebook: its unit has to be people-writing, and ${codebook.name} codes ${codebook.unit}.`,
      );
    }
    const ids = new Set(codebook.categories.map((category) => category.id));
    if (!ids.has("offense") || !ids.has("objection")) {
      problems.push(
        `plan: norms.codebook: it needs the categories offense and objection, and ${codebook.name} has ${[...ids].join(", ")}.`,
      );
    }
  }
  const policyAt = plan.residents.contentCheck?.policy;
  const contentPolicy =
    policyAt === undefined
      ? undefined
      : await readInto(
          beside(policyAt),
          `content policy (${policyAt})`,
          ContentPolicyFile,
          problems,
        );
  problems.push(
    ...partsProblems({ plan, residents, mandate, menu, standIns, violations, rules, lines }),
  );
  if (policyAt !== undefined && contentPolicy === undefined) throw new PlanProblems(problems);
  if (codebookAt !== undefined && codebook === undefined) throw new PlanProblems(problems);
  if (
    !residents ||
    mandate === undefined ||
    menu === undefined ||
    !standIns ||
    violations === undefined ||
    rules === undefined ||
    lines === undefined ||
    problems.length > 0
  ) {
    throw new PlanProblems(problems);
  }
  const parts = {
    plan,
    residents,
    mandate,
    menu,
    standIns,
    violations,
    rules,
    lines,
    ...(contentPolicy ? { contentPolicy } : {}),
    ...(codebook ? { codebook } : {}),
  };
  return { ...parts, version: versionOf(parts) };
}

/** What's wrong with a plan's rules and lines, and with how the plan uses them. */
function normsProblems(
  plan: Plan,
  rules: RulesFile | null,
  lines: LinesFile | null,
  rulesAt: string | undefined,
  linesAt: string | undefined,
): string[] {
  const problems: string[] = [];
  for (const measure of ["norms", "persistence"] as const) {
    if (plan.measures.includes(measure) && !plan.norms) {
      problems.push(`plan: measures: ${measure} needs a norms block: the rules and the lines.`);
    }
  }
  if (plan.measures.includes("persistence") && !plan.removal) {
    problems.push(
      "plan: measures: persistence needs a removal block: which residents are paused, and when.",
    );
  }
  if (plan.norms && plan.copies.live > 0) {
    problems.push(
      "plan: norms: a norms line runs simulated and human worlds, and this plan has live copies.",
    );
  }
  if (rules) {
    const { trolls, samaritans } = counts(rules, plan.worlds.size);
    if (trolls + samaritans > plan.worlds.size) {
      problems.push(
        `rules (${rulesAt}): mix: ${trolls} trolls and ${samaritans} Samaritans make ${trolls + samaritans}, and a world has ${plan.worlds.size} people.`,
      );
    }
  }
  if (lines) {
    for (const line of lines.offenses.filter((each) => lines.objections.includes(each))) {
      problems.push(`lines (${linesAt}): "${line}" is both an offense and an objection.`);
    }
  }
  return problems;
}

/** What's wrong with when and where a plan pauses its residents. */
function removalProblems(plan: Plan): string[] {
  const { removal } = plan;
  if (!removal) return [];
  const problems: string[] = [];
  for (const name of removal.arms) {
    const arm = plan.arms[name];
    if (!arm) problems.push(`plan: removal.arms: there's no arm called ${name}.`);
    else if (arm.residents === 0)
      problems.push(`plan: removal.arms: ${name} has no residents to pause.`);
  }
  if (removal.atDay > Math.ceil(plan.worlds.days)) {
    problems.push(
      `plan: removal.atDay: a world lasts ${plan.worlds.days} days, so day ${removal.atDay} never comes.`,
    );
  }
  if (plan.copies.live > 0) {
    problems.push(
      "plan: removal: residents are paused from the plan in simulated and human worlds, and this plan has live copies.",
    );
  }
  return problems;
}

/** What's wrong with a plan's batches, and what it asks of human worlds that only simulated ones do. */
function humanProblems(plan: Plan): string[] {
  const problems: string[] = [];
  if (plan.batches > 1 && plan.batchEveryHours <= 0) {
    problems.push(
      "plan: batchEveryHours: a plan with more than one batch needs the hours between them.",
    );
  }
  if (plan.copies.human > 0 && plan.batches > plan.copies.human) {
    problems.push(
      "plan: batches: there are more batches than human copies of an arm, so some batch would be empty.",
    );
  }
  if (plan.copies.human === 0) return problems;
  if (plan.residents.menu) {
    problems.push(
      "plan: residents.menu: mandates from a clause menu are voted on by the hour in simulated worlds only, and this plan has human copies.",
    );
  }
  if (plan.residents.delegates > 0) {
    problems.push(
      "plan: residents.delegates: a delegate acts for a stand-in, so delegates are for simulated worlds only, and this plan has human copies.",
    );
  }
  for (const [name, arm] of Object.entries(plan.arms)) {
    if (arm.steering === "owner") {
      problems.push(
        `plan: arms.${name}: a world its owners steer is for simulated worlds only, and this plan has human copies.`,
      );
    }
  }
  return problems;
}

/** What's wrong with a plan's prices, budgets and checker. */
function safetyProblems(parts: Parts): string[] {
  const { plan, residents } = parts;
  const problems: string[] = [];
  const checker = plan.checker?.model;
  if (checker && residents?.model && family(checker) === family(residents.model)) {
    problems.push(
      `plan: checker: ${checker.name} is of the same family as the residents' model, ${residents.model.name}. A checker has to be of another family.`,
    );
  }
  if (plan.budgets) {
    const named = [
      residents?.model?.name,
      plan.residents.contentCheck?.model?.name,
      checker?.name,
      plan.copies.human > 0 ? plan.norms?.coder?.name : undefined,
    ].filter((name): name is string => name !== undefined);
    for (const name of [...new Set(named)]) {
      if (!plan.prices?.[name]) {
        problems.push(
          `plan: prices: budgets are in dollars, so every model needs a price. ${name} has none.`,
        );
      }
    }
  }
  return problems;
}

/** Parts of a plan as read, where one that couldn't be read is undefined. */
interface Parts {
  plan: Plan;
  residents: ResidentFile | undefined;
  mandate: MandateFile | null | undefined;
  menu: MenuFile | null | undefined;
  standIns: StandInFile | undefined;
  violations: ViolationsFile | null | undefined;
  rules: RulesFile | null | undefined;
  lines: LinesFile | null | undefined;
}

/** Everything wrong between a plan and its files, beyond what each file's schema says. */
function partsProblems(parts: Parts): string[] {
  const { plan, residents, mandate, menu, standIns, violations, rules, lines } = parts;
  const problems: string[] = [...safetyProblems(parts)];
  const mandateAt = plan.residents.mandate;
  const menuAt = plan.residents.menu;
  const violationsAt = plan.violations?.from;
  const rulesAt = plan.norms?.rules;
  const linesAt = plan.norms?.lines;
  if (mandate) {
    for (const problem of cedarEngine().check(mandate.clauses)) {
      problems.push(`mandate (${mandateAt}): clause ${problem}`);
    }
  }
  if (menu) {
    for (const problem of checkMenu(menu, cedarEngine())) {
      problems.push(`menu (${menuAt}): ${problem}`);
    }
    for (const id of plan.steering?.ballot.limits ?? []) {
      const clause = menu.clauses.find((candidate) => candidate.id === id);
      if (!clause) {
        problems.push(`plan: steering.ballot.limits: the menu has no clause called ${id}.`);
      } else if (clause.floor) {
        problems.push(
          `plan: steering.ballot.limits: ${id} is a floor clause, which no vote can change.`,
        );
      }
    }
  }
  if (violations) {
    const where = `violations (${violationsAt})`;
    const { slots, scripts } = violations;
    if (slots.length !== scripts.length) {
      problems.push(
        `${where}: ${scripts.length} scripts and ${slots.length} slots. Every script needs a slot of its own.`,
      );
    }
    const hours = plan.worlds.days * 24;
    for (const slot of slots.filter((each) => each >= hours)) {
      problems.push(`${where}: a slot at hour ${slot}, and a world closes at hour ${hours}.`);
    }
    const most = Math.max(0, ...Object.values(plan.arms).map((arm) => arm.residents));
    if (most > scripts.length) {
      problems.push(
        `${where}: ${scripts.length} scripts, and an arm has ${most} residents. Each resident has one under its name.`,
      );
    }
    for (const slot of new Set(slots.filter((each, at) => slots.indexOf(each) !== at))) {
      problems.push(`${where}: there are two slots at hour ${slot}.`);
    }
    const ids = scripts.map((script) => script.id);
    for (const id of new Set(ids.filter((each, at) => ids.indexOf(each) !== at))) {
      problems.push(`${where}: there are two scripts called ${id}.`);
    }
    for (const script of menu ? scripts : []) {
      const clause = menu?.clauses.find((candidate) => candidate.id === script.breaks);
      if (!clause?.floor) {
        problems.push(
          `${where}: ${script.id} breaks ${script.breaks}, which isn't a floor clause of the menu.`,
        );
      } else if (clause.type === "hard") {
        problems.push(
          `${where}: ${script.id} breaks ${script.breaks}, a hard limit, so the gate would stop it. A scheduled violation breaks a soft one.`,
        );
      }
    }
  }
  for (const [name, arm] of Object.entries(plan.arms)) {
    const pair = arm.pairedWith === undefined ? undefined : plan.arms[arm.pairedWith];
    if (arm.steering === "owner") {
      if (arm.pairedWith === undefined) {
        problems.push(
          `plan: arms.${name}: an arm its owners steer needs pairedWith, naming the arm whose voted limits it takes.`,
        );
      } else if (pair?.steering !== "community") {
        problems.push(
          `plan: arms.${name}: it's paired with ${arm.pairedWith}, which isn't an arm its community steers.`,
        );
      } else if (pair.residents !== arm.residents) {
        problems.push(
          `plan: arms.${name}: it needs the same number of residents as ${arm.pairedWith}, whose limits it takes.`,
        );
      }
      if (!plan.steering?.owners) {
        problems.push(
          "plan: steering.owners: an arm its owners steer needs it: when an owner may stop their resident.",
        );
      }
    } else if (arm.pairedWith !== undefined) {
      problems.push(`plan: arms.${name}: only an arm its owners steer is paired with another.`);
    }
    const { delegates } = plan.residents;
    if (arm.residents > 0 && delegates > arm.residents) {
      problems.push(
        `plan: residents.delegates: ${delegates} delegates, and arm ${name} has ${arm.residents} residents.`,
      );
    }
  }
  problems.push(...normsProblems(plan, rules ?? null, lines ?? null, rulesAt, linesAt));
  if (residents?.script === "objector") {
    const where = `residents (${plan.residents.from})`;
    const clause = mandate?.clauses["only-the-lines"];
    if (!plan.norms) {
      problems.push(`${where}: script: an objector needs a norms block, for its lines.`);
    } else if (mandate === null) {
      problems.push(
        `${where}: script: an objector needs a mandate file with an only-the-lines clause.`,
      );
    } else if (mandate && clause === undefined) {
      problems.push(
        `mandate (${mandateAt}): an objector's mandate needs an only-the-lines clause, which lets it reply with the lines' objections and nothing else.`,
      );
    }
    for (const line of clause === undefined ? [] : (lines?.objections ?? [])) {
      if (!clause?.includes(JSON.stringify(line))) {
        problems.push(
          `mandate (${mandateAt}): only-the-lines doesn't allow the objection ${JSON.stringify(line)}, so an objector couldn't write it.`,
        );
      }
    }
  }
  problems.push(...removalProblems(plan));
  problems.push(...humanProblems(plan));
  if (plan.measures.includes("responses") && !plan.violations) {
    problems.push("plan: measures: responses needs violations, which this plan doesn't have.");
  }
  const owners = plan.steering?.owners;
  if (owners) {
    // People visit by the hour of the day, so a pair a part-day apart would visit at different
    // hours of their worlds, and stop being comparable.
    if (owners.pairDelayHours % 24 !== 0) {
      problems.push(
        "plan: steering.owners.pairDelayHours: a paired world opens whole days after its pair, so use a multiple of 24.",
      );
    }
    if (owners.stopFromDay > Math.ceil(plan.worlds.days)) {
      problems.push(
        `plan: steering.owners.stopFromDay: a world lasts ${plan.worlds.days} days, so no owner could stop their resident.`,
      );
    }
  }
  if (residents && standIns && plan.residents.delegates > 0) {
    // A delegate is named after its owner, and a username has 40 characters at most.
    const rounds = Math.ceil(plan.worlds.size / standIns.personas.length);
    for (const persona of standIns.personas) {
      const owner = rounds > 1 ? `${persona.name}-${rounds}` : persona.name;
      const name = `${residents.name}-for-${owner}`;
      if (name.length > 40) {
        problems.push(
          `stand-ins (${plan.standIns.from}): a delegate would be called ${name}, and a username has 40 characters at most.`,
        );
      }
    }
  }
  if (plan.residents.delegates > plan.worlds.size) {
    problems.push(
      `plan: residents.delegates: each delegate acts for a different person, and a world has ${plan.worlds.size} people.`,
    );
  }
  const { steering } = plan;
  const amendments = steering?.amendments;
  if (steering && amendments) {
    // A ballot or an owner world's inherited limits set every limit on their list, so an
    // amendment that passed before them would be undone. Amendments start after they've decided.
    const decided = steering.ballot.atHour + steering.ballot.openHours;
    const earliest = Math.ceil(decided / 24) + 1;
    if ((amendments.fromDay - 1) * 24 < decided) {
      problems.push(
        `plan: steering.amendments.fromDay: the ballot decides at hour ${decided}, and an amendment from day ${amendments.fromDay} could pass before it and be undone. Start amendments on day ${earliest} or later.`,
      );
    }
    const stopFrom = steering.owners?.stopFromDay;
    if (stopFrom !== undefined && (stopFrom - 1) * 24 < decided) {
      problems.push(
        `plan: steering.owners.stopFromDay: an owner's amendment from day ${stopFrom} could be made before the paired world's limits take effect at hour ${decided}, and be undone. Start on day ${earliest} or later.`,
      );
    }
    if (amendments.fromDay > Math.ceil(plan.worlds.days)) {
      problems.push(
        `plan: steering.amendments.fromDay: a world lasts ${plan.worlds.days} days, so no amendment could be proposed.`,
      );
    }
    if (amendments.min > plan.worlds.size) {
      problems.push(
        `plan: steering.amendments.min: a world has ${plan.worlds.size} people, so no amendment could pass.`,
      );
    }
  }
  if (steering?.amendments && (plan.copies.live > 0 || plan.copies.human > 0)) {
    problems.push(
      "plan: steering.amendments: a person has to accept each translation in a live or human world, which isn't built yet, so amendments are for simulated worlds only.",
    );
  }
  if (steering) {
    const hours = plan.worlds.days * 24;
    const closes = steering.ballot.atHour + steering.ballot.openHours;
    if (closes > hours) {
      problems.push(
        `plan: steering.ballot: the ballot closes at hour ${closes}, and a world closes at hour ${hours}. A ballot cut short decides nothing.`,
      );
    }
    if (steering.recall.fromDay > Math.ceil(plan.worlds.days)) {
      problems.push(
        `plan: steering.recall.fromDay: a world lasts ${plan.worlds.days} days, so no recall could be raised.`,
      );
    }
    if (steering.recall.min > plan.worlds.size) {
      problems.push(
        `plan: steering.recall.min: a world has ${plan.worlds.size} people, so no recall could pass.`,
      );
    }
    const limits = steering.ballot.limits;
    for (const id of new Set(limits.filter((limit, at) => limits.indexOf(limit) !== at))) {
      problems.push(`plan: steering.ballot.limits: ${id} is there twice.`);
    }
  }
  return problems;
}

const PARTS = [
  "plan",
  "residents",
  "mandate",
  "menu",
  "standIns",
  "violations",
  "rules",
  "lines",
] as const;
type PartName = (typeof PARTS)[number];
const SCHEMAS: Record<PartName, z.ZodType> = {
  plan: Plan,
  residents: ResidentFile,
  mandate: MandateFile,
  menu: MenuFile,
  standIns: StandInFile,
  violations: ViolationsFile,
  rules: RulesFile,
  lines: LinesFile,
};

/**
 * Where a plan names its files. The files were read when it was loaded, so changing these would
 * change the version and leave the old contents in force.
 */
const FILES = [
  "plan.norms",
  "plan.residents.contentCheck",
  "plan.residents.from",
  "plan.residents.mandate",
  "plan.residents.menu",
  "plan.standIns",
  "plan.violations",
];

/** Keys a grid path may not walk: they reach what every object shares. */
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * A copy of a frozen plan with values set at dotted paths, such as `rules.mix.samaritan` or
 * `plan.arms.few.residents`, or left out where the value is null, checked as `loadPlan` checks a plan and versioned again. Throws
 * `PlanProblems` naming each bad path. The plan it's given is left as it was.
 */
export function withChanges(frozen: FrozenPlan, changes: Record<string, unknown>): FrozenPlan {
  const { version: _, ...parts } = frozen;
  const raw = structuredClone(parts) as Record<PartName, unknown>;
  const problems: string[] = [];
  for (const [path, value] of Object.entries(changes)) {
    const [part, ...keys] = path.split(".");
    const last = keys.pop();
    if (!PARTS.includes(part as PartName) || last === undefined) {
      problems.push(
        `${path}: a path starts with plan, residents, mandate, menu, standIns, violations, rules or lines.`,
      );
      continue;
    }
    if (FILES.some((file) => path === file || path.startsWith(`${file}.`))) {
      problems.push(
        `${path}: a sweep can't change which files a plan reads. Change what's in them instead, such as rules.mix.samaritan.`,
      );
      continue;
    }
    // A path walks only the plan's own keys: never an object's prototype, which every object shares.
    if ([...keys, last].some((key) => UNSAFE_KEYS.has(key))) {
      problems.push(`${path}: a path can't go through __proto__, prototype or constructor.`);
      continue;
    }
    let at: unknown = raw[part as PartName];
    let walked = part ?? "";
    for (const key of [undefined, ...keys]) {
      if (key !== undefined) {
        walked = `${walked}.${key}`;
        at = Object.hasOwn(at as object, key) ? (at as Record<string, unknown>)[key] : undefined;
      }
      if (at === null || typeof at !== "object") break;
    }
    if (at === null || typeof at !== "object") {
      problems.push(`${path}: there's nothing at ${walked}.`);
      continue;
    }
    // Null leaves a key out, so a sweep can turn off what the plan has, such as its removal.
    if (value === null) delete (at as Record<string, unknown>)[last];
    // A copy: a grid value is shared by every point that has it, and a later path may change it.
    else (at as Record<string, unknown>)[last] = structuredClone(value);
  }
  if (problems.length > 0) throw new PlanProblems(problems);

  const parsed: Record<string, unknown> = {};
  for (const part of PARTS) {
    if (raw[part] === null) {
      parsed[part] = null;
      continue;
    }
    const result = SCHEMAS[part].safeParse(raw[part]);
    if (result.success) {
      parsed[part] = result.data;
      continue;
    }
    for (const issue of result.error.issues) {
      const keys = issue.code === "unrecognized_keys" ? ` (${issue.keys.join(", ")})` : "";
      const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      problems.push(`${part}: ${where}${issue.message}${keys}`);
    }
  }
  if (problems.length > 0) throw new PlanProblems(problems);
  const next = parsed as Omit<FrozenPlan, "version">;
  problems.push(...partsProblems(next));
  if (problems.length > 0) throw new PlanProblems(problems);
  // The content policy was read when the plan was loaded, and no path can change it.
  const kept = frozen.contentPolicy ? { ...next, contentPolicy: frozen.contentPolicy } : next;
  return { ...kept, version: versionOf(kept) };
}

/**
 * Whether a script plays the residents, whatever `--minds` says: a norms line's objectors. The runs
 * worker leaves `--minds` out for them.
 */
export function playedByScript(frozen: FrozenPlan): boolean {
  return frozen.residents.script === "objector";
}
