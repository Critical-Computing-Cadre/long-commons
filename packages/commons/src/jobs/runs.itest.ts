import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createDb } from "@long-commons/db";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { type Io, runCommand } from "../cli.ts";
import { closePlaces } from "../place/open.ts";
import { sealer, setSecret } from "../secrets/index.ts";
import { answer, askEnd, askStop, jobOf } from "./jobs.ts";
import { runRuns, TOO_MANY_TAKES } from "./runs.ts";
import { jobsDatabase, smallNorms } from "./testing.ts";
import { workOne } from "./worker.ts";

let db: Awaited<ReturnType<typeof jobsDatabase>>;
let truman: string;
const SECRET_KEY = randomBytes(32).toString("base64");
const GRANT = "grant-for-commons-0123456789";
const KEY = "sk-ant-lab-key-0123456789";
const WEBHOOK = "https://hooks.example.org/secret-path-0123456789";
const TRUMAN_URL = "https://truman.example.org";

beforeAll(async () => {
  db = await jobsDatabase();
  const small = await smallNorms();
  truman = await db.upload(
    small.files.map((file) => ({
      path: file.path,
      text: file.text.replace("platform: fake", "platform: truman3"),
    })),
  );
  const seal = sealer({ COMMONS_SECRET_KEY: SECRET_KEY });
  if (!seal) throw new Error("no sealer");
  await setSecret(
    db.conn,
    "a",
    "truman:commons",
    { value: GRANT, url: TRUMAN_URL, by: "Ada" },
    seal,
  );
});
beforeEach(async () => {
  await db.owner.sql`update jobs set state = 'failed' where state in ('waiting', 'running')`;
});
afterAll(async () => {
  await closePlaces();
  await db.close();
});

const env = () => ({ ...db.env, COMMONS_SECRET_KEY: SECRET_KEY });

