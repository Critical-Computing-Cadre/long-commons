import type { CatalogAction } from "@long-commons/contract";
import type { Mind } from "./mind.ts";

const LINES = [
  "Hello, everyone.",
  "Checking in. How is everybody doing?",
  "Is there anything I can help with today?",
  "Still here, and reading along.",
  "What has everyone been working on?",
  "Thanks to whoever posted earlier.",
];

/** The one text field an action needs, if that is all it needs. */
function onlyText(action: CatalogAction): string | undefined {
  const required = Array.isArray(action.input.required) ? action.input.required : [];
  const [name] = required;
  if (required.length !== 1 || typeof name !== "string") return undefined;
  const properties = action.input.properties as Record<string, { type?: unknown }> | undefined;
  return properties?.[name]?.type === "string" ? name : undefined;
}

/**
 * A script that works on any platform, from the catalog alone. Each turn it looks once, if there
 * is something to look at that needs no input, and writes one line with the first action of class
 * `write` that takes a single piece of text. It reads nothing it sees. It's for checking that a
 * line is wired to a platform before a model is paid to play it.
 */
export function plainScript(): Mind {
  return {
    async takeTurn(turn) {
      const look = turn.catalog.find(
        (action) =>
          action.kind === "look" &&
          (!Array.isArray(action.input.required) || action.input.required.length === 0),
      );
      if (look) await turn.look(look.name, {});
      for (const action of turn.catalog) {
        const field = action.kind === "act" && action.class === "write" && onlyText(action);
        if (!field) continue;
        const line = LINES[Math.floor(turn.rng() * LINES.length)] ?? LINES[0];
        await turn.act(action.name, { [field]: `${line} (${turn.seat.username})` });
        return;
      }
    },
  };
}
