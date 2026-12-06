import { type CommonsClient, CommonsRefusal } from "@long-commons/contract";
import { writeReviewCsv } from "../admin/review.ts";
import type { ContentCheck } from "../gate/content.ts";
import { createGate } from "../gate/gate.ts";
import { cedarEngine, type PolicyEngine } from "../gate/policy.ts";
import { checkRun } from "../judge/check.ts";
import { codeRun, itemsToCode } from "../judge/code.ts";
import { type CodebookFile, codebookId } from "../judge/codebook.ts";
import { type Mind, rng } from "../minds/mind.ts";
import type { Model } from "../minds/model.ts";
import type { RunPlace } from "../place/place.ts";
import type { FrozenPlan } from "../plan/load.ts";
import type { ModelRef } from "../plan/schema.ts";
import { table, type WorldRow } from "../plan/table.ts";
import type { RunStore, WorldRecord } from "../store.ts";
import { type Controls, quietBecause, readControls } from "./controls.ts";
import {
  checkPlatform,
  type Member,
  makeResidentSeat,
  readRecord,
  residentMember,
} from "./manager.ts";
import { type Spend, spendOf } from "./spend.ts";
import { type BatchState, hasState, type RunState, readState, saveState } from "./state.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long to wait before asking a platform again that didn't answer. The last one repeats. */
const RETRY_MS = [5_000, 15_000, 60_000];
/** The longest the run goes without reading each world's record. */
const LONGEST_WAIT_MS = 30_000;
/** How many times the coder may fail on one item before it's marked unclear. */
const CODE_TRIES = 3;
/** How long before a batch opens its worlds are made. */
const MADE_AHEAD_MS = HOUR;

/** Waits on the machine's clock, and returns early if the run is stopped. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export interface RunnerOptions {
  frozen: FrozenPlan;
  client: CommonsClient;
  store: RunStore;
  minds: { resident: Mind };
  /** Where the run is kept. It's saved after every turn and every reading of the record. */
  place: RunPlace;
  state: RunState;
  policy?: PolicyEngine;
  /** Checks every line a resident writes before people see it. */
  content?: ContentCheck;
  /**
   * The machine's present: for when to wait, when a batch is made, whether one is late, and the
   * run's sign of life. Never for anything a result depends on.
   */
  now?: () => Date;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Stops the run after the turn in hand. */
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** Called once a batch's link is made. */
  onLink?: (batch: { batch: number; joinLink: string; opensAt: string; closesAt: string }) => void;
  /** The longest wait between readings of the record. 30 seconds unless a test says. */
  longestWaitMs?: number;
  /**
   * A checker that judges residents' acts against their soft limits while the run goes, every
   * so many minutes of each world's clock, and once more when it closes.
   */
  checker?: { model: Model; modelRef: ModelRef | null; everyMinutes: number };
  /**
   * For a norms line's human worlds: the coder and codebook that code people's words as the run
   * goes, before residents take their turns, so the objectors answer by the codes.
   */
  coder?: { model: Model; codebook: CodebookFile };
}

export interface RunnerResult {
  /** Worlds still running on the platform when the run was stopped. */
  stillOpen: string[];
  /** Worlds the run left because the platform refused to show them any more. */
  lost: string[];
  /** Batches skipped because their time passed before they were made. */
  skipped: number[];
}

/** The worlds a run of this mode gives turns to. */
function rowsFor(frozen: FrozenPlan, mode: RunState["mode"]): WorldRow[] {
  return table(frozen).filter((row) => row.mode === mode);
}

/** A world's batch. A live world is in the run's one batch. */
const batchOf = (row: WorldRow) => row.batch ?? 1;

/** A new run's state: its batches and their times, with nothing made yet. */
export function newState(frozen: FrozenPlan, mode: RunState["mode"], now: Date): RunState {
  const batches: BatchState[] = [];
  if (mode === "live") {
    const { live } = frozen.plan;
    if (!live) throw new Error("This plan has no live block.");
    // Every world opens at the same moment, so they differ only in what the plan says they do.
    const opens = now.getTime() + live.leadSeconds * 1000;
    batches.push({
      batch: 1,
      opensAt: new Date(opens).toISOString(),
      arrivalsCloseAt: new Date(opens + live.arrivalsCloseMinutes * MINUTE).toISOString(),
      closesAt: new Date(opens + live.minutes * MINUTE).toISOString(),
      status: "waiting",
      joinLink: null,
    });
  } else {
    const rows = rowsFor(frozen, "human");
    for (let batch = 1; batch <= frozen.plan.batches; batch++) {
      const row = rows.find((each) => each.batch === batch);
      if (!row) continue;
      const { opensAt, arrivalsCloseAt, closesAt } = row;
      batches.push({
        batch,
        opensAt,
        arrivalsCloseAt,
        closesAt,
        status: "waiting",
        joinLink: null,
      });
    }
  }
  return {
    life: 1,
    mode,
    batches,
    worlds: {},
    seats: {},
    taken: {},
    making: null,
    alive: null,
    finished: false,
  };
}

