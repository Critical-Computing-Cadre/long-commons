import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { filesOf, NORMS } from "../testing.ts";
import { saveUpload, uploadOf, uploadsOf, withUpload } from "./uploads.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
});
afterAll(async () => {
  await conn.close();
  await made.destroy();
});

test("an upload is stored and read back in its lab, and not another's", async () => {
  const files = await filesOf(NORMS, "norms-tipping");
  const saved = await saveUpload(conn, "a", { name: "norms-tipping", by: "Ada", files });
  expect(saved.checked.map((each) => each.path)).toEqual(["pilot.yaml", "plan.yaml", "sweep.yaml"]);
  const listed = await uploadsOf(conn, "a");
  expect(listed.map((each) => [each.id, each.name, each.by])).toEqual([
    [saved.id, "norms-tipping", "Ada"],
  ]);
  expect(listed[0]?.checked).toEqual(saved.checked);
  expect(await uploadsOf(conn, "b")).toEqual([]);
  expect(await uploadOf(conn, "b", saved.id)).toBeNull();
  expect((await uploadOf(conn, "a", saved.id))?.name).toBe("norms-tipping");
  expect(await uploadOf(conn, "a", "not-an-id")).toBeNull();
});

test("withUpload gives a folder with the files, and removes it after, even when work throws", async () => {
  const files = await filesOf(NORMS);
  const { id } = await saveUpload(conn, "a", { name: "norms", by: "Ada", files });
  let seen = "";
  await withUpload(conn, "a", id, async (dir) => {
    seen = dir;
    expect(await readFile(join(dir, "plan.yaml"), "utf8")).toBe(
      await readFile(join(NORMS, "plan.yaml"), "utf8"),
    );
  });
  await expect(stat(seen)).rejects.toThrow();
  await expect(
    withUpload(conn, "a", id, async (dir) => {
      seen = dir;
      throw new Error("partway");
    }),
  ).rejects.toThrow("partway");
  await expect(stat(seen)).rejects.toThrow();
});
