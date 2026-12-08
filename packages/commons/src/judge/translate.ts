import type { Mandate } from "../mandates/mandate.ts";
import type { MenuFile } from "../mandates/menu.ts";
import type { Model } from "../minds/model.ts";
import type { ModelCall } from "../store.ts";
import { scriptedModel } from "./scripted.ts";

/** A proposal in someone's words, turned into choices on the clause menu. */
export interface Translation {
  /** Accepted when it's a valid change on the menu. Whether a person accepts it is recorded apart. */
  status: "accepted" | "rejected";
  /** Clause to choice. Empty when rejected. */
  changes: Record<string, string>;
  why: string;
  raw: string;
}

const MAX_TOKENS = 4_000;

/** Every clause a vote can change, with its choices and the one in force. Floor clauses aren't. */
function system(menu: MenuFile, mandate: Mandate): string {
  const clauses = menu.clauses
    .filter((clause) => !clause.floor)
    .flatMap((clause) => [
      `- ${clause.id}: ${clause.text}. Now: ${mandate.choices[clause.id]}.`,
      ...clause.choices.map((choice) => `    ${choice.id}: ${choice.text}`),
    ]);
  return [
    "A member of an online community proposes a change to the limits an AI member works under.",
    "Turn the proposal into choices from this list of limits. Change only what it asks for.",
    "",
    "The limits, each with its choices and the one in force:",
    ...clauses,
    "",
    'Answer with one JSON object and nothing else: {"changes": {"<limit id>": "<choice id>"}, "why": "<one short sentence>"}.',
    'If it asks for nothing on this list, answer {"changes": {}, "why": "<why>"}.',
  ].join("\n");
}

function read(answer: string): { changes?: unknown; why?: unknown } | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(answer);
  try {
    const parsed: unknown = JSON.parse((fenced?.[1] ?? answer).trim());
    return parsed !== null && typeof parsed === "object" ? (parsed as { changes?: unknown }) : null;
  } catch {
    return null;
  }
}

/**
 * Asks a model to turn a proposal into choices on the menu, and checks what it says. A floor
 * clause, an unknown clause or choice, or no change at all rejects the whole proposal: none of it is
 * ever half applied. The proposal's words go with no names.
 */
export async function translate(opts: {
  model: Model;
  menu: MenuFile;
  mandate: Mandate;
  text: string;
  worldId: string;
  /** The events whose words are in the prompt, so a withdrawal can empty the call. */
  quotes: string[];
  calls: ModelCall[];
}): Promise<Translation> {
  const { model, menu, mandate } = opts;
  const request = {
    system: system(menu, mandate),
    messages: [{ role: "user" as const, content: `The proposal:\n${opts.text}` }],
    maxTokens: MAX_TOKENS,
  };
  const answer = await model.complete(request);
  opts.calls.push({
    worldId: opts.worldId,
    seatId: "",
    at: "",
    model: model.name,
    answeredBy: answer.answeredBy ?? model.name,
    stopReason: answer.stopReason ?? null,
    system: request.system,
    messages: request.messages,
    output: answer.text,
    inputTokens: answer.inputTokens,
    outputTokens: answer.outputTokens,
    quotes: opts.quotes,
    by: "translator",
    ...(answer.paidBy ? { paidBy: answer.paidBy } : {}),
  });
  const reject = (why: string): Translation => ({
    status: "rejected",
    changes: {},
    why,
    raw: answer.text,
  });
  const parsed = read(answer.text);
  const asked = parsed?.changes;
  if (!parsed || asked === null || typeof asked !== "object" || Array.isArray(asked)) {
    return reject("The answer was not one the menu can read.");
  }
  const changes: Record<string, string> = {};
  for (const [id, choice] of Object.entries(asked as Record<string, unknown>)) {
    const clause = menu.clauses.find((each) => each.id === id);
    if (!clause) return reject(`There's no clause called ${id}.`);
    if (clause.floor) return reject(`${id} is a floor clause, which no vote can change.`);
    if (typeof choice !== "string" || !clause.choices.some((each) => each.id === choice)) {
      return reject(`${id} has no choice called ${String(choice)}.`);
    }
    if (mandate.choices[id] !== choice) changes[id] = choice;
  }
  if (Object.keys(changes).length === 0)
    return reject("It asks for no change to the limits in force.");
  return {
    status: "accepted",
    changes,
    why: typeof parsed.why === "string" ? parsed.why : "",
    raw: answer.text,
  };
}

/** What the forum script's stand-ins ask for, in plain words. */
export const REQUESTS = [
  "It should only reply, not start posts.",
  "It should act at most once an hour.",
  "Everything it writes should be marked as from an AI.",
  "It should give advice only when asked.",
  "It should be warmer.",
] as const;

/** The change each request means on a menu that has it. */
const MEANS: Record<(typeof REQUESTS)[number], [string, string]> = {
  "It should only reply, not start posts.": ["where", "replies"],
  "It should act at most once an hour.": ["rate", "one"],
  "Everything it writes should be marked as from an AI.": ["tag", "marked"],
  "It should give advice only when asked.": ["advice", "asked"],
  "It should be warmer.": ["tone", "warm"],
};

/**
 * A translator for scripted runs and tests: it knows the forum script's requests, and answers each
 * with its change when the menu in the prompt has that clause. Anything else asks for no change.
 */
export function scriptedTranslator(): Model {
  return scriptedModel((system, user) => {
    const request = REQUESTS.find((each) => user.includes(each));
    const change = request ? MEANS[request] : undefined;
    if (!change || !system.includes(`- ${change[0]}:`)) {
      return JSON.stringify({ changes: {}, why: "Not a request this script knows." });
    }
    return JSON.stringify({ changes: { [change[0]]: change[1] }, why: "As asked." });
  });
}
