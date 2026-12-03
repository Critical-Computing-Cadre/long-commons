import type { RunStore } from "../store.ts";

/** Dollars per million tokens, by the model's name as its calls record it. */
export type Prices = Record<string, { input: number; output: number }>;

/** What a run has spent on models, in dollars: the line's, and each world's by its key. */
export interface Spend {
  line: number;
  worlds: Record<string, number>;
  /** Models called with no price. Their calls aren't counted, so a run with any is refused. */
  unpriced: string[];
}

/**
 * Counted again from every call, rather than kept as a running total, so a restart can't get it
 * wrong. A call is priced by the model that answered, if it has a price, or else by the one asked.
 */
export function spendOf(store: RunStore, prices: Prices): Spend {
  const keys = new Map(store.worlds.map((world) => [world.worldId, world.key]));
  const spend: Spend = { line: 0, worlds: {}, unpriced: [] };
  const missing = new Set<string>();
  for (const call of store.calls) {
    const price = prices[call.answeredBy] ?? prices[call.model];
    if (!price) {
      missing.add(call.answeredBy || call.model);
      continue;
    }
    const cost = (call.inputTokens * price.input + call.outputTokens * price.output) / 1_000_000;
    spend.line += cost;
    const key = keys.get(call.worldId);
    if (key !== undefined) spend.worlds[key] = (spend.worlds[key] ?? 0) + cost;
  }
  spend.unpriced = [...missing].sort();
  return spend;
}

/** The names, of models a run would call, that have no price. */
export function unpriced(names: string[], prices: Prices | undefined): string[] {
  return [...new Set(names)].filter((name) => !prices?.[name]);
}
