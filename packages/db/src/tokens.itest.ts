import { createHash } from "node:crypto";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { createTestDatabase } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let owner: postgres.Sql;
let app: postgres.Sql;

beforeAll(async () => {
  made = await createTestDatabase();
  owner = postgres(made.ownerUrl, { onnotice: () => {} });
  app = postgres(made.url, { onnotice: () => {} });
});
afterEach(async () => {
  await owner`delete from lab_tokens`;
  await owner`delete from labs`;
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await made.destroy();
});

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** As the owner: a lab, and one token for it. */
async function tokenFor(lab: string, token: string, role = "owner"): Promise<void> {
  await owner`insert into labs (slug, name) values (${lab}, ${`Lab ${lab}`}) on conflict do nothing`;
  await owner`insert into lab_tokens (lab, name, role, hash, made_by)
    values (${lab}, 'ci', ${role}, ${hashOf(token)}, 'Ada')`;
}

test("token_for finds a token by its hash, with its lab's status", async () => {
  await tokenFor("a", "lc_secret");
  const rows = await app`select * from token_for(${hashOf("lc_secret")})`;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    lab: "a",
    name: "ci",
    role: "owner",
    made_by: "Ada",
    lab_name: "Lab a",
    lab_status: "approved",
  });
  expect(typeof rows[0]?.id).toBe("string");
});

test("token_for gives nothing for a revoked or unknown hash", async () => {
  await tokenFor("a", "lc_secret");
  expect(await app`select * from token_for(${hashOf("other")})`).toHaveLength(0);
  await owner`update lab_tokens set revoked_by = 'Ada', revoked_at = now()`;
  expect(await app`select * from token_for(${hashOf("lc_secret")})`).toHaveLength(0);
});

test("commons_app sees only its lab's tokens", async () => {
  await tokenFor("a", "lc_secret");
  await app.begin(async (tx) => {
    await tx`select set_config('app.lab', 'b', true)`;
    expect(await tx`select * from lab_tokens`).toHaveLength(0);
  });
  await app.begin(async (tx) => {
    await tx`select set_config('app.lab', 'a', true)`;
    expect(await tx`select * from lab_tokens`).toHaveLength(1);
  });
  expect(await app`select * from lab_tokens`).toHaveLength(0);
});

test("a token's role must be viewer, editor or owner", async () => {
  await expect(tokenFor("a", "lc_x", "admin")).rejects.toThrow(/lab_tokens_role/);
});

test("a lab's job cap is 10 unless set", async () => {
  await owner`insert into labs (slug, name) values ('a', 'A')`;
  await owner`insert into labs (slug, name, job_cap) values ('b', 'B', null)`;
  const rows = await owner`select slug, job_cap from labs order by slug`;
  expect(rows.map((row) => row.job_cap)).toEqual([10, null]);
});
