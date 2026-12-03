import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCommonsClient } from "@long-commons/contract";
import { createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { createFakePlatform } from "@long-commons/fake-platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createAdminApp } from "../admin/server.ts";
import { main } from "../cli.ts";
import { plainScript } from "../minds/plain-script.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { copyOfExample, edit, WHO_STEERS_PLAN } from "../testing.ts";
import { launchHuman, resumeRun } from "../worlds/runner.ts";
import { readState } from "../worlds/state.ts";
import { databasePlace } from "./database.ts";
import { closePlaces, openShelf } from "./open.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let env: Record<string, string | undefined>;

beforeAll(async () => {
  made = await createTestDatabase();
  env = { DATABASE_URL: made.url };
});
afterAll(async () => {
  await closePlaces();
  await made.destroy();
});

async function run(argv: string[], over: Record<string, string | undefined> = env) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env: over });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** Every file under a folder, with its text, by its path. */
async function files(dir: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    found[path.slice(dir.length + 1)] = await readFile(path, "utf8");
  }
  return found;
}

const temp = (prefix: string) => mkdtemp(join(tmpdir(), prefix));

test("simulate into the database, then export matches the folder's export byte for byte", async () => {
  const folder = join(await temp("cmd-folder-"), "who-1");
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", folder])).code).toBe(0);
  const sim = await run(["simulate", WHO_STEERS_PLAN, "--out", "who-1"]);
  expect(sim.code).toBe(0);
  expect(sim.out).toContain("Run written to who-1");
  const fromFolder = await temp("cmd-export-a-");
  const fromDatabase = await temp("cmd-export-b-");
  expect((await run(["export", folder, "--out", fromFolder])).code).toBe(0);
  expect((await run(["export", "who-1", "--out", fromDatabase])).code).toBe(0);
  expect(await files(fromDatabase)).toEqual(await files(fromFolder));
  // A name that's there already is refused.
  const again = await run(["simulate", WHO_STEERS_PLAN, "--out", "who-1"]);
  expect(again.code).toBe(1);
  expect(again.err).toContain("who-1 already holds a run");
});

test("import a folder, then export matches the folder's export byte for byte", async () => {
  const folder = join(await temp("cmd-import-"), "steer-1");
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", folder], {})).code).toBe(0);
  expect((await run(["check", folder, "--model", "script", "--yes"], {})).code).toBe(0);
  // A decision a person typed into review.csv is kept.
  const review = await readFile(join(folder, "review.csv"), "utf8");
  const [header, first, ...rest] = review.split("\n");
  const columns = (header ?? "").split(",");
  const cells = (first ?? "").split(",");
  cells[columns.indexOf("decision")] = "upheld";
  await writeFile(join(folder, "review.csv"), [header, cells.join(","), ...rest].join("\n"));
  const imported = await run(["import", folder]);
  expect(imported.code).toBe(0);
  expect(imported.out).toContain("steer-1");
  const a = await temp("cmd-export-a-");
  const b = await temp("cmd-export-b-");
  expect((await run(["export", folder, "--out", a], {})).code).toBe(0);
  expect((await run(["export", "steer-1", "--out", b])).code).toBe(0);
  expect(await files(b)).toEqual(await files(a));
  expect(await readFile(join(b, "decisions.csv"), "utf8")).toContain("review.csv");
  expect((await run(["import", folder])).err).toContain("steer-1 is in the database already");
});

test("export --folder writes a run folder that reads back the same", async () => {
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", "back-1"])).code).toBe(0);
  const out = join(await temp("cmd-back-"), "back-1");
  expect((await run(["export", "back-1", "--folder", out])).code).toBe(0);
  const a = await temp("cmd-export-a-");
  const b = await temp("cmd-export-b-");
  await run(["export", out, "--out", a], {});
  await run(["export", "back-1", "--out", b]);
  expect(await files(a)).toEqual(await files(b));
  expect(Object.keys(await files(out))).toContain("measures/participation.csv");
});

/** The example line as human worlds on the fake platform, opening two hours from the test's clock. */
async function humanRun() {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace('start: "2027-01-04T00:00:00Z"', 'start: "2027-03-01T14:00:00Z"')
      .replace("days: 3, arrivalsCloseHours: 12", "days: 0.5, arrivalsCloseHours: 1")
      .replace(
        "copies: { simulated: 2 }",
        "copies: { simulated: 0, human: 2 }\nbatches: 2\nbatchEveryHours: 2",
      ),
  );
  const frozen = await loadPlan(join(dir, "plan.yaml"));
  let now = Date.parse("2027-03-01T12:00:00Z");
  const platform = createFakePlatform({ clock: () => new Date(now) });
  const { commons } = await import("@long-commons/fake-platform");
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const hooks: (() => Promise<void>)[] = [];
  const stop = new AbortController();
  const options = {
    frozen,
    client,
    minds: { resident: plainScript() },
    now: () => new Date(now),
    signal: stop.signal,
    log: () => {},
    longestWaitMs: 10 * 60_000,
    wait: async (ms: number) => {
      now += ms;
      for (const hook of hooks) await hook();
    },
  };
  return { frozen, options, hooks, stop };
}

