import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { assertAppLogin } from "./app-role.ts";
import { createDb } from "./client.ts";
import { runs } from "./schema.ts";
import { createTestDatabase } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createDb>;

beforeAll(async () => {
  made = await createTestDatabase();
  app = createDb(made.url);
});
afterAll(async () => {
  await app.close();
  await made.destroy();
});

test("the app's login reads and writes rows, in the lab its transaction names", async () => {
  await app.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.lab', 'local', true)`);
    const [row] = await tx
      .insert(runs)
      .values({ lab: "local", name: "who-1", plan: { version: "x" } })
      .returning();
    expect(row?.name).toBe("who-1");
    await tx.update(runs).set({ name: "who-2" });
    expect((await tx.select().from(runs)).map((each) => each.name)).toEqual(["who-2"]);
  });
});

test("the app's login can't create, alter or drop a table", async () => {
  await expect(app.db.execute(sql`create table extra (id int)`)).rejects.toThrow();
  await expect(app.db.execute(sql`alter table runs add column extra int`)).rejects.toThrow();
  await expect(app.db.execute(sql`drop table run_files`)).rejects.toThrow();
});

test("the app's login can vacuum a table", async () => {
  await expect(app.db.execute(sql`vacuum events`)).resolves.toBeDefined();
});

test("assertAppLogin refuses the owner and accepts commons_app", async () => {
  await expect(assertAppLogin(app.db)).resolves.toBeUndefined();
  const owner = createDb(made.ownerUrl);
  await expect(assertAppLogin(owner.db)).rejects.toThrow(/Connect as commons_app/);
  await owner.close();
});