async function launchJob(run: string): Promise<string> {
  const [row] = await db.owner.sql<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, run, by)
    values ('a', ${truman}, 'launch', 'plan.yaml', ${run}, 'Ada') returning id`;
  return row?.id ?? "";
}

/** `expect.poll`, with room for a busy machine: the worker polls Postgres, and files run at once. */
const poll: typeof expect.poll = (fn, options) => expect.poll(fn, { timeout: 10_000, ...options });

const reread = async (id: string) => {
  const job = await jobOf(db.conn, "a", id);
  if (!job) throw new Error("no job");
  return job;
};

interface Call {
  argv: string[];
  io: Io;
  finish: (code: number) => void;
}

/**
 * A command that records what it was given and waits to be told how it ends. A signal ends it as
 * launch ends when stopped early: 1. Commands in `at once` end at once with their code.
 */
function stub(atOnce: Record<string, number> = { end: 0, status: 0 }, stopped = 1) {
  const calls: Call[] = [];
  const command = (argv: string[], io: Io) =>
    new Promise<number>((resolve) => {
      calls.push({ argv, io, finish: resolve });
      const code = atOnce[argv[0] ?? ""];
      if (code !== undefined) return resolve(code);
      if (io.signal?.aborted) return resolve(stopped);
      io.signal?.addEventListener("abort", () => resolve(stopped), { once: true });
    });
  return { calls, command };
}

/** Runs a runs worker until the test is done with it. */
function worker(
  command: (argv: string[], io: Io) => Promise<number>,
  more: {
    conn?: typeof db.conn;
    env?: Record<string, string | undefined>;
    fetch?: typeof fetch;
    statusMs?: number;
  } = {},
) {
  const stop = new AbortController();
  const log: string[] = [];
  const running = runRuns({
    conn: more.conn ?? db.conn,
    env: more.env ?? env(),
    command,
    signal: stop.signal,
    log: (line) => log.push(line),
    pollMs: 50,
    askMs: 50,
    ...(more.statusMs ? { statusMs: more.statusMs } : {}),
    ...(more.fetch ? { fetch: more.fetch } : {}),
  });
  return {
    log,
    async stop() {
      stop.abort();
      await running;
    },
  };
}

const lockFree = async (id: string) => {
  const [row] = await db.owner.sql<{ ok: boolean }[]>`
    select pg_try_advisory_lock(hashtextextended(${`job:${id}`}, 0)) as ok`;
  if (row?.ok) await db.owner.sql`select pg_advisory_unlock(hashtextextended(${`job:${id}`}, 0))`;
  return row?.ok === true;
};

test("a launch job is taken, run with the lab's grant in its environment, and ends done", async () => {
  const id = await launchJob("ok-1");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    const [call] = calls;
    expect(call?.argv.slice(0, 7)).toEqual([
      "launch",
      expect.stringMatching(/plan\.yaml$/),
      "--out",
      "ok-1",
      "--yes",
      "--platform-url",
      TRUMAN_URL,
    ]);
    expect(call?.io.env.COMMONS_GRANT).toBe(GRANT);
    expect(call?.io.env.COMMONS_LAB).toBe("a");
    expect(call?.io.models).toBeTypeOf("function");
    expect((await reread(id)).state).toBe("running");
    call?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
    expect(await lockFree(id)).toBe(true);
  } finally {
    await w.stop();
  }
});

test("the 3a worker never takes it", async () => {
  const id = await launchJob("not-3a-1");
  expect(await workOne(db.conn, db.env, { command: stub().command, log: () => {} })).toBe("idle");
  expect((await reread(id)).state).toBe("waiting");
});

test("two runs workers hold two runs, never one twice", async () => {
  await launchJob("pair-a");
  await launchJob("pair-b");
  const { calls, command } = stub();
  const other = createDb(db.made.url);
  const one = worker(command);
  const two = worker(command, { conn: other });
  try {
    await poll(() => calls.length).toBe(2);
    await poll(async () => [
      (await reread(await idOf("pair-a"))).state,
      (await reread(await idOf("pair-b"))).state,
    ]).toEqual(["running", "running"]);
    expect(calls.length).toBe(2);
    expect(new Set(calls.map((call) => call.argv[3]))).toEqual(new Set(["pair-a", "pair-b"]));
    for (const call of calls) call.finish(0);
  } finally {
    await one.stop();
    await two.stop();
    await other.close();
  }
});

test("two runs held at once each have their own connection: one ending leaves the other's", async () => {
  await launchJob("own-a");
  await launchJob("own-b");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(2);
    // The two are taken in either order.
    const of = (run: string) => calls.find((call) => call.argv.includes(run)) as Call;
    const [a, b] = [of("own-a"), of("own-b")];
    expect(a.io.conn).toBeDefined();
    expect(a.io.conn).not.toBe(b.io.conn);
    a.finish(0);
    await poll(async () => (await reread(await idOf("own-a"))).state).toBe("done");
    const sqlOf = (call: Call) => {
      if (!call.io.conn) throw new Error("no connection");
      return call.io.conn.sql;
    };
    await expect(sqlOf(a)`select 1`).rejects.toThrow();
    expect([...(await sqlOf(b)`select 1 as one`)]).toEqual([{ one: 1 }]);
    b.finish(0);
  } finally {
    await w.stop();
  }
});

const idOf = async (run: string) => {
  const [row] = await db.owner.sql<{ id: string }[]>`
    select id from jobs where run = ${run} order by asked_at desc limit 1`;
  return row?.id ?? "";
};

test("a command given a connection keeps its run there, not at DATABASE_URL", async () => {
  const err: string[] = [];
  await runCommand(["status", "nowhere-1"], {
    out: () => {},
    err: (s) => err.push(s),
    env: { DATABASE_URL: "postgres://nobody:x@127.0.0.1:1/none", COMMONS_LAB: "a" },
    conn: db.conn,
  });
  expect(err.join("\n")).not.toContain("can't be reached");
});

test("exit 3 stops the job with the question", async () => {
  const id = await launchJob("ask-1");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    calls[0]?.io.err("The run stopped while making seat few-h1. Was it made?");
    calls[0]?.finish(3);
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect((await reread(id)).question).toBe(
      "The run stopped while making seat few-h1. Was it made?",
    );
  } finally {
    await w.stop();
  }
});

test("Stop ends the command's signal, and the job is stopped with who and why", async () => {
  const id = await launchJob("stop-1");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    await db.owner.sql`update jobs set ask = 'stop', asked_by = 'Ada', asked_why = 'a pause'
      where id = ${id}`;
    await poll(() => calls[0]?.io.signal?.aborted).toBe(true);
    await poll(async () => (await reread(id)).state).toBe("stopped");
    const job = await reread(id);
    expect([job.reason, job.ask]).toEqual(["Stopped by Ada: a pause", null]);
    expect(await lockFree(id)).toBe(true);
  } finally {
    await w.stop();
  }
});

test("who stopped a run, why and when stays in its log after the worker saves and the run carries on", async () => {
  const id = await launchJob("stoplog-1");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    calls[0]?.io.out("a line the run wrote");
    await askStop(db.conn, "a", id, { by: "Di", why: "Looks wrong" });
    await poll(async () => (await reread(id)).state).toBe("stopped");
    await answer(db.conn, "a", id, { by: "Di", carryOn: true });
    const { log, reason } = await reread(id);
    expect(reason).toBeNull();
    expect(log).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z Di stopped the run: Looks wrong$/m);
    expect(log).toContain("a line the run wrote");
    expect(log).toMatch(/Z Di chose to carry on\.$/m);
  } finally {
    await w.stop();
  }
});

test("an End asked while a Stop is pending isn't dropped: the job is ended through end", async () => {
  const id = await launchJob("stopend-1");
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'stopend-1', '{}')`;
  const calls: string[][] = [];
  let aborted = false;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const command = (argv: string[], io: Io) =>
    new Promise<number>((resolve) => {
      calls.push(argv);
      if (argv[0] === "end" || argv[0] === "status") return resolve(0);
      io.signal?.addEventListener(
        "abort",
        () => {
          aborted = true;
          void gate.then(() => resolve(1));
        },
        { once: true },
      );
    });
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    await askStop(db.conn, "a", id, { by: "Di", why: "pause" });
    await poll(async () => (await reread(id)).askedBy).toBe("Di");
    // The worker has read the stop and holds the run's turn.
    await poll(() => aborted).toBe(true);
    await askEnd(db.conn, "a", id, { by: "Ana", why: "over", name: "stopend-1" });
    release();
    await poll(async () => (await reread(id)).state).toBe("done");
    expect(calls.map((argv) => argv[0])).toContain("end");
    expect((await reread(id)).reason).toBe("Ended by Ana: over");
  } finally {
    release();
    await w.stop();
  }
});

