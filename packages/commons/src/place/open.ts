import { assertAppLogin, type Connection, createDb, RUN_TABLES } from "@long-commons/db";
import { databasePlace, databaseRuns, inLab } from "./database.ts";
import { folderPlace } from "./folder.ts";
import type { RunPlace } from "./place.ts";
import { folderShelf, type RunShelf } from "./shelf.ts";

/**
 * The lab a database run is in before any lab is set up, as every run made in Phase 5, part 1 is.
 * `commons lab setup --adopt-local` moves its runs into a lab (ADR 29).
 */
export const LOCAL_LAB = "local";

/** What a database run may be called: safe in a URL, a path, and a shell. */
const RUN_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;

/** A problem with where runs are kept, said in one line. */
export class PlaceProblem extends Error {}

let shared: { url: string; ready: Promise<Connection> } | null = null;

/** Why a connection failed, in a few words. */
const why = (error: unknown) =>
  error instanceof Error ? ((error as { code?: string }).code ?? error.message) : String(error);

/**
 * The connection DATABASE_URL names, opened once for the process. It's checked on the way: the
 * server answers, the tables are there, and the login is the app's own, never the owner.
 */
async function connection(url: string): Promise<Connection> {
  if (shared?.url !== url) {
    if (shared) await closePlaces();
    const ready = (async () => {
      const conn = createDb(url);
      try {
        await conn.sql`select 1`;
      } catch (error) {
        await conn.sql.end({ timeout: 0 });
        throw new PlaceProblem(`The database at DATABASE_URL can't be reached: ${why(error)}.`);
      }
      const [found] = await conn.sql<{ runs: string | null }[]>`
        select to_regclass('public.runs')::text as runs`;
      if (!found?.runs) {
        await conn.sql.end({ timeout: 0 });
        throw new PlaceProblem("The database has no tables yet. Run commons db migrate.");
      }
      try {
        await assertAppLogin(conn.db);
      } catch (error) {
        await conn.sql.end({ timeout: 0 });
        throw new PlaceProblem((error as Error).message);
      }
      return conn;
    })();
    shared = { url, ready };
    ready.catch(() => {
      if (shared?.ready === ready) shared = null;
    });
  }
  return (shared as { ready: Promise<Connection> }).ready;
}

/** The shared connection DATABASE_URL names, checked, for commands that need the database. */
export async function openConnection(env: Record<string, string | undefined>): Promise<Connection> {
  const url = env.DATABASE_URL;
  if (!url) throw new PlaceProblem("This needs the database: set DATABASE_URL.");
  return connection(url);
}

/** How many runs `local` has. */
export async function localRuns(conn: Connection): Promise<number> {
  const [row] = await inLab(
    conn,
    LOCAL_LAB,
    (tx) => tx<{ n: number }[]>`select count(*)::int as n from runs`,
  );
  return row?.n ?? 0;
}

/**
 * Which lab a database run is in (ADR 29): the one asked for (`--lab`, else COMMONS_LAB), else the
 * only lab, else `local` while there are no labs. With more than one, it refuses to guess.
 */
export async function resolveLab(conn: Connection, asked: string | undefined): Promise<string> {
  const labs = (await conn.sql<{ slug: string }[]>`select slug from labs order by slug`).map(
    (row) => row.slug,
  );
  if (asked !== undefined && asked !== "") {
    if (labs.includes(asked)) return asked;
    if (asked === LOCAL_LAB && (labs.length === 0 || (await localRuns(conn)) > 0)) return asked;
    throw new PlaceProblem(
      labs.length === 0
        ? `There's no lab ${asked}. There are no labs yet: run commons lab setup.`
        : `There's no lab ${asked}. The labs here: ${labs.join(", ")}.`,
    );
  }
  if (labs.length === 0) return LOCAL_LAB;
  if (labs.length === 1) return labs[0] as string;
  throw new PlaceProblem(
    `This Long Commons has more than one lab: say which with --lab (${labs.join(", ")}).`,
  );
}

/** The reason a login can't move runs between labs: only the tables' owner sees every lab's rows. */
const NOT_OWNER =
  "DATABASE_OWNER_URL isn't the database's owner: moving runs between labs needs the login that owns the tables (POSTGRES_PASSWORD's, in compose). Nothing was changed.";

