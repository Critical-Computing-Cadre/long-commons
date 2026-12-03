import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Seat } from "@long-commons/contract";
import { writeSafely } from "../store.ts";

/** One batch of a run's worlds: when it opens, and the link people arrive through. */
export interface BatchState {
  batch: number;
  opensAt: string;
  arrivalsCloseAt: string;
  closesAt: string;
  /** Waiting to be made, made with its link, or skipped because its time passed unmade. */
  status: "waiting" | "made" | "skipped";
  joinLink: string | null;
}

/**
 * What a real-time run has made, so a run started again makes none of it twice. Kept in the run's
 * folder as `state.json`, beside the run's files. It holds seats as the platform returned them,
 * and no credential: the gate acts for a seat with the study's grant.
 */
export interface RunState {
  /** How many times this run has been started: 1 at launch, plus one per resume. */
  life: number;
  mode: "live" | "human";
  batches: BatchState[];
  /** Every world made, by its row key. */
  worlds: Record<string, { worldId: string }>;
  /** Every seat made, by world key, then by its resident index. */
  seats: Record<string, Record<number, Seat>>;
  /** By world key, the last turn slot each resident took. */
  taken: Record<string, number[]>;
  /** What was being made when the run last stopped, if its answer wasn't saved. */
  making: { what: "world" | "seat" | "link"; key: string; index?: number } | null;
  /**
   * By `<world key>/<index>`, how many times a resident's seat was made again after one that may
   * have been made was removed. A removed seat keeps its username, so the new one has another.
   */
  remade?: Record<string, number>;
  /** The machine's time at the end of the last pass. Only `status` reads it. */
  alive: string | null;
  /** Set when every world has closed or been skipped: the run is over. */
  finished: boolean;
}

const STATE = "state.json";
const LOCK = "run.lock";

export async function readState(dir: string): Promise<RunState> {
  return JSON.parse(await readFile(join(dir, STATE), "utf8")) as RunState;
}

/** Whether a folder holds a run's state, which only a live or launched run has. */
export async function hasState(dir: string): Promise<boolean> {
  return readFile(join(dir, STATE), "utf8").then(
    () => true,
    () => false,
  );
}

export async function saveState(dir: string, state: RunState): Promise<void> {
  await writeSafely(join(dir, STATE), `${JSON.stringify(state, null, 2)}\n`);
}

/** Whether a process with this id is running. One we may not signal is running too. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The id of the process holding a run's lock, or null if nobody does. */
export async function lockHolder(dir: string): Promise<number | null> {
  const text = await readFile(join(dir, LOCK), "utf8").catch(() => null);
  const pid = text === null ? Number.NaN : Number.parseInt(text, 10);
  return Number.isInteger(pid) && alive(pid) ? pid : null;
}

/**
 * Takes a run's lock, so two processes never give the same residents turns. A lock left by a
 * process that has ended is taken over. Returns the function that lets it go.
 */
export async function takeLock(dir: string, pid = process.pid): Promise<() => Promise<void>> {
  const holder = await lockHolder(dir);
  if (holder !== null && holder !== pid) {
    throw new Error(`Another process (${holder}) is running this run. Stop it first.`);
  }
  await rm(join(dir, LOCK), { force: true });
  try {
    await writeFile(join(dir, LOCK), `${pid}\n`, { flag: "wx" });
  } catch {
    throw new Error("Another process took this run's lock at the same moment. Stop it first.");
  }
  return async () => {
    const text = await readFile(join(dir, LOCK), "utf8").catch(() => "");
    if (Number.parseInt(text, 10) === pid) await rm(join(dir, LOCK), { force: true });
  };
}
