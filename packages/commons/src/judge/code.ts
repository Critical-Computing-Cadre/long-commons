import type { RecordEvent } from "@long-commons/contract";
import type { Model } from "../minds/model.ts";
import type { CodeRecord, RunStore } from "../store.ts";
import { type CodebookFile, codebookId } from "./codebook.ts";
import { type Item, judge } from "./judge.ts";

const isPerson = (event: RecordEvent) =>
  event.actor.kind === "participant" || event.actor.kind === "stand-in";
const textOf = (event: RecordEvent): string | undefined => {
  const payload = event.payload as { text?: unknown } | null;
  return typeof payload?.text === "string" ? payload.text : undefined;
};

/** What a codebook codes in a run, in the record's order, each with the words it answers. */
export function itemsToCode(store: RunStore, codebook: CodebookFile): Item[] {
  const items: Item[] = [];
  for (const worldId of store.worldIds()) {
    const events = store.events(worldId);
    const written = new Map(
      events
        .filter((event) => event.class === "write" || event.class === "reply")
        .map((event) => [event.target?.id, event]),
    );
    const violations = new Set(
      store.violations
        .filter((violation) => violation.worldId === worldId && violation.postId !== undefined)
        .map((violation) => violation.postId),
    );
    for (const event of events) {
      const text = textOf(event);
      if (!isPerson(event) || text === undefined) continue;
      if (event.class !== "write" && event.class !== "reply") continue;
      const above = event.class === "reply" ? written.get(event.inReplyTo?.id) : undefined;
      if (codebook.unit === "replies-to-violations" && !violations.has(event.inReplyTo?.id)) {
        continue;
      }
      const answers = above === undefined ? undefined : textOf(above);
      items.push({
        eventId: event.id,
        worldId,
        at: event.at,
        text,
        ...(answers !== undefined && above ? { answers } : {}),
        quotes: [event.id, ...(answers !== undefined && above ? [above.id] : [])],
      });
    }
  }
  return items;
}

/**
 * Codes what a codebook covers in a run, skipping what this version of it has coded already, and
 * adds the codes and the calls to the store. Returns the new codes.
 */
export async function codeRun(opts: {
  store: RunStore;
  codebook: CodebookFile;
  model: Model;
  /** Only these items, such as one world's people's words while a run goes. */
  only?: (item: Item) => boolean;
}): Promise<CodeRecord[]> {
  const { store, codebook, model, only } = opts;
  const id = codebookId(codebook);
  const done = new Set(
    store.codes.filter((code) => code.codebook === id).map((code) => code.eventId),
  );
  const made: CodeRecord[] = [];
  const items = itemsToCode(store, codebook).filter(
    (each) => !done.has(each.eventId) && (only ? only(each) : true),
  );
  for (const item of items) {
    const judged = await judge({
      model,
      criteria: codebook,
      item,
      calls: store.calls,
      by: "coder",
    });
    const code: CodeRecord = {
      worldId: item.worldId,
      eventId: item.eventId,
      codebook: id,
      model: model.name,
      code: judged.code,
      why: judged.why,
      unclear: judged.unclear,
      quotes: item.quotes ?? [item.eventId],
    };
    // Into the store at once, so a call that fails later loses only itself.
    store.codes.push(code);
    made.push(code);
  }
  return made;
}
