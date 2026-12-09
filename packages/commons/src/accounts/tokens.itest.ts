import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeToken, revokeToken, setUpLab, tokenBy, tokenFor, tokensOf } from "./index.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let owner: Connection;

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  owner = createDb(made.ownerUrl);
});
afterAll(async () => {
  await conn.close();
  await owner.close();
  await made.destroy();
});

const slug = () => `lab-${randomBytes(4).toString("hex")}`;

async function newLab(): Promise<string> {
  const lab = slug();
  await setUpLab(conn, {
    slug: lab,
    name: `Name of ${lab}`,
    email: `p-${randomBytes(4).toString("hex")}@lab.org`,
    person: "Ana",
  });
  return lab;
}

test("a token's value is shown once and only its hash is kept", async () => {
  const lab = await newLab();
  const { token, value } = await makeToken(conn, lab, { name: " ci ", role: "editor", by: "Ana" });
  expect(value).toMatch(/^lct_[A-Za-z0-9_-]{43}$/);
  expect(token).toMatchObject({ name: "ci", role: "editor", madeBy: "Ana", lastUsedAt: null });
  const rows = await owner.sql`select * from lab_tokens where id = ${token.id}`;
  expect(rows).toHaveLength(1);
  for (const cell of Object.values(rows[0] ?? {})) expect(String(cell)).not.toContain(value);
  expect((await tokensOf(conn, lab)).map((t) => t.id)).toEqual([token.id]);
});

test("tokenFor finds an approved lab's token, and not a revoked one", async () => {
  const lab = await newLab();
  const { token, value } = await makeToken(conn, lab, { name: "ci", role: "owner", by: "Ana" });
  const holder = await tokenFor(conn, value);
  expect(holder).toEqual({
    id: token.id,
    lab,
    labName: `Name of ${lab}`,
    name: "ci",
    role: "owner",
    madeBy: "Ana",
    labStatus: "approved",
  });
  expect(tokenBy(holder as NonNullable<typeof holder>)).toBe("ci (token, made by Ana)");
  expect(await tokenFor(conn, "nope")).toBeNull();
  expect(await tokenFor(conn, "lct_unknown")).toBeNull();
  await revokeToken(conn, lab, token.id, "Ben");
  expect(await tokenFor(conn, value)).toBeNull();
});

test("tokenFor sets last used at most once a minute", async () => {
  const lab = await newLab();
  const { token, value } = await makeToken(conn, lab, { name: "ci", role: "viewer", by: "Ana" });
  const t0 = new Date("2030-01-01T00:00:00Z");
  const lastUsed = async () =>
    (await tokensOf(conn, lab)).find((t) => t.id === token.id)?.lastUsedAt;
  await tokenFor(conn, value, t0);
  const first = await lastUsed();
  expect(first).not.toBeNull();
  await tokenFor(conn, value, new Date(t0.getTime() + 30_000));
  expect(await lastUsed()).toBe(first);
  await tokenFor(conn, value, new Date(t0.getTime() + 61_000));
  expect(await lastUsed()).not.toBe(first);
});

test("a name already used by a live token is refused, and a revoked one's is free", async () => {
  const lab = await newLab();
  const other = await newLab();
  const one = await makeToken(conn, lab, { name: "ci", role: "viewer", by: "Ana" });
  await expect(makeToken(conn, lab, { name: "ci", role: "viewer", by: "Ana" })).rejects.toThrow(
    /already/,
  );
  await makeToken(conn, other, { name: "ci", role: "viewer", by: "Ana" });
  await expect(makeToken(conn, lab, { name: "  ", role: "viewer", by: "Ana" })).rejects.toThrow();
  await expect(
    makeToken(conn, lab, { name: "x".repeat(101), role: "viewer", by: "Ana" }),
  ).rejects.toThrow();
  await revokeToken(conn, lab, one.token.id, "Ana");
  await makeToken(conn, lab, { name: "ci", role: "viewer", by: "Ana" });
  expect(await tokensOf(conn, lab)).toHaveLength(2);
});

test(`revoking another lab's token is "There's no such token."`, async () => {
  const lab = await newLab();
  const other = await newLab();
  const { token } = await makeToken(conn, lab, { name: "ci", role: "viewer", by: "Ana" });
  await expect(revokeToken(conn, other, token.id, "Ben")).rejects.toThrow("There's no such token.");
  await expect(revokeToken(conn, lab, "not-a-uuid", "Ben")).rejects.toThrow(
    "There's no such token.",
  );
  const first = await revokeToken(conn, lab, token.id, "Ana");
  const again = await revokeToken(conn, lab, token.id, "Ben");
  expect(again.revokedBy).toBe("Ana");
  expect(again.revokedAt).toBe(first.revokedAt);
});

test("a lab made with setUpLab has no job cap", async () => {
  const lab = await newLab();
  const [row] = await owner.sql`select job_cap from labs where slug = ${lab}`;
  expect(row?.job_cap).toBeNull();
});
