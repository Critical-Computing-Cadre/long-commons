import { type CommonsClient, CommonsRefusal } from "@long-commons/contract";
import type { ContentCheck } from "../gate/content.ts";
import { createGate } from "../gate/gate.ts";
import { cedarEngine, type PolicyEngine } from "../gate/policy.ts";
import { type Mind, rng } from "../minds/mind.ts";
import type { FrozenPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import type { RunStore, WorldRecord } from "../store.ts";
import { checkPlatform, readRecord, seatMembers } from "./manager.ts";

const MINUTE = 60_000;
/** How long to wait before asking a platform again that didn't answer. The last one repeats. */
const RETRY_MS = [5_000, 15_000, 60_000];
/** The longest the run goes without reading each world's record. */
const LONGEST_WAIT_MS = 30_000;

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

/**
 * Runs every live world of a plan together, in real time. Each is a short world that isn't
 * simulated: residents, the platform's own cast, and whoever follows the join link. There are no
 * stand-ins, since a stand-in never sits beside real people.
 *
 * A world's time is the platform's (`world.now`). The machine's clock is used to choose when the
 * worlds open and to wait, and for nothing a result depends on.
 *
 * A platform that doesn't answer is asked again, for as long as it takes: people may be in these
 * worlds, and the run doesn't give up on them. Stopping the run leaves the worlds as they are.
 */
export async function runLive(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  minds: { resident: Mind };
  store: RunStore;
  policy?: PolicyEngine;
  /** The present, for choosing when the worlds open. The machine's clock unless a test says. */
  now?: () => Date;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Stops the run after the turn in hand. */
  signal?: AbortSignal;
  /** Checks every line a resident writes before people see it. */
  content?: ContentCheck;
  /** Called once the worlds are made and seated, with the link people arrive through. */
  onReady?: (ready: { joinLink: string; opensAt: string; closesAt: string }) => void;
  log?: (line: string) => void;
}): Promise<{
  joinLink: string;
  /** Worlds still running on the platform when the run was stopped. */
  stillOpen: string[];
  /** Worlds the run left because the platform refused to show them any more. */
  lost: string[];
}> {
  const { frozen, minds, store, signal } = opts;
  const log = opts.log ?? (() => {});
  const wait = opts.wait ?? sleep;
  const { live } = frozen.plan;
  const rows = table(frozen).filter((row) => row.mode === "live");
  if (!live || rows.length === 0) throw new Error("This plan has no live worlds to run.");
  // Steering runs on a world's hours, which only the simulated manager counts so far.
  if (frozen.menu) {
    throw new Error(
      "A plan whose residents have a clause menu can't run live yet. Run its simulated worlds.",
    );
  }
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

  await checkPlatform(patient, ["worlds", "seats", "record"], "a live line", log);

  const nows = new Map<string, Date>();
  const gate = createGate({
    client: patient,
    policy: opts.policy ?? cedarEngine(),
    store,
    ...(opts.content ? { content: opts.content } : {}),
    now: (worldId) => {
      const now = nows.get(worldId);
      if (!now) throw new Error(`World ${worldId} isn't one this run made.`);
      return now;
    },
  });

  // Every world opens at the same moment, so they differ only in what the plan says they do.
  const opens = (opts.now ?? (() => new Date()))().getTime() + live.leadSeconds * 1000;
  const times = {
    opensAt: new Date(opens).toISOString(),
    arrivalsCloseAt: new Date(opens + live.arrivalsCloseMinutes * MINUTE).toISOString(),
    closesAt: new Date(opens + live.minutes * MINUTE).toISOString(),
  };

  interface Running {
    world: WorldRecord;
    members: Awaited<ReturnType<typeof seatMembers>>;
    /** The last turn slot each member took, by its index. */
    taken: number[];
    closed: boolean;
    /** Set when the platform refused to show this world any more. */
    lost: boolean;
  }
  const running: Running[] = [];
  for (const row of rows) {
    const made = await patient.makeWorld({
      studyVersion: frozen.plan.community.version,
      arm: row.arm,
      values: row.values,
      size: frozen.plan.worlds.size,
      ...times,
      simulated: false,
    });
    const world = {
      ...row,
      ...times,
      worldId: made.id,
      line: frozen.plan.line,
      planVersion: frozen.version,
    };
    store.worlds.push(world);
    nows.set(made.id, new Date(made.now));
    const members = await seatMembers(made.id, row, frozen, patient, gate, store);
    running.push({ world, members, taken: members.map(() => -1), closed: false, lost: false });
    log(`${row.key}: made, ${members.length} residents`);
  }
  const link = await patient.makeJoinLink({
    worldIds: running.map((each) => each.world.worldId),
    fill: frozen.plan.fill,
  });
  opts.onReady?.({ joinLink: link.url, opensAt: times.opensAt, closesAt: times.closesAt });

  const every = live.turnEveryMinutes * MINUTE;
  while (!signal?.aborted && running.some((each) => !each.closed)) {
    let nextDue = Number.POSITIVE_INFINITY;
    for (const each of running) {
      if (each.closed || signal?.aborted) continue;
      const { key } = each.world;
      try {
        const { worldId } = each.world;
        const seen = await steady(key, () => opts.client.readWorld(worldId));
        if (!seen) continue;
        const now = new Date(seen.now);
        nows.set(worldId, now);

        if (seen.state === "running" || seen.state === "open") {
          for (const [index, member] of each.members.entries()) {
            if (signal?.aborted) break;
            // Residents are spread over the gap between turns, so they don't all write at once.
            const first = opens + (index * every) / each.members.length;
            const slot = Math.floor((now.getTime() - first) / every);
            if (slot < 0 || slot <= (each.taken[index] ?? -1)) continue;
            // A slot missed because an earlier turn ran long is skipped, not made up.
            each.taken[index] = slot;
            const { record } = member;
            try {
              await minds.resident.takeTurn({
                seat: { id: record.seatId, username: record.username, kind: record.kind },
                worldId,
                persona: member.persona,
                goals: member.goals,
                now,
                acts: member.acts,
                first: member.turns === 0,
                catalog: gate.catalog(member.key),
                rng: rng(`${frozen.plan.seed}/${each.world.copy}/live/${record.index}/${slot}`),
                look: (action, input) => gate.look(member.key, action, input),
                act: (action, input) => gate.act(member.key, action, input),
              });
            } catch (error) {
              // One member's turn is lost. The world, and whoever is in it, goes on.
              const why = error instanceof Error ? error.message : String(error);
              log(`${key}: ${record.username} lost a turn (${why})`);
            }
            member.turns += 1;
            // A turn takes time. The gate should count from where the world is now.
            const after = await steady(key, () => opts.client.readWorld(worldId));
            if (after) nows.set(worldId, new Date(after.now));
          }
        }

        await steady(key, () => readRecord(opts.client, store, worldId));
        const latest = (nows.get(worldId) ?? now).getTime();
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
        nextDue = Math.min(nextDue, Date.parse(times.closesAt) - latest);
      } catch (error) {
        // A refusal that isn't "not now": the platform won't show this world any more. Leave it,
        // and go on with the others, which may have people in them.
        each.closed = true;
        each.lost = true;
        const why = error instanceof Error ? error.message : String(error);
        log(`${key}: left, because the platform refused (${why})`);
      }
    }
    if (signal?.aborted || running.every((each) => each.closed)) break;
    await wait(Math.min(LONGEST_WAIT_MS, Math.max(1000, nextDue)), signal);
  }

  const stillOpen = running.filter((each) => !each.closed);
  const lost = running.filter((each) => each.lost).map((each) => each.world.key);
  for (const each of stillOpen) {
    // One more read, so what happened before the stop is kept. Not retried: the run is ending.
    await readRecord(opts.client, store, each.world.worldId).catch(() => {});
  }
  return { joinLink: link.url, stillOpen: stillOpen.map((each) => each.world.key), lost };
}
