import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { addMember, setUpLab } from "../accounts/index.ts";
import { createAdminApp } from "../admin/server.ts";
import { closePlaces } from "../place/open.ts";
import { clearSecret, sealer, setSecret } from "../secrets/index.ts";
import { filesOf, NORMS, WHO_STEERS } from "../testing.ts";
import type { UploadFile } from "../uploads/index.ts";
import { saveUpload } from "../uploads/index.ts";
import { askJob, JobRefused, planOf } from "./jobs.ts";
import { launchSignoff } from "./launch.ts";

// biome-ignore lint/suspicious/noExplicitAny: the tests read the API's JSON loosely.
type Json = any;

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let files: UploadFile[];
const SECRET_KEY = randomBytes(32).toString("base64");
const GRANT = "grant-for-commons-0123456789";
const KEY = "sk-ant-lab-key-0123456789";
const seal = sealer({ COMMONS_SECRET_KEY: SECRET_KEY });
const env = { COMMONS_SECRET_KEY: SECRET_KEY } as Record<string, string | undefined>;
const NOW = new Date("2026-12-06T00:00:00Z");
const passwords: Record<string, string> = {};

/**
 * The norms example's pilot, which is for Truman, with two human copies of each arm in two
 * batches, and a model for the residents. Its checker and coder are OpenAI-compatible.
 */
const trumanFiles = (from: UploadFile[], over: (text: string) => string = (text) => text) =>
  from.map((file) => {
    let text = file.text;
    if (file.path === "pilot.yaml") {
      text = over(
        text
          .replace("prices:\n", "prices:\n  claude-resident: { input: 3, output: 15 }\n")
          .replace(
            "copies: { simulated: 0, human: 1 }",
            "copies: { simulated: 0, human: 2 }\nbatches: 2\nbatchEveryHours: 24",
          ),
      );
    }
    if (file.path === "residents/objector.yaml") {
      text = text.replace(
        "script: objector",
        "model: { provider: anthropic, name: claude-resident }",
      );
    }
    return { path: file.path, text };
  });

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  files = await filesOf(NORMS);
  passwords.ana =
    (await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" }))
      .password ?? "";
  passwords.di =
    (await addMember(conn, { lab: "a", email: "di@a.org", person: "Di", role: "editor" }))
      .password ?? "";
  if (!seal) throw new Error("no sealer");
  await setSecret(
    conn,
    "a",
    "truman:commons",
    { value: GRANT, url: "https://truman.test", by: "Ana" },
    seal,
  );
  await setSecret(conn, "a", "anthropic", { value: KEY, by: "Ana" }, seal);
  await setSecret(conn, "a", "openai", { value: "openai-lab-key-0123456789", by: "Ana" }, seal);
});
afterAll(async () => {
  await closePlaces();
  await conn.close();
  await made.destroy();
});

const saved = async (from: UploadFile[]) =>
  (await saveUpload(conn, "a", { name: "truman", by: "Ana", files: from })).id;

const frozenOf = async (from: UploadFile[], path = "pilot.yaml") => {
  const upload = await saved(from);
  return { upload, frozen: await planOf(conn, "a", upload, path) };
};

const signoff = async (frozen: Awaited<ReturnType<typeof frozenOf>>["frozen"], more = {}) =>
  launchSignoff(conn, "a", frozen, { env, hosted: false, now: NOW, ...more });

test("a Truman plan with a grant and keys gets a sign-off with no refusals", async () => {
  const { frozen } = await frozenOf(trumanFiles(files));
  const read = await signoff(frozen);
  expect(read.refusals).toEqual([]);
  expect(read.rows.length).toBe(6);
  expect(read.rows.every((row) => row.mode === "human")).toBe(true);
  expect(read.batches.map((each) => each.batch)).toEqual([1, 2]);
  expect(read.grant).toEqual({ study: "commons", url: "https://truman.test", last4: "6789" });
});

test("the sign-off names each model and who pays, and the grant's last four only", async () => {
  const { frozen } = await frozenOf(trumanFiles(files));
  const read = await signoff(frozen);
  expect(read.models).toEqual([
    { role: "residents", name: "claude-resident", paidBy: "lab" },
    { role: "checker", name: "checker-placeholder", paidBy: "lab" },
    { role: "coder", name: "coder-placeholder", paidBy: "lab" },
  ]);
  const text = JSON.stringify(read);
  expect(text).not.toContain(GRANT);
  expect(text).not.toContain(KEY);
});

test("a plan on the fake platform is refused first, with no human worlds second", async () => {
  const { frozen } = await frozenOf(files, "plan.yaml");
  const read = await signoff(frozen);
  expect(read.refusals.slice(0, 2)).toEqual([
    "Launch runs a plan's human worlds on a real platform. This plan is for the fake platform: Simulate runs it.",
    "This plan has no human worlds. Give copies a human count.",
  ]);
});

