import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { uptime } from "node:os";
import { join } from "node:path";
import type { Seat } from "@long-commons/contract";
import type { RunPlace } from "../place/place.ts";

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
  /**
   * The command-line flags the run was started with (minds, platform, content check), so `resume`
   * carries on with the same ones.
   */
  flags?: Record<string, string>;
  /** By world key, the world's state and clock as the runner last read them. */
  seen?: Record<string, { state: string; now: string }>;
  /** By world key, the world's clock when the running checker last checked it. */
  checkedAt?: Record<string, string>;
  /** The machine's time at the end of the last pass. Only `status` reads it. */
  alive: string | null;
  /** Set when every world has closed or been skipped: the run is over. */
  finished: boolean;
}

const STATE = "state.json";
const LOCK = "run.lock";

export async function readState(place: RunPlace): Promise<RunState> {
  const text = await place.readText(STATE);
  if (text === null) {
    throw new Error(`${place.name} has no state.json, so it isn't a run made by launch or live.`);
  }
  return JSON.parse(text) as RunState;
}

/** Whether a run has state, which only a live or launched run has. */
export async function hasState(place: RunPlace): Promise<boolean> {
  return (await place.readText(STATE)) !== null;
}

export async function saveState(place: RunPlace, state: RunState): Promise<void> {
  await place.writeText(STATE, `${JSON.stringify(state, null, 2)}\n`);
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

/** When this machine last started, from how long it has been up. */
function bootedAt(): number {
  return Date.now() - uptime() * 1000;
}

/** A lock written before this machine last started was left by a process that can't be running. */
const BOOT_SLACK_MS = 120_000;

/**
 * The id of the process holding a run's lock, or null if nobody does. After a restart of the
 * machine, process ids are handed out again, so a lock from an earlier start is stale whatever its
 * id now names.
 */
export async function lockHolder(dir: string): Promise<number | null> {
  const text = await readFile(join(dir, LOCK), "utf8").catch(() => null);
  if (text === null) return null;
  let pid = Number.NaN;
  let booted: number | null = null;
  try {
    const parsed = JSON.parse(text) as { pid?: number; bootedAt?: string } | number;
    if (typeof parsed === "number") pid = parsed;
    else {
      pid = Number(parsed.pid);
      booted = parsed.bootedAt ? Date.parse(parsed.bootedAt) : null;
    }
  } catch {
    pid = Number.parseInt(text, 10);
  }
  if (!Number.isInteger(pid) || !alive(pid)) return null;
  if (booted !== null && Math.abs(booted - bootedAt()) > BOOT_SLACK_MS) return null;
  return pid;
}

/**
 * Takes a run's lock, so two processes never give the same residents turns. A lock left by a
 * process that has ended, or by an earlier start of the machine, is set aside and taken over.
 * Returns the function that lets it go.
 */
export async function takeLock(dir: string, pid = process.pid): Promise<() => Promise<void>> {
  const path = join(dir, LOCK);
  const record = `${JSON.stringify({ pid, bootedAt: new Date(bootedAt()).toISOString() })}\n`;
  // Created only if no lock is there, so of two processes starting at once only one gets it.
  const create = () =>
    writeFile(path, record, { flag: "wx" }).then(
      () => true,
      () => false,
    );
  if (!(await create())) {
    const holder = await lockHolder(dir);
    if (holder !== null && holder !== pid) {
      throw new Error(`Another process (${holder}) is running this run. Stop it first.`);
    }
    // A stale lock is set aside, and the lock made again.
    await rename(path, `${path}.${pid}.stale`).catch(() => {});
    await rm(`${path}.${pid}.stale`, { force: true });
    if (!(await create())) {
      throw new Error("Another process took this run's lock at the same moment. Stop it first.");
    }
  }
  return async () => {
    const mine = await readFile(path, "utf8").catch(() => "");
    if (mine === record) await rm(path, { force: true });
  };
}
