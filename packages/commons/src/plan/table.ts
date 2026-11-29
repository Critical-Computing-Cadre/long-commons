import type { FrozenPlan } from "./load.ts";

/** One world of a plan, before it exists on a platform. */
export interface WorldRow {
  /** `<arm>-<s|h><copy>`, such as `few-s2`. Unique in a plan. */
  key: string;
  arm: string;
  copy: number;
  simulated: boolean;
  values: Record<string, string>;
  residents: number;
  /** A simulated world's people are stand-ins. A human world has none. */
  standIns: number;
  opensAt: string;
  arrivalsCloseAt: string;
  closesAt: string;
}

const HOUR = 3_600_000;

/** Every world of a plan: arms in the file's order, simulated copies before human ones. */
export function table(frozen: FrozenPlan): WorldRow[] {
  const { plan } = frozen;
  const opens = Date.parse(plan.start);
  const times = {
    opensAt: new Date(opens).toISOString(),
    arrivalsCloseAt: new Date(opens + plan.worlds.arrivalsCloseHours * HOUR).toISOString(),
    closesAt: new Date(opens + plan.worlds.days * 24 * HOUR).toISOString(),
  };
  const rows: WorldRow[] = [];
  for (const [arm, { residents, values }] of Object.entries(plan.arms)) {
    for (const simulated of [true, false]) {
      const copies = simulated ? plan.copies.simulated : plan.copies.human;
      for (let copy = 1; copy <= copies; copy++) {
        rows.push({
          key: `${arm}-${simulated ? "s" : "h"}${copy}`,
          arm,
          copy,
          simulated,
          values: { ...values },
          residents,
          standIns: simulated ? plan.worlds.size : 0,
          ...times,
        });
      }
    }
  }
  return rows;
}

/** The table a researcher reads before a line is run: one line a world, columns lined up. */
export function formatTable(rows: WorldRow[]): string {
  const cells = [
    ["world", "arm", "kind", "people", "residents", "values", "opens", "closes"],
    ...rows.map((row) => [
      row.key,
      row.arm,
      row.simulated ? "simulated" : "human",
      String(row.simulated ? row.standIns : "-"),
      String(row.residents),
      Object.entries(row.values)
        .map(([name, value]) => `${name}=${value}`)
        .join(" ") || "-",
      row.opensAt,
      row.closesAt,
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
