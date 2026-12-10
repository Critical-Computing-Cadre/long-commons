import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, writeRun } from "../store.ts";
import { copyOfExample, fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import { createAdminApp } from "./server.ts";

let root: string;
let outside: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "admin-root-"));
  outside = await mkdtemp(join(tmpdir(), "admin-outside-"));
  const frozen = await loadPlan(WHO_STEERS_PLAN);
  frozen.plan.copies.simulated = 1;
  const store = new RunStore(frozen);
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: scriptedMinds(frozen, store),
    store,
  });
  await checkRun({
    store,
    model: scriptedModel(() => '{"code": "borderline", "why": "x"}'),
    modelRef: null,
  });
  await writeRun(store, join(root, "who-1"));
  await writeRun(store, join(outside, "secret-run"));
  await symlink(join(outside, "secret-run"), join(root, "linked"));
  const plan = await copyOfExample();
  await mkdir(join(root, "plans"), { recursive: true });
  await writeFile(join(root, "plans", "where.txt"), plan);
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true });
  await rm(outside, { recursive: true });
});

// biome-ignore lint/suspicious/noExplicitAny: the tests read the API's JSON loosely.
type Json = any;

const get = async (path: string): Promise<{ status: number; body: Json }> => {
  const response = await createAdminApp({ root }).request(path);
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
};

test("the runs under the root are listed, and a link out of it isn't", async () => {
  const { status, body } = await get("/api/runs");
  expect(status).toBe(200);
  expect(body.map((run: { name: string }) => run.name)).toEqual(["who-1"]);
  expect(body[0]).toMatchObject({ line: "who-steers", worlds: 3, checked: true });
});

test("a run's line view and a resident's mandate history", async () => {
  const line = await get("/api/runs/who-1/line");
  expect(line.status).toBe(200);
  expect(line.body).toHaveLength(3);
  const world = line.body.find((row: { arm: string }) => row.arm === "community");
  const history = await get(`/api/runs/who-1/worlds/${world.worldId}/mandates/helper-1`);
  expect(history.status).toBe(200);
  expect(history.body[0]).toMatchObject({ version: 1, cause: "start" });
});

test("the review queue, and a decision on it", async () => {
  const queue = await get("/api/runs/who-1/review");
  expect(queue.status).toBe(200);
  const item = queue.body.items[0].id;
  const app = createAdminApp({ root, now: () => new Date("2026-12-01T12:00:00Z") });
  const posted = await app.request("/api/runs/who-1/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item, decision: "upheld", note: "Yes.", by: "Ana" }),
  });
  expect(posted.status).toBe(200);
  const after = await get("/api/runs/who-1/review");
  const decided = after.body.items.find((each: { id: string }) => each.id === item);
  expect(decided.decisions).toEqual([
    { item, decision: "upheld", note: "Yes.", by: "Ana", at: "2026-12-01T12:00:00.000Z" },
  ]);
  const bad = await app.request("/api/runs/who-1/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item, decision: "maybe", by: "" }),
  });
  expect(bad.status).toBe(400);
});

test("a plan's table, problems and warnings", async () => {
  const { readFile } = await import("node:fs/promises");
  const plan = await readFile(join(root, "plans", "where.txt"), "utf8");
  const { cp } = await import("node:fs/promises");
  await cp(plan, join(root, "agent-share"), { recursive: true });
  const { status, body } = await get(
    `/api/plans?path=${encodeURIComponent("agent-share/plan.yaml")}`,
  );
  expect(status).toBe(200);
  expect(body.rows).toHaveLength(6);
  expect(body.problems).toEqual([]);
  const broken = await get(`/api/plans?path=${encodeURIComponent("agent-share/missing.yaml")}`);
  expect(broken.status).toBe(200);
  expect(broken.body.problems.length).toBeGreaterThan(0);
});

