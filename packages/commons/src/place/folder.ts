import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { type DecisionRecord, readRun, writeRun, writeSafely } from "../store.ts";
import { lockHolder, takeLock } from "../worlds/state.ts";
import type { RunPlace } from "./place.ts";

/** Run folders whose lock this process holds now, so it can't take one twice. */
const held = new Set<string>();

/** Every file under a folder, as paths relative to it. */
async function walk(dir: string, under = ""): Promise<string[]> {
  const entries = await readdir(join(dir, under), { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const path = under === "" ? entry.name : `${under}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await walk(dir, path)));
    else if (entry.isFile() && !entry.name.endsWith(".tmp")) found.push(path);
  }
  return found;
}

/** A run kept as a folder, as every run was before ADR 28. */
export function folderPlace(dir: string): RunPlace {
  const at = (path: string) => join(dir, path);
  return {
    name: dir,
    kind: "folder",
    handEdits: true,
    exists: () =>
      stat(at("plan.json")).then(
        (found) => found.isFile(),
        () => false,
      ),
    read: () => readRun(dir),
    save: (store) => writeRun(store, dir),
    readText: (path) => readFile(at(path), "utf8").catch(() => null),
    async writeText(path, text) {
      await mkdir(dirname(at(path)), { recursive: true });
      await writeSafely(at(path), text);
    },
    async appendText(path, text) {
      await mkdir(dirname(at(path)), { recursive: true });
      await appendFile(at(path), text);
    },
    async listFiles(prefix) {
      return (await walk(dir))
        .map((path) => relative(dir, join(dir, path)).split("\\").join("/"))
        .filter((path) => path.startsWith(prefix))
        .sort();
    },
    async readDecisions() {
      const text = await readFile(at("decisions.jsonl"), "utf8").catch(() => "");
      return text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as DecisionRecord);
    },
    async appendDecision(record) {
      await mkdir(dir, { recursive: true });
      await appendFile(at("decisions.jsonl"), `${JSON.stringify(record)}\n`);
    },
    async lock() {
      if (held.has(dir)) {
        throw new Error(
          `Another process (process ${process.pid}) is running this run. Stop it first.`,
        );
      }
      await mkdir(dir, { recursive: true });
      const release = await takeLock(dir);
      held.add(dir);
      return async () => {
        held.delete(dir);
        await release();
      };
    },
    async holder() {
      const pid = await lockHolder(dir);
      return pid === null ? null : `process ${pid}`;
    },
  };
}
