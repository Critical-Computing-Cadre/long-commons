import { sql } from "drizzle-orm";
import type { Database } from "./client.ts";

/** The login the Long Commons runs as. It owns nothing, so it can't change tables (ADR 28). */
export const APP_ROLE = "commons_app";

type Rows<T> = readonly T[];

/** Quotes a name or password on the server, since these statements can't take parameters. */
async function statementFor(
  tx: Pick<Database, "execute">,
  template: string,
  role: string,
  password?: string,
) {
  const rows = (await tx.execute(
    password === undefined
      ? sql`select format(${template}, ${role}::text) as statement`
      : sql`select format(${template}, ${role}::text, ${password}::text) as statement`,
  )) as unknown as Rows<{ statement: string }>;
  return sql.raw((rows[0] as { statement: string }).statement);
}

/**
 * Sets out what the app's login can do, after every migration, so a new table is always covered.
 * It's safe to repeat, and starts from nothing each time. It reads and writes rows, and may vacuum,
 * so a withdrawal's old words leave the disk soon after (MAINTAIN, Postgres 17 and later). Without
 * a password it only updates a login that already exists. Returns whether there was one.
 */
export async function applyAppRole(
  db: Database,
  { role = APP_ROLE, password }: { role?: string; password?: string | undefined } = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const existing = (await tx.execute(
      sql`select 1 from pg_roles where rolname = ${role}`,
    )) as unknown as Rows<unknown>;
    if (password) {
      await tx.execute(
        await statementFor(
          tx,
          existing.length > 0
            ? "ALTER ROLE %I LOGIN PASSWORD %L"
            : "CREATE ROLE %I LOGIN PASSWORD %L",
          role,
          password,
        ),
      );
    } else if (existing.length === 0) {
      return false;
    }
    const run = async (template: string) => {
      await tx.execute(await statementFor(tx, template, role));
    };
    await run("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I");
    await run("REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I");
    await run("REVOKE CREATE ON SCHEMA public FROM %I");
    await run("GRANT USAGE ON SCHEMA public TO %I");
    await run(
      "GRANT SELECT, INSERT, UPDATE, DELETE, MAINTAIN ON ALL TABLES IN SCHEMA public TO %I",
    );
    await run("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I");
    // The operator's counts, which see every lab, as numbers only (ADR 29).
    await run("GRANT EXECUTE ON FUNCTION lab_counts() TO %I");
    await run("GRANT EXECUTE ON FUNCTION lab_activity() TO %I");
    // Sleep and deploys ask what is going across labs, as ids and names only.
    await run("GRANT EXECUTE ON FUNCTION busy_jobs() TO %I");
    // A worker takes a job across labs, and sees only its id, lab and attempts (ADR 30).
    await run("GRANT EXECUTE ON FUNCTION take_job() TO %I");
    // The runs worker takes a launched run the same way, and the operator sees hosting as numbers.
    await run("GRANT EXECUTE ON FUNCTION take_run() TO %I");
    await run("GRANT EXECUTE ON FUNCTION lab_hosting() TO %I");
    // A request is found by its token's hash, before any lab is set.
    await run("GRANT EXECUTE ON FUNCTION token_for(text) TO %I");
    // Row-level security keeps each lab's rows apart only for a login that can't step around it.
    await run("ALTER ROLE %I NOBYPASSRLS");
    return true;
  });
}

/**
 * Refuses a login that could change tables: a superuser, or the owner of the run tables. The Long
 * Commons only ever runs as `commons_app` (ADR 28, after Truman ADR 21).
 */
export async function assertAppLogin(db: Database): Promise<void> {
  const rows = (await db.execute(sql`
    select (
      (select rolsuper from pg_roles where rolname = current_user)
      or exists (
        select 1 from pg_tables where schemaname = 'public' and tableowner = current_user
      )
    ) as owner
  `)) as unknown as Rows<{ owner: boolean }>;
  if (rows[0]?.owner === true) {
    throw new Error(
      "The Long Commons connects as the owner or a superuser. Connect as commons_app (see the self-hosting guide).",
    );
  }
}
