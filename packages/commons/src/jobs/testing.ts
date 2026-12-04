import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { filesOf, NORMS, WHO_STEERS } from "../testing.ts";
import { saveUpload, type UploadFile } from "../uploads/index.ts";

/**
 * The norms example with one simulated copy of each arm, and a sweep of one copy, so a job's test
 * runs in seconds. Its folder, for running the same files with a command.
 */
export async function smallNorms(): Promise<{ dir: string; files: UploadFile[] }> {
  const files = (await filesOf(NORMS)).map((file) => ({
    path: file.path,
    text: file.text
      .replace("copies: { simulated: 4 }", "copies: { simulated: 1 }")
      .replace('"plan.copies.simulated": [4]', '"plan.copies.simulated": [1]'),
  }));
  const dir = await mkdtemp(join(tmpdir(), "small-norms-"));
  for (const file of files) {
    await mkdir(join(dir, file.path, ".."), { recursive: true });
    await writeFile(join(dir, file.path), file.text);
  }
  return { dir, files };
}

/** For jobs' tests: a database with approved labs a and b, and a's uploads of two examples. */
export async function jobsDatabase() {
  const made = await createTestDatabase();
  const owner = createDb(made.ownerUrl);
  await owner.sql`insert into labs (slug, name, status)
    values ('a', 'Lab A', 'approved'), ('b', 'Lab B', 'approved')`;
  const conn = createDb(made.url);
  const upload = async (files: UploadFile[], lab = "a") =>
    (await saveUpload(conn, lab, { name: "upload", by: "Ada", files })).id;
  const small = await smallNorms();
  const norms = await upload(small.files);
  const whoSteers = await upload(await filesOf(WHO_STEERS));
  return {
    made,
    owner,
    conn,
    upload,
    norms,
    /** The folder `norms` was uploaded from. */
    normsDir: small.dir,
    whoSteers,
    env: { DATABASE_URL: made.url, COMMONS_LAB: "a" } as Record<string, string | undefined>,
    async close() {
      await conn.close();
      await owner.close();
      await made.destroy();
    },
  };
}
