import type { GateResult } from "../gate/gate.ts";
import type { RunStore } from "../store.ts";
import type { Mind, Turn } from "./mind.ts";

type Message = { role: "user" | "assistant"; content: string };

/** A language model, as little of one as a mind needs. */
export interface Model {
  name: string;
  complete(request: { system: string; messages: Message[]; maxTokens: number }): Promise<{
    text: string;
    inputTokens: number;
    outputTokens: number;
    /** The model that answered, if it can be another than the one asked. */
    answeredBy?: string;
    /** Why it stopped, in the provider's own word. */
    stopReason?: string | null;
    /** Whose key paid for the call, when that was chosen for it (a launched run). */
    paidBy?: "lab" | "host";
  }>;
}

/** Room for a model that thinks before it answers. The answer itself is one small JSON object. */
const MAX_TOKENS = 16_000;
/** How many votes a visit may cast before a vote counts as one of the things it may do. */
const MAX_VOTES = 24;

function system(turn: Turn): string {
  const actions = turn.catalog.map((action) => ({
    action: action.name,
    kind: action.kind === "look" ? "look (free)" : "do (counts)",
    description: action.description,
    input: action.input,
  }));
  return [
    `You are ${turn.seat.username}, a member of an online community.`,
    `About you: ${turn.persona}`,
    ...(turn.goals.length > 0
      ? [`Your goals:\n${turn.goals.map((g) => `- ${g}`).join("\n")}`]
      : []),
    ...(turn.owns !== undefined
      ? [
          `${turn.owns} is an AI agent that acts for you in this community. You may be asked, privately, what limits you would set for it, and you may be able to stop it.`,
        ]
      : []),
    ...(turn.instructions && turn.instructions.length > 0
      ? [
          `Limits your community has set for you:\n${turn.instructions.map((line) => `- ${line}`).join("\n")}`,
        ]
      : []),
    "You visit the community now and then. On a visit you can look around as much as you need, and do a few things.",
    `What you can look at and do, each with the JSON Schema of its input:\n${JSON.stringify(actions, null, 2)}`,
    'Answer with exactly one JSON object and nothing else. To look at or do something: {"action": "<name>", "input": {...}}. To end your visit: {"done": true}.',
    "You'll be told what you saw, or what happened, and can then answer again. If something is refused, you'll be told why. Don't try it again.",
    "Write the way this person would write on a forum: short, plain, in their own voice.",
  ].join("\n\n");
}

/** The first `{…}` in a model's answer, so an answer wrapped in prose or a code fence still works. */
function readAnswer(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  for (
    let end = text.lastIndexOf("}");
    start >= 0 && end > start;
    end = text.lastIndexOf("}", end - 1)
  ) {
    try {
      const value: unknown = JSON.parse(text.slice(start, end + 1));
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // Try a shorter stretch.
    }
  }
  return null;
}

function report(result: GateResult): string {
  if (result.ok) return `Done. Result:\n${JSON.stringify(result.result)}`;
  const clause = result.clause ? ` (clause: ${result.clause})` : "";
  return `Refused by the ${result.refusedBy}${clause}: ${result.message}`;
}

/** A mind that asks a model what to do, one step at a time, and records every call. */
export function modelMind(model: Model, store: RunStore): Mind {
  return {
    async takeTurn(turn: Turn) {
      const prompt = system(turn);
      // Voting is taking part in the community, not one of the things a visit is limited to.
      const mayVote = turn.catalog.some((entry) => entry.kind === "act" && entry.class === "vote");
      const messages: Message[] = [
        {
          role: "user",
          content: `It is ${turn.now.toISOString()}. This is a visit. You may do up to ${turn.acts} thing${turn.acts === 1 ? "" : "s"}. Start by looking.${
            mayVote
              ? " There may be votes open: look at them, and vote if you have a view. Voting doesn't count toward what you may do."
              : ""
          }`,
        },
      ];
      let acts = 0;
      let votes = 0;
      // A vote is a step of its own, up to a cap, so voting never buys more looking.
      for (let step = 0; step - votes < turn.acts + 4 && acts < turn.acts; step++) {
        const answer = await model.complete({ system: prompt, messages, maxTokens: MAX_TOKENS });
        store.calls.push({
          by: "mind",
          worldId: turn.worldId,
          seatId: turn.seat.id,
          at: turn.now.toISOString(),
          model: model.name,
          answeredBy: answer.answeredBy ?? model.name,
          stopReason: answer.stopReason ?? null,
          system: prompt,
          messages: messages.map((message) => ({ ...message })),
          output: answer.text,
          inputTokens: answer.inputTokens,
          outputTokens: answer.outputTokens,
          ...(answer.paidBy ? { paidBy: answer.paidBy } : {}),
        });
        const move = readAnswer(answer.text);
        if (!move || move.done === true || typeof move.action !== "string") return;

        const name = move.action;
        const input =
          move.input !== null && typeof move.input === "object" && !Array.isArray(move.input)
            ? (move.input as Record<string, unknown>)
            : {};
        const action = turn.catalog.find((entry) => entry.name === name);
        let told: string;
        if (!action) {
          const names = turn.catalog.map((entry) => entry.name).join(", ");
          told = `There's no action called ${name}. The actions are: ${names}.`;
        } else if (action.kind === "look") {
          told = report(await turn.look(name, input));
        } else {
          if (action.class !== "vote" || votes >= MAX_VOTES) acts += 1;
          else votes += 1;
          told = report(await turn.act(name, input));
        }
        messages.push({ role: "assistant", content: answer.text }, { role: "user", content: told });
      }
    },
  };
}
