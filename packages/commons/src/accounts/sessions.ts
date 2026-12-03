import { createHash, randomBytes } from "node:crypto";
import type { Connection } from "@long-commons/db";
import { normalizeEmail } from "./accounts.ts";
import { verifyPassword } from "./passwords.ts";

/** How long a sign-in lasts. */
export const SESSION_DAYS = 14;

/** Only this is kept, never the token itself. */
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** A signed-in person, as a request sees them. */
export interface Account {
  id: string;
  email: string;
  name: string;
  operator: boolean;
}

/**
 * Signs someone in, or null for a wrong email or password alike, so neither tells which. The token
 * is for the cookie: it's shown here once, and only its hash is stored.
 */
export async function signIn(
  conn: Connection,
  email: string,
  password: string,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date } | null> {
  const [found] = await conn.sql<{ id: string; password_hash: string }[]>`
    select id, password_hash from accounts where email = ${normalizeEmail(email)}`;
  if (!found || !(await verifyPassword(password, found.password_hash))) return null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await conn.sql`insert into sessions (token_hash, account, expires_at)
    values (${hashOf(token)}, ${found.id}, ${expiresAt.toISOString()}::timestamptz)`;
  return { token, expiresAt };
}

/** Who a session's token belongs to, or null if it's unknown or has expired. */
export async function accountFor(conn: Connection, token: string): Promise<Account | null> {
  if (token === "") return null;
  const [found] = await conn.sql<Account[]>`
    select a.id, a.email, a.name, a.operator from sessions s join accounts a on a.id = s.account
    where s.token_hash = ${hashOf(token)} and s.expires_at > now()`;
  return found ?? null;
}

/** Ends one session. */
export async function signOut(conn: Connection, token: string): Promise<void> {
  await conn.sql`delete from sessions where token_hash = ${hashOf(token)}`;
}
