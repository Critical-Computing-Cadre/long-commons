import { createHash, randomBytes } from "node:crypto";
import type { Connection } from "@long-commons/db";
import { inLab } from "../place/database.ts";
import { AccountProblem, type LabStatus } from "./accounts.ts";

export type TokenRole = "viewer" | "editor" | "owner";

/** A lab's token as a person sees it. The value and its hash are never here. */
export interface LabToken {
  id: string;
  name: string;
  role: TokenRole;
  madeBy: string;
  madeAt: string;
  lastUsedAt: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
}

/** Whose token a request carries, found from the token alone. */
export interface TokenHolder {
  id: string;
  lab: string;
  labName: string;
  name: string;
  role: TokenRole;
  madeBy: string;
  labStatus: LabStatus;
}

const PREFIX = "lct_";
const NO_SUCH_TOKEN = "There's no such token.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only this is kept, never the token itself. */
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

interface Row {
  id: string;
  name: string;
  role: TokenRole;
  made_by: string;
  made_at: Date | string;
  last_used_at: Date | string | null;
  revoked_by: string | null;
  revoked_at: Date | string | null;
}

/** The pool hands back timestamps as text, so both forms are read. */
const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

const toToken = (r: Row): LabToken => ({
  id: r.id,
  name: r.name,
  role: r.role,
  madeBy: r.made_by,
  madeAt: new Date(r.made_at).toISOString(),
  lastUsedAt: iso(r.last_used_at),
  revokedBy: r.revoked_by,
  revokedAt: iso(r.revoked_at),
});

/** Makes a token. Its value is returned here once; only its hash is stored. */
export async function makeToken(
  conn: Connection,
  lab: string,
  opts: { name: string; role: TokenRole; by: string },
): Promise<{ token: LabToken; value: string }> {
  const name = opts.name.trim();
  if (name.length < 1 || name.length > 100) {
    throw new AccountProblem("A token's name is 1 to 100 characters.");
  }
  const value = `${PREFIX}${randomBytes(32).toString("base64url")}`;
  const row = await inLab(conn, lab, async (tx) => {
    const [taken] = await tx`
      select 1 from lab_tokens where lab = ${lab} and name = ${name} and revoked_at is null`;
    if (taken) throw new AccountProblem(`There's already a token called ${name}.`);
    const [made] = await tx<Row[]>`
      insert into lab_tokens (lab, name, role, hash, made_by)
      values (${lab}, ${name}, ${opts.role}, ${hashOf(value)}, ${opts.by})
      returning id, name, role, made_by, made_at, last_used_at, revoked_by, revoked_at`;
    return made as Row;
  });
  return { token: toToken(row), value };
}

/** A lab's tokens, newest first, revoked ones too. */
export async function tokensOf(conn: Connection, lab: string): Promise<LabToken[]> {
  const rows = await inLab(
    conn,
    lab,
    (tx) => tx<Row[]>`
      select id, name, role, made_by, made_at, last_used_at, revoked_by, revoked_at
      from lab_tokens where lab = ${lab} order by made_at desc, id`,
  );
  return rows.map(toToken);
}

/** Revokes a token. Revoking again keeps the first revoke. */
export async function revokeToken(
  conn: Connection,
  lab: string,
  id: string,
  by: string,
): Promise<LabToken> {
  if (!UUID.test(id)) throw new AccountProblem(NO_SUCH_TOKEN);
  const row = await inLab(conn, lab, async (tx) => {
    await tx`
      update lab_tokens set revoked_by = ${by}, revoked_at = now()
      where id = ${id} and lab = ${lab} and revoked_at is null`;
    const [found] = await tx<Row[]>`
      select id, name, role, made_by, made_at, last_used_at, revoked_by, revoked_at
      from lab_tokens where id = ${id} and lab = ${lab}`;
    return found;
  });
  if (!row) throw new AccountProblem(NO_SUCH_TOKEN);
  return toToken(row);
}

/**
 * Who a token's value belongs to, or null if it's unknown or revoked. It notes the use, but at most
 * once a minute, so a busy program doesn't write a row on every request.
 */
export async function tokenFor(
  conn: Connection,
  value: string,
  now = new Date(),
): Promise<TokenHolder | null> {
  if (!value.startsWith(PREFIX)) return null;
  const [found] = await conn.sql<
    {
      id: string;
      lab: string;
      name: string;
      role: TokenRole;
      made_by: string;
      lab_name: string;
      lab_status: LabStatus;
    }[]
  >`select * from token_for(${hashOf(value)})`;
  if (!found) return null;
  const holder: TokenHolder = {
    id: found.id,
    lab: found.lab,
    labName: found.lab_name,
    name: found.name,
    role: found.role,
    madeBy: found.made_by,
    labStatus: found.lab_status,
  };
  await inLab(
    conn,
    holder.lab,
    (tx) => tx`
      update lab_tokens set last_used_at = ${now.toISOString()}::timestamptz
      where id = ${holder.id} and lab = ${holder.lab}
        and (last_used_at is null or last_used_at < ${new Date(now.getTime() - 60_000).toISOString()}::timestamptz)`,
  );
  return holder;
}

/** How a token is named in a row's "by". */
export const tokenBy = (holder: TokenHolder): string =>
  `${holder.name} (token, made by ${holder.madeBy})`;
