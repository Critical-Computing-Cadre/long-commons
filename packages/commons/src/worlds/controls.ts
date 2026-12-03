import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeSafely } from "../store.ts";
import type { Spend } from "./spend.ts";

/**
 * The switches of a running run, as the commands left them. The runner only reads them. A person
 * sets them with `pause`, `unpause` and `budget`, and later from the admin app.
 */
export interface Controls {
  line: boolean;
  /** World keys paused. */
  worlds: string[];
  /** `<world key>/<username>` paused. */
  residents: string[];
  /** Budgets raised or lowered by hand, in dollars. Each replaces the plan's. */
  budgets: { world: Record<string, number>; line?: number };
}

/** One change to the switches, as it's logged. */
export interface ControlChange {
  /** The machine's time: a person's act, not part of any world's time. */
  at: string;
  by: string;
  why: string;
  what: "pause" | "unpause" | "budget";
  level: "line" | "world" | "resident";
  /** A world key, `<world key>/<username>`, or "" for the line. */
  target: string;
  dollars?: number;
}

const CONTROLS = "controls.json";
const CHANGES = "controls.jsonl";

const nothing = (): Controls => ({
  line: false,
  worlds: [],
  residents: [],
  budgets: { world: {} },
});

/**
 * The switches, rebuilt from every change in the log. Changes are only ever added to the log, a
 * line at a time, so two made at the same moment are both kept. A line that can't be read is
 * skipped.
 */
export async function readControls(dir: string): Promise<Controls> {
  const controls = nothing();
  for (const change of await readChanges(dir)) apply(controls, change);
  return controls;
}

export async function readChanges(dir: string): Promise<ControlChange[]> {
  const text = await readFile(join(dir, CHANGES), "utf8").catch(() => "");
  const changes: ControlChange[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      changes.push(JSON.parse(line) as ControlChange);
    } catch {
      // A line written in part, or by hand, is left out.
    }
  }
  return changes;
}

function apply(controls: Controls, change: ControlChange): void {
  const on = change.what === "pause";
  const toggle = (list: string[]) =>
    on ? [...new Set([...list, change.target])] : list.filter((each) => each !== change.target);
  if (change.what === "budget") {
    if (typeof change.dollars !== "number") return;
    if (change.level === "line") controls.budgets.line = change.dollars;
    else controls.budgets.world[change.target] = change.dollars;
  } else if (change.level === "line") {
    controls.line = on;
  } else if (change.level === "world") {
    controls.worlds = toggle(controls.worlds);
  } else {
    controls.residents = toggle(controls.residents);
  }
}

/**
 * Applies a change: it's added to the log, and `controls.json` is written again from the whole log,
 * for a person or the admin app to read.
 */
export async function changeControls(dir: string, change: ControlChange): Promise<Controls> {
  if (change.what === "budget" && change.dollars === undefined) {
    throw new Error("A budget needs an amount in dollars.");
  }
  await appendFile(join(dir, CHANGES), `${JSON.stringify(change)}\n`);
  const controls = await readControls(dir);
  await writeSafely(join(dir, CONTROLS), `${JSON.stringify(controls, null, 2)}\n`);
  return controls;
}

const dollars = (amount: number) => `$${amount.toFixed(2)}`;

/**
 * Why a resident is quiet, or null if it may take its turn. Each switch is its own: any one that's
 * on keeps it quiet, and turning one off never turns off another.
 */
export function quietBecause(opts: {
  controls: Controls;
  world: string;
  username: string;
  spent: Spend;
  budgets: { world?: number | undefined; line?: number | undefined };
}): string | null {
  const { controls, world, username, spent } = opts;
  if (controls.line) return "the line is paused";
  if (controls.worlds.includes(world)) return `${world} is paused`;
  if (controls.residents.includes(`${world}/${username}`)) return `${world}/${username} is paused`;
  const line = controls.budgets.line ?? opts.budgets.line;
  if (line !== undefined && spent.line >= line)
    return `the line's budget of ${dollars(line)} is spent`;
  const own = controls.budgets.world[world] ?? opts.budgets.world;
  if (own !== undefined && (spent.worlds[world] ?? 0) >= own) {
    return `${world}'s budget of ${dollars(own)} is spent`;
  }
  return null;
}