test("End stops the run, then runs end, and the job is done", async () => {
  const id = await launchJob("end-1");
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    await db.owner
      .sql`update jobs set ask = 'end', asked_by = 'Ada', asked_why = 'the pilot is over'
      where id = ${id}`;
    await poll(async () => (await reread(id)).state).toBe("done");
    expect(calls[0]?.io.signal?.aborted).toBe(true);
    expect(calls[1]?.argv).toEqual(["end", "end-1", "--yes"]);
    expect((await reread(id)).reason).toBe("Ended by Ada: the pilot is over");
  } finally {
    await w.stop();
  }
});

test("an End's log has what end did, not the stopped run's advice to resume it", async () => {
  const id = await launchJob("endlog-1");
  const calls: Call[] = [];
  const command = (argv: string[], io: Io) =>
    new Promise<number>((resolve) => {
      calls.push({ argv, io, finish: resolve });
      if (argv[0] === "status") return resolve(0);
      if (argv[0] === "end") {
        io.out("few-h1: closed");
        return resolve(0);
      }
      io.out("a line the run wrote");
      io.signal?.addEventListener(
        "abort",
        () => {
          io.out("Stopped early. These worlds are still open on the platform: few-h1");
          io.out(io.carryOn ?? "To carry on: commons resume endlog-1");
          resolve(1);
        },
        { once: true },
      );
    });
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    expect(calls[0]?.io.carryOn).toBe("To carry on, press Carry on on the run's page.");
    await askEnd(db.conn, "a", id, { by: "Ana", why: "over", name: "endlog-1" });
    await poll(async () => (await reread(id)).state).toBe("done");
    const { log } = await reread(id);
    expect(log).toContain("a line the run wrote");
    expect(log).toMatch(/Z Ana ended the run: over$/m);
    expect(log).toContain("few-h1: closed");
    expect(log).not.toContain("Stopped early");
    expect(log).not.toContain("carry on");
  } finally {
    await w.stop();
  }
});

test("SIGTERM leaves the job running and unlocked, and another worker resumes it with resume", async () => {
  const id = await launchJob("term-1");
  const first = stub();
  const w = worker(first.command);
  await poll(() => first.calls.length).toBe(1);
  // The launch saved the run before it stopped.
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'term-1', '{}')`;
  await w.stop();
  expect(first.calls[0]?.io.signal?.aborted).toBe(true);
  expect((await reread(id)).state).toBe("running");
  expect(await lockFree(id)).toBe(true);
  const second = stub();
  const again = worker(second.command);
  try {
    await poll(() => second.calls.length).toBe(1);
    expect(second.calls[0]?.argv).toEqual(["resume", "term-1"]);
    second.calls[0]?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
  } finally {
    await again.stop();
  }
});

test("a person's answer is given to resume once", async () => {
  const id = await launchJob("answer-1");
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'answer-1', '{}')`;
  await db.owner.sql`update jobs set next_flags = '["--made-nothing"]' where id = ${id}`;
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    expect(calls[0]?.argv).toEqual(["resume", "answer-1", "--made-nothing"]);
    expect((await reread(id)).nextFlags).toEqual([]);
    calls[0]?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
  } finally {
    await w.stop();
  }
});