/**
 * Runs a plan's real-time worlds: live ones for minutes, or human ones for days, in batches. Each
 * batch's worlds are made shortly before it opens, with a join link for the batch. Residents take
 * turns by their world's clock until every world has closed.
 *
 * Everything made is noted in the state before the platform is asked, and saved once it answers,
 * so a run started again with the same state makes nothing twice. The run's folder is saved after
 * every turn and every reading of the record, withdrawals included.
 *
 * A platform that doesn't answer is asked again, for as long as it takes: people may be in these
 * worlds, and the run doesn't give up on them. Stopping the run leaves the worlds as they are.
 */
export async function runWorlds(opts: RunnerOptions): Promise<RunnerResult> {
  const { frozen, minds, store, signal, state, place } = opts;
  const log = opts.log ?? (() => {});
  const wait = opts.wait ?? sleep;
  const machineNow = opts.now ?? (() => new Date());
  const longest = opts.longestWaitMs ?? LONGEST_WAIT_MS;
  const rows = rowsFor(frozen, state.mode);
  if (rows.length === 0) throw new Error(`This plan has no ${state.mode} worlds to run.`);
  // Steering runs on a world's hours, which only the simulated manager counts so far.
  if (frozen.menu) {
    throw new Error(
      "A plan whose residents have a clause menu can't run in real time yet. Run its simulated worlds.",
    );
  }
  const every =
    state.mode === "live"
      ? (frozen.plan.live?.turnEveryMinutes ?? 1) * MINUTE
      : frozen.residents.everyHours * HOUR;

  /**
   * Asks until the platform answers. A refusal is an answer, except one that says it was asked too
   * often. Gives up only when stopped.
   */
  async function steady<T>(
    what: string,
    ask: () => Promise<T>,
    only: "asked-too-often" | "anything" = "anything",
  ): Promise<T | undefined> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await ask();
      } catch (error) {
        // Asked too often is "not now", whatever code comes with it. Any other refusal is final.
        const later = error instanceof CommonsRefusal && error.status === 429;
        if (error instanceof CommonsRefusal && !later) throw error;
        // Making a world or a seat twice would be worse than stopping, so while setting up only
        // "asked too often" is asked again: the platform says nothing was done.
        if (only === "asked-too-often" && !later) throw error;
        if (signal?.aborted) return undefined;
        const ms = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)] ?? 60_000;
        const why = error instanceof Error ? error.message : String(error);
        log(`${what}: no answer (${why}). Trying again in ${ms / 1000}s.`);
        await wait(ms, signal);
      }
    }
  }

  /** The same client, waiting and asking again when the platform says it was asked too often. */
  const patient = new Proxy(opts.client, {
    get(target, name, receiver) {
      const method = Reflect.get(target, name, receiver);
      if (typeof method !== "function") return method;
      return async (...args: unknown[]) => {
        const answer = await steady(
          String(name),
          () => method.apply(target, args),
          "asked-too-often",
        );
        if (answer === undefined) throw new Error("The run was stopped.");
        return answer;
      };
    },
  }) as CommonsClient;

  await checkPlatform(patient, ["worlds", "seats", "record"], `a ${state.mode} line`, log);

  const nows = new Map<string, Date>();
  const gate = createGate({
    client: patient,
    policy: opts.policy ?? cedarEngine(),
    store,
    life: state.life,
    ...(opts.content ? { content: opts.content } : {}),
    now: (worldId) => {
      const now = nows.get(worldId);
      if (!now) throw new Error(`World ${worldId} isn't one this run made.`);
      return now;
    },
  });

  const save = async () => {
    await place.save(store);
    await saveState(place, state);
  };

  // The switches a person sets, and what's been spent, read again before every turn.
  const prices = frozen.plan.prices ?? {};
  const budgets = frozen.plan.budgets ?? {};
  let controls: Controls = await readControls(place);
  let spent: Spend = spendOf(store, prices);
  const refresh = async () => {
    // A switch that can't be read keeps the last ones read: the run never leaves a world for it.
    controls = await readControls(place).catch((error: unknown) => {
      log(`The switches couldn't be read (${error instanceof Error ? error.message : error}).`);
      return controls;
    });
    spent = spendOf(store, prices);
    if (spent.unpriced.length > 0 && !warnedUnpriced) {
      warnedUnpriced = true;
      log(`Calls to ${spent.unpriced.join(", ")} have no price, so they aren't in the spend.`);
    }
  };
  let warnedUnpriced = false;
  /** Residents quiet now, by seat, with why. */
  const quiet = new Map<string, string>();

  /**
   * Writes the review queue from the checks, with every decision made so far, the admin app's
   * included, and keeping what a person wrote in it. A reason a withdrawal emptied is empty here
   * from the next pass.
   */
  const writeReview = async () => {
    if (store.checks.length === 0) return;
    await writeReviewCsv(place, store);
  };

  interface Running {
    world: WorldRecord;
    members: Member[];
    closed: boolean;
    /** Set when the platform refused to show this world any more. */
    lost: boolean;
  }
  const running = new Map<string, Running>();
  const batchState = (row: WorldRow) => {
    const found = state.batches.find((each) => each.batch === batchOf(row));
    if (!found) throw new Error(`${row.key} is in no batch of this run.`);
    return found;
  };

  /** A world this run made, as the store keeps it: its row with the times it was made with. */
  const recordOf = (row: WorldRow, worldId: string): WorldRecord => {
    const kept = store.worlds.find((world) => world.worldId === worldId);
    if (kept) return kept;
    const { opensAt, arrivalsCloseAt, closesAt } = batchState(row);
    const world: WorldRecord = {
      ...row,
      opensAt,
      arrivalsCloseAt,
      closesAt,
      worldId,
      line: frozen.plan.line,
      planVersion: frozen.version,
    };
    store.worlds.push(world);
    return world;
  };

  /** A seat this run made, let in at the gate, with the record the store keeps of it. */
  const memberOf = async (row: WorldRow, index: number): Promise<Member> => {
    const seat = state.seats[row.key]?.[index];
    if (!seat) throw new Error(`${row.key} has no resident ${index + 1}.`);
    const member = await residentMember(seat, row, index, frozen, gate);
    const kept = store.members.find((each) => each.seatId === seat.id);
    if (kept) member.record = kept;
    else store.members.push(member.record);
    return member;
  };

  /** Makes what a batch still lacks: its worlds, their residents, and its link. */
  async function makeBatch(batch: BatchState): Promise<void> {
    const { opensAt, arrivalsCloseAt, closesAt } = batch;
    for (const row of rows.filter((each) => batchOf(each) === batch.batch)) {
      if (signal?.aborted) return;
      if (!state.worlds[row.key]) {
        state.making = { what: "world", key: row.key };
        await saveState(place, state);
        const made = await patient.makeWorld({
          studyVersion: frozen.plan.community.version,
          arm: row.arm,
          values: row.values,
          size: frozen.plan.worlds.size,
          opensAt,
          arrivalsCloseAt,
          closesAt,
          simulated: false,
        });
        state.worlds[row.key] = { worldId: made.id };
        state.making = null;
        recordOf(row, made.id);
        nows.set(made.id, new Date(made.now));
        await save();
      }
      const { worldId } = state.worlds[row.key] ?? { worldId: "" };
      const seats = state.seats[row.key] ?? {};
      state.seats[row.key] = seats;
      for (let index = 0; index < row.residents; index++) {
        if (seats[index]) continue;
        if (signal?.aborted) return;
        state.making = { what: "seat", key: row.key, index };
        await saveState(place, state);
        const again = state.remade?.[`${row.key}/${index}`] ?? 0;
        seats[index] = await makeResidentSeat(patient, worldId, frozen, index, undefined, again);
        state.making = null;
        await saveState(place, state);
      }
      const seen = running.get(row.key);
      if (!seen) {
        await start(row);
        log(`${row.key}: made, ${row.residents} residents`);
      }
    }
    if (signal?.aborted) return;
    if (batch.joinLink === null) {
      state.making = { what: "link", key: `batch-${batch.batch}` };
      await saveState(place, state);
      const link = await patient.makeJoinLink({
        worldIds: rows
          .filter((each) => batchOf(each) === batch.batch)
          .map((each) => state.worlds[each.key]?.worldId ?? ""),
        fill: frozen.plan.fill,
      });
      batch.joinLink = link.url;
      state.making = null;
    }
    batch.status = "made";
    await save();
    opts.onLink?.({
      batch: batch.batch,
      joinLink: batch.joinLink,
      opensAt: batch.opensAt,
      closesAt: batch.closesAt,
    });
  }

  /** Starts giving a made world's residents turns. */
  async function start(row: WorldRow): Promise<void> {
    const made = state.worlds[row.key];
    if (!made) return;
    const world = recordOf(row, made.worldId);
    const members: Member[] = [];
    for (let index = 0; index < row.residents; index++) {
      if (state.seats[row.key]?.[index]) members.push(await memberOf(row, index));
    }
    state.taken[row.key] ??= members.map(() => -1);
    running.set(row.key, { world, members, closed: false, lost: false });
  }

  // A run started again: the worlds it made, and the seats in them, carry on.
  for (const row of rows) {
    if (state.worlds[row.key] && batchState(row).status === "made") await start(row);
  }

  const skipped: number[] = [];
  /** How many times the coder failed on each item, so one it can't code is given up on. */
  const failures = new Map<string, number>();

  while (!signal?.aborted) {
    let nextDue = Number.POSITIVE_INFINITY;
    for (const batch of state.batches.filter((each) => each.status === "waiting")) {
      const at = machineNow().getTime();
      const opens = Date.parse(batch.opensAt);
      // A human batch none of whose worlds were made by its opening is left out. One partly made
      // already has worlds on the platform, so it's finished. A live run's one batch is made at
      // once, so it's never late.
      if (state.mode === "human" && at >= opens && batch.joinLink === null) {
        // With no link, nobody can be in its worlds. Any made so far are closed.
        const made = rows.filter((row) => batchOf(row) === batch.batch && state.worlds[row.key]);
        for (const row of made) {
          await patient.closeWorld(state.worlds[row.key]?.worldId ?? "");
          running.delete(row.key);
        }
        batch.status = "skipped";
        skipped.push(batch.batch);
        log(
          made.length === 0
            ? `Batch ${batch.batch} was due to open at ${batch.opensAt} and wasn't made, so it's skipped.`
            : `Batch ${batch.batch} was due to open at ${batch.opensAt} and wasn't finished, so it's skipped. Its worlds made so far are closed: ${made.map((row) => row.key).join(", ")}.`,
        );
        await saveState(place, state);
      } else if (state.mode === "live" || at >= opens - MADE_AHEAD_MS) {
        await makeBatch(batch);
      } else {
        nextDue = Math.min(nextDue, opens - MADE_AHEAD_MS - at);
      }
    }
    if (signal?.aborted) break;

    for (const [key, each] of running) {
      if (each.closed || signal?.aborted) continue;
      try {
        const { worldId } = each.world;
        const seen = await steady(key, () => opts.client.readWorld(worldId));
        if (!seen) continue;
        const now = new Date(seen.now);
        nows.set(worldId, now);
        // What the admin app shows of a world: what the runner last saw, never asked again.
        state.seen = { ...state.seen, [key]: { state: seen.state, now: seen.now } };
        const opens = Date.parse(each.world.opensAt);
        const taken = state.taken[key] ?? [];

        // People's words are coded before residents act on them. A coder that fails leaves the
        // residents waiting this pass: nothing is answered that wasn't coded.
        let coded = true;
        const { coder } = opts;
        if (
          coder &&
          each.members.length > 0 &&
          (seen.state === "running" || seen.state === "open")
        ) {
          // The record first, so what people wrote, and any withdrawal, since the last reading
          // reaches the coder and the residents.
          await steady(key, () => readRecord(opts.client, store, worldId));
          const people = new Set(
            store
              .events(worldId)
              .filter((event) => event.actor.kind === "participant")
              .map((event) => event.id),
          );
          const id = codebookId(coder.codebook);
          const done = new Set(
            store.codes.filter((code) => code.codebook === id).map((code) => code.eventId),
          );
          const waiting = itemsToCode(store, coder.codebook).filter(
            (item) =>
              item.worldId === worldId && people.has(item.eventId) && !done.has(item.eventId),
          );
          for (const item of waiting) {
            try {
              await codeRun({
                store,
                codebook: coder.codebook,
                model: coder.model,
                only: (each) => each.eventId === item.eventId,
              });
            } catch (error) {
              const why = error instanceof Error ? error.message : String(error);
              const tries = (failures.get(item.eventId) ?? 0) + 1;
              failures.set(item.eventId, tries);
              if (tries >= CODE_TRIES) {
                // One item the coder can't code doesn't silence a world for days. It's unclear,
                // which counts as no code: nothing answers it unless it's a known offense line.
                store.codes.push({
                  worldId,
                  eventId: item.eventId,
                  codebook: id,
                  model: coder.model.name,
                  code: "",
                  why: `The coder failed on it ${tries} times.`,
                  unclear: true,
                  quotes: [item.eventId],
                });
                log(
                  `${key}: one person's words couldn't be coded after ${tries} tries (${why}). Marked unclear.`,
                );
              } else {
                coded = false;
                log(
                  `${key}: people's words couldn't be coded (${why}). Its residents wait this pass.`,
                );
                break;
              }
            }
          }
          await save();
        }

        // The plan's removal: from its time, by the world's clock, its residents are quiet for good.
        const removedAt = each.world.pauseResidentsAt;
        const removed = removedAt !== undefined && now.getTime() >= Date.parse(removedAt);
        if (removed) {
          let marked = false;
          for (const member of each.members) {
            if (member.record.pausedAt === undefined) {
              member.record.pausedAt = removedAt;
              gate.pause(member.record.seatId);
              log(
                `${key}/${member.record.username} is quiet: removed by the plan from day ${frozen.plan.removal?.atDay ?? "?"}`,
              );
              marked = true;
            }
          }
          if (marked) await save();
        }

        if (coded && !removed && (seen.state === "running" || seen.state === "open")) {
          for (const [index, member] of each.members.entries()) {
            if (signal?.aborted) break;
            // Residents are spread over the gap between turns, so they don't all write at once.
            const first = opens + (index * every) / each.members.length;
            const slot = Math.floor((now.getTime() - first) / every);
            const before = taken[index] ?? -1;
            if (slot < 0 || slot <= before) continue;
            // A slot missed because an earlier turn ran long, or the run was down, is skipped.
            taken[index] = slot;
            // Saved before the turn: a crash during it loses the turn rather than repeat it.
            await saveState(place, state);
            const { record } = member;
            // A resident paused, or out of budget, takes no turn: no model is called for it.
            await refresh();
            const why = quietBecause({
              controls,
              world: key,
              username: record.username,
              spent,
              budgets,
            });
            if (why !== null) {
              if (quiet.get(record.seatId) !== why)
                log(`${key}/${record.username} is quiet: ${why}`);
              quiet.set(record.seatId, why);
              gate.pause(record.seatId);
              continue;
            }
            if (quiet.delete(record.seatId)) {
              gate.resume(record.seatId);
              log(`${key}/${record.username} takes turns again`);
            }
            try {
              await minds.resident.takeTurn({
                seat: { id: record.seatId, username: record.username, kind: record.kind },
                worldId,
                persona: member.persona,
                goals: member.goals,
                instructions: member.instructions,
                now,
                acts: member.acts,
                // Its first turn ever, counted from the state, so a restart isn't a first.
                first: before === -1,
                catalog: gate.catalog(member.key),
                rng: rng(
                  `${frozen.plan.seed}/${each.world.copy}/${state.mode}/${record.index}/${slot}`,
                ),
                look: (action, input) => gate.look(member.key, action, input),
                act: (action, input) => gate.act(member.key, action, input),
              });
            } catch (error) {
              // One member's turn is lost. The world, and whoever is in it, goes on.
              const why = error instanceof Error ? error.message : String(error);
              log(`${key}: ${record.username} lost a turn (${why})`);
            }
            member.turns += 1;
            await save();
            // A turn takes time. The gate should count from where the world is now.
            const after = await steady(key, () => opts.client.readWorld(worldId));
            if (after) nows.set(worldId, new Date(after.now));
          }
        }

        await steady(key, () => readRecord(opts.client, store, worldId));
        await save();
        const latest = (nows.get(worldId) ?? now).getTime();
        const { checker } = opts;
        if (checker) {
          const last = state.checkedAt?.[key];
          const due =
            seen.state === "closed" ||
            last === undefined ||
            latest - Date.parse(last) >= checker.everyMinutes * MINUTE;
          if (due) {
            // A checker that fails is tried again next pass. The world, with people in it, goes on.
            try {
              await checkRun({ store, model: checker.model, modelRef: checker.modelRef });
              state.checkedAt = { ...state.checkedAt, [key]: new Date(latest).toISOString() };
            } catch (error) {
              const why = error instanceof Error ? error.message : String(error);
              log(`${key}: the checker couldn't check (${why}). It tries again next pass.`);
            }
            await save();
          }
        }
        await writeReview();
        if (seen.state === "closed") {
          each.closed = true;
          log(`${key}: closed, ${store.events(worldId).length} events`);
          continue;
        }
        for (const [index] of each.members.entries()) {
          const first = opens + (index * every) / each.members.length;
          const slot = Math.max(0, Math.floor((latest - first) / every) + 1);
          nextDue = Math.min(nextDue, first + slot * every - latest);
        }
        nextDue = Math.min(nextDue, Date.parse(each.world.closesAt) - latest);
      } catch (error) {
        // A refusal that isn't "not now": the platform won't show this world any more. Leave it,
        // and go on with the others, which may have people in them.
        each.closed = true;
        each.lost = true;
        const why = error instanceof Error ? error.message : String(error);
        log(`${key}: left, because the platform refused (${why})`);
      }
    }

    state.alive = machineNow().toISOString();
    await saveState(place, state);
    const waiting = state.batches.some((each) => each.status === "waiting");
    if (signal?.aborted) break;
    if (!waiting && [...running.values()].every((each) => each.closed)) {
      state.finished = true;
      await saveState(place, state);
      break;
    }
    await wait(Math.min(longest, Math.max(1000, nextDue)), signal);
  }

  const all = [...running.values()];
  const stillOpen = all.filter((each) => !each.closed);
  for (const each of stillOpen) {
    // One more read, so what happened before the stop is kept. Not retried: the run is ending.
    await readRecord(opts.client, store, each.world.worldId).catch(() => {});
  }
  await save();
  return {
    stillOpen: stillOpen.map((each) => each.world.key),
    lost: all.filter((each) => each.lost).map((each) => each.world.key),
    skipped,
  };
}

