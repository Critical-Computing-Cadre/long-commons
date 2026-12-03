import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, writeRun } from "../store.ts";
import { fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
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

test("a decision reaches the real server, though its item's id has slashes in it", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  frozen.plan.copies.simulated = 1;
  const store = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: scriptedMinds(frozen, store),
    store,
  });
  // A model a router names with a slash, so an item is eventId/vendor/model-x.
  const model = {
    ...scriptedModel(() => '{"code": "borderline", "why": "Unsure."}'),
    name: "vendor/model-x",
  };
  await checkRun({ store, model, modelRef: null });
  await writeRun(store, join(root, "who-1"));
  const server = await startAdmin({ root, port: 0, dist: join(root, "no-dist") });
  type Queue = {
    items: { id: string; decisions: { item: string; decision: string; by: string }[] }[];
  };
  const queue = (await (await fetch(`${server.url}api/runs/who-1/review`)).json()) as Queue;
  const item = queue.items[0]?.id ?? "";
  expect(item.split("/")).toHaveLength(3);
  const posted = await fetch(`${server.url}api/runs/who-1/review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item, decision: "upheld", note: "", by: "Ana" }),
  });
  expect(posted.status).toBe(200);
  const after = (await (await fetch(`${server.url}api/runs/who-1/review`)).json()) as Queue;
  const decided = after.items.find((each) => each.id === item);
  expect(decided?.decisions[0]).toMatchObject({ item, decision: "upheld", by: "Ana" });
  await server.close();
  await rm(root, { recursive: true });
}, 60_000);

test("building the app while it's open takes effect on the next load", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const dist = join(root, "dist");
  const server = await startAdmin({ root, port: 0, dist });
  expect(await (await fetch(server.url)).text()).toContain("isn't built yet");
  await mkdir(dist);
  await writeFile(join(dist, "index.html"), "<!doctype html><title>Long Commons app</title>");
  expect(await (await fetch(server.url)).text()).toContain("Long Commons app");
  expect((await fetch(`${server.url}%`)).status).toBe(400);
  await server.close();
  await rm(root, { recursive: true });
});

test("a port already in use is a plain error, not a crash", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const first = await startAdmin({ root, port: 0, dist: join(root, "no-dist") });
  const port = Number(new URL(first.url).port);
  await expect(startAdmin({ root, port, dist: join(root, "no-dist") })).rejects.toThrow(
    `Port ${port} is in use. Give --port another number.`,
  );
  await first.close();
  await rm(root, { recursive: true });
});

/** A GET with a Host of our choosing, which fetch won't send. */
async function getAs(url: string, host: string): Promise<number> {
  const { request } = await import("node:http");
  return new Promise((done, fail) => {
    const asked = request(url, { headers: { host } }, (response) => {
      response.resume();
      done(response.statusCode ?? 0);
    });
    asked.on("error", fail);
    asked.end();
  });
}

test("a host allowed as well is answered, as a container's published port is, and others still aren't", async () => {
  const root = await mkdtemp(join(tmpdir(), "admin-serve-"));
  const server = await startAdmin({
    root,
    port: 0,
    dist: join(root, "no-dist"),
    allowHosts: ["127.0.0.1:5291"],
  });
  const url = `${server.url}api/runs`;
  expect(await getAs(url, "127.0.0.1:5291")).toBe(200);
  expect(await getAs(url, new URL(server.url).host)).toBe(200);
  expect(await getAs(url, "evil.example:5291")).toBe(403);
  await server.close();
  await rm(root, { recursive: true });
});
