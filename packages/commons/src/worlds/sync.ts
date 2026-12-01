import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CommonsClient } from "@long-commons/contract";
import { mergeReview, reviewCsv } from "../judge/check.ts";
import { parseCsv } from "../measures/csv.ts";
import { type RunStore, writeRun } from "../store.ts";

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
  dir: string;
}): Promise<{ worlds: number; withdrawn: string[]; wiped: number; samples: string[] }> {
  const { store, client, dir } = opts;
  const gone = () =>
    new Set(
      store
        .worldIds()
        .flatMap((id) => store.events(id))
        .filter((event) => event.class === "withdraw")
        .map((event) => event.actor.pseudonym),
    );
  const wipedCount = () =>
    store
      .worldIds()
      .flatMap((id) => store.events(id))
      .filter((event) => event.wiped).length;
  const before = gone();
  const wipedBefore = wipedCount();
  const known = new Set(
    store.worldIds().flatMap((id) => store.events(id).map((event) => event.id)),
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

  const now = new Set(store.worldIds().flatMap((id) => store.events(id).map((event) => event.id)));
  await writeRun(store, dir);
  const review = join(dir, "review.csv");
  const existing = await readFile(review, "utf8").catch(() => "");
  if (existing !== "" || store.checks.length > 0) {
    await writeFile(
      review,
      existing === "" ? reviewCsv(store.checks) : mergeReview(existing, store.checks),
    );
  }

  // A sample a person drew holds the words of the items in it. One with an item that's gone now
  // held words that had to go.
  const samples: string[] = [];
  for (const file of (await readdir(dir)).filter((each) => each.endsWith(".csv"))) {
    const rows = parseCsv(await readFile(join(dir, file), "utf8"));
    if (rows.length === 0 || !("eventId" in (rows[0] ?? {})) || !("coderA" in (rows[0] ?? {}))) {
      continue;
    }
    if (rows.some((row) => known.has(row.eventId ?? "") && !now.has(row.eventId ?? ""))) {
      samples.push(join(dir, file));
    }
  }
  return {
    worlds: store.worlds.length,
    withdrawn: [...gone()].filter((pseudonym) => !before.has(pseudonym)),
    wiped: wipedCount() - wipedBefore,
    samples,
  };
}
