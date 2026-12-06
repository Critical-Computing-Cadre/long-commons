import postgres from "postgres";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { createTestDatabase } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let owner: postgres.Sql;
let app: postgres.Sql;
const opened: postgres.Sql[] = [];

beforeAll(async () => {
  made = await createTestDatabase();
  owner = postgres(made.ownerUrl, { onnotice: () => {} });
  app = postgres(made.url, { onnotice: () => {} });
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((conn) => conn.end({ timeout: 0 })));
  await owner`delete from jobs`;
  await owner`delete from uploads`;
  await owner`delete from host_spending`;
  await owner`delete from lab_secrets`;
  await owner`delete from labs`;
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await made.destroy();
});

/** A connection as the app, with one backend, as a worker keeps for a job. */
function worker(): postgres.Sql {
  const conn = postgres(made.url, { max: 1, onnotice: () => {} });
  opened.push(conn);
  return conn;
}

/** As the owner: a job of `kind` for `lab`, asked `secondsAgo` seconds ago. */
async function job(
  lab: string,
  kind: "launch" | "sweep" | "simulate",
  secondsAgo: number,
  run: string | null = null,
): Promise<string> {
  const [upload] = await owner<{ id: string }[]>`
    insert into uploads (lab, name, by, checked) values (${lab}, 'norms', 'Ada', ${owner.json([])})
    returning id`;
  const [row] = await owner<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, run, by, asked_at)
    values (${lab}, ${upload?.id ?? ""}, ${kind}, 'plan.yaml', ${run}, 'Ada',
      now() - make_interval(secs => ${secondsAgo}))
    returning id`;
  return row?.id ?? "";
}

type Taken = { id: string; lab: string };
const takeRun = async (conn: postgres.Sql): Promise<Taken | undefined> =>
  (await conn<Taken[]>`select * from take_run()`)[0];

test("lab_secrets and host_spending keep each lab's rows apart", async () => {
  await app.begin(async (tx) => {
    await tx`select set_config('app.lab', 'a', true)`;
    await tx`insert into lab_secrets (lab, kind, sealed, last4, set_by)
      values ('a', 'anthropic', 'sealed', 'abcd', 'Ada')`;
    await tx`insert into host_spending (lab, run, model, cost_usd)
      values ('a', 'r1', 'm', 0.012345)`;
  });
  await app.begin(async (tx) => {
    await tx`select set_config('app.lab', 'b', true)`;
    expect(await tx`select * from lab_secrets`).toHaveLength(0);
    expect(await tx`select * from host_spending`).toHaveLength(0);
  });
  await expect(
    app.begin(async (tx) => {
      await tx`select set_config('app.lab', 'b', true)`;
      await tx`insert into lab_secrets (lab, kind, sealed, last4, set_by)
        values ('a', 'openai', 's', 'wxyz', 'Bo')`;
    }),
  ).rejects.toThrow(/row-level security/);
  await app.begin(async (tx) => {
    await tx`select set_config('app.lab', 'a', true)`;
    expect(await tx`select * from lab_secrets`).toHaveLength(1);
    expect(await tx`select * from host_spending`).toHaveLength(1);
  });
});

test("take_job never takes a launch, and take_run takes nothing else", async () => {
  const sweep = await job("a", "sweep", 30);
  const launch = await job("a", "launch", 20, "r1");
  const [taken] = await worker()<Taken[]>`select id, lab from take_job()`;
  expect(taken?.id).toBe(sweep);
  expect(await worker()`select * from take_job()`).toHaveLength(0);
  expect(await takeRun(worker())).toEqual({ id: launch, lab: "a" });
  expect(await takeRun(worker())).toBeUndefined();
});

test("take_run takes no sweep or simulation", async () => {
  await job("a", "sweep", 30);
  await job("a", "simulate", 20, "r2");
  expect(await takeRun(worker())).toBeUndefined();
});

test("two sessions calling take_run never take one job", async () => {
  await job("a", "launch", 20, "r1");
  await job("a", "launch", 10, "r2");
  const [one, two] = await Promise.all([takeRun(worker()), takeRun(worker())]);
  expect(one).toBeDefined();
  expect(two).toBeDefined();
  expect(one?.id).not.toBe(two?.id);
  expect(await takeRun(worker())).toBeUndefined();
});

test("take_run takes a running launch job whose lock is free, and appends to its takes", async () => {
  const id = await job("a", "launch", 20, "r1");
  const first = worker();
  expect((await takeRun(first))?.id).toBe(id);
  // A live holder keeps it.
  expect(await takeRun(worker())).toBeUndefined();
  await first.end({ timeout: 0 });
  const second = worker();
  await vi.waitFor(
    async () => {
      expect((await takeRun(second))?.id).toBe(id);
    },
    { timeout: 5000, interval: 50 },
  );
  const [row] = await owner<{ state: string; started_at: Date | null; takes: Date[] }[]>`
    select state, started_at, takes from jobs where id = ${id}`;
  expect(row?.state).toBe("running");
  expect(row?.started_at).toBeInstanceOf(Date);
  expect(row?.takes).toHaveLength(2);
});

test("take_run never fails a job for its takes", async () => {
  const id = await job("a", "launch", 20, "r1");
  await owner`update jobs set state = 'running', takes = array_fill(now(), array[5]) where id = ${id}`;
  expect((await takeRun(worker()))?.id).toBe(id);
  const [row] = await owner`select state, takes from jobs where id = ${id}`;
  expect(row?.state).toBe("running");
  expect(row?.takes).toHaveLength(6);
});

test("lab_hosting gives each lab's starter budget, host spend, and runs going and stopped", async () => {
  await owner`insert into labs (slug, name, starter_budget_usd) values ('a', 'A', 5.00)`;
  await owner`insert into labs (slug, name) values ('b', 'B')`;
  await job("a", "launch", 50, "r1");
  const stopped = await job("a", "launch", 40, "r2");
  await owner`update jobs set state = 'stopped' where id = ${stopped}`;
  const running = await job("a", "launch", 30, "r3");
  await owner`update jobs set state = 'running' where id = ${running}`;
  const done = await job("a", "launch", 20, "r4");
  await owner`update jobs set state = 'done' where id = ${done}`;
  await owner`insert into host_spending (lab, run, model, cost_usd) values
    ('a', 'r1', 'm', 0.5), ('a', 'r3', 'm', 1.25)`;
  const rows = await app`select * from lab_hosting() order by lab`;
  expect(rows.map((row) => row.lab)).toEqual(["a", "b"]);
  expect(rows[0]).toMatchObject({
    lab: "a",
    starter_budget_usd: "5.00",
    host_used_usd: "1.750000",
    runs_going: "2",
    runs_stopped: "1",
  });
  expect(rows[1]).toMatchObject({
    lab: "b",
    starter_budget_usd: null,
    host_used_usd: "0",
    runs_going: "0",
    runs_stopped: "0",
  });
});

test("a job may be stopped, and a launch job holds its run name while stopped", async () => {
  const id = await job("a", "launch", 10, "r1");
  await owner`update jobs set state = 'stopped', ask = 'stop', asked_by = 'Ada',
    asked_why = 'cost', question = 'Go on?', next_flags = ${owner.json(["--x"])}, note = 'n'
    where id = ${id}`;
  const [row] = await owner`select state, ask, next_flags from jobs where id = ${id}`;
  expect(row?.state).toBe("stopped");
  expect(row?.ask).toBe("stop");
  expect(row?.next_flags).toEqual(["--x"]);
  await expect(job("a", "launch", 5, "r1")).rejects.toThrow(/jobs_run_held/);
  await owner`update jobs set state = 'failed' where id = ${id}`;
  expect(await job("a", "launch", 5, "r1")).toBeTruthy();
  await expect(owner`update jobs set ask = 'dance' where id = ${id}`).rejects.toThrow(/jobs_ask/);
});
