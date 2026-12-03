import type { RecordEvent } from "@long-commons/contract";
import type { Connection, Sql as Pool, TransactionSql } from "@long-commons/db";
import type { FrozenPlan } from "../plan/load.ts";
import { type DecisionRecord, RunStore } from "../store.ts";
import type { RunPlace } from "./place.ts";

/** Each kind of row a store holds, and the table it's kept in. */
const TABLES = {
  worlds: "worlds",
  members: "members",
  gate: "gate_rows",
  calls: "model_calls",
  mandates: "mandates",
  votes: "votes",
  violations: "violations",
  amendments: "amendments",
  checks: "checks",
  decisions: "decisions",
  codes: "codes",
  beliefs: "beliefs",
} as const;

type Kind = keyof typeof TABLES;
const KINDS = Object.keys(TABLES) as Kind[];

/** The rows of one kind a store read or saved, in order: their ids, and their JSON as saved. */
interface KnownRows {
  ids: number[];
  json: string[];
}

/** What a store holds that the database already has, so a save writes only the rest. */
interface Known {
  kinds: Record<Kind, KnownRows>;
  /** By `<world id>\u0000<event id>`. */
  events: Map<string, { id: number; json: string }>;
  cursors: string | null;
  plan: boolean;
  /** The store's `forgotten` when it was last read or saved. */
  forgotten: number;
}

/** By store, then by `<lab>/<name>`: a store can be saved to more than one run. */
const knownOf = new WeakMap<RunStore, Map<string, Known>>();

function emptyKnown(): Known {
  return {
    kinds: Object.fromEntries(
      KINDS.map((kind) => [kind, { ids: [], json: [] }]),
    ) as unknown as Record<Kind, KnownRows>,
    events: new Map(),
    cursors: null,
    plan: false,
    forgotten: 0,
  };
}

const eventKey = (worldId: string, eventId: string) => `${worldId}\u0000${eventId}`;

/** A row's world, where it has one. */
const worldOf = (row: unknown) => {
  const worldId = (row as { worldId?: unknown }).worldId;
  return typeof worldId === "string" ? worldId : null;
};

type Sql = Pool | TransactionSql;

/**
 * Runs `work` in one transaction that names its lab first. Postgres shows the app only the rows of
 * the lab named, and none when none is (ADR 29). The setting ends with the transaction, so a
 * pooled connection never carries one lab's into another's request.
 */
export async function inLab<T>(
  conn: Connection,
  lab: string,
  work: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  return (await conn.sql.begin(async (tx) => {
    await tx`select set_config('app.lab', ${lab}, true)`;
    return work(tx);
  })) as T;
}

/** A save refused because its lab is waiting for approval or suspended: the person's to fix. */
export class LabRefused extends Error {}

/** Why a lab can't save now, or null if it can. A lab with no row (only ever `local`) can. */
async function labRefusal(tx: TransactionSql, lab: string): Promise<string | null> {
  const [row] = await tx<{ status: string }[]>`select status from labs where slug = ${lab}`;
  if (row?.status === "pending") return `${lab} is waiting for approval. Nothing was saved.`;
  if (row?.status === "suspended") return `${lab} is suspended. Nothing was saved.`;
  return null;
}

/**
 * A run kept in Postgres (ADR 28). A save adds only the rows the store has that the database
 * doesn't, and rewrites only rows that changed, in one transaction. Rows another process added are
 * never touched. Every query names the lab.
 */
