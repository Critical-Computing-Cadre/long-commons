import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { startAdmin } from "./serve.ts";

test("the admin app is served on this computer only, with its API, and stops when asked", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const dist = await mkdtemp(join(tmpdir(), "admin-dist-"));
  await writeFile(join(dist, "index.html"), "<!doctype html><title>Long Commons</title>");
  await mkdir(join(dist, "assets"));
  await writeFile(join(dist, "assets", "app.js"), "console.log('app');");
  const server = await startAdmin({ root, port: 0, dist });
  expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(await (await fetch(`${server.url}api/runs`)).json()).toEqual([]);
  expect(await (await fetch(server.url)).text()).toContain("Long Commons");
  expect(await (await fetch(`${server.url}assets/app.js`)).text()).toContain("app");
  // A page of the app itself is the app's page, which routes it.
  expect(await (await fetch(`${server.url}runs/who-1/review`)).text()).toContain("Long Commons");
  expect((await fetch(`${server.url}api/runs/nothing/line`)).status).toBe(404);
  await server.close();
  await expect(fetch(`${server.url}api/runs`)).rejects.toThrow();
  await rm(root, { recursive: true });
  await rm(dist, { recursive: true });
});

test("without a built app, it says how to build one, and the API still answers", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const server = await startAdmin({ root, port: 0, dist: join(root, "no-dist") });
  expect(server.built).toBe(false);
  expect(await (await fetch(server.url)).text()).toContain(
    "pnpm --filter @long-commons/admin build",
  );
  expect((await fetch(`${server.url}api/runs`)).status).toBe(200);
  await server.close();
  await rm(root, { recursive: true });
});
