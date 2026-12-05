import postgres from "postgres";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { createTestDatabase } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let owner: postgres.Sql;
const opened: postgres.Sql[] = [];

beforeAll(async () => {
  made = await createTestDatabase();
  owner = postgres(made.ownerUrl, { onnotice: () => {} });
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((conn) => conn.end({ timeout: 0 })));
  await owner`delete from jobs`;
  await owner`delete from uploads`;
});
afterAll(async () => {
  await owner.end();
  await made.destroy();
});

/** A connection as the app, with one backend, as a worker keeps for a job. */
function worker(): postgres.Sql {
  const conn = postgres(made.url, { max: 1, onnotice: () => {} });
  opened.push(conn);
  return conn;
}

/** As the owner: a waiting job for `lab`, asked `secondsAgo` seconds ago. */
async function waitingJob(lab: string, secondsAgo: number): Promise<string> {
  const [upload] = await owner<{ id: string }[]>`
    insert into uploads (lab, name, by, checked) values (${lab}, 'norms', 'Ada', ${owner.json([])})
    returning id`;
  const [job] = await owner<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, by, asked_at)
    values (${lab}, ${upload?.id ?? ""}, 'sweep', 'sweep.yaml', 'Ada',
      now() - make_interval(secs => ${secondsAgo}))
    returning id`;
  return job?.id ?? "";
}

type Taken = { id: string; lab: string; attempts: number };
const take = async (conn: postgres.Sql): Promise<Taken | undefined> =>
  (await conn<Taken[]>`select * from take_job()`)[0];

test("take_job takes the oldest waiting job of any lab, and marks it running", async () => {
  await waitingJob("a", 10);
  const first = await waitingJob("b", 20);
  const taken = await take(worker());
  expect(taken).toEqual({ id: first, lab: "b", attempts: 1 });
  const [row] = await owner`select state, started_at from jobs where id = ${first}`;
  expect(row?.state).toBe("running");
  expect(row?.started_at).toBeInstanceOf(Date);
});

test("two connections never take the same job", async () => {
  await waitingJob("a", 10);
  await waitingJob("a", 20);
  const [one, two] = await Promise.all([take(worker()), take(worker())]);
  expect(one).toBeDefined();
  expect(two).toBeDefined();
  expect(one?.id).not.toBe(two?.id);
  expect(await take(worker())).toBeUndefined();
});

test("a running job whose taker's connection ended is taken again, once", async () => {
  const id = await waitingJob("a", 10);
  const first = worker();
  expect((await take(first))?.id).toBe(id);
  await first.end({ timeout: 0 });
  const second = worker();
  await vi.waitFor(
    async () => {
      expect(await take(second)).toEqual({ id, lab: "a", attempts: 2 });
    },
    { timeout: 5000, interval: 50 },
  );
  expect(await take(worker())).toBeUndefined();
});

test("a running job whose taker is alive is not taken", async () => {
  await waitingJob("a", 10);
  const first = worker();
  expect(await take(first)).toBeDefined();
  expect(await take(worker())).toBeUndefined();
});

test("take_job leaves no lock on a job it didn't take", async () => {
  await waitingJob("a", 10);
  const other = await waitingJob("a", 5);
  const first = worker();
  await take(first);
  const [held] = await owner<{ n: number }[]>`
    select count(*)::int as n from pg_locks
    where locktype = 'advisory' and objid = (hashtextextended(${`job:${other}`}, 0) & 4294967295)::oid`;
  expect(held?.n).toBe(0);
});

test("a job that stopped its worker three times fails, and the next job is taken", async () => {
  const stuck = await waitingJob("a", 20);
  const next = await waitingJob("b", 10);
  await owner`update jobs set state = 'running', attempts = 3 where id = ${stuck}`;
  expect(await take(worker())).toEqual({ id: next, lab: "b", attempts: 1 });
  const [row] = await owner`select state, reason, finished_at from jobs where id = ${stuck}`;
  expect(row?.state).toBe("failed");
  expect(row?.reason).toBe(
    "This job stopped its worker 3 times, so it isn't tried again. It may be too big to run here.",
  );
  expect(row?.finished_at).toBeInstanceOf(Date);
});