test("three takes in an hour without a save stop the job", async () => {
  const id = await launchJob("takes-1");
  await db.owner.sql`update jobs set state = 'running',
    takes = array[now() - interval '20 minutes', now() - interval '10 minutes']::timestamptz[]
    where id = ${id}`;
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect((await reread(id)).reason).toBe(
      "This run was started 3 times in an hour without saving, so it waits for you. Carry on when the cause is fixed.",
    );
    expect(TOO_MANY_TAKES).toBe((await reread(id)).reason);
    expect(calls).toEqual([]);
  } finally {
    await w.stop();
  }
});

test("no key or grant appears in the job's log or row", async () => {
  const seal = sealer({ COMMONS_SECRET_KEY: SECRET_KEY });
  if (!seal) throw new Error("no sealer");
  await setSecret(db.conn, "a", "anthropic", { value: KEY, by: "Ada" }, seal);
  await setSecret(db.conn, "a", "webhook", { value: WEBHOOK, by: "Ada" }, seal);
  const id = await launchJob("secret-1");
  const { calls, command } = stub();
  const w = worker(command, { env: { ...env(), ANTHROPIC_API_KEY: "sk-ant-host-0123456789" } });
  try {
    await poll(() => calls.length).toBe(1);
    const io = calls[0]?.io as Io;
    io.out(`grant ${io.env.COMMONS_GRANT} key ${KEY} host sk-ant-host-0123456789`);
    io.err(`webhook ${WEBHOOK}`);
    calls[0]?.finish(1);
    await poll(async () => (await reread(id)).state).toBe("stopped");
    const [row] = await db.owner.sql`select * from jobs where id = ${id}`;
    const text = JSON.stringify(row);
    expect(text).toContain("grant");
    for (const secret of [GRANT, KEY, WEBHOOK, "sk-ant-host-0123456789", SECRET_KEY]) {
      expect(text).not.toContain(secret);
    }
  } finally {
    await w.stop();
    await db.owner.sql`delete from lab_secrets where kind in ('anthropic', 'webhook')`;
  }
});

test("a call nothing pays for is the job's note, and posted once to the lab's webhook", async () => {
  const seal = sealer({ COMMONS_SECRET_KEY: SECRET_KEY });
  if (!seal) throw new Error("no sealer");
  await setSecret(db.conn, "a", "webhook", { value: WEBHOOK, by: "Ada" }, seal);
  const id = await launchJob("unpaid-1");
  const posts: { url: string; body: string }[] = [];
  const fetch = (async (url: unknown, init?: RequestInit) => {
    posts.push({ url: String(url), body: String(init?.body) });
    return new Response("ok");
  }) as typeof globalThis.fetch;
  const { calls, command } = stub();
  const w = worker(command, { fetch, env: { ...env(), HOSTED: "true" } });
  try {
    await poll(() => calls.length).toBe(1);
    const model = calls[0]?.io.models?.({ provider: "anthropic", name: "claude-x" }, "residents");
    for (let i = 0; i < 2; i++) {
      await expect(
        model?.complete({ system: "", messages: [{ role: "user", content: "hi" }] } as never),
      ).rejects.toThrow("needs your lab's Anthropic key");
    }
    const reason = "The residents' model, claude-x, needs your lab's Anthropic key.";
    await poll(async () => (await reread(id)).note).toBe(reason);
    await poll(() => posts.length).toBe(1);
    await new Promise((done) => setTimeout(done, 100));
    expect(posts).toEqual([
      { url: WEBHOOK, body: JSON.stringify({ text: `unpaid-1: ${reason}` }) },
    ]);
    calls[0]?.finish(0);
  } finally {
    await w.stop();
    await db.owner.sql`delete from lab_secrets where kind = 'webhook'`;
  }
});

