import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@long-commons/db";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { main, runCommand } from "../cli.ts";
import { databasePlace } from "../place/database.ts";
import { closePlaces } from "../place/open.ts";
import { askJob, jobFilesOf, jobOf } from "./jobs.ts";
import { jobsDatabase } from "./testing.ts";
import { workOne } from "./worker.ts";

let db: Awaited<ReturnType<typeof jobsDatabase>>;
let workerLog: string[] = [];

beforeAll(async () => {
  db = await jobsDatabase();
});
beforeEach(async () => {
  workerLog = [];
  // Each test starts with nothing waiting.
  await db.owner.sql`update jobs set state = 'failed' where state in ('waiting', 'running')`;
});
afterAll(async () => {
  await closePlaces();
  await db.close();
});

const work = () =>
  workOne(db.conn, db.env, { command: runCommand, log: (line) => workerLog.push(line) });

async function asked(kind: "simulate" | "sweep", path: string, run?: string, upload = db.norms) {
  return askJob(db.conn, "a", {
    upload,
    kind,
    path,
    ...(run === undefined ? {} : { run }),
    by: "Ada",
    hosted: true,
  });
}

const reread = async (id: string) => {
  const job = await jobOf(db.conn, "a", id);
  if (!job) throw new Error("no job");
  return job;
};

const measuresOf = (run: string) =>
  databasePlace(db.conn, { lab: "a", name: run }).readText("measures/participation.csv");

async function command(argv: string[]) {
  const out: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => out.push(s), env: db.env });
  return { code, out: out.join("\n") };
}

test("a simulation job ends done, with the run saved and measured in the lab", async () => {
  const job = await asked("simulate", "plan.yaml", "norms-1");
  expect(await work()).toBe("worked");
  const done = await reread(job.id);
  expect([done.state, done.reason]).toEqual(["done", null]);
  expect(done.attempts).toBe(1);
  expect(done.finishedAt).not.toBeNull();
  expect(done.log.split("\n")[0]).toBe("Minds: the script. No model is called.");
  expect(done.log).not.toContain(tmpdir());
  expect(await measuresOf("norms-1")).toContain("arm");
});

test("a who-steers simulation runs with the script translator, and its log says so", async () => {
  const job = await asked("simulate", "amendments.yaml", "amend-1", db.whoSteers);
  expect(await work()).toBe("worked");
  const done = await reread(job.id);
  expect([done.state, done.reason]).toEqual(["done", null]);
  expect(done.log).toContain("Amendments: read by the script translator.");
  expect(done.log).toContain("Content check: the script, which passes every line.");
});

test("a sweep job ends done, with points.jsonl, norms.csv and steady.csv as its files", async () => {
  const job = await asked("sweep", "sweep.yaml");
  expect(await work()).toBe("worked");
  expect((await reread(job.id)).state).toBe("done");
  const files = await jobFilesOf(db.conn, "a", job.id);
  expect(files.map((file) => file.path)).toEqual(["norms.csv", "points.jsonl", "steady.csv"]);
  const out = await mkdtemp(join(tmpdir(), "sweep-"));
  expect((await command(["sweep", join(db.normsDir, "sweep.yaml"), "--out", out])).code).toBe(0);
  const header = (text: string) => text.split("\n")[0];
  expect(header(files.find((file) => file.path === "steady.csv")?.text ?? "")).toBe(
    header(await readFile(join(out, "steady.csv"), "utf8")),
  );
});

test("a job whose run was saved before its worker died finishes by measuring", async () => {
  const job = await asked("simulate", "plan.yaml", "died-1");
  // The worker saved the run, and died before measuring it.
  expect(
    (await command(["simulate", join(db.normsDir, "plan.yaml"), "--out", "died-1"])).code,
  ).toBe(0);
  await db.owner.sql`delete from run_files where path like 'measures/%'`;
  await db.owner.sql`update jobs set state = 'running', attempts = 1 where id = ${job.id}`;
  expect(await work()).toBe("worked");
  const done = await reread(job.id);
  expect([done.state, done.reason, done.attempts]).toEqual(["done", null, 2]);
  expect(await measuresOf("died-1")).toContain("arm");
});

test("a job whose run name was taken by another run fails with the name-taken reason", async () => {
  const job = await asked("simulate", "plan.yaml", "raced-1");
  expect(
    (await command(["simulate", join(db.normsDir, "plan.yaml"), "--out", "raced-1"])).code,
  ).toBe(0);
  expect(await work()).toBe("worked");
  const done = await reread(job.id);
  expect([done.state, done.reason]).toEqual([
    "failed",
    "a already has a run called raced-1. Give another name.",
  ]);
});

test('a suspended lab\'s job fails: "a is suspended."', async () => {
  const job = await asked("simulate", "plan.yaml", "susp-1");
  await db.owner.sql`update labs set status = 'suspended' where slug = 'a'`;
  try {
    expect(await work()).toBe("worked");
  } finally {
    await db.owner.sql`update labs set status = 'approved' where slug = 'a'`;
  }
  const done = await reread(job.id);
  expect([done.state, done.reason]).toEqual(["failed", "a is suspended."]);
});

test('an unexpected error fails the job with "Something went wrong in the worker."', async () => {
  const upload = await db.upload([{ path: "plan.yaml", text: "line: x\ncommunity: {}\n" }]);
  // A job whose upload lost its files, which nothing a person does can cause.
  const [row] = await db.owner.sql<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, run, by)
    values ('a', ${upload}, 'simulate', 'gone.yaml', 'gone-1', 'Ada') returning id`;
  await db.owner.sql`delete from upload_files where upload = ${upload}`;
  expect(await work()).toBe("worked");
  const done = await reread(row?.id ?? "");
  expect([done.state, done.reason]).toEqual(["failed", "Something went wrong in the worker."]);
  expect(done.log).not.toMatch(/ENOENT|Error/);
  expect(workerLog.join("\n")).toMatch(/gone/);
});

test('workOne with nothing waiting returns "idle"', async () => {
  expect(await work()).toBe("idle");
});

test("two workers take two jobs, never one twice", async () => {
  const one = await asked("simulate", "plan.yaml", "pair-1");
  const two = await asked("simulate", "plan.yaml", "pair-2");
  const other = createDb(db.made.url);
  try {
    expect(
      await Promise.all([
        work(),
        workOne(other, db.env, { command: runCommand, log: (line) => workerLog.push(line) }),
      ]),
    ).toEqual(["worked", "worked"]);
  } finally {
    await other.close();
  }
  for (const id of [one.id, two.id]) {
    const done = await reread(id);
    expect([done.state, done.attempts]).toEqual(["done", 1]);
  }
});

test("commons worker starts, and stops when told to", async () => {
  const stop = new AbortController();
  const out: string[] = [];
  const running = main(["worker"], {
    out: (s) => out.push(s),
    err: () => {},
    env: db.env,
    signal: stop.signal,
  });
  await expect.poll(() => out).toContain("Worker started. Waiting for jobs.");
  stop.abort();
  expect(await running).toBe(0);
});

test("commons worker, run as a process, starts, and on SIGTERM stops at once with 0", async () => {
  const child = spawn(process.execPath, [join(import.meta.dirname, "../cli.ts"), "worker"], {
    env: { ...process.env, DATABASE_URL: db.made.url, COMMONS_LAB: "a" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += String(chunk);
  });
  const ended = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
  try {
    await expect.poll(() => out, { timeout: 15_000 }).toContain("Worker started.");
  } finally {
    child.kill("SIGTERM");
  }
  expect(await ended).toBe(0);
});