test("launch and resume a human run on the fake platform in the database", async () => {
  const conn = createDb(made.url);
  const place = databasePlace(conn, { lab: "local", name: "human-1" });
  const { frozen, options, hooks, stop } = await humanRun();
  hooks.push(async () => {
    const state = await readState(place).catch(() => null);
    if (state?.batches[0]?.status === "made") stop.abort();
  });
  const stopped = await launchHuman({ ...options, place, store: new RunStore(frozen) });
  expect(stopped.stillOpen.length).toBeGreaterThan(0);
  hooks.length = 0;
  const { signal: _signal, frozen: _frozen, ...rest } = options;
  await resumeRun({ ...rest, place });
  const after = await readState(place);
  expect(after.life).toBe(2);
  expect(after.finished).toBe(true);
  const store = await place.read();
  expect(store.worlds).toHaveLength(6);
  // The commands read it, and change it.
  const status = await run(["status", "human-1"]);
  expect(status.out).toContain("finished");
  await conn.close();
});

test("a second resume is refused while the first runs", async () => {
  const dir = await copyOfExample();
  const start = new Date(Date.now() + 365 * 86_400_000).toISOString();
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("platform: fake", "platform: truman3")
      .replace('start: "2027-01-04T00:00:00Z"', `start: "${start}"`)
      .replace("copies: { simulated: 2 }", "copies: { simulated: 1, human: 2 }"),
  );
  const ready = await run([
    "launch",
    join(dir, "plan.yaml"),
    "--out",
    "held-1",
    "--yes",
    "--service",
  ]);
  expect(ready.code).toBe(0);
  // The service finds the run in the database only with DATABASE_URL.
  expect(ready.out).toContain(
    "Put DATABASE_URL, COMMONS_GRANT and the model keys in /etc/long-commons/commons.env",
  );
  const paused = await run(["pause", "held-1", "--line", "--by", "Ana"]);
  expect(paused.code).toBe(0);
  const conn = createDb(made.url);
  const release = await databasePlace(conn, { lab: "local", name: "held-1" }).lock();
  const second = await run(["resume", "held-1", "--platform-url", "http://127.0.0.1:9"], {
    ...env,
    COMMONS_GRANT: "g",
  });
  expect(second.code).toBe(1);
  expect(second.err).toMatch(/Another process \(a runner connected to the database/);
  await release();
  await conn.close();
  await rm(dir, { recursive: true });
});

test("an unreachable database is one line, and an unmigrated one says to run commons db migrate", async () => {
  const gone = await run(["status", "who-1"], {
    DATABASE_URL: "postgres://commons_app:x@127.0.0.1:1/commons",
  });
  expect(gone.code).toBe(1);
  expect(gone.err).toMatch(/^The database at DATABASE_URL can't be reached: /);
  expect(gone.err.split("\n")).toHaveLength(1);
  const empty = new URL(made.ownerUrl);
  const admin = createDb(made.ownerUrl);
  const name = `${empty.pathname.slice(1)}_empty`;
  await admin.sql.unsafe(`create database ${name}`);
  empty.pathname = `/${name}`;
  const bare = await run(["status", "who-1"], { DATABASE_URL: empty.toString() });
  expect(bare.code).toBe(1);
  expect(bare.err).toBe("The database has no tables yet. Run commons db migrate.");
  await closePlaces();
  await admin.sql.unsafe(`drop database ${name} with (force)`);
  await admin.close();
});

test("the admin API lists and reads database runs", async () => {
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", "shown-1"])).code).toBe(0);
  const shelf = await openShelf(undefined, env);
  const app = createAdminApp({ shelf, root: "." });
  const runs = (await (await app.request("/api/runs")).json()) as { name: string }[];
  expect(runs.map((each) => each.name)).toContain("shown-1");
  expect((await app.request("/api/runs/shown-1/line")).status).toBe(200);
  expect((await app.request("/api/runs/nowhere/line")).status).toBe(404);
  expect((await app.request("/api/runs/..%2Fx/line")).status).toBe(404);
});
