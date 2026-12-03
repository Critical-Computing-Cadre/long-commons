import { readRun } from "../store.ts";
import { pricesMissing } from "../worlds/checks.ts";
import { quietBecause, readControls } from "../worlds/controls.ts";
import { spendOf } from "../worlds/spend.ts";
import { readState } from "../worlds/state.ts";
import { describe, health, notices } from "../worlds/status.ts";
import type { LiveView } from "./types.ts";

/** How long a run may show no sign of life before it's quiet, as `status` has it. */
const QUIET_MINUTES = 30;

/**
 * A live or launched run as it goes, from its folder alone: what the runner last saw of each world,
 * its switches and spend, and its notices. `now` is the machine's, and only for its health, as
 * `status` reads it. It shows world keys, usernames, counts, dollars and times: no words, and no
 * participant's pseudonym.
 */
export async function liveView(dir: string, now: Date): Promise<LiveView> {
  const state = await readState(dir);
  const store = await readRun(dir);
  const { plan } = store.frozen;
  const found = await health(dir, { now, quietMinutes: QUIET_MINUTES });
  const controls = await readControls(dir);
  const prices = plan.prices ?? {};
  const spent = spendOf(store, prices);
  const budgets = plan.budgets ?? {};
  const removedFrom = (key: string) =>
    store.worlds.find((world) => world.key === key)?.pauseResidentsAt ?? null;
  /** Removed once the world's own clock, as last seen, has passed the plan's time. */
  const removed = (key: string) => {
    const from = removedFrom(key);
    const seen = state.seen?.[key]?.now;
    return from !== null && seen !== undefined && Date.parse(seen) >= Date.parse(from);
  };
  const residents = store.members
    .filter((member) => member.kind === "resident")
    .map((member) => {
      const world = store.worlds.find((each) => each.worldId === member.worldId)?.key ?? "";
      const quiet =
        quietBecause({ controls, world, username: member.username, spent, budgets }) ??
        (removed(world) || member.pausedAt !== undefined
          ? `removed by the plan from day ${plan.removal?.atDay ?? "?"}`
          : null);
      return { world, username: member.username, quiet };
    });
  return {
    health: { state: found.state, text: describe(found) },
    finished: state.finished,
    batches: state.batches.map(({ batch, opensAt, closesAt, status, joinLink }) => ({
      batch,
      opensAt,
      closesAt,
      status,
      joinLink,
    })),
    worlds: store.worlds.map((world) => ({
      key: world.key,
      state: state.seen?.[world.key]?.state ?? null,
      seenAt: state.seen?.[world.key]?.now ?? null,
      spent: spent.worlds[world.key] ?? 0,
      budget: controls.budgets.world[world.key] ?? budgets.world ?? null,
      paused: controls.line || controls.worlds.includes(world.key),
      removedFrom: removedFrom(world.key),
    })),
    residents,
    notices: (await notices(dir)).reverse().map(({ kind, text }) => ({ kind, text })),
    prices: pricesMissing(store.frozen, state.flags ?? {}).length === 0,
    switches: { line: controls.line, worlds: controls.worlds, residents: controls.residents },
  };
}
