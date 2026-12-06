import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { inLab } from "../place/database.ts";
import { sealer } from "./seal.ts";
import { clearSecret, openSecret, SecretProblem, setSecret, shownSecrets } from "./secrets.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
const seal = sealer({ COMMONS_SECRET_KEY: randomBytes(32).toString("base64") });
if (!seal) throw new Error("no sealer");

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
});
beforeEach(async () => {
  for (const lab of ["a", "b"]) {
    await inLab(conn, lab, (tx) => tx`delete from lab_secrets where lab = ${lab}`);
  }
});
afterAll(async () => {
  await conn.close();
  await made.destroy();
});

test("an owner sets, replaces and clears a key, and only its last four characters are shown", async () => {
  await setSecret(conn, "a", "anthropic", { value: "sk-ant-first-1234", by: "Ana" }, seal);
  let shown = await shownSecrets(conn, "a");
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ kind: "anthropic", last4: "1234", url: null, setBy: "Ana" });
  expect(JSON.stringify(shown)).not.toContain("sk-ant-first");
  await setSecret(conn, "a", "anthropic", { value: "sk-ant-second-9999", by: "Di" }, seal);
  shown = await shownSecrets(conn, "a");
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ last4: "9999", setBy: "Di" });
  expect((await openSecret(conn, "a", "anthropic", seal))?.value).toBe("sk-ant-second-9999");
  await clearSecret(conn, "a", "anthropic");
  expect(await shownSecrets(conn, "a")).toEqual([]);
  expect(await openSecret(conn, "a", "anthropic", seal)).toBeNull();
});

test("an Anthropic key must start with sk-ant-", async () => {
  await expect(
    setSecret(conn, "a", "anthropic", { value: "sk-other-12345678", by: "Ana" }, seal),
  ).rejects.toThrow("An Anthropic key starts with sk-ant-.");
  await expect(
    setSecret(conn, "a", "anthropic", { value: "sk-other-12345678", by: "Ana" }, seal),
  ).rejects.toBeInstanceOf(SecretProblem);
  expect(await shownSecrets(conn, "a")).toEqual([]);
});

test("a grant left without an address gets COMMONS_TRUMAN_URL", async () => {
  await setSecret(conn, "a", "truman:norms", { value: "grant-abcdef", by: "Ana" }, seal, {
    trumanUrl: "https://truman.test",
  });
  await setSecret(
    conn,
    "a",
    "truman:other",
    { value: "grant-uvwxyz", url: "https://elsewhere.test", by: "Ana" },
    seal,
  );
  const opened = await openSecret(conn, "a", "truman:norms", seal);
  expect(opened).toEqual({ value: "grant-abcdef", url: "https://truman.test" });
  expect((await openSecret(conn, "a", "truman:other", seal))?.url).toBe("https://elsewhere.test");
  await expect(
    setSecret(conn, "a", "truman:none", { value: "grant-abcdef", by: "Ana" }, seal),
  ).rejects.toBeInstanceOf(SecretProblem);
});

test("lab b can't open lab a's secret", async () => {
  await setSecret(conn, "a", "openai", { value: "sk-openai-0000", by: "Ana" }, seal);
  expect(await openSecret(conn, "b", "openai", seal)).toBeNull();
  expect(await shownSecrets(conn, "b")).toEqual([]);
  // Moved to lab b's row, a sealed value still won't open.
  const [row] = await inLab(
    conn,
    "a",
    (tx) => tx<{ sealed: string }[]>`select sealed from lab_secrets where kind = 'openai'`,
  );
  await conn.sql.begin(async (tx) => {
    await tx`select set_config('app.lab', 'b', true)`;
    await tx`insert into lab_secrets (lab, kind, sealed, last4, set_by)
      values ('b', 'openai', ${row?.sealed ?? ""}, '0000', 'Bo')`;
  });
  await expect(openSecret(conn, "b", "openai", seal)).rejects.toThrow();
});

test("the table holds no plain value, in any column, and a webhook's address is sealed too", async () => {
  await setSecret(conn, "a", "webhook", { value: "https://hooks.test/PLAINHOOK", by: "Ana" }, seal);
  await setSecret(conn, "a", "openai", { value: "sk-openai-PLAINKEY", by: "Ana" }, seal);
  const rows = await inLab(
    conn,
    "a",
    (tx) => tx<{ whole: string; kind: string; url: string | null }[]>`
      select lab_secrets::text as whole, kind, url from lab_secrets`,
  );
  expect(rows.map((row) => row.kind).sort()).toEqual(["openai", "webhook"]);
  for (const row of rows) {
    expect(row.whole).not.toMatch(/PLAINHOOK|PLAINKEY|hooks\.test/);
  }
  expect(rows.find((row) => row.kind === "webhook")?.url).toBeNull();
  expect(JSON.stringify(await shownSecrets(conn, "a"))).not.toMatch(/PLAINHOOK|hooks\.test/);
  expect((await openSecret(conn, "a", "webhook", seal))?.value).toBe(
    "https://hooks.test/PLAINHOOK",
  );
  await expect(
    setSecret(conn, "a", "webhook", { value: "not an address", by: "Ana" }, seal),
  ).rejects.toBeInstanceOf(SecretProblem);
});
