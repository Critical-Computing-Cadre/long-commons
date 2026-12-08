import type { Fetch } from "@long-commons/contract";
import type { Connection } from "@long-commons/db";
import type { Model } from "../minds/model.ts";
import { anthropic, openAiCompatible } from "../minds/providers.ts";
import { inLab } from "../place/database.ts";
import type { FrozenPlan } from "../plan/load.ts";
import type { ModelRef } from "../plan/schema.ts";
import type { Sealer } from "../secrets/seal.ts";
import { openSecret } from "../secrets/secrets.ts";
import type { Prices } from "../worlds/spend.ts";

/** What a model does in a launched run. Each is named in a refusal. */
export type Role = "residents" | "content" | "checker" | "coder";

const ROLE_NAMES: Record<Role, string> = {
  residents: "The residents' model",
  content: "The content check",
  checker: "The checker",
  coder: "The coder",
};

/** Whose key paid for a call. */
export type PaidBy = "lab" | "host";

/** How long what was read of a lab's keys and budget is kept before it's read again. */
const KEEP_MS = 30_000;

/** The only address the host's OpenAI key is sent to, hosted. */
const OPENAI = "https://api.openai.com/v1";

/** Every model a launched run of the plan calls, by what it does. `measure`'s coder is the coder. */
export function modelsOf(frozen: FrozenPlan): { role: Role; ref: ModelRef }[] {
  const { plan } = frozen;
  const found: { role: Role; ref: ModelRef | undefined }[] = [
    { role: "residents", ref: frozen.residents.model },
    { role: "content", ref: plan.residents.contentCheck?.model },
    { role: "checker", ref: plan.checker?.model },
    { role: "coder", ref: plan.norms?.coder },
  ];
  return found.flatMap(({ role, ref }) => (ref ? [{ role, ref }] : []));
}

/**
 * True where the host's key may go: Anthropic, or OpenAI-compatible at exactly
 * `https://api.openai.com/v1` once trailing `/` are removed. Any other address is one a plan chose,
 * and a key sent there could be collected.
 */
export function hostAddress(ref: ModelRef): boolean {
  if (ref.provider === "anthropic") return true;
  return (ref.baseUrl ?? "").replace(/\/+$/, "") === OPENAI;
}

/** Dollars, with no more than two decimals: `$5`, `$4.5`, `$0.25`. */
export function dollars(amount: number): string {
  return `$${Number(amount.toFixed(2))}`;
}

/** A model call nothing can pay for. The runner treats it as any failed call: a lost turn. */
export class NotPaid extends Error {}

/** Decides whose key pays for each model call, and records what the host paid. */
export interface Payer {
  keyFor(ref: ModelRef, role: Role): Promise<{ key: string; paidBy: PaidBy } | { refused: string }>;
  /** Records a call's cost, at the host's prices, when the host paid for it. */
  spent(
    ref: ModelRef,
    model: string,
    tokens: { input: number; output: number },
    paidBy: PaidBy,
  ): Promise<void>;
}

/** Where a payer reads a lab's keys and starter budget, and records what the host paid. */
export interface PayingSource {
  key(kind: "anthropic" | "openai"): Promise<string | null>;
  /** The starter budget in dollars (null is no limit), and what the host has paid so far. */
  budget(): Promise<{ budget: number | null; used: number }>;
  record(model: string, cost: number): Promise<void>;
}

export interface PayingOptions {
  /** The host's keys, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`, or self-hosted, the server's. */
  env: Record<string, string | undefined>;
  hosted: boolean;
  /** The host's price list. The host pays only for models on it. Unused self-hosted. */
  hostPrices: Prices;
  /** The machine's clock, in milliseconds, for how long a read is kept. */
  now?: () => number;
  /** Told each time a call is refused, with the reason. */
  onRefused?: (reason: string) => void;
}

const kindOf = (ref: ModelRef) => (ref.provider === "anthropic" ? "anthropic" : "openai");
const providerName = (ref: ModelRef) =>
  ref.provider === "anthropic" ? "Anthropic" : "OpenAI-compatible";

/** A price by the model that answered, if it has one, or else by the one asked. */
function priceOf(prices: Prices, answeredBy: string, asked: string) {
  return prices[answeredBy] ?? prices[asked];
}

/** A value read now and kept for a while. A failed read isn't kept. */
function kept<T>(read: () => Promise<T>, now: () => number) {
  let held: { at: number; value: Promise<T> } | null = null;
  return {
    get(): Promise<T> {
      if (held === null || now() - held.at >= KEEP_MS) {
        const value = read();
        const mine = { at: now(), value };
        held = mine;
        value.catch(() => {
          if (held === mine) held = null;
        });
      }
      return held.value;
    },
    /** Changes what's kept without reading it again, as when the host has just paid. */
    async change(update: (value: T) => T): Promise<void> {
      if (held === null) return;
      const mine = held;
      const value = update(await mine.value);
      if (held === mine) held = { at: mine.at, value: Promise.resolve(value) };
    },
  };
}

/**
 * A payer over any source of keys and budget. In order: the lab's own key; else, hosted, the
 * host's key, only at a host address, for a model on the host's price list, while the starter
 * budget has something left (or is null); else, self-hosted, the server's key; else a refusal
 * that says why.
 */
