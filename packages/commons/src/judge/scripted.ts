import type { Model } from "../minds/model.ts";

/**
 * A model that answers from a function of the prompt, for tests and dry runs. It costs nothing.
 * By default it answers the first category in the prompt.
 */
export function scriptedModel(answer?: (system: string, user: string) => string): Model {
  const first = (system: string) => {
    const id = /^- ([^:\n]+):/m.exec(system)?.[1] ?? "";
    return JSON.stringify({ code: id, why: "A scripted answer." });
  };
  return {
    name: "script",
    async complete({ system, messages }) {
      const user = messages.map((message) => message.content).join("\n");
      const text = answer ? answer(system, user) : first(system);
      return { text, inputTokens: 0, outputTokens: 0 };
    },
  };
}