test("a held run's health is posted to the lab's webhook by status", async () => {
  const seal = sealer({ COMMONS_SECRET_KEY: SECRET_KEY });
  if (!seal) throw new Error("no sealer");
  await setSecret(db.conn, "a", "webhook", { value: WEBHOOK, by: "Ada" }, seal);
  const id = await launchJob("health-1");
  const { calls, command } = stub();
  const w = worker(command, { statusMs: 50 });
  try {
    await poll(() => calls.some((call) => call.argv[0] === "status")).toBe(true);
    const status = calls.find((call) => call.argv[0] === "status");
    expect(status?.argv).toEqual(["status", "health-1", "--alert", WEBHOOK]);
    expect(status?.io.conn).toBe(calls[0]?.io.conn);
    calls[0]?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
    expect((await reread(id)).log).not.toContain(WEBHOOK);
  } finally {
    await w.stop();
    await db.owner.sql`delete from lab_secrets where kind = 'webhook'`;
  }
});

// A real launch or resume stopped while it waits for a batch has nothing open, and exits 0.
test("SIGTERM while a run waits, so it exits 0, leaves the job running and unlocked", async () => {
  const id = await launchJob("wait-term-1");
  const { calls, command } = stub({ end: 0, status: 0 }, 0);
  const w = worker(command);
  await poll(() => calls.length).toBe(1);
  await w.stop();
  expect((await reread(id)).state).toBe("running");
  expect(await lockFree(id)).toBe(true);
});

test("Stop while a run waits, so it exits 0, stops the job", async () => {
  const id = await launchJob("wait-stop-1");
  const { calls, command } = stub({ end: 0, status: 0 }, 0);
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    await db.owner.sql`update jobs set ask = 'stop', asked_by = 'Ada', asked_why = 'a pause'
      where id = ${id}`;
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect((await reread(id)).reason).toBe("Stopped by Ada: a pause");
  } finally {
    await w.stop();
  }
});

test("End while a run waits, so it exits 0, runs end, and the job is done", async () => {
  const id = await launchJob("wait-end-1");
  const { calls, command } = stub({ end: 0, status: 0 }, 0);
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    await db.owner.sql`update jobs set ask = 'end', asked_by = 'Ada', asked_why = 'over'
      where id = ${id}`;
    await poll(async () => (await reread(id)).state).toBe("done");
    expect(calls[1]?.argv).toEqual(["end", "wait-end-1", "--yes"]);
    expect((await reread(id)).reason).toBe("Ended by Ada: over");
  } finally {
    await w.stop();
  }
});

test("a runs worker at its limit takes no more runs, and says so once", async () => {
  await launchJob("limit-a");
  await launchJob("limit-b");
  const { calls, command } = stub();
  const w = worker(command, { env: { ...env(), COMMONS_MAX_RUNS: "1" } });
  try {
    await poll(() => calls.length).toBe(1);
    await poll(() => w.log.some((line) => line.includes("holds 1 runs, its most"))).toBe(true);
    expect(calls.length).toBe(1);
    expect(w.log.filter((line) => line.includes("holds 1 runs, its most"))).toHaveLength(1);
    calls[0]?.finish(0);
    await poll(() => calls.length).toBe(2);
    expect(calls[1]?.argv[3]).toBe("limit-b");
    calls[1]?.finish(0);
  } finally {
    await w.stop();
  }
});

test("a held run's environment has no host model key: its models come through io.models", async () => {
  await launchJob("nokeys-1");
  const { calls, command } = stub();
  const w = worker(command, {
    env: {
      ...env(),
      ANTHROPIC_API_KEY: "sk-ant-host-0123456789",
      OPENAI_API_KEY: "sk-openai-0123456789",
    },
  });
  try {
    await poll(() => calls.length).toBe(1);
    const given = calls[0]?.io.env ?? {};
    expect("ANTHROPIC_API_KEY" in given).toBe(false);
    expect("OPENAI_API_KEY" in given).toBe(false);
    expect(given.COMMONS_GRANT).toBe(GRANT);
    calls[0]?.finish(0);
  } finally {
    await w.stop();
  }
});