export function payerOf(source: PayingSource, opts: PayingOptions): Payer {
  const now = opts.now ?? (() => Date.now());
  const keys = {
    anthropic: kept(() => source.key("anthropic"), now),
    openai: kept(() => source.key("openai"), now),
  };
  const budget = kept(() => source.budget(), now);

  async function choose(
    ref: ModelRef,
    role: Role,
  ): Promise<{ key: string; paidBy: PaidBy } | { refused: string }> {
    const kind = kindOf(ref);
    const own = await keys[kind].get();
    if (own) return { key: own, paidBy: "lab" };
    const hostKey = kind === "anthropic" ? opts.env.ANTHROPIC_API_KEY : opts.env.OPENAI_API_KEY;
    const where = ref.provider === "anthropic" ? "" : ` at ${ref.baseUrl ?? ""}`;
    const needsKey = `${ROLE_NAMES[role]}, ${ref.name}${where}, needs your lab's ${providerName(ref)} key.`;
    if (!opts.hosted) {
      if (hostKey) return { key: hostKey, paidBy: "host" };
      // A local model may need no key at all, as before.
      if (ref.provider === "openai-compatible") return { key: "", paidBy: "host" };
      return { refused: needsKey };
    }
    if (!hostAddress(ref) || !hostKey) return { refused: needsKey };
    if (!opts.hostPrices[ref.name]) {
      return {
        refused: `${ROLE_NAMES[role]}, ${ref.name}, isn't on the host's price list, so it needs your lab's ${providerName(ref)} key.`,
      };
    }
    const left = await budget.get();
    if (left.budget !== null && left.used >= left.budget) {
      return {
        refused: `Your lab's starter budget of ${dollars(left.budget)} is used up. Add your lab's own keys.`,
      };
    }
    return { key: hostKey, paidBy: "host" };
  }

  return {
    async keyFor(ref, role) {
      const chosen = await choose(ref, role);
      if ("refused" in chosen) opts.onRefused?.(chosen.refused);
      return chosen;
    },
    async spent(ref, model, tokens, paidBy) {
      // Self-hosted, the server's keys are the operator's own, with no starter budget to count.
      if (paidBy !== "host" || !opts.hosted) return;
      const price = priceOf(opts.hostPrices, model, ref.name);
      if (!price) return;
      const cost = (tokens.input * price.input + tokens.output * price.output) / 1_000_000;
      await source.record(model, cost);
      await budget.change((left) => ({ ...left, used: left.used + cost }));
    },
  };
}

/**
 * A payer for one lab's run: its keys from its secrets, its starter budget from `labs` (none for a
 * lab with no row), and what the host has paid from `host_spending`, each read in the lab's own
 * transaction (ADR 29). With no sealer, the lab's keys can't be opened, so it has none.
 */
export function labPayer(
  conn: Connection,
  opts: PayingOptions & { lab: string; run: string; sealer: Sealer | null },
): Payer {
  const { lab, run, sealer } = opts;
  return payerOf(
    {
      async key(kind) {
        if (!sealer) return null;
        return (await openSecret(conn, lab, kind, sealer))?.value ?? null;
      },
      budget: () =>
        inLab(conn, lab, async (tx) => {
          const [row] = await tx<{ budget: string | null }[]>`
            select starter_budget_usd as budget from labs where slug = ${lab}`;
          const [spent] = await tx<{ used: string }[]>`
            select coalesce(sum(cost_usd), 0) as used from host_spending where lab = ${lab}`;
          // Null is no limit, for a lab made on the server, which always has a row. A lab with no
          // row has no starter budget at all, so the host pays nothing for it.
          if (!row) return { budget: 0, used: Number(spent?.used ?? 0) };
          return {
            budget: row.budget === null ? null : Number(row.budget),
            used: Number(spent?.used ?? 0),
          };
        }),
      async record(model, cost) {
        await inLab(
          conn,
          lab,
          (tx) => tx`
            insert into host_spending (lab, run, model, cost_usd)
            values (${lab}, ${run}, ${model}, ${cost.toFixed(6)})`,
        );
      },
    },
    opts,
  );
}

/**
 * A model whose every call asks the payer for a key as it is now, so a key added or removed is used
 * from a later call with no restart. A call nothing pays for throws `NotPaid` with the reason.
 */
export function payingModel(
  ref: ModelRef,
  payer: Payer,
  role: Role,
  opts: { fetch?: Fetch } = {},
): Model {
  return {
    name: ref.name,
    async complete(request) {
      const chosen = await payer.keyFor(ref, role);
      if ("refused" in chosen) throw new NotPaid(chosen.refused);
      const fetch = opts.fetch ? { fetch: opts.fetch } : {};
      const apiKey = chosen.key ? { apiKey: chosen.key } : {};
      const model =
        ref.provider === "anthropic"
          ? anthropic({ name: ref.name, ...apiKey, ...fetch })
          : openAiCompatible({ name: ref.name, baseUrl: ref.baseUrl ?? "", ...apiKey, ...fetch });
      const answer = await model.complete(request);
      await payer.spent(
        ref,
        answer.answeredBy ?? ref.name,
        { input: answer.inputTokens, output: answer.outputTokens },
        chosen.paidBy,
      );
      return { ...answer, paidBy: chosen.paidBy };
    },
  };
}

/** One line for each model of a launched run that nothing would pay for, for Launch's sign-off. */
export async function payingRefusals(frozen: FrozenPlan, payer: Payer): Promise<string[]> {
  const lines: string[] = [];
  for (const { role, ref } of modelsOf(frozen)) {
    const chosen = await payer.keyFor(ref, role);
    if ("refused" in chosen && !lines.includes(chosen.refused)) lines.push(chosen.refused);
  }
  return lines;
}