export function databasePlace(
  conn: Connection,
  opts: {
    lab: string;
    name: string;
    /** Told which tables were vacuumed after a withdrawal. */
    vacuumed?: (tables: string[]) => void;
  },
): RunPlace {
  const { lab, name } = opts;
  const { sql } = conn;
  const lockKey = `${lab}/${name}`;
  // The connection holding this place's lock, while it's held.
  let lockedBy: Awaited<ReturnType<typeof sql.reserve>> | null = null;
  /**
   * Refuses to save once the lock's connection has closed, as when the database restarts: the
   * lock went with it, and another process may have taken the run.
   */
  const stillHeld = async () => {
    if (!lockedBy) return;
    const lost = `${name} lost its lock: the database connection that held it closed. Nothing was saved. Resume it once no other process is running it.`;
    try {
      const [row] = await lockedBy<{ ok: boolean }[]>`
        select exists(
          select 1 from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and granted
        ) as ok`;
      if (!row?.ok) throw new Error(lost);
    } catch {
      throw new Error(lost);
    }
  };

  const runId = async (q: Sql, withPlan = true): Promise<number | null> => {
    const rows = withPlan
      ? await q<{ id: number }[]>`
          select id from runs where lab = ${lab} and name = ${name} and plan is not null`
      : await q<{ id: number }[]>`select id from runs where lab = ${lab} and name = ${name}`;
    return rows[0] ? Number(rows[0].id) : null;
  };

  /** The run's row, made if it isn't there yet: files can be written before the first save. */
  const ensureRun = async (q: Sql): Promise<number> => {
    await q`insert into runs (lab, name) values (${lab}, ${name}) on conflict (lab, name) do nothing`;
    return (await runId(q, false)) as number;
  };

  const upsertFile = (q: Sql, id: number, path: string, text: string) => q`
    insert into run_files (lab, run_id, path, text) values (${lab}, ${id}, ${path}, ${text})
    on conflict (run_id, path) do update set text = excluded.text`;

  /** Every write first checks its lab may save: one waiting for approval or suspended can't. */
  const mustBeReady = async (tx: TransactionSql): Promise<void> => {
    const refused = await labRefusal(tx, lab);
    if (refused) throw new LabRefused(refused);
  };

  const readTextIn = async (tx: Sql, path: string): Promise<string | null> => {
    const rows = await tx<{ text: string }[]>`
      select f.text from run_files f join runs r on r.id = f.run_id
      where r.lab = ${lab} and r.name = ${name} and f.lab = ${lab} and f.path = ${path}`;
    return rows[0]?.text ?? null;
  };

  /** The run, read in one transaction inside its lab. */
  const readIn = async (tx: TransactionSql): Promise<RunStore> => {
    const rows = await tx<{ id: number; plan: FrozenPlan }[]>`
        select id, plan from runs where lab = ${lab} and name = ${name} and plan is not null`;
    const run = rows[0];
    if (!run) throw new Error(`There's no run ${name} in this database.`);
    const id = Number(run.id);
    const store = new RunStore(run.plan);
    const known = emptyKnown();
    known.plan = true;
    for (const kind of KINDS) {
      const found = await tx<{ id: number; body: unknown }[]>`
          select id, body from ${tx(TABLES[kind])} where run_id = ${id} and lab = ${lab} order by id`;
      (store as unknown as Record<Kind, unknown[]>)[kind] = found.map((row) => row.body);
      known.kinds[kind] = {
        ids: found.map((row) => Number(row.id)),
        json: found.map((row) => JSON.stringify(row.body)),
      };
    }
    const cursorText = await readTextIn(tx, "cursors.json");
    known.cursors = cursorText;
    const cursors = (cursorText === null ? {} : JSON.parse(cursorText)) as Record<string, string>;
    const events = await tx<
      { id: number; world_id: string; event_id: string; body: RecordEvent }[]
    >`select id, world_id, event_id, body from events
        where run_id = ${id} and lab = ${lab} order by id`;
    const byWorld = new Map<string, RecordEvent[]>();
    for (const row of events) {
      byWorld.set(row.world_id, [...(byWorld.get(row.world_id) ?? []), row.body]);
      known.events.set(eventKey(row.world_id, row.event_id), {
        id: Number(row.id),
        json: JSON.stringify(row.body),
      });
    }
    // In the order a folder reads them: by world id, as its files sort.
    const worldIds = [...new Set([...Object.keys(cursors), ...byWorld.keys()])].sort((a, b) =>
      encodeURIComponent(a) < encodeURIComponent(b) ? -1 : 1,
    );
    for (const worldId of worldIds) {
      store.addEvents(worldId, byWorld.get(worldId) ?? [], cursors[worldId] ?? "");
    }
    known.forgotten = store.forgotten;
    let mine = knownOf.get(store);
    if (!mine) {
      mine = new Map();
      knownOf.set(store, mine);
    }
    mine.set(lockKey, known);
    return store;
  };

  /** Saves what's new and changed, in one transaction inside its lab. */
  const saveStore = async (store: RunStore): Promise<void> => {
    await stillHeld();
    let mine = knownOf.get(store);
    if (!mine) {
      mine = new Map();
      knownOf.set(store, mine);
    }
    const known = mine.get(lockKey) ?? emptyKnown();
    const rowsOf = (kind: Kind) => (store as unknown as Record<Kind, unknown[]>)[kind];
    for (const kind of KINDS) {
      if (rowsOf(kind).length < known.kinds[kind].ids.length) {
        throw new Error(
          `rows of ${kind} went missing: this run's store has ${rowsOf(kind).length}, and ${known.kinds[kind].ids.length} were saved. Nothing was saved.`,
        );
      }
    }
    // What this save writes, worked out before it starts.
    const changed: Record<string, { ids: number[]; json: string[] }> = {};
    const added: Record<string, { worlds: (string | null)[]; json: string[] }> = {};
    for (const kind of KINDS) {
      const rows = rowsOf(kind);
      const was = known.kinds[kind];
      const update = { ids: [] as number[], json: [] as string[] };
      for (let index = 0; index < was.ids.length; index += 1) {
        const json = JSON.stringify(rows[index]);
        if (json !== was.json[index]) {
          update.ids.push(was.ids[index] as number);
          update.json.push(json);
        }
      }
      changed[kind] = update;
      const fresh = rows.slice(was.ids.length);
      added[kind] = { worlds: fresh.map(worldOf), json: fresh.map((row) => JSON.stringify(row)) };
    }
    const now = new Map<string, { worldId: string; eventId: string; json: string }>();
    for (const worldId of store.worldIds()) {
      for (const event of store.events(worldId)) {
        now.set(eventKey(worldId, event.id), {
          worldId,
          eventId: event.id,
          json: JSON.stringify(event),
        });
      }
    }
    const upserts = [...now.entries()].filter(
      ([key, each]) => known.events.get(key)?.json !== each.json,
    );
    const removed = [...known.events.entries()].filter(([key]) => !now.has(key));
    const cursors: Record<string, string> = {};
    for (const worldId of store.worldIds()) cursors[worldId] = store.cursor(worldId) ?? "";
    const cursorText = `${JSON.stringify(cursors, null, 2)}\n`;

    const inserted: Record<string, number[]> = {};
    const upserted: { key: string; id: number }[] = [];
    const touched = new Set<string>();
    await inLab(conn, lab, async (tx) => {
      await mustBeReady(tx);
      const id = await ensureRun(tx);
      if (!known.plan) {
        await tx`update runs set plan = ${JSON.stringify(store.frozen)}::json where id = ${id}`;
      }
      // A decision another process added on a flag a withdrawal emptied loses its note too.
      if (store.emptied.size > 0) {
        const theirs = await tx<{ id: number; body: DecisionRecord }[]>`
            select id, body from decisions
            where run_id = ${id} and lab = ${lab} and id <> all(${known.kinds.decisions.ids}::bigint[])
              and body->>'item' = any(${[...store.emptied]}::text[]) and body->>'note' <> ''`;
        for (const row of theirs) {
          await tx`
              update decisions set body = ${JSON.stringify(store.forgetIn(row.body))}::json
              where id = ${row.id} and run_id = ${id} and lab = ${lab}`;
          touched.add("decisions");
        }
      }
      for (const kind of KINDS) {
        const table = TABLES[kind];
        const update = changed[kind] as { ids: number[]; json: string[] };
        if (update.ids.length > 0) {
          touched.add(table);
          await tx`
              update ${tx(table)} as t set body = u.body::json
              from unnest(${update.ids}::bigint[], ${update.json}::text[])
                as u(id, body)
              where t.id = u.id and t.run_id = ${id} and t.lab = ${lab}`;
        }
        const fresh = added[kind] as { worlds: (string | null)[]; json: string[] };
        if (fresh.json.length > 0) {
          const ids = await tx<{ id: number }[]>`
              insert into ${tx(table)} (lab, run_id, world_id, body)
              select ${lab}, ${id}, u.world_id, u.body::json
              from unnest(${fresh.worlds}::text[], ${fresh.json}::text[])
                with ordinality as u(world_id, body, n)
              order by u.n
              returning id`;
          // Ids are handed out in the order the rows were inserted.
          inserted[kind] = ids.map((row) => Number(row.id)).sort((a, b) => a - b);
        }
      }
      if (upserts.length > 0) {
        if (upserts.some(([key]) => known.events.has(key))) touched.add("events");
        const rows = await tx<{ id: number; world_id: string; event_id: string }[]>`
            insert into events (lab, run_id, world_id, event_id, body)
            select ${lab}, ${id}, u.world_id, u.event_id, u.body::json
            from unnest(
              ${upserts.map(([, each]) => each.worldId)}::text[],
              ${upserts.map(([, each]) => each.eventId)}::text[],
              ${upserts.map(([, each]) => each.json)}::text[]
            ) with ordinality as u(world_id, event_id, body, n)
            order by u.n
            on conflict (run_id, world_id, event_id) do update set body = excluded.body
            returning id, world_id, event_id`;
        for (const row of rows) {
          upserted.push({ key: eventKey(row.world_id, row.event_id), id: Number(row.id) });
        }
      }
      if (removed.length > 0) {
        touched.add("events");
        await tx`
            delete from events
            where run_id = ${id} and lab = ${lab}
              and id = any(${removed.map(([, each]) => each.id)}::bigint[])`;
      }
      if (cursorText !== known.cursors) await upsertFile(tx, id, "cursors.json", cursorText);
      await tx`update runs set saved_at = now() where id = ${id}`;
    });

    // Only once it's committed does this store count what it saved as saved.
    known.plan = true;
    known.cursors = cursorText;
    for (const kind of KINDS) {
      const was = known.kinds[kind];
      const update = changed[kind] as { ids: number[]; json: string[] };
      update.ids.forEach((rowId, at) => {
        was.json[was.ids.indexOf(rowId)] = update.json[at] as string;
      });
      const fresh = added[kind] as { worlds: (string | null)[]; json: string[] };
      was.ids.push(...(inserted[kind] ?? []));
      was.json.push(...fresh.json);
    }
    for (const { key, id } of upserted) {
      known.events.set(key, { id, json: (now.get(key) as { json: string }).json });
    }
    for (const [key] of removed) known.events.delete(key);
    mine.set(lockKey, known);

    // After a withdrawal, the old row versions holding the words are cleaned up now, not
    // whenever Postgres gets to them.
    if (store.forgotten > known.forgotten && touched.size > 0) {
      const tables = [...touched].sort();
      for (const table of tables) await sql`vacuum ${sql(table)}`;
      opts.vacuumed?.(tables);
    }
    known.forgotten = store.forgotten;
  };

  return {
    name,
    kind: "database",
    handEdits: false,

    async exists() {
      return inLab(conn, lab, async (tx) => (await runId(tx)) !== null);
    },

    async read() {
      return inLab(conn, lab, (tx) => readIn(tx));
    },

    async save(store) {
      return saveStore(store);
    },

    async readText(path) {
      return inLab(conn, lab, (tx) => readTextIn(tx, path));
    },

    async mayRun() {
      await inLab(conn, lab, mustBeReady);
    },

    async writeText(path, text) {
      await inLab(conn, lab, async (tx) => {
        await mustBeReady(tx);
        await upsertFile(tx, await ensureRun(tx), path, text);
      });
    },

    async appendText(path, text) {
      await inLab(conn, lab, async (tx) => {
        await mustBeReady(tx);
        const id = await ensureRun(tx);
        await tx`
          insert into run_files (lab, run_id, path, text) values (${lab}, ${id}, ${path}, ${text})
          on conflict (run_id, path) do update set text = run_files.text || excluded.text`;
      });
    },

    async listFiles(prefix) {
      const rows = await inLab(
        conn,
        lab,
        (tx) => tx<{ path: string }[]>`
          select f.path from run_files f join runs r on r.id = f.run_id
          where r.lab = ${lab} and r.name = ${name} and f.lab = ${lab}
            and starts_with(f.path, ${prefix})
          order by f.path`,
      );
      return rows.map((row) => row.path);
    },

    async readDecisions() {
      const rows = await inLab(
        conn,
        lab,
        (tx) => tx<{ body: DecisionRecord }[]>`
          select d.body from decisions d join runs r on r.id = d.run_id
          where r.lab = ${lab} and r.name = ${name} and d.lab = ${lab} order by d.id`,
      );
      return rows.map((row) => row.body);
    },

    async appendDecision(record) {
      await inLab(conn, lab, async (tx) => {
        await mustBeReady(tx);
        const id = await ensureRun(tx);
        await tx`
          insert into decisions (lab, run_id, world_id, body)
          values (${lab}, ${id}, null, ${JSON.stringify(record)}::json)`;
      });
    },
    async lock() {
      // A connection of its own holds the lock, so it goes when this process does.
      const reserved = await sql.reserve();
      const held = reserved;
      const [row] = await held<{ ok: boolean }[]>`
        select pg_try_advisory_lock(hashtextextended(${lockKey}, 0)) as ok`;
      if (!row?.ok) {
        reserved.release();
        const who = await this.holder();
        throw new Error(
          `Another process (${who ?? "another runner"}) is running this run. Stop it first.`,
        );
      }
      lockedBy = reserved;
      return async () => {
        if (lockedBy === reserved) lockedBy = null;
        try {
          await held`select pg_advisory_unlock(hashtextextended(${lockKey}, 0))`;
        } finally {
          held.release();
        }
      };
    },

    async holder() {
      const rows = await sql<{ pid: number }[]>`
        with k as (select hashtextextended(${lockKey}, 0) as v)
        select l.pid from pg_locks l, k
        where l.locktype = 'advisory' and l.granted and l.objsubid = 1
          and l.classid = ((k.v >> 32) & 4294967295)::oid
          and l.objid = (k.v & 4294967295)::oid`;
      const found = rows[0];
      return found ? `a runner connected to the database (backend ${found.pid})` : null;
    },
  };
}

/** The runs a lab has in the database, by name. */
export async function databaseRuns(conn: Connection, lab: string): Promise<string[]> {
  const rows = await inLab(
    conn,
    lab,
    (tx) => tx<{ name: string }[]>`
      select name from runs where lab = ${lab} and plan is not null order by name`,
  );
  return rows.map((row) => row.name);
}