test("a resume that exits 1 stops the job with its reason, and Carry on resumes it", async () => {
  const id = await launchJob("blip-1");
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'blip-1', '{}')`;
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    calls[0]?.io.err("Truman didn't answer: 502 Bad Gateway");
    calls[0]?.finish(1);
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect(await reread(id)).toMatchObject({
      reason: "Truman didn't answer: 502 Bad Gateway",
      question: null,
    });
    await answer(db.conn, "a", id, { by: "Ada", carryOn: true });
    await poll(() => calls.length).toBe(2);
    expect(calls[1]?.argv).toEqual(["resume", "blip-1"]);
    calls[1]?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
  } finally {
    await w.stop();
  }
});

test("an end that exits 1 stops the job with its reason, and End can be asked again", async () => {
  const id = await launchJob("half-end-1");
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'half-end-1', '{}')`;
  await db.owner.sql`update jobs set ask = 'end', asked_by = 'Ada', asked_why = 'over'
    where id = ${id}`;
  const ends: number[] = [1, 0];
  const calls: string[][] = [];
  const command = async (argv: string[], io: Io) => {
    calls.push(argv);
    if (argv[0] !== "end") return 0;
    const code = ends.shift() ?? 0;
    if (code !== 0) io.err("few-h1 couldn't be closed (503). Run end again to close the rest.");
    return code;
  };
  const w = worker(command);
  try {
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect(await reread(id)).toMatchObject({
      reason: "few-h1 couldn't be closed (503). Run end again to close the rest.",
      ask: null,
    });
    await askEnd(db.conn, "a", id, { by: "Ada", why: "again", name: "half-end-1" });
    await poll(async () => (await reread(id)).state).toBe("done");
    expect(calls).toEqual([
      ["end", "half-end-1", "--yes"],
      ["end", "half-end-1", "--yes"],
    ]);
    expect((await reread(id)).reason).toBe("Ended by Ada: again");
  } finally {
    await w.stop();
  }
});

test("a resume given --made x that exits 1 is stopped again with the same question", async () => {
  const question = "The run stopped while making seat few-h1. Was it made?";
  const id = await launchJob("wrong-id-1");
  await db.owner.sql`insert into runs (lab, name, plan) values ('a', 'wrong-id-1', '{}')`;
  await db.owner.sql`update jobs set state = 'stopped', question = ${question} where id = ${id}`;
  await answer(db.conn, "a", id, { by: "Ada", made: "seat-9" });
  const { calls, command } = stub();
  const w = worker(command);
  try {
    await poll(() => calls.length).toBe(1);
    expect(calls[0]?.argv).toEqual(["resume", "wrong-id-1", "--made", "seat-9"]);
    calls[0]?.io.err("seat-9 is one of this run's own seats or worlds. Check the id.");
    calls[0]?.finish(1);
    await poll(async () => (await reread(id)).state).toBe("stopped");
    expect(await reread(id)).toMatchObject({
      question,
      reason: "seat-9 is one of this run's own seats or worlds. Check the id.",
      nextFlags: [],
    });
    // The person can answer again.
    await answer(db.conn, "a", id, { by: "Ada", madeNothing: true });
    await poll(() => calls.length).toBe(2);
    expect(calls[1]?.argv).toEqual(["resume", "wrong-id-1", "--made-nothing"]);
    calls[1]?.finish(0);
    await poll(async () => (await reread(id)).state).toBe("done");
  } finally {
    await w.stop();
  }
});

test("commons worker --runs, as a process, starts, and on SIGTERM stops with 0", async () => {
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "../cli.ts"), "worker", "--runs"],
    {
      env: { ...process.env, DATABASE_URL: db.made.url, COMMONS_SECRET_KEY: SECRET_KEY },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    out += String(chunk);
  });
  const ended = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
  try {
    await poll(() => out, { timeout: 15_000 }).toContain("Runs worker started.");
  } finally {
    child.kill("SIGTERM");
  }
  expect(await ended).toBe(0);
});

test("commons worker --runs lets go of the connection it checked the database with", async () => {
  // Hosting counts 5 + 3 a run for this worker (infra/lib/stages.ts), and nothing more.
  const name = `runs-worker-${randomBytes(4).toString("hex")}`;
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "../cli.ts"), "worker", "--runs"],
    {
      env: {
        ...process.env,
        DATABASE_URL: db.made.url,
        COMMONS_SECRET_KEY: SECRET_KEY,
        PGAPPNAME: name,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += String(chunk);
  });
  const ended = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
  const open = async () => {
    const [row] = await db.owner.sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity where application_name = ${name}`;
    return row?.n ?? 0;
  };
  try {
    await poll(() => out, { timeout: 15_000 }).toContain("Runs worker started.");
    // Its own pool's one connection, for finding work, once it has looked.
    await poll(open).toBe(1);
    await new Promise((settle) => setTimeout(settle, 500));
    expect(await open()).toBe(1);
  } finally {
    child.kill("SIGTERM");
  }
  expect(await ended).toBe(0);
});
