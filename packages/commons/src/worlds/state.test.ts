import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { lockHolder, takeLock } from "./state.ts";

test("two runs can't hold one folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lock-"));
  // The parent of this process is alive, and isn't this process.
  await writeFile(join(dir, "run.lock"), `${process.ppid}\n`);
  await expect(takeLock(dir)).rejects.toThrow(`Another process (${process.ppid})`);
});

test("a lock left by a process that has ended is taken over, and let go", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lock-"));
  // Process ids this high aren't handed out.
  await writeFile(join(dir, "run.lock"), "99999999\n");
  expect(await lockHolder(dir)).toBeNull();
  const release = await takeLock(dir);
  expect(JSON.parse(await readFile(join(dir, "run.lock"), "utf8"))).toMatchObject({
    pid: process.pid,
  });
  expect(await lockHolder(dir)).toBe(process.pid);
  await release();
  await expect(readFile(join(dir, "run.lock"), "utf8")).rejects.toThrow();
});

test("a lock from before the machine last started is stale, even if its process id is in use", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lock-"));
  // A live process id, written by a boot long ago.
  await writeFile(
    join(dir, "run.lock"),
    `${JSON.stringify({ pid: process.ppid, bootedAt: "2000-01-01T00:00:00.000Z" })}\n`,
  );
  expect(await lockHolder(dir)).toBeNull();
  const release = await takeLock(dir);
  await release();
});
