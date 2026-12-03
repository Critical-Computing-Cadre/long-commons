import { readdir, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { folderPlace } from "./folder.ts";
import type { RunPlace } from "./place.ts";

/** Where the admin app finds runs: the folders under one root, or a lab's runs in the database. */
export interface RunShelf {
  /** The names that may be runs, sorted. One that can't be read is still named. */
  list(): Promise<string[]>;
  /** The run by its name, or null for a name that isn't one of the shelf's. */
  open(name: string): Promise<RunPlace | null>;
}

/** A path under the root, with links followed, or null if it leaves the root or isn't there. */
export async function inside(root: string, path: string): Promise<string | null> {
  try {
    const base = await realpath(root);
    const found = await realpath(join(base, path));
    return found === base || found.startsWith(base + sep) ? found : null;
  } catch {
    return null;
  }
}

/** The run folders under one root. Nothing outside the root is ever opened. */
export function folderShelf(root: string): RunShelf {
  return {
    async list() {
      return (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    },
    async open(name) {
      if (name === "" || name.includes("/") || name.includes("\\") || name.includes("..")) {
        return null;
      }
      const dir = await inside(root, name);
      return dir ? folderPlace(dir) : null;
    },
  };
}