async function mustOwn(conn: Connection): Promise<void> {
  let owns = false;
  try {
    const [row] = await conn.sql<{ owns: boolean }[]>`
      select exists (
        select 1 from pg_tables where schemaname = 'public' and tablename = 'runs'
          and tableowner = current_user
      ) or (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) as owns`;
    owns = row?.owns === true;
  } catch (error) {
    throw new PlaceProblem(
      `The database at DATABASE_OWNER_URL can't be reached: ${why(error)}. Nothing was changed.`,
    );
  }
  if (!owns) throw new PlaceProblem(NOT_OWNER);
}

/** Checks, before anything is made, that a login can adopt `local`'s runs. */
export async function checkOwner(ownerUrl: string): Promise<void> {
  const owner = createDb(ownerUrl, { poolSize: 1 });
  try {
    await mustOwn(owner);
  } finally {
    await owner.close();
  }
}

/**
 * Moves every run in `local` into a lab, as the database's owner: the app's login can't move a row
 * from one lab to another. All of it, or none: a run whose name the lab already has stops it.
 * Returns how many runs moved.
 */
export async function adoptLocal(ownerUrl: string, lab: string): Promise<number> {
  const owner = createDb(ownerUrl, { poolSize: 1 });
  try {
    await mustOwn(owner);
    return (await owner.sql.begin(async (tx) => {
      const clash = await tx<{ name: string }[]>`
        select name from runs where lab = ${LOCAL_LAB}
          and name in (select name from runs where lab = ${lab}) order by name`;
      if (clash.length > 0) {
        throw new PlaceProblem(
          `${lab} already has runs called ${clash.map((row) => row.name).join(", ")}, as local does. Nothing was moved.`,
        );
      }
      const [count] = await tx<{ n: number }[]>`
        select count(*)::int as n from runs where lab = ${LOCAL_LAB}`;
      for (const table of RUN_TABLES) {
        await tx`update ${tx(table)} set lab = ${lab} where lab = ${LOCAL_LAB}`;
      }
      return count?.n ?? 0;
    })) as number;
  } finally {
    await owner.close();
  }
}

/** Refuses a database run's name that isn't safe, before anything is stored under it. */
/** Whether a database run may be called `name`. */
export const isRunName = (name: string) => RUN_NAME.test(name);

export const runNameProblem = (name: string) =>
  `${JSON.stringify(name)} isn't a run name: use lower-case letters, digits, '.', '_' and '-', up to 100 characters.`;

function checkName(name: string): void {
  if (!isRunName(name)) throw new PlaceProblem(runNameProblem(name));
}

/**
 * Where a run named on the command line is kept (ADR 28). With DATABASE_URL set, a bare name such
 * as `who-1` is a run in the database. A name with a slash, such as `./try`, is always a folder,
 * and so is every name without DATABASE_URL. A connection given is used in place of the one the
 * process opens for DATABASE_URL.
 */
export async function openPlace(
  name: string,
  env: Record<string, string | undefined>,
  /** A connection of the caller's, used instead of the process's own: the runs worker's, one a run. */
  given?: Connection,
): Promise<RunPlace> {
  const url = env.DATABASE_URL;
  if (!url || name.includes("/") || name.includes("\\")) return folderPlace(name);
  checkName(name);
  const conn = given ?? (await connection(url));
  return databasePlace(conn, { lab: await resolveLab(conn, env.COMMONS_LAB), name });
}

/**
 * Where the admin app finds runs: the database's, with DATABASE_URL set, or the run folders under
 * `--runs`.
 */
export async function openShelf(
  runs: string | undefined,
  env: Record<string, string | undefined>,
): Promise<RunShelf> {
  const url = env.DATABASE_URL;
  if (!url) return folderShelf(runs ?? "runs");
  if (runs !== undefined) {
    throw new PlaceProblem(
      "--runs is for run folders. With DATABASE_URL set, the admin app shows the database's runs.",
    );
  }
  const conn = await connection(url);
  return labShelf(conn, await resolveLab(conn, env.COMMONS_LAB));
}

/** One lab's runs in the database, for the admin app. */
export function labShelf(conn: Connection, lab: string): RunShelf {
  return {
    list: () => databaseRuns(conn, lab),
    async open(name) {
      return RUN_NAME.test(name) ? databasePlace(conn, { lab, name }) : null;
    },
  };
}

/** Ends the process's connection, if it opened one. */
export async function closePlaces(): Promise<void> {
  const was = shared;
  shared = null;
  if (!was) return;
  const conn = await was.ready.catch(() => null);
  // A lock still held is let go with its connection.
  await conn?.sql.end({ timeout: 5 });
}
