import { join } from "node:path";
import type { CommonsClient } from "@long-commons/contract";
import { writeReviewCsv } from "../admin/review.ts";
import { parseCsv } from "../measures/csv.ts";
import type { RunPlace } from "../place/place.ts";
import type { RunStore } from "../store.ts";

/**
 * Reads a finished run's record from its platform again, from the start, and writes the run
 * again. Anyone who withdrew since, and anything removed since, then leaves every copy the run
 * kept: the record, codes, checks, model calls, proposals and the review queue. Returns who
 * withdrew, how many events were wiped, and the sample files in the run's folder that held
 * words that are now gone, which only their keeper can delete.
 */
export async function syncRun(opts: {
  store: RunStore;
  client: CommonsClient;
  place: RunPlace;
}): Promise<{ worlds: number; withdrawn: string[]; wiped: number; samples: string[] }> {
  const { store, client, place } = opts;
  const all = () => store.worldIds().flatMap((id) => store.events(id));
  // Only a person withdraws: a seat or the cast with the same pseudonym is someone else.
  const gone = () =>
    new Set(
      all()
        .filter((event) => event.class === "withdraw" && event.actor.kind === "participant")
        .map((event) => event.actor.pseudonym),
    );
  const before = gone();
  const wipedBefore = new Set(
    all()
      .filter((event) => event.wiped)
      .map((event) => event.id),
  );

  for (const world of store.worlds) {
    let after: string | undefined;
    for (;;) {
      const page = await client.readRecord(world.worldId, {
        limit: 500,
        ...(after !== undefined ? { after } : {}),
      });
      if (page.next === null) break;
      store.addEvents(world.worldId, page.events, page.next);
      after = page.next;
    }
  }

  await place.save(store);
  await writeReviewCsv(place, store);

  // A sample holds the words of its items and of what each answers. One whose item, or what the
  // item answers, is gone from the record or was removed held words that had to go. This is
  // checked every time, so a sample nobody dealt with is named again.
  const events = new Map(all().map((event) => [event.id, event]));
  const written = new Map(
    all()
      .filter((event) => event.class === "write" || event.class === "reply")
      .map((event) => [event.target?.id, event]),
  );
  // A sample's answers cell is filled only when what the item answers was in the record then.
  const lost = (row: Record<string, string>) => {
    const event = events.get(row.eventId ?? "");
    if (!event || event.wiped) return true;
    if (!event.inReplyTo || (row.answers ?? "") === "") return false;
    const above = written.get(event.inReplyTo.id);
    return above === undefined || above.wiped;
  };
  const samples: string[] = [];
  // A sample is a CSV at the top of the run, beside review.csv.
  const files = (await place.listFiles("")).filter(
    (each) => !each.includes("/") && each.endsWith(".csv"),
  );
  for (const file of files) {
    const rows = parseCsv((await place.readText(file)) ?? "");
    if (rows.length === 0 || !("eventId" in (rows[0] ?? {})) || !("coderA" in (rows[0] ?? {}))) {
      continue;
    }
    if (rows.some(lost)) samples.push(place.kind === "folder" ? join(place.name, file) : file);
  }
  return {
    worlds: store.worlds.length,
    withdrawn: [...gone()].filter((pseudonym) => !before.has(pseudonym)),
    wiped: all().filter((event) => event.wiped && !wipedBefore.has(event.id)).length,
    samples,
  };
}
