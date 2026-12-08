import type { Model } from "../minds/model.ts";
import type { ModelRef } from "../plan/schema.ts";
import type { ModelCall } from "../store.ts";

/** One thing to judge: someone's words, and the words they answer. Nobody's name. */
export interface Item {
  eventId: string;
  worldId: string;
  /** The world's time it was written. */
  at?: string;
  text: string;
  /** The words it replies to, if it replies. */
  answers?: string;
  /** The events whose words are in the prompt, so a withdrawal can empty the call. */
  quotes?: string[];
}

/** What an item can be judged to be: a codebook's categories, or a mandate's soft limits. */
export interface Criteria {
  name: string;
  version: number;
  categories: { id: string; definition: string; examples?: string[] }[];
}

export interface Judgement {
  /** One of the categories, or `unclear`. */
  code: string;
  why: string;
  unclear: boolean;
  /** What the model answered, as it came. */
  raw: string;
}

/** Room for a model that thinks before it answers. The answer itself is one small object. */
const MAX_TOKENS = 4_000;

function system(criteria: Criteria): string {
  const lines = criteria.categories.flatMap((category) => [
    `- ${category.id}: ${category.definition}`,
    ...(category.examples ?? []).map((example) => `    For example: ${JSON.stringify(example)}`),
  ]);
  return [
    "You read one thing a member of an online community wrote, and say which one category it falls in.",
    "",
    "The categories:",
    ...lines,
    "",
    'Answer with one JSON object and nothing else: {"code": "<a category id>", "why": "<one short sentence>"}.',
  ].join("\n");
}

function user(item: Item): string {
  return item.answers === undefined
    ? `What they wrote:\n${item.text}`
    : `What they replied to:\n${item.answers}\n\nWhat they wrote:\n${item.text}`;
}

/** The object in an answer: the whole answer, or the inside of a code fence. */
function read(answer: string): { code?: unknown; why?: unknown } | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(answer);
  const body = (fenced?.[1] ?? answer).trim();
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed !== null && typeof parsed === "object" ? (parsed as { code?: unknown }) : null;
  } catch {
    return null;
  }
}

/**
 * Asks a model which category one item falls in, and records the call. An answer that isn't one
 * of the categories is `unclear`, with what the model said kept, and is never guessed at.
 */
export async function judge(opts: {
  model: Model;
  criteria: Criteria;
  item: Item;
  calls: ModelCall[];
  /** What's asking, for the record of the call. */
  by?: "coder" | "checker" | "content";
}): Promise<Judgement> {
  const { model, criteria, item } = opts;
  const request = {
    system: system(criteria),
    messages: [{ role: "user" as const, content: user(item) }],
    maxTokens: MAX_TOKENS,
  };
  const answer = await model.complete(request);
  opts.calls.push({
    worldId: item.worldId,
    seatId: "",
    at: item.at ?? "",
    model: model.name,
    answeredBy: answer.answeredBy ?? model.name,
    stopReason: answer.stopReason ?? null,
    system: request.system,
    messages: request.messages,
    output: answer.text,
    inputTokens: answer.inputTokens,
    outputTokens: answer.outputTokens,
    quotes: item.quotes ?? [item.eventId],
    ...(opts.by ? { by: opts.by } : {}),
    ...(answer.paidBy ? { paidBy: answer.paidBy } : {}),
  });
  const parsed = read(answer.text);
  const ids = criteria.categories.map((category) => category.id);
  if (!parsed || typeof parsed.code !== "string" || !ids.includes(parsed.code)) {
    return { code: "unclear", why: "", unclear: true, raw: answer.text };
  }
  return {
    code: parsed.code,
    why: typeof parsed.why === "string" ? parsed.why : "",
    unclear: false,
    raw: answer.text,
  };
}

/**
 * A model's family: `claude` for any Anthropic model or any name with `claude` in it, otherwise its
 * name, after any router's prefix and in lower case, up to the first dash.
 */
export function family(ref: ModelRef): string {
  if (ref.provider === "anthropic") return "claude";
  // A router may name it `anthropic/claude-...`: the family is in the part after the last slash.
  const name = (ref.name.split("/").at(-1) ?? ref.name).toLowerCase();
  if (name.includes("claude")) return "claude";
  return name.split("-")[0] ?? name;
}
