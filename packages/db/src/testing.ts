import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { APP_ROLE, applyAppRole } from "./app-role.ts";
import { createDb } from "./client.ts";
import { runMigrations } from "./migrate.ts";

/** Only for local and CI databases, which nothing outside the machine can reach. */
const TEST_APP_PASSWORD = "commons_app_test_only";
const ROLE_LOCK = 7_280_028;

/**
 * Creates an empty, migrated database for one test file, on the server TEST_DATABASE_URL names.
 * It's migrated by the owner, and `url` is the app's login, as in production. `ownerUrl` is there
 * for tests of what the owner can do.
 */
export async function createTestDatabase(): Promise<{
  url: string;
  ownerUrl: string;
  destroy: () => Promise<void>;
}> {
  const baseUrl = process.env.TEST_DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      "Database tests need TEST_DATABASE_URL, such as postgres://commons:commons@127.0.0.1:5434/commons.",
    );
  }
  const name = `commons_test_${randomBytes(6).toString("hex")}`;
  const admin = postgres(baseUrl, { onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  const ownerUrl = new URL(baseUrl);
  ownerUrl.pathname = `/${name}`;
  const owner = createDb(ownerUrl.toString());
  await runMigrations(owner.db);
  // A login belongs to the whole server, and test files start together.
  await admin.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${ROLE_LOCK})`;
    await applyAppRole(owner.db, { password: TEST_APP_PASSWORD });
  });
  await owner.close();
  const appUrl = new URL(ownerUrl);
  appUrl.username = APP_ROLE;
  appUrl.password = TEST_APP_PASSWORD;
  return {
    url: appUrl.toString(),
    ownerUrl: ownerUrl.toString(),
    destroy: async () => {
      await admin.unsafe(`drop database ${name} with (force)`);
      await admin.end();
    },
  };
}