test("a first batch already due is refused in the words launch uses", async () => {
  const { frozen } = await frozenOf(trumanFiles(files));
  const read = await signoff(frozen, { now: new Date("2027-07-01T00:00:00Z") });
  expect(read.refusals).toEqual([
    "The first batch was due to open at 2027-06-01T15:00:00.000Z, which has passed. Give the plan a later start.",
  ]);
});

test("no grant, no key and no content model are each refused with their copy", async () => {
  const policy = (await filesOf(WHO_STEERS)).find((file) => file.path === "content-policy.yaml");
  if (!policy || !seal) throw new Error("no policy or sealer");
  const { frozen } = await frozenOf([
    ...trumanFiles(files, (text) =>
      text.replace(
        "mandate: mandates/object-only-pilot.yaml }",
        "mandate: mandates/object-only-pilot.yaml, contentCheck: { policy: content-policy.yaml } }",
      ),
    ),
    policy,
  ]);
  const kept = [
    ["truman:commons", GRANT],
    ["anthropic", KEY],
    ["openai", "openai-lab-key-0123456789"],
  ] as const;
  for (const [kind] of kept) await clearSecret(conn, "a", kind);
  try {
    const read = await signoff(frozen);
    expect(read.grant).toBeNull();
    expect(read.refusals[0]).toBe(
      "This plan's study is commons. Add your lab's Truman grant for commons on Your lab.",
    );
    expect(read.refusals[1]).toBe(
      "This plan checks every resident line, and names no model for it. Give residents.contentCheck a model in the plan.",
    );
    expect(read.refusals.length).toBeGreaterThanOrEqual(3);
    expect(read.models.map((each) => each.paidBy)).toEqual([null, "host", "host"]);
  } finally {
    for (const [kind, value] of kept) {
      await setSecret(
        conn,
        "a",
        kind,
        { value, url: kind.startsWith("truman") ? "https://truman.test" : null, by: "Ana" },
        seal,
      );
    }
  }
});

test("a lab that isn't approved is refused last", async () => {
  const owner = createDb(made.ownerUrl);
  try {
    const { frozen } = await frozenOf(trumanFiles(files));
    await owner.sql`update labs set status = 'suspended' where slug = 'a'`;
    const read = await signoff(frozen);
    expect(read.refusals).toEqual(["a is suspended, so it can't launch."]);
  } finally {
    await owner.sql`update labs set status = 'approved' where slug = 'a'`;
    await owner.close();
  }
});

let app: ReturnType<typeof createAdminApp> | null = null;
const cookies: Record<string, string> = {};
async function call(
  who: "ana" | "di",
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Json }> {
  app ??= createAdminApp({ root: "/nowhere", database: { conn, hosted: false, env } });
  if (!cookies[who]) {
    const email = { ana: "ana@a.org", di: "di@a.org" }[who];
    const response = await app.request("/api/sign-in", {
      method: "POST",
      headers: { host: "admin.test", "content-type": "application/json" },
      body: JSON.stringify({ email, password: passwords[who] }),
    });
    cookies[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  const response = await app.request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "admin.test",
      cookie: cookies[who] as string,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

test("an editor can't launch (403), and can't read the sign-off", async () => {
  const upload = await saved(trumanFiles(files));
  const asked = await call("di", "/api/labs/a/jobs", {
    upload,
    kind: "launch",
    path: "pilot.yaml",
    run: "pilot-1",
  });
  expect(asked.status).toBe(403);
  expect((await call("di", `/api/labs/a/uploads/${upload}/launch?path=pilot.yaml`)).status).toBe(
    403,
  );
});

test("confirming makes a launch job holding the run name; a taken name or a refusal is a 400", async () => {
  const upload = await saved(trumanFiles(files));
  const read = await call("ana", `/api/labs/a/uploads/${upload}/launch?path=pilot.yaml`);
  expect(read.status).toBe(200);
  expect(read.body.refusals).toEqual([]);
  const body = { upload, kind: "launch", path: "pilot.yaml", run: "pilot-1" };
  const asked = await call("ana", "/api/labs/a/jobs", body);
  expect(asked.status).toBe(200);
  expect(asked.body).toMatchObject({ kind: "launch", run: "pilot-1", state: "waiting", by: "Ana" });
  const again = await call("ana", "/api/labs/a/jobs", body);
  expect([again.status, again.body.error]).toEqual([
    400,
    "a already has a run called pilot-1. Give another name.",
  ]);
  const fake = await saved(files);
  const refused = await call("ana", "/api/labs/a/jobs", {
    ...body,
    upload: fake,
    path: "plan.yaml",
    run: "pilot-2",
  });
  expect(refused.status).toBe(400);
  expect(refused.body.error).toMatch(/^Launch runs a plan's human worlds on a real platform/);
});

test("askJob refuses a launch with no run name", async () => {
  const upload = await saved(trumanFiles(files));
  await expect(
    askJob(conn, "a", {
      upload,
      kind: "launch",
      path: "pilot.yaml",
      by: "Ana",
      hosted: false,
      env,
    }),
  ).rejects.toThrow(JobRefused);
});
