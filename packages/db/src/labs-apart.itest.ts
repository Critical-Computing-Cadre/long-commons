import postgres from "postgres";
import { afterAll, beforeAll, expect, test } from "vitest";
import { RUN_TABLES } from "./schema.ts";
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

test("with no lab set, the app sees no row of any run table", async () => {
  for (const table of RUN_TABLES) {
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
