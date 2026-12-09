import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeToken, setUpLab, type TokenRole } from "../accounts/index.ts";
import { runCommand } from "../cli.ts";
import { smallNorms } from "../jobs/testing.ts";
import { workOne } from "../jobs/worker.ts";
import { closePlaces } from "../place/open.ts";
import { createAdminApp } from "./server.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let app: ReturnType<typeof createAdminApp>;
let files: Awaited<ReturnType<typeof smallNorms>>["files"];
const tokens = {} as Record<TokenRole, string>;

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  files = (await smallNorms()).files;
  await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" });
  for (const role of ["viewer", "editor", "owner"] as const) {
    tokens[role] = (await makeToken(conn, "a", { name: `${role} token`, role, by: "Ana" })).value;
  }
  app = createAdminApp({ root: "/nowhere", database: { conn, hosted: true } });
}, 120_000);
afterAll(async () => {
  await closePlaces();
  await conn.close();
  await made.destroy();
});

// biome-ignore lint/suspicious/noExplicitAny: the answers are read loosely, then checked by shape.
type Json = any;

async function call(
  role: TokenRole,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Json }> {
  const response = await app.request(`/api/labs/a${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "admin.test",
      authorization: `Bearer ${tokens[role]}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

const strings = (value: unknown) =>
  Array.isArray(value) && value.every((each) => typeof each === "string");
const isError = (body: Json) => typeof body.error === "string" && Object.keys(body).length === 1;

test("the promised routes keep their shape", async () => {
  // Upload.
  const upload = await call("editor", "/uploads", { name: "norms", files });
  expect(upload.status).toBe(200);
  expect(typeof upload.body.id).toBe("string");
  expect(upload.body.checked.length).toBeGreaterThan(0);
  for (const each of upload.body.checked) {
    expect(typeof each.path).toBe("string");
    expect(["plan", "sweep"]).toContain(each.kind);
    expect(strings(each.problems)).toBe(true);
    expect(strings(each.warnings)).toBe(true);
  }
  const again = await call("viewer", `/uploads/${upload.body.id}`);
  expect(again.status).toBe(200);
  expect(again.body.id).toBe(upload.body.id);
  expect(again.body.checked.map((each: Json) => each.path)).toEqual(
    upload.body.checked.map((each: Json) => each.path),
  );

  // A sweep, waited for.
  const sweep = await call("editor", "/jobs", {
    upload: upload.body.id,
    kind: "sweep",
    path: "sweep.yaml",
  });
  expect(sweep.status).toBe(200);
  expect(sweep.body).toMatchObject({ kind: "sweep", state: "waiting" });
  await workOne(conn, { DATABASE_URL: made.url }, { command: runCommand, log: () => {} });
  const swept = await call("viewer", `/jobs/${sweep.body.id}`);
  expect(swept.status).toBe(200);
  expect(swept.body.id).toBe(sweep.body.id);
  expect(swept.body.state).toBe("done");
  expect(swept.body.reason === null || typeof swept.body.reason === "string").toBe(true);
  expect(swept.body.run === null || typeof swept.body.run === "string").toBe(true);
  expect(typeof swept.body.log).toBe("string");
  const output = await call("viewer", `/jobs/${sweep.body.id}/files`);
  expect(output.status).toBe(200);
  for (const each of output.body) {
    expect(typeof each.path).toBe("string");
    expect(typeof each.text).toBe("string");
  }
  expect(output.body.map((each: Json) => each.path)).toContain("steady.csv");

  // A simulation, and its measures.
  const simulation = await call("editor", "/jobs", {
    upload: upload.body.id,
    kind: "simulate",
    path: "plan.yaml",
    run: "promised-1",
  });
  expect(simulation.status).toBe(200);
  await workOne(conn, { DATABASE_URL: made.url }, { command: runCommand, log: () => {} });
  const simulated = await call("viewer", `/jobs/${simulation.body.id}`);
  expect([simulated.body.state, simulated.body.run]).toEqual(["done", "promised-1"]);
  const measures = await call("viewer", "/runs/promised-1/measures");
  expect(measures.status).toBe(200);
  expect(measures.body.length).toBeGreaterThan(0);
  for (const each of measures.body) {
    expect(typeof each.name).toBe("string");
    expect(typeof each.csv).toBe("string");
  }

  // An owner's sign-off.
  const signoff = await call("owner", `/uploads/${upload.body.id}/launch?path=pilot.yaml`);
  expect(signoff.status).toBe(200);
  expect(strings(signoff.body.refusals)).toBe(true);
  expect(Array.isArray(signoff.body.rows)).toBe(true);
  expect(Array.isArray(signoff.body.batches)).toBe(true);
  expect(Array.isArray(signoff.body.models)).toBe(true);
  expect("grant" in signoff.body).toBe(true);
});

test("every error on the promised routes is { error: string }", async () => {
  const none = "00000000-0000-0000-0000-000000000000";
  const answers = [
    await call("viewer", "/uploads", { name: "x", files }), // 403
    await call("editor", "/uploads", { name: "x" }), // 400
    await call("viewer", `/uploads/${none}`), // 404
    await call("editor", `/uploads/${none}/launch?path=pilot.yaml`), // 403
    await call("owner", `/uploads/${none}/launch?path=pilot.yaml`), // 404
    await call("editor", "/jobs", { upload: none, kind: "sweep", path: "sweep.yaml" }), // 400
    await call("editor", "/jobs", { nonsense: true }), // 400
    await call("viewer", `/jobs/${none}`), // 404
    await call("viewer", `/jobs/${none}/files`), // 404
  ];
  expect(answers.map((each) => each.status)).toEqual([403, 400, 404, 403, 404, 400, 400, 404, 404]);
  for (const each of answers) expect(isError(each.body)).toBe(true);
});
