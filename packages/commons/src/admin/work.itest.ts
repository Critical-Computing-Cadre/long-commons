import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { addMember, setUpLab } from "../accounts/index.ts";
import { runCommand } from "../cli.ts";
import { smallNorms } from "../jobs/testing.ts";
import { workOne } from "../jobs/worker.ts";
import { closePlaces } from "../place/open.ts";
import type { UploadFile } from "../uploads/index.ts";
import { createAdminApp } from "./server.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let norms: UploadFile[];
const passwords: Record<string, string> = {};

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  norms = (await smallNorms()).files.map((file) => ({ ...file, path: `norms/${file.path}` }));
  passwords.ana =
    (await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" }))
      .password ?? "";
  passwords.bo =
    (await setUpLab(conn, { slug: "b", name: "Lab B", email: "bo@b.org", person: "Bo" }))
      .password ?? "";
  passwords.cy =
    (await addMember(conn, { lab: "a", email: "cy@a.org", person: "Cy", role: "viewer" }))
      .password ?? "";
  passwords.di =
    (await addMember(conn, { lab: "a", email: "di@a.org", person: "Di", role: "editor" }))
      .password ?? "";
});
afterAll(async () => {
  await closePlaces();
  await conn.close();
  await made.destroy();
});

// biome-ignore lint/suspicious/noExplicitAny: the tests read the API's JSON loosely.
type Json = any;

let made_app: ReturnType<typeof createAdminApp> | null = null;
const app = () => {
  made_app ??= createAdminApp({ root: "/nowhere", database: { conn, hosted: true } });
  return made_app;
};

async function call(
  path: string,
  opts: { body?: unknown; raw?: string; cookie?: string; on?: ReturnType<typeof app> } = {},
): Promise<{ status: number; body: Json }> {
  const body = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  const response = await (opts.on ?? app()).request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "admin.test",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    ...(body === undefined ? {} : { body }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text,
  };
}

