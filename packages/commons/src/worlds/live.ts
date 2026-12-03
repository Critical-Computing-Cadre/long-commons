import type { CommonsClient } from "@long-commons/contract";
import type { ContentCheck } from "../gate/content.ts";
import type { PolicyEngine } from "../gate/policy.ts";
import type { Mind } from "../minds/mind.ts";
import type { RunPlace } from "../place/place.ts";
import type { FrozenPlan } from "../plan/load.ts";
import type { RunStore } from "../store.ts";
import { type RunnerOptions, startRun } from "./runner.ts";

/**
 * Runs every live world of a plan together, in real time. Each is a short world that isn't
 * simulated: residents, the platform's own cast, and whoever follows the join link. There are no
 * stand-ins, since a stand-in never sits beside real people.
 *
 * A world's time is the platform's (`world.now`). The machine's clock is used to choose when the
 * worlds open and to wait, and for nothing a result depends on.
 *
 * The run is saved to its folder as it goes, and can be picked up with `resume` if it stops.
 */
export async function runLive(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  minds: { resident: Mind };
  store: RunStore;
  /** Where the run is kept, saved as the run goes. */
  place: RunPlace;
  /** The command-line flags it was started with, kept for `resume`. */
  flags?: Record<string, string>;
  /** A checker that judges residents' acts while the run goes. */
  checker?: NonNullable<RunnerOptions["checker"]>;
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
  if (!opts.frozen.plan.live || opts.frozen.plan.copies.live === 0) {
    throw new Error("This plan has no live worlds to run.");
  }
  const { onReady, ...rest } = opts;
  const done = await startRun({
    ...rest,
    mode: "live",
    ...(onReady
      ? { onLink: ({ joinLink, opensAt, closesAt }) => onReady({ joinLink, opensAt, closesAt }) }
      : {}),
  });
  return {
    joinLink: done.state.batches[0]?.joinLink ?? "",
    stillOpen: done.stillOpen,
    lost: done.lost,
  };
}
