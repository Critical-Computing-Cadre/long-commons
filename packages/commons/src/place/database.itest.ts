import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { RunStore } from "../store.ts";
import { CHECK, describePlace, simulated } from "./contract.ts";
import { databasePlace } from "./database.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
const open: Connection[] = [];

beforeAll(async () => {
  made = await createTestDatabase();
});
afterAll(async () => {
  await Promise.all(open.map((each) => each.close()));
  await made.destroy();
});

/** A connection of its own, as another process would have. */
function connect(): Connection {
  const conn = createDb(made.url);
  open.push(conn);
  return conn;
}

const newLab = () => `lab-${randomBytes(4).toString("hex")}`;

describePlace("Postgres", async () => {
  const lab = newLab();
  const first = connect();
  return {
    place: databasePlace(first, { lab, name: "who-1" }),
    another: () => databasePlace(connect(), { lab, name: "who-1" }),
    done: async () => {},
  };
});

const gateRow = (store: RunStore, at: string) => ({
  ...(store.gate[0] as RunStore["gate"][number]),
  at,
});

test("a check added by another process's save survives this store's save", async () => {
  const lab = newLab();
  const place = databasePlace(connect(), { lab, name: "who-1" });
  const store = await simulated();
  await place.save(store);
  const other = databasePlace(connect(), { lab, name: "who-1" });
  const theirs = await other.read();
  theirs.checks.push(CHECK);
  await other.save(theirs);
  store.gate.push(gateRow(store, "2027-01-09T00:00:00.000Z"));
  await place.save(store);
  const back = await place.read();
  expect(back.checks).toContainEqual(CHECK);
  expect(back.gate).toHaveLength(store.gate.length);
});

test("a save writes only new rows, and rewrites only changed ones", async () => {
  const conn = connect();
  const lab = newLab();
  const place = databasePlace(conn, { lab, name: "who-1" });
  const store = await simulated();
  await place.save(store);
  const before = await conn.sql<{ id: number }[]>`
    select id from gate_rows where lab = ${lab} order by id`;
  store.gate.push(gateRow(store, "2027-01-09T00:00:00.000Z"));
  await place.save(store);
  const after = await conn.sql<{ id: number }[]>`
    select id from gate_rows where lab = ${lab} order by id`;
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after).toHaveLength(before.length + 1);
  // Nothing changed, so a third save writes nothing: no row's id moves, and none is added.
  await place.save(store);
  expect(await conn.sql`select id from gate_rows where lab = ${lab} order by id`).toEqual(after);
});

test("a withdrawal vacuums the tables it touched", async () => {
  const vacuumed: string[][] = [];
  const place = databasePlace(connect(), {
    lab: newLab(),
    name: "who-1",
    vacuumed: (tables) => vacuumed.push(tables),
  });
  const store = await simulated();
  const person = {
    id: "p1",
    cursor: "p1",
    worldId: "w-people",
    at: "2027-01-04T01:00:00.000Z",
    actor: { pseudonym: "p_ana", kind: "participant" as const },
    action: "post",
    class: "write" as const,
    payload: { text: "my own words" },
    wiped: false,
  };
  store.addEvents("w-people", [person], "p1");
  store.calls.push({
    ...(store.calls[0] as RunStore["calls"][number]),
    worldId: "w-people",
    messages: [{ role: "user", content: "p_ana wrote: my own words" }],
  });
  await place.save(store);
  store.gate.push(gateRow(store, "2027-01-09T00:00:00.000Z"));
  await place.save(store);
  expect(vacuumed).toEqual([]);
  store.addEvents(
    "w-people",
    [{ ...person, id: "p2", cursor: "p2", action: "withdraw", class: "withdraw", payload: {} }],
    "p2",
  );
  await place.save(store);
  expect(vacuumed).toHaveLength(1);
  expect(vacuumed[0]).toEqual(expect.arrayContaining(["events", "model_calls"]));
});

test("a save that fails partway leaves the run as it was", async () => {
  const lab = newLab();
  const place = databasePlace(connect(), { lab, name: "who-1" });
  const store = await simulated();
  await place.save(store);
  // The owner makes the next gate row fail, as a dropped connection or a full disk would.
  const owner = createDb(made.ownerUrl);
  await owner.sql.unsafe(
    "alter table gate_rows add constraint no_break check (body::text not like '%BREAK%')",
  );
  try {
    store.checks.push(CHECK);
    store.gate.push({ ...gateRow(store, "2027-01-09T00:00:00.000Z"), action: "BREAK" });
    await expect(place.save(store)).rejects.toThrow();
    const back = await place.read();
    expect(back.checks).toEqual([]);
    expect(back.gate).toHaveLength(store.gate.length - 1);
  } finally {
    await owner.sql.unsafe("alter table gate_rows drop constraint no_break");
    await owner.close();
  }
  await place.save(store);
  const back = await place.read();
  expect(back.checks).toEqual([CHECK]);
  expect(back.gate).toHaveLength(store.gate.length);
});

test("a kind with fewer rows than were saved is refused", async () => {
  const place = databasePlace(connect(), { lab: newLab(), name: "who-1" });
  const store = await simulated();
  await place.save(store);
  store.gate.splice(0, 1);
  await expect(place.save(store)).rejects.toThrow("rows of gate went missing");
});

test("a run in one lab can't be read by its name from another", async () => {
  const conn = connect();
  await databasePlace(conn, { lab: newLab(), name: "who-1" }).save(await simulated());
  const elsewhere = databasePlace(conn, { lab: newLab(), name: "who-1" });
  expect(await elsewhere.exists()).toBe(false);
  await expect(elsewhere.read()).rejects.toThrow(/no run who-1/);
});

test("the lock goes when its connection ends", async () => {
  const lab = newLab();
  const first = createDb(made.url);
  const place = databasePlace(first, { lab, name: "who-1" });
  await place.save(await simulated());
  await place.lock();
  const other = databasePlace(connect(), { lab, name: "who-1" });
  expect(await other.holder()).toMatch(/^a runner connected to the database/);
  // As a process that dies: its connections end at once, the lock's too.
  await first.sql.end({ timeout: 0 });
  expect(await other.holder()).toBeNull();
  const release = await other.lock();
  await release();
});

test("a save after the lock's connection dropped is refused, so two runners can't share a run", async () => {
  const conn = connect();
  const place = databasePlace(conn, { lab: newLab(), name: "who-1" });
  const store = await simulated();
  const release = await place.lock();
  await place.save(store);
  const [held] = await conn.sql<{ pid: number }[]>`
    select pid from pg_locks where locktype = 'advisory' and granted and pid <> pg_backend_pid()`;
  await connect().sql`select pg_terminate_backend(${held?.pid ?? 0})`;
  store.gate.push(gateRow(store, "2027-01-09T00:00:00.000Z"));
  await expect(place.save(store)).rejects.toThrow(
    /lost its lock: the database connection that held it closed\. Nothing was saved/,
  );
  await release().catch(() => {});
  // Taken again, it saves.
  const again = await place.lock();
  await place.save(store);
  await again();
});
