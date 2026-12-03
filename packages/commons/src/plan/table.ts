import type { FrozenPlan } from "./load.ts";

/** One world of a plan, before it exists on a platform. */
export interface WorldRow {
  /** `<arm>-<s|l|h><copy>`, such as `few-s2`. Unique in a plan. */
  key: string;
  arm: string;
  copy: number;
  /** Simulated on a moved clock, live for a short while in real time, or a full human world. */
  mode: WorldMode;
  /** The same as `mode === "simulated"`. */
  simulated: boolean;
  values: Record<string, string>;
  residents: number;
  /** Who sets its residents' limits. */
  steering: "nobody" | "community" | "owner";
  /** For a world its owners steer: the key of the world whose voted limits it takes. */
  pairedWith?: string;
  /** A simulated world's people are stand-ins. Any other world has none. */
  standIns: number;
  /** When its residents are paused, for a world under the plan's removal. */
  pauseResidentsAt?: string;
  /** For a human world: which batch of recruitment it's in, from 1. Other worlds are in none. */
  batch?: number;
  /** A live world's times are empty until it's run: it opens a little after the run starts. */
  opensAt: string;
  arrivalsCloseAt: string;
  closesAt: string;
}

export type WorldMode = "simulated" | "live" | "human";

const HOUR = 3_600_000;
const LETTER = { simulated: "s", live: "l", human: "h" } as const;

/** Every world of a plan: arms in the file's order, and in each arm simulated, then live, then human. */
export function table(frozen: FrozenPlan): WorldRow[] {
  const { plan } = frozen;
  const timesFrom = (opens: number) => ({
    opensAt: new Date(opens).toISOString(),
    arrivalsCloseAt: new Date(opens + plan.worlds.arrivalsCloseHours * HOUR).toISOString(),
    closesAt: new Date(opens + plan.worlds.days * 24 * HOUR).toISOString(),
  });
  const times = timesFrom(Date.parse(plan.start));
  /** A human copy's batch: as even a share of each arm's copies as the batches allow. */
  const batchOf = (copy: number) => Math.ceil((copy * plan.batches) / plan.copies.human);
  const rows: WorldRow[] = [];
  const delay = (plan.steering?.owners?.pairDelayHours ?? 0) * HOUR;
  const later = (time: string) => new Date(Date.parse(time) + delay).toISOString();
  for (const [arm, { residents, values, steering, pairedWith }] of Object.entries(plan.arms)) {
    for (const mode of ["simulated", "live", "human"] as const) {
      for (let copy = 1; copy <= plan.copies[mode]; copy++) {
        rows.push({
          key: `${arm}-${LETTER[mode]}${copy}`,
          arm,
          copy,
          mode,
          simulated: mode === "simulated",
          values: { ...values },
          residents,
          steering,
          standIns: mode === "simulated" ? plan.worlds.size : 0,
          ...(mode === "live" ? { opensAt: "", arrivalsCloseAt: "", closesAt: "" } : times),
          // Batch n opens batchEveryHours after batch n - 1, the first at the plan's start.
          ...(mode === "human"
            ? {
                batch: batchOf(copy),
                ...timesFrom(
                  Date.parse(plan.start) + (batchOf(copy) - 1) * plan.batchEveryHours * HOUR,
                ),
              }
            : {}),
          // A simulated world its owners steer follows the world with the same number in its pair.
          ...(pairedWith !== undefined && mode === "simulated"
            ? {
                pairedWith: `${pairedWith}-${LETTER[mode]}${copy}`,
                opensAt: later(times.opensAt),
                arrivalsCloseAt: later(times.arrivalsCloseAt),
                closesAt: later(times.closesAt),
              }
            : {}),
        });
      }
    }
  }
  // In an arm under removal, a share of its worlds pause their residents, spread evenly by copy.
  const { removal } = plan;
  for (const row of rows) {
    if (!removal || row.mode === "live" || !removal.arms.includes(row.arm)) continue;
    const { share, atDay } = removal;
    if (Math.ceil(row.copy * share) > Math.ceil((row.copy - 1) * share)) {
      row.pauseResidentsAt = new Date(
        Date.parse(row.opensAt) + (atDay - 1) * 24 * HOUR,
      ).toISOString();
    }
  }
  // A paired world runs after the one it's paired with, wherever its arm is in the file.
  return [...rows.filter((row) => !row.pairedWith), ...rows.filter((row) => row.pairedWith)];
}

/** The table a researcher reads before a line is run: one line a world, columns lined up. */
export function formatTable(rows: WorldRow[]): string {
  const pauses = rows.some((row) => row.pauseResidentsAt !== undefined);
  const cells = [
    [
      "world",
      "arm",
      "kind",
      "people",
      "residents",
      "values",
      "batch",
      "opens",
      "closes",
      ...(pauses ? ["pauses"] : []),
    ],
    ...rows.map((row) => [
      row.key,
      row.arm,
      row.mode,
      String(row.simulated ? row.standIns : "-"),
      String(row.residents),
      Object.entries(row.values)
        .map(([name, value]) => `${name}=${value}`)
        .join(" ") || "-",
      row.batch === undefined ? "-" : String(row.batch),
      row.opensAt || "when run",
      row.closesAt || "when run",
      ...(pauses ? [row.pauseResidentsAt ?? "-"] : []),
    ]),
  ];
  const widths = (cells[0] ?? []).map((_, column) =>
    Math.max(...cells.map((line) => (line[column] ?? "").length)),
  );
  return cells
    .map((line) =>
      line
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