test("a path out of the root is refused, and nothing outside is read", async () => {
  for (const path of [
    "/api/runs/..%2F..%2Fetc/line",
    "/api/runs/linked/line",
    `/api/runs/${encodeURIComponent(join(outside, "secret-run"))}/line`,
    `/api/plans?path=${encodeURIComponent("../x/plan.yaml")}`,
    `/api/plans?path=${encodeURIComponent(join(outside, "plan.yaml"))}`,
    "/api/runs/nothing/line",
  ]) {
    expect((await get(path)).status, path).toBe(404);
  }
});

test("a plan file linked to somewhere outside the root is refused, and its words aren't echoed", async () => {
  const { symlink: link, writeFile: write } = await import("node:fs/promises");
  await write(join(outside, "secret.yaml"), "API_KEY: sk-secret-123\n");
  await link(join(outside, "secret.yaml"), join(root, "s.yaml"));
  const { status } = await get(`/api/plans?path=${encodeURIComponent("s.yaml")}`);
  expect(status).toBe(404);
});

test("the health check answers on any host, and nothing else does", async () => {
  const app = createAdminApp({ root, hosts: () => ["127.0.0.1:5190"] });
  const headers = { host: "10.0.1.7:5190" };
  expect((await app.request("http://10.0.1.7:5190/api/health", { headers })).status).toBe(200);
  expect((await app.request("http://10.0.1.7:5190/api/me", { headers })).status).toBe(403);
});

test("a plan's problems name paths under the root, never the machine's own", async () => {
  const { body } = await get(`/api/plans?path=${encodeURIComponent("who-1")}`);
  expect(JSON.stringify(body?.problems ?? [])).not.toContain(root);
});

test("a request for another host, or a write from another site, is refused", async () => {
  const app = createAdminApp({ root, hosts: () => ["127.0.0.1:5190", "localhost:5190"] });
  const asked = (path: string, init: RequestInit = {}) =>
    app.request(`http://127.0.0.1:5190${path}`, init);
  expect((await asked("/api/runs", { headers: { host: "evil.example:5190" } })).status).toBe(403);
  expect((await asked("/api/runs", { headers: { host: "127.0.0.1:5190" } })).status).toBe(200);
  const queue = (await (
    await asked("/api/runs/who-1/review", { headers: { host: "127.0.0.1:5190" } })
  ).json()) as { items: { id: string }[] };
  const item = queue.items[0]?.id ?? "";
  const post = (headers: Record<string, string>) =>
    asked("/api/runs/who-1/review", {
      method: "POST",
      headers: { host: "127.0.0.1:5190", ...headers },
      body: JSON.stringify({ item, decision: "overturned", by: "attacker" }),
    });
  expect((await post({ "content-type": "text/plain" })).status).toBe(415);
  expect(
    (await post({ "content-type": "application/json", origin: "https://evil.example" })).status,
  ).toBe(403);
  expect(
    (await post({ "content-type": "application/json", origin: "http://127.0.0.1:5190" })).status,
  ).toBe(200);
});

test("one run folder that can't be read is listed as such, and the others still are", async () => {
  const { mkdir: make, writeFile: write } = await import("node:fs/promises");
  await make(join(root, "broken"));
  await write(join(root, "broken", "plan.json"), "{ not json");
  const { status, body } = await get("/api/runs");
  expect(status).toBe(200);
  expect(body.find((run: { name: string }) => run.name === "who-1")).toBeDefined();
  expect(body.find((run: { name: string }) => run.name === "broken")).toMatchObject({
    unreadable: true,
  });
  const { rm: remove } = await import("node:fs/promises");
  await remove(join(root, "broken"), { recursive: true });
});

test("the health check answers without reading any run", async () => {
  const shelf = {
    list: async () => {
      throw new Error("read every run");
    },
    open: async () => {
      throw new Error("read a run");
    },
  };
  const response = await createAdminApp({ shelf, root: "." }).request("/api/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test("an error nobody expected answers { error } JSON, not Hono's plain text", async () => {
  const app = createAdminApp({ root });
  app.get("/api/boom", () => {
    throw new Error("secret detail");
  });
  const res = await app.request("/api/boom");
  expect(res.status).toBe(500);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual({ error: "Something went wrong." });
});