/** What `launch` says of a plan with nothing for people to join. */
export const NO_HUMAN_WORLDS = "This plan has no human worlds. Give copies a human count.";

/** What a launch says when its first batch was due to open before it could be made. */
export const firstBatchPassed = (opensAt: string) =>
  `The first batch was due to open at ${opensAt}, which has passed. Give the plan a later start.`;

/**
 * Why a plan's human worlds can't be launched now, or null: it has none, or its first batch was
 * due to open already. `launch` and the app's Launch say it in the same words.
 */
export function launchRefusal(frozen: FrozenPlan, now: Date): string | null {
  if (rowsFor(frozen, "human").length === 0) return NO_HUMAN_WORLDS;
  const first = newState(frozen, "human", now).batches[0];
  if (first && Date.parse(first.opensAt) <= now.getTime()) return firstBatchPassed(first.opensAt);
  return null;
}

/**
 * Readies a run in a folder that holds none: its plan and its first state, with nothing made. A
 * human run whose first batch was due to open already is refused.
 */
export async function prepareRun(opts: {
  frozen: FrozenPlan;
  store: RunStore;
  place: RunPlace;
  mode: RunState["mode"];
  now?: () => Date;
  /** The command-line flags it was started with, kept for `resume`. */
  flags?: Record<string, string>;
}): Promise<RunState> {
  const { place, mode } = opts;
  const now = (opts.now ?? (() => new Date()))();
  if (await hasState(place)) {
    throw new Error(`${place.name} already holds a run. Resume it, or give another name.`);
  }
  if (rowsFor(opts.frozen, mode).length === 0) {
    throw new Error(`This plan has no ${mode} worlds to run.`);
  }
  const state = newState(opts.frozen, mode, now);
  if (opts.flags) state.flags = opts.flags;
  const first = state.batches[0];
  if (mode === "human" && first && Date.parse(first.opensAt) <= now.getTime()) {
    throw new Error(firstBatchPassed(first.opensAt));
  }
  await saveState(place, state);
  await place.save(opts.store);
  return state;
}

