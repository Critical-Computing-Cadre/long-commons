import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { inLab } from "../place/database.ts";
import type { ModelRef } from "../plan/schema.ts";
import { sealer } from "../secrets/seal.ts";
import { setSecret } from "../secrets/secrets.ts";
import { labPayer } from "./paying.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let owner: Connection;
const seal = sealer({ COMMONS_SECRET_KEY: randomBytes(32).toString("base64") });
if (!seal) throw new Error("no sealer");

const HAIKU: ModelRef = { provider: "anthropic", name: "claude-haiku-4-5" };
const options = {
  lab: "a",
  run: "pilot",
  env: { ANTHROPIC_API_KEY: "sk-ant-host-key" },
  sealer: seal,
  hosted: true,
  hostPrices: { "claude-haiku-4-5": { input: 1, output: 5 } },
};

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  owner = createDb(made.ownerUrl);
});
beforeEach(async () => {
  await owner.sql`delete from host_spending`;
  await owner.sql`delete from lab_secrets`;
  await owner.sql`delete from labs`;
});
afterAll(async () => {
  await conn.close();
  await owner.close();
  await made.destroy();
});

test("the host pays within the starter budget, records each cost, and stops when it's spent", async () => {
  await owner.sql`insert into labs (slug, name, starter_budget_usd) values ('a', 'A', 2.00)`;
  const payer = labPayer(conn, options);
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
  await payer.spent(HAIKU, "claude-haiku-4-5", { input: 1_000_000, output: 100_000 }, "host");
  await payer.spent(HAIKU, "claude-haiku-4-5", { input: 10, output: 10 }, "lab");
  const rows = await inLab(
    conn,
    "a",
    (tx) => tx<{ run: string; model: string; cost_usd: string }[]>`
      select run, model, cost_usd from host_spending`,
  );
  expect(rows).toEqual([{ run: "pilot", model: "claude-haiku-4-5", cost_usd: "1.500000" }]);
  await payer.spent(HAIKU, "claude-haiku-4-5", { input: 500_000, output: 0 }, "host");
  // Read fresh from the database, as another worker would.
  expect(await labPayer(conn, options).keyFor(HAIKU, "residents")).toEqual({
    refused: "Your lab's starter budget of $2 is used up. Add your lab's own keys.",
  });
});

test("the lab's own key, read from its secrets, comes before the host's", async () => {
  await owner.sql`insert into labs (slug, name, starter_budget_usd)
    values ('a', 'A', 5.00), ('b', 'B', 5.00)`;
  await setSecret(conn, "a", "anthropic", { value: "sk-ant-lab-own-key", by: "Ana" }, seal);
  expect(await labPayer(conn, options).keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-lab-own-key",
    paidBy: "lab",
  });
  // Another lab's key is never read.
  expect(await labPayer(conn, { ...options, lab: "b" }).keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
});

test("a lab with a null starter budget isn't limited", async () => {
  await owner.sql`insert into labs (slug, name) values ('a', 'A')`;
  await owner.sql`insert into host_spending (lab, run, model, cost_usd)
    values ('a', 'old', 'claude-haiku-4-5', 1000)`;
  expect(await labPayer(conn, options).keyFor(HAIKU, "residents")).toMatchObject({
    paidBy: "host",
  });
});

test("hosted, a lab with no labs row is refused the host's key", async () => {
  expect(await labPayer(conn, { ...options, lab: "nobody" }).keyFor(HAIKU, "residents")).toEqual({
    refused: "Your lab's starter budget of $0 is used up. Add your lab's own keys.",
  });
});
