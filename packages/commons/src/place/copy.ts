import { reviewCsv } from "../judge/check.ts";
import type { RunStore } from "../store.ts";
import { folderPlace } from "./folder.ts";
import type { RunPlace } from "./place.ts";

/**
 * A file of a run that isn't one of its rows, which an import or a folder export carries as it is:
 * its state, switches, alerts and measures. Rows, the lock and review.csv aren't.
 */
export function carriedFile(path: string): boolean {
  if (path.startsWith("record/") || path.endsWith(".tmp") || path.includes(".stale")) return false;
  if (["plan.json", "cursors.json", "run.lock", "review.csv"].includes(path)) return false;
  if (!path.includes("/") && path.endsWith(".jsonl")) return path === "controls.jsonl";
  return true;
}

/**
 * Writes a run, from either place, as a new run folder: everything it holds, so nothing is locked
 * in. `export --folder` and the admin app's export both use it.
 */
export async function writeRunFolder(
  from: RunPlace,
  store: RunStore,
  folder: string,
): Promise<void> {
  const to = folderPlace(folder);
  await to.save(store);
  for (const path of await from.listFiles("")) {
    if (!carriedFile(path)) continue;
    await to.writeText(path, (await from.readText(path)) ?? "");
  }
  if (store.checks.length > 0)
    await to.writeText("review.csv", reviewCsv(store.checks, store.decisions, ""));
}
