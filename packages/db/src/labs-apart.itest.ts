import postgres from "postgres";
import { afterAll, beforeAll, expect, test } from "vitest";
import { LAB_TABLES, RUN_TABLES } from "./schema.ts";
import { createTestDatabase } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let owner: postgres.Sql;
let app: postgres.Sql;
const ids: Record<string, number> = {};

const MARK = "SECRET-WORDS";

/** As the owner, who isn't held by row-level security: one run in a lab, a row in every table. */
async function runIn(lab: string): Promise<number> {
  const [run] = await owner<{ id: number }[]>`
    insert into runs (lab, name, plan) values (${lab}, 'who-1', ${owner.json({ note: MARK })})
    returning id`;
  const id = Number(run?.id);
  for (const table of RUN_TABLES) {
    if (table === "runs") continue;
    if (table === "events") {
      await owner`insert into events (lab, run_id, world_id, event_id, body)
        values (${lab}, ${id}, 'w', 'e', ${owner.json({ text: MARK })})`;
    } else if (table === "run_files") {
      await owner`insert into run_files (lab, run_id, path, text)
        values (${lab}, ${id}, 'state.json', ${MARK})`;
    } else {
      await owner`insert into ${owner(table)} (lab, run_id, world_id, body)
        values (${lab}, ${id}, 'w', ${owner.json({ text: MARK })})`;
    }
  }
  const [upload] = await owner<{ id: string }[]>`
    insert into uploads (lab, name, by, checked) values (${lab}, 'norms', 'Ada', ${owner.json([])})
    returning id`;
  await owner`insert into upload_files (upload, lab, path, text)
    values (${upload?.id ?? ""}, ${lab}, 'plan.yaml', ${MARK})`;
  const [job] = await owner<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, by) values (${lab}, ${upload?.id ?? ""}, 'sweep', 'sweep.yaml', 'Ada')
    returning id`;
  await owner`insert into job_files (job, lab, path, text)
    values (${job?.id ?? ""}, ${lab}, 'steady.csv', ${MARK})`;
  return id;
}

beforeAll(async () => {
  made = await createTestDatabase();
  owner = postgres(made.ownerUrl, { onnotice: () => {} });
  app = postgres(made.url, { onnotice: () => {} });
  ids.a = await runIn("a");
  ids.b = await runIn("b");
});
afterAll(async () => {
  await owner.end();
  await app.end();
  await made.destroy();
});

/** Runs `work` as the app, in a transaction for one lab. */
const inLab = <T>(lab: string, work: (tx: postgres.TransactionSql) => Promise<T>) =>
  app.begin(async (tx) => {
    await tx`select set_config('app.lab', ${lab}, true)`;
    return work(tx);
  }) as Promise<T>;

test("with no lab set, the app sees no row of any lab's table", async () => {
  for (const table of LAB_TABLES) {
    const [row] = await app<{ n: number }[]>`select count(*)::int as n from ${app(table)}`;
    expect([table, row?.n]).toEqual([table, 0]);
  }
});

test("with no lab set, the app can't add a row", async () => {
  await expect(app`insert into runs (lab, name) values ('a', 'x')`).rejects.toThrow(
    /row-level security/,
  );
});

test("with lab a set, the app sees a's rows and none of b's", async () => {
  await inLab("a", async (tx) => {
    const found = await tx<{ id: number }[]>`select id from runs where id = ${ids.a ?? 0}`;
    expect(found).toHaveLength(1);
    const theirs = await tx<{ id: number }[]>`select id from runs where id = ${ids.b ?? 0}`;
    expect(theirs).toHaveLength(0);
    const files = await tx`select * from run_files where run_id = ${ids.b ?? 0}`;
    expect(files).toHaveLength(0);
  });
});

test("with lab a set, the app can't write a row for lab b", async () => {
  await expect(
    inLab("a", (tx) => tx`insert into runs (lab, name) values ('b', 'x')`),
  ).rejects.toThrow(/row-level security/);
  // Nor move one of a's rows into b.
  await expect(
    inLab("a", (tx) => tx`update runs set lab = 'b' where id = ${ids.a ?? 0}`),
  ).rejects.toThrow(/row-level security/);
});

test("the setting lasts only to the end of its transaction", async () => {
  const reserved = await app.reserve();
  try {
    await reserved`begin`;
    await reserved`select set_config('app.lab', 'a', true)`;
    const [row] = await reserved<{ n: number }[]>`select count(*)::int as n from runs`;
    expect(row?.n).toBe(1);
    await reserved`commit`;
    const [after] = await reserved<{ n: number }[]>`select count(*)::int as n from runs`;
    expect(after?.n).toBe(0);
  } finally {
    reserved.release();
  }
});

test("lab_counts gives numbers for each lab and nothing of a row", async () => {
  const rows = await app`select * from lab_counts() order by lab`;
  expect(rows.map((row) => row.lab)).toEqual(["a", "b"]);
  expect(rows[0]).toMatchObject({ runs: "1", worlds: "1", model_calls: "1" });
  expect(rows[0]?.last_saved).toBeInstanceOf(Date);
  expect(JSON.stringify(rows)).not.toContain(MARK);
});

test("the app's login can't bypass row-level security", async () => {
  const [row] = await app<{ bypass: boolean }[]>`
    select rolbypassrls as bypass from pg_roles where rolname = current_user`;
  expect(row?.bypass).toBe(false);
});

test("every table with a lab column is under row-level security, but lab_members", async () => {
  // lab_members is read across labs, to find the labs a person is in. It holds no lab's work.
  const tables = await owner<{ table: string; secured: boolean; policies: number }[]>`
    select c.table_name as table, k.relrowsecurity as secured,
      (select count(*)::int from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.table_name) as policies
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name
    join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
    where c.table_schema = 'public' and c.column_name = 'lab' and c.table_name <> 'lab_members'
    order by c.table_name`;
  expect(tables.length).toBeGreaterThanOrEqual(LAB_TABLES.length);
  for (const row of tables) {
    expect([row.table, row.secured, row.policies > 0]).toEqual([row.table, true, true]);
  }
  expect(tables.map((row) => row.table).sort()).toEqual([...LAB_TABLES].sort());
});

test("lab_activity counts uploads and jobs for each lab, and nothing of a row", async () => {
  const rows = await app`select * from lab_activity() order by lab`;
  expect(rows.map((row) => row.lab)).toEqual(["a", "b"]);
  expect(rows[0]).toMatchObject({
    uploads: "1",
    jobs_waiting: "1",
    jobs_running: "0",
    jobs_failed_today: "0",
  });
  expect(JSON.stringify(rows)).not.toContain(MARK);
});