const sessions: Record<string, string> = {};
async function as(who: "ana" | "bo" | "cy" | "di"): Promise<string> {
  if (!sessions[who]) {
    const email = { ana: "ana@a.org", bo: "bo@b.org", cy: "cy@a.org", di: "di@a.org" }[who];
    const response = await app().request("/api/sign-in", {
      method: "POST",
      headers: { host: "admin.test", "content-type": "application/json" },
      body: JSON.stringify({ email, password: passwords[who] }),
    });
    sessions[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  return sessions[who] as string;
}

let uploaded: Json = null;
async function upload(): Promise<Json> {
  if (!uploaded) {
    const sent = await call("/api/labs/a/uploads", {
      cookie: await as("di"),
      body: { name: "norms", files: norms },
    });
    expect(sent.status).toBe(200);
    uploaded = sent.body;
  }
  return uploaded;
}

test("an editor uploads the norms example and sees its plans checked", async () => {
  const sent = await upload();
  expect(sent).toMatchObject({ name: "norms", by: "Di" });
  expect(sent.checked.map((each: Json) => each.path)).toEqual([
    "pilot.yaml",
    "plan.yaml",
    "sweep.yaml",
  ]);
  const listed = await call("/api/labs/a/uploads", { cookie: await as("cy") });
  expect(listed.body.map((each: Json) => each.id)).toContain(sent.id);
  const one = await call(`/api/labs/a/uploads/${sent.id}`, { cookie: await as("cy") });
  expect(one.body.checked).toEqual(sent.checked);
});

test("an upload with a path that leaves its folder answers 400", async () => {
  const sent = await call("/api/labs/a/uploads", {
    cookie: await as("di"),
    body: { name: "bad", files: [{ path: "../x.yaml", text: "x: 1" }] },
  });
  expect(sent.status).toBe(400);
  expect(sent.body.error).toMatch(/isn't a path inside/);
});

test("a viewer can read uploads and jobs, and can't upload or ask for a job", async () => {
  const { id } = await upload();
  const cant = "A viewer can read this lab's runs, not change them.";
  const sent = await call("/api/labs/a/uploads", {
    cookie: await as("cy"),
    body: { name: "x", files: norms },
  });
  expect([sent.status, sent.body.error]).toEqual([403, cant]);
  const asked = await call("/api/labs/a/jobs", {
    cookie: await as("cy"),
    body: { upload: id, kind: "sweep", path: "sweep.yaml" },
  });
  expect([asked.status, asked.body.error]).toEqual([403, cant]);
  expect((await call("/api/labs/a/jobs", { cookie: await as("cy") })).status).toBe(200);
});

test("asking for a refused job answers 400 with the refusal", async () => {
  const { id } = await upload();
  const asked = await call("/api/labs/a/jobs", {
    cookie: await as("di"),
    body: { upload: id, kind: "simulate", path: "pilot.yaml", run: "pilot-1" },
  });
  expect([asked.status, asked.body.error]).toEqual([
    400,
    "Simulate runs on the fake platform. This plan is for truman3: Launch runs its human worlds.",
  ]);
});

test("an upload over the body limit answers 413", async () => {
  const big = JSON.stringify({
    name: "big",
    files: [{ path: "a.yaml", text: "x".repeat(6_000_001) }],
  });
  const sent = await call("/api/labs/a/uploads", { cookie: await as("di"), raw: big });
  expect([sent.status, sent.body.error]).toEqual([413, "An upload may be at most 5 MB."]);
});

let worked: Json = null;
/** A simulation asked for and worked, once. */
async function simulated(): Promise<Json> {
  if (!worked) {
    const { id } = await upload();
    const asked = await call("/api/labs/a/jobs", {
      cookie: await as("di"),
      body: { upload: id, kind: "simulate", path: "plan.yaml", run: "norms-1" },
    });
    expect(asked.status).toBe(200);
    expect(asked.body).toMatchObject({ state: "waiting", by: "Di", run: "norms-1" });
    expect(asked.body.log).toBeUndefined();
    expect(
      await workOne(conn, { DATABASE_URL: made.url }, { command: runCommand, log: () => {} }),
    ).toBe("worked");
    worked = asked.body;
  }
  return worked;
}

test("a job asked for, worked by workOne, shows done with its run's measures and export", async () => {
  const job = await simulated();
  const cookie = await as("cy");
  const done = await call(`/api/labs/a/jobs/${job.id}`, { cookie });
  expect([done.body.state, done.body.reason]).toEqual(["done", null]);
  expect(done.body.log).toContain("Minds: the script. No model is called.");
  const list = await call("/api/labs/a/jobs", { cookie });
  expect(list.body[0].log).toBeUndefined();
  const measures = await call("/api/labs/a/runs/norms-1/measures", { cookie });
  expect(measures.body.map((each: Json) => each.name)).toContain("participation");
  expect(measures.body[0].csv).toMatch(/,/);
  const exported = await call("/api/labs/a/runs/norms-1/export", { cookie });
  const paths = exported.body.map((each: Json) => each.path);
  expect(paths).toContain("plan.json");
  expect(paths).toContain("measures/participation.csv");
  expect((await call(`/api/labs/a/jobs/${job.id}/files`, { cookie })).body).toEqual([]);
});

test("b's owner gets the same 404 JSON for a's upload, job, job files, and a run's measures and export as for ones that don't exist", async () => {
  const job = await simulated();
  const { id } = await upload();
  const cookie = await as("bo");
  const none = "00000000-0000-0000-0000-000000000000";
  const theirs = [
    `/api/labs/b/uploads/${id}`,
    `/api/labs/b/jobs/${job.id}`,
    `/api/labs/b/jobs/${job.id}/files`,
    "/api/labs/b/runs/norms-1/measures",
    "/api/labs/b/runs/norms-1/export",
  ];
  const missing = [
    `/api/labs/b/uploads/${none}`,
    `/api/labs/b/jobs/${none}`,
    `/api/labs/b/jobs/${none}/files`,
    "/api/labs/b/runs/nothing/measures",
    "/api/labs/b/runs/nothing/export",
    "/api/labs/b/uploads/not-an-id",
  ];
  for (const path of [...theirs, ...missing]) {
    expect([path, ...Object.values(await call(path, { cookie }))]).toEqual([
      path,
      404,
      { error: "Not found." },
    ]);
  }
  // And through a's address, which b's owner isn't in.
  expect((await call(`/api/labs/a/uploads/${id}`, { cookie })).status).toBe(404);
});

test("with run folders, none of these routes exist", async () => {
  const folders = createAdminApp({ root: "/nowhere" });
  for (const path of ["/api/uploads", "/api/jobs"]) {
    expect((await call(path, { on: folders })).status).toBe(404);
  }
});

test("POST /jobs over the cap is a 429", async () => {
  const { id } = await upload();
  const owner = createDb(made.ownerUrl);
  try {
    await owner.sql`delete from jobs where lab = 'a'`;
    await owner.sql`update labs set job_cap = 2 where slug = 'a'`;
    const cookie = await as("di");
    const send = (run: string) =>
      call("/api/labs/a/jobs", {
        cookie,
        body: { upload: id, kind: "simulate", path: "plan.yaml", run },
      });
    expect((await send("cap-1")).status).toBe(200);
    expect((await send("cap-2")).status).toBe(200);
    const over = await send("cap-3");
    expect([over.status, over.body.error]).toEqual([
      429,
      "a has 2 jobs waiting. Ask again when some have started.",
    ]);
  } finally {
    await owner.close();
  }
});