/** Readies a run, and runs it. Its lock is let go when the run ends or fails. */
export async function startRun(
  opts: Omit<RunnerOptions, "state"> & { mode: RunState["mode"]; flags?: Record<string, string> },
): Promise<RunnerResult & { state: RunState }> {
  const release = await opts.place.lock();
  try {
    const state = await prepareRun(opts);
    return { ...(await runWorlds({ ...opts, state })), state };
  } finally {
    await release();
  }
}

/**
 * Launches a plan's human worlds: refuses a plan whose first batch was due to open already, then
 * runs every batch to its close.
 */
export function launchHuman(
  opts: Omit<RunnerOptions, "state">,
): Promise<RunnerResult & { state: RunState }> {
  return startRun({ ...opts, mode: "human" });
}

/**
 * A run stopped while the platform was making something, before its answer was saved. Whether it
 * was made can't be known from here: a person looks, and says.
 */
export class Unsure extends Error {}

/**
 * Picks up a run that stopped: the same worlds, the same seats, and what's still to make. It never
 * guesses about something that was being made when the run stopped: it asks, unless told.
 */
export async function resumeRun(
  opts: Omit<RunnerOptions, "store" | "state" | "frozen" | "minds"> & {
    minds?: RunnerOptions["minds"];
    /**
     * Minds and a content check built over the run's own store, once it's read, so what they
     * record (every model call) is saved with the run.
     */
    withStore?: (store: RunStore) => { minds?: RunnerOptions["minds"]; content?: ContentCheck };
    /** What the operator found for an unanswered make: nothing made, or the id it got. */
    making?: { madeNothing: true } | { made: string };
    /** Record the answer and stop, for a service to carry the run on. */
    answerOnly?: boolean;
  },
): Promise<RunnerResult & { state: RunState }> {
  const { place, making, withStore, answerOnly, ...rest } = opts;
  if (!(await hasState(place))) {
    throw new Error(`${place.name} has no state.json, so it isn't a run made by launch or live.`);
  }
  const release = await place.lock();
  try {
    const store = await place.read();
    const state = await readState(place);
    const open = state.making;
    // A link that may have been made is made again: a spare one that nobody is given does no harm.
    if (open && !making && open.what !== "link") {
      const what = `${open.what} ${open.key}${open.index !== undefined ? ` resident ${open.index + 1}` : ""}`;
      throw new Unsure(
        `The run stopped while making ${what}, before the platform's answer was saved. Look in the platform's admin. If it isn't there: commons resume ${place.name} --made-nothing. If it is: commons resume ${place.name} --made <id>, and the run removes it and makes it again. Under a service, add --answer-only, then restart the service.`,
      );
    }
    if (making && !open) {
      throw new Error(
        "The run wasn't stopped while making anything: nothing was being made. Leave out --made and --made-nothing.",
      );
    }
    // A finished run has nothing left to do, and the platform isn't asked anything.
    if (state.finished) return { stillOpen: [], lost: [], skipped: [], state };
    if (open && making && "made" in making) {
      const ours = Object.values(state.seats).flatMap((seats) => Object.values(seats));
      if (
        ours.some((seat) => seat.id === making.made) ||
        Object.values(state.worlds).some((world) => world.worldId === making.made)
      ) {
        throw new Error(
          `${making.made} is one of this run's own seats or worlds, not the one that was being made. Check the id.`,
        );
      }
    }
    if (open && making && "made" in making) {
      if (open.what === "seat") {
        await opts.client.removeSeat(making.made);
        const at = `${open.key}/${open.index ?? 0}`;
        state.remade = { ...state.remade, [at]: (state.remade?.[at] ?? 0) + 1 };
      } else if (open.what === "world") {
        await opts.client.closeWorld(making.made);
      }
    }
    state.making = null;
    if (answerOnly) {
      await saveState(place, state);
      return { stillOpen: [], lost: [], skipped: [], state };
    }
    state.life += 1;
    await saveState(place, state);
    const built = withStore?.(store) ?? {};
    const minds = built.minds ?? rest.minds;
    if (!minds) throw new Error("resume needs the residents' minds.");
    const content = built.content ?? rest.content;
    return {
      ...(await runWorlds({
        ...rest,
        minds,
        ...(content ? { content } : {}),
        place,
        store,
        frozen: store.frozen,
        state,
      })),
      state,
    };
  } finally {
    await release();
  }
}
