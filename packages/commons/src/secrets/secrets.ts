import type { Connection } from "@long-commons/db";
import { inLab } from "../place/database.ts";
import type { Sealer } from "./seal.ts";

/** A lab's keys, its Truman 3 grants (one per study) and its alert webhook. */
export type SecretKind = "anthropic" | "openai" | "webhook" | `truman:${string}`;

/** A secret that can't be kept: the person's to fix, shown as a 400. */
export class SecretProblem extends Error {}

/** What may be shown of a secret: never its value. */
export interface ShownSecret {
  kind: string;
  last4: string;
  url: string | null;
  setBy: string;
  setAt: string;
}

const KEY_PREFIX: Record<string, string> = { anthropic: "sk-ant-" };

/** True for `anthropic`, `openai`, `webhook` and `truman:<study>`. */
export function isSecretKind(kind: string): kind is SecretKind {
  return (
    kind === "anthropic" ||
    kind === "openai" ||
    kind === "webhook" ||
    (kind.startsWith("truman:") && kind.length > 7 && kind.length <= 200)
  );
}

function isWebAddress(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Keeps a secret, sealed, replacing any the lab already has of that kind. Only its last four
 * characters are kept in the clear. A grant left without an address gets `trumanUrl`.
 */
export async function setSecret(
  conn: Connection,
  lab: string,
  kind: string,
  request: { value: string; url?: string | null | undefined; by: string },
  sealer: Sealer,
  defaults: { trumanUrl?: string | null } = {},
): Promise<void> {
  if (!isSecretKind(kind)) {
    throw new SecretProblem("A secret is anthropic, openai, webhook, or truman:<study>.");
  }
  const value = request.value.trim();
  if (value.length < 8) throw new SecretProblem("That value is too short to be a key.");
  if (value.length > 4000) throw new SecretProblem("That value is too long to be a key.");
  const prefix = KEY_PREFIX[kind];
  if (prefix && !value.startsWith(prefix)) {
    throw new SecretProblem("An Anthropic key starts with sk-ant-.");
  }
  let url: string | null = request.url?.trim() || null;
  if (url === null && kind.startsWith("truman:")) url = defaults.trumanUrl || null;
  if (kind === "webhook") {
    // Anyone with the address can post to it, so the address is the secret and is sealed whole.
    if (!isWebAddress(value))
      throw new SecretProblem("A webhook is an address starting with https:// or http://.");
    url = null;
  } else if (kind.startsWith("truman:")) {
    if (url === null) {
      throw new SecretProblem("A grant needs the address of its Truman 3 server.");
    }
  } else {
    url = null;
  }
  if (url !== null && !isWebAddress(url)) {
    throw new SecretProblem("An address starts with https:// or http://.");
  }
  const sealed = sealer.seal(value, `${lab}/${kind}`);
  await inLab(
    conn,
    lab,
    (tx) => tx`
      insert into lab_secrets (lab, kind, sealed, last4, url, set_by, set_at)
      values (${lab}, ${kind}, ${sealed}, ${value.slice(-4)}, ${url}, ${request.by}, now())
      on conflict (lab, kind) do update set
        sealed = excluded.sealed, last4 = excluded.last4, url = excluded.url,
        set_by = excluded.set_by, set_at = excluded.set_at`,
  );
}

/** Takes away a lab's secret of one kind, if it has one. */
export async function clearSecret(conn: Connection, lab: string, kind: string): Promise<void> {
  await inLab(conn, lab, (tx) => tx`delete from lab_secrets where lab = ${lab} and kind = ${kind}`);
}

interface Row {
  kind: string;
  last4: string;
  url: string | null;
  set_by: string;
  set_at: string;
}

/** What a lab keeps, without any value, by kind. */
export async function shownSecrets(conn: Connection, lab: string): Promise<ShownSecret[]> {
  const rows = await inLab(
    conn,
    lab,
    (tx) => tx<Row[]>`
      select kind, last4, url, set_by, to_json(set_at) #>> '{}' as set_at from lab_secrets where lab = ${lab} order by kind`,
  );
  return rows.map((row) => ({
    kind: row.kind,
    last4: row.last4,
    url: row.url,
    setBy: row.set_by,
    setAt: new Date(row.set_at).toISOString(),
  }));
}

/** A secret's value, for the code that uses it, or null when the lab has none of that kind. */
export async function openSecret(
  conn: Connection,
  lab: string,
  kind: string,
  sealer: Sealer,
): Promise<{ value: string; url: string | null } | null> {
  const [row] = await inLab(
    conn,
    lab,
    (tx) => tx<{ sealed: string; url: string | null }[]>`
      select sealed, url from lab_secrets where lab = ${lab} and kind = ${kind}`,
  );
  return row ? { value: sealer.open(row.sealed, `${lab}/${kind}`), url: row.url } : null;
}
