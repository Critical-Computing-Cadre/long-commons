import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { addMember, members, setLabStatus, setOperator, setUpLab } from "../accounts/index.ts";
import { checkRun } from "../judge/check.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { scriptedMinds } from "../minds/scripted.ts";
import { databasePlace, inLab } from "../place/database.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { copyOfExample, fakeClient, WHO_STEERS_PLAN } from "../testing.ts";
import { saveUpload } from "../uploads/index.ts";
import { runLine } from "../worlds/manager.ts";
import { createAdminApp } from "./server.ts";

const MARK = "SECRET-WORDS";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let root: string;
const passwords: Record<string, string> = {};

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  root = await mkdtemp(join(tmpdir(), "signed-in-"));
  // Lab a: Ana owns it, Cy views, Di edits. Lab b: Bo owns it.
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
  passwords.op =
    (await addMember(conn, { lab: "b", email: "op@host.org", person: "Op", role: "viewer" }))
      .password ?? "";
  await setOperator(conn, "op@host.org", true);
  // A checked run in each lab, with words the operator must never see.
  for (const lab of ["a", "b"]) {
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
    const place = databasePlace(conn, { lab, name: lab === "a" ? "who-1" : "theirs" });
    await place.save(store);
    await place.writeText("notes.txt", MARK);
  }
  // A plan in each lab's folder.
  for (const lab of ["a", "b"]) {
    await mkdir(join(root, "plans", lab), { recursive: true });
    await writeFile(join(root, "plans", lab, "p.txt"), await copyOfExample());
  }
}, 120_000);
afterAll(async () => {
  await conn.close();
  await made.destroy();
});

// biome-ignore lint/suspicious/noExplicitAny: the tests read the API's JSON loosely.
type Json = any;

const appFor = (hosted = false, env: Record<string, string | undefined> = {}) =>
  createAdminApp({ root, database: { conn, hosted, env } });
/** The app most tests use, made once the database is there. */
let shared: ReturnType<typeof appFor> | null = null;
const app = () => {
  shared ??= appFor();
  return shared;
};

/** A request, as a browser on the app's own page would send it. */
async function call(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    cookie?: string;
    on?: ReturnType<typeof appFor>;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: Json; cookie: string | null; setCookie: string | null }> {
  const response = await (opts.on ?? app()).request(path, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers: {
      host: "admin.test",
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...opts.headers,
    },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  const text = await response.text();
  const setCookie = response.headers.get("set-cookie");
  return {
    status: response.status,
    body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text,
    setCookie,
    cookie: setCookie ? (setCookie.split(";")[0] ?? null) : null,
  };
}

const sessions: Record<string, string> = {};
/** A signed-in cookie for one of the people above. */
async function as(who: "ana" | "bo" | "cy" | "di" | "op"): Promise<string> {
  if (!sessions[who]) {
    const email = {
      ana: "ana@a.org",
      bo: "bo@b.org",
      cy: "cy@a.org",
      di: "di@a.org",
      op: "op@host.org",
    }[who];
    const signed = await call("/api/sign-in", { body: { email, password: passwords[who] } });
    expect(signed.status).toBe(200);
    sessions[who] = signed.cookie ?? "";
  }
  return sessions[who] as string;
}

test("without a session, every lab route is 401, and health and me answer", async () => {
  for (const path of [
    "/api/labs/a/runs",
    "/api/labs/a/runs/who-1/line",
    "/api/labs/a/members",
    "/api/operator/labs",
  ]) {
    expect([(await call(path)).status, path]).toEqual([401, path]);
  }
  expect((await call("/api/health")).status).toBe(200);
  expect((await call("/api/me")).body).toEqual({
    mode: "signed-out",
    hosted: false,
    labsExist: true,
  });
});

test("signing in sets an HttpOnly, SameSite=Lax cookie, and Secure only when hosted", async () => {
  const plain = await call("/api/sign-in", {
    body: { email: "ana@a.org", password: passwords.ana },
  });
  expect(plain.setCookie).toMatch(/^commons_session=/);
  expect(plain.setCookie).toMatch(/HttpOnly/);
  expect(plain.setCookie).toMatch(/SameSite=Lax/);
  expect(plain.setCookie).not.toMatch(/Secure/);
  expect(plain.body).toMatchObject({
    mode: "signed-in",
    name: "Ana",
    labs: [{ slug: "a", role: "owner" }],
  });
  const hosted = await call("/api/sign-in", {
    on: appFor(true),
    body: { email: "ana@a.org", password: passwords.ana },
    headers: { origin: "https://admin.test" },
  });
  expect(hosted.setCookie).toMatch(/Secure/);
  // Signing out ends it.
  const out = await call("/api/sign-out", { body: {}, cookie: plain.cookie ?? "" });
  expect(out.status).toBe(200);
  expect((await call("/api/labs/a/runs", { cookie: plain.cookie ?? "" })).status).toBe(401);
});

test("a wrong password is 401 with one message for both a wrong email and a wrong password", async () => {
  const fresh = appFor();
  const wrongPassword = await call("/api/sign-in", {
    on: fresh,
    body: { email: "ana@a.org", password: "nope nope nope" },
  });
  const wrongEmail = await call("/api/sign-in", {
    on: fresh,
    body: { email: "who@a.org", password: "nope nope nope" },
  });
  expect(wrongPassword.status).toBe(401);
  expect(wrongEmail).toEqual(wrongPassword);
});

test("the 11th sign-in try in a minute is 429", async () => {
  const fresh = appFor();
  for (let n = 0; n < 10; n += 1) {
    expect(
      (await call("/api/sign-in", { on: fresh, body: { email: "x@a.org", password: "nope" } }))
        .status,
    ).toBe(401);
  }
  const limited = await call("/api/sign-in", {
    on: fresh,
    body: { email: "ana@a.org", password: passwords.ana },
  });
  expect(limited.status).toBe(429);
  expect(limited.body.error).toBe("Too many attempts. Please wait a minute and try again.");
});

test("a member sees their lab's runs; another lab's slug, an unknown slug, and a run of another lab are all 404 with the same body", async () => {
  const cookie = await as("ana");
  const runs = await call("/api/labs/a/runs", { cookie });
  expect(runs.status).toBe(200);
  expect(runs.body.map((run: { name: string }) => run.name)).toEqual(["who-1"]);
  const hidden = [
    await call("/api/labs/b/runs", { cookie }),
    await call("/api/labs/nobody/runs", { cookie }),
    await call("/api/labs/a/runs/theirs/line", { cookie }),
    await call("/api/labs/a/runs/..%2Ftheirs/line", { cookie }),
  ];
  for (const each of hidden) expect(each).toEqual(hidden[0]);
  expect(hidden[0]?.status).toBe(404);
});

test("a viewer's decision or control is 403; an editor's is recorded with the signed-in name, whatever by the request sends", async () => {
  const queue = await call("/api/labs/a/runs/who-1/review", { cookie: await as("cy") });
  expect(queue.status).toBe(200);
  const item = queue.body.items[0].id;
  const asViewer = await call("/api/labs/a/runs/who-1/review", {
    cookie: await as("cy"),
    body: { item, decision: "upheld", note: "" },
  });
  expect(asViewer.status).toBe(403);
  const asEditor = await call("/api/labs/a/runs/who-1/review", {
    cookie: await as("di"),
    body: { item, decision: "upheld", note: "", by: "Somebody Else" },
  });
  expect(asEditor.status).toBe(200);
  const decided = await databasePlace(conn, { lab: "a", name: "who-1" }).readDecisions();
  expect(decided.map((each) => each.by)).toEqual(["Di"]);
});

test("a suspended lab's members can read but not decide (403)", async () => {
  await setLabStatus(conn, "a", "suspended");
  try {
    const cookie = await as("di");
    const queue = await call("/api/labs/a/runs/who-1/review", { cookie });
    expect(queue.status).toBe(200);
    const item = queue.body.items[0].id;
    expect(
      (
        await call("/api/labs/a/runs/who-1/review", {
          cookie,
          body: { item, decision: "overturned", note: "" },
        })
      ).status,
    ).toBe(403);
  } finally {
    await setLabStatus(conn, "a", "approved");
  }
});

test("an owner adds a member and sees the new password once; the members list never shows it", async () => {
  const cookie = await as("ana");
  const added = await call("/api/labs/a/members", {
    cookie,
    body: { email: "ed@a.org", person: "Ed", role: "viewer" },
  });
  expect(added.status).toBe(200);
  expect(added.body.password).toEqual(expect.any(String));
  const listed = await call("/api/labs/a/members", { cookie });
  expect(listed.body.map((each: { name: string }) => each.name)).toContain("Ed");
  expect(JSON.stringify(listed.body)).not.toContain(added.body.password);
  expect(JSON.stringify(listed.body)).not.toContain("scrypt");
  // An editor can't manage members.
  expect((await call("/api/labs/a/members", { cookie: await as("di") })).status).toBe(403);
});

test("the last owner can't remove themselves or become an editor (400)", async () => {
  const cookie = await as("bo");
  const [bo] = await members(conn, "b").then((all) => all.filter((each) => each.name === "Bo"));
  const id = bo?.accountId ?? "";
  const demoted = await call(`/api/labs/b/members/${id}`, {
    method: "PATCH",
    cookie,
    body: { role: "editor" },
  });
  expect(demoted.status).toBe(400);
  expect(demoted.body.error).toBe("A lab needs at least one owner.");
  const removed = await call(`/api/labs/b/members/${id}`, { method: "DELETE", cookie, body: {} });
  expect(removed.status).toBe(400);
});

test("the operator page lists labs, pending first, with owners and counts, and its body holds no run's words", async () => {
  await call("/api/apply", {
    on: appFor(true),
    headers: { origin: "https://admin.test" },
    body: {
      slug: "c",
      name: "Lab C",
      institution: "U",
      study: "s",
      email: "cat@c.org",
      person: "Cat",
      password: "a long password",
    },
  });
  const listed = await call("/api/operator/labs", { cookie: await as("op") });
  expect(listed.status).toBe(200);
  expect(listed.body.map((lab: { slug: string }) => lab.slug)).toEqual(["c", "a", "b"]);
  expect(listed.body[1]).toMatchObject({
    status: "approved",
    owners: [{ name: "Ana", email: "ana@a.org" }],
    counts: { runs: 1 },
  });
  expect(listed.body[1].counts.worlds).toBeGreaterThan(0);
  expect(JSON.stringify(listed.body)).not.toContain(MARK);
  const approved = await call("/api/operator/labs/c", {
    cookie: await as("op"),
    body: { status: "approved" },
  });
  expect(approved.status).toBe(200);
  expect(
    (await call("/api/operator/labs", { cookie: await as("op") })).body.find(
      (lab: { slug: string }) => lab.slug === "c",
    ).status,
  ).toBe("approved");
});

test("a non-operator gets 404 on the operator routes", async () => {
  expect((await call("/api/operator/labs", { cookie: await as("ana") })).status).toBe(404);
  expect(
    (await call("/api/operator/labs/b", { cookie: await as("ana"), body: { status: "suspended" } }))
      .status,
  ).toBe(404);
});

test("applying works only when hosted, makes a pending lab, and signs the applicant in", async () => {
  const body = {
    slug: "d",
    name: "Lab D",
    institution: "U",
    study: "s",
    email: "dee@d.org",
    person: "Dee",
    password: "a long password",
  };
  expect((await call("/api/apply", { body })).status).toBe(404);
  const applied = await call("/api/apply", {
    on: appFor(true),
    headers: { origin: "https://admin.test" },
    body,
  });
  expect(applied.status).toBe(200);
  expect(applied.body).toMatchObject({
    mode: "signed-in",
    name: "Dee",
    labs: [{ slug: "d", status: "pending" }],
  });
  expect(applied.setCookie).toMatch(/^commons_session=/);
  const again = await call("/api/apply", {
    on: appFor(true),
    headers: { origin: "https://admin.test" },
    body: { ...body, slug: "e" },
  });
  expect(again.status).toBe(400);
  expect(again.body.error).toBe("There's already an account for dee@d.org: sign in instead.");
});

test("before any lab exists, me says signed-out with labsExist false", async () => {
  const empty = await createTestDatabase();
  const bare = createDb(empty.url);
  try {
    const answer = await createAdminApp({ root, database: { conn: bare, hosted: false } }).request(
      "/api/me",
    );
    expect(await answer.json()).toEqual({ mode: "signed-out", hosted: false, labsExist: false });
  } finally {
    await bare.close();
    await empty.destroy();
  }
});

test("a lab's plans are read only from plans/<slug>/", async () => {
  const cookie = await as("ana");
  expect((await call("/api/labs/a/plans?path=p.txt", { cookie })).status).toBe(200);
  expect((await call("/api/labs/a/plans?path=../b/p.txt", { cookie })).status).toBe(404);
  expect((await call("/api/labs/a/plans?path=..%2Fb%2Fp.txt", { cookie })).status).toBe(404);
});

test("when hosted, a write with Origin https://<host> is accepted, and http://evil is 403", async () => {
  const hosted = appFor(true);
  const good = await call("/api/sign-in", {
    on: hosted,
    headers: { origin: "https://admin.test" },
    body: { email: "ana@a.org", password: passwords.ana },
  });
  expect(good.status).toBe(200);
  const evil = await call("/api/sign-in", {
    on: hosted,
    headers: { origin: "http://evil.example" },
    body: { email: "ana@a.org", password: passwords.ana },
  });
  expect(evil.status).toBe(403);
});

test("applying with the slug local is refused: it's kept for runs from before labs", async () => {
  const applied = await call("/api/apply", {
    on: appFor(true),
    headers: { origin: "https://admin.test" },
    body: {
      slug: "local",
      name: "Sneaky",
      institution: "U",
      study: "s",
      email: "sneak@x.org",
      person: "S",
      password: "a long password",
    },
  });
  expect(applied.status).toBe(400);
  expect(applied.body.error).toMatch(/local/);
});

test("a pending lab's members can't reach its runs, plans or members until it's approved", async () => {
  const applied = await call("/api/apply", {
    on: appFor(true),
    headers: { origin: "https://admin.test" },
    body: {
      slug: "f",
      name: "Lab F",
      institution: "U",
      study: "s",
      email: "fay@f.org",
      person: "Fay",
      password: "a long password",
    },
  });
  const cookie = applied.cookie ?? "";
  for (const path of ["/api/labs/f/runs", "/api/labs/f/plans?path=p.txt", "/api/labs/f/members"]) {
    const answer = await call(path, { cookie });
    expect([answer.status, path]).toEqual([403, path]);
    expect(answer.body.error).toBe("f is waiting for approval.");
  }
  const added = await call("/api/labs/f/members", {
    cookie,
    body: { email: "ana@a.org", person: "x", role: "viewer" },
  });
  expect(added.status).toBe(403);
  expect((await members(conn, "f")).map((each) => each.name)).toEqual(["Fay"]);
});

test("a suspended lab's owner can't change its members", async () => {
  await setLabStatus(conn, "a", "suspended");
  try {
    const added = await call("/api/labs/a/members", {
      cookie: await as("ana"),
      body: { email: "zed@a.org", person: "Zed", role: "viewer" },
    });
    expect(added.status).toBe(403);
  } finally {
    await setLabStatus(conn, "a", "approved");
  }
});

test("hosted, the rate limit counts the address the proxy added, not one the client sent", async () => {
  const hosted = appFor(true);
  const attempt = (n: number) =>
    call("/api/sign-in", {
      on: hosted,
      headers: { origin: "https://admin.test", "x-forwarded-for": `10.0.0.${n}, 203.0.113.7` },
      body: { email: "x@a.org", password: "nope" },
    });
  for (let n = 0; n < 10; n += 1) expect((await attempt(n)).status).toBe(401);
  expect((await attempt(99)).status).toBe(429);
});

test("the operator's labs show uploads and jobs waiting, running and failed today", async () => {
  const { id } = await saveUpload(conn, "a", {
    name: "norms",
    by: "Ana",
    files: [{ path: "plan.yaml", text: `# ${MARK}\nline: x\ncommunity: {}\n` }],
  });
  const owner = createDb(made.ownerUrl);
  try {
    for (const [at, state] of ["waiting", "running", "failed", "failed"].entries()) {
      await owner.sql`insert into jobs (lab, upload, kind, path, run, by, state, finished_at)
        values ('a', ${id}, 'simulate', 'plan.yaml', ${`x-${at + 1}`}, 'Ana', ${state},
          ${state === "failed" ? owner.sql`now()` : null})`;
    }
    // A failure from last week isn't today's.
    await owner.sql`insert into jobs (lab, upload, kind, path, run, by, state, finished_at)
      values ('a', ${id}, 'simulate', 'plan.yaml', 'x-1', 'Ana', 'failed', now() - interval '7 days')`;
  } finally {
    await owner.close();
  }
  const listed = await call("/api/operator/labs", { cookie: await as("op") });
  const a = listed.body.find((lab: { slug: string }) => lab.slug === "a");
  expect(a.counts).toMatchObject({
    uploads: 1,
    jobsWaiting: 1,
    jobsRunning: 1,
    jobsFailedToday: 2,
  });
  expect(listed.body.find((lab: { slug: string }) => lab.slug === "b").counts).toMatchObject({
    uploads: 0,
    jobsWaiting: 0,
  });
  expect(JSON.stringify(listed.body)).not.toContain(MARK);
});

const PLAIN_KEY = "sk-ant-PLAINVALUE-7788";
/** Each test below starts with lab a keeping nothing, so none depends on another. */
beforeEach(async () => {
  await inLab(conn, "a", (tx) => tx`delete from lab_secrets where lab = 'a'`);
});
const keyed = () =>
  appFor(false, {
    COMMONS_SECRET_KEY: randomBytes(32).toString("base64"),
    COMMONS_TRUMAN_URL: "https://truman.test",
  });

test("an editor sees which secrets are set, and no last four", async () => {
  const on = keyed();
  const put = await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: PLAIN_KEY },
  });
  expect(put.status).toBe(200);
  expect(put.body.secrets).toEqual([
    expect.objectContaining({ kind: "anthropic", last4: "7788", setBy: "Ana" }),
  ]);
  const editor = await call("/api/labs/a/secrets", { on, cookie: await as("di") });
  expect(editor.status).toBe(200);
  expect(editor.body).toEqual({ canKeep: true, secrets: [{ kind: "anthropic" }] });
  expect((await call("/api/labs/a/secrets", { on, cookie: await as("cy") })).status).toBe(200);
  expect((await call("/api/labs/b/secrets", { on, cookie: await as("ana") })).status).toBe(404);
  const owner = await call("/api/labs/a/secrets", { on, cookie: await as("ana") });
  expect(owner.body.secrets[0].last4).toBe("7788");
});

test("an editor can't set one (403)", async () => {
  const on = keyed();
  await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: PLAIN_KEY },
  });
  for (const who of ["di", "cy"] as const) {
    const put = await call("/api/labs/a/secrets/openai", {
      on,
      method: "PUT",
      cookie: await as(who),
      body: { value: "sk-openai-12345678" },
    });
    expect(put.status).toBe(403);
    const del = await call("/api/labs/a/secrets/anthropic", {
      on,
      method: "DELETE",
      cookie: await as(who),
      body: {},
    });
    expect(del.status).toBe(403);
  }
  const still = await call("/api/labs/a/secrets", { on, cookie: await as("ana") });
  expect(still.body.secrets.map((each: { kind: string }) => each.kind)).toEqual(["anthropic"]);
});

test("without COMMONS_SECRET_KEY setting a secret is refused", async () => {
  const put = await call("/api/labs/a/secrets/openai", {
    method: "PUT",
    cookie: await as("ana"),
    body: { value: "sk-openai-12345678" },
  });
  expect(put.status).toBe(503);
  expect(put.body.error).toBe(
    "The server needs COMMONS_SECRET_KEY to keep keys. Ask whoever runs it.",
  );
  const read = await call("/api/labs/a/secrets", { cookie: await as("ana") });
  expect(read.body.canKeep).toBe(false);
});

test("an owner sets a grant, with the server's address by default, and clears it; a bad key is a 400", async () => {
  const on = keyed();
  const cookie = await as("ana");
  await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie,
    body: { value: PLAIN_KEY },
  });
  const grant = await call(`/api/labs/a/secrets/${encodeURIComponent("truman:norms")}`, {
    on,
    method: "PUT",
    cookie,
    body: { value: "grant-abcdef" },
  });
  expect(grant.status).toBe(200);
  expect(grant.body.secrets).toContainEqual(
    expect.objectContaining({ kind: "truman:norms", url: "https://truman.test" }),
  );
  const bad = await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie,
    body: { value: "not-an-anthropic-key" },
  });
  expect(bad.status).toBe(400);
  expect(bad.body.error).toBe("An Anthropic key starts with sk-ant-.");
  const gone = await call(`/api/labs/a/secrets/${encodeURIComponent("truman:norms")}`, {
    on,
    method: "DELETE",
    cookie,
    body: {},
  });
  expect(gone.body.secrets.map((each: { kind: string }) => each.kind)).toEqual(["anthropic"]);
});

test("no response of the API carries a secret's value", async () => {
  const on = keyed();
  const seen: string[] = [];
  const first = await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: PLAIN_KEY },
  });
  seen.push(JSON.stringify(first.body));
  for (const who of ["ana", "di", "cy"] as const) {
    const cookie = await as(who);
    for (const path of [
      "/api/labs/a/secrets",
      "/api/labs/a/members",
      "/api/labs/a/runs",
      "/api/me",
    ]) {
      seen.push(JSON.stringify((await call(path, { on, cookie })).body));
    }
  }
  const put = await call("/api/labs/a/secrets/anthropic", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: "sk-ant-NEWPLAIN-4321" },
  });
  seen.push(JSON.stringify(put.body));
  for (const text of seen) {
    expect(text).not.toContain("PLAINVALUE");
    expect(text).not.toContain("NEWPLAIN");
  }
});

test("a webhook's address is a secret: no response carries it, and owners see its last four", async () => {
  const on = keyed();
  const address = "https://hooks.test/services/WEBHOOKPLAIN-5566";
  const seen: string[] = [];
  const put = await call("/api/labs/a/secrets/webhook", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: address },
  });
  expect(put.status).toBe(200);
  seen.push(JSON.stringify(put.body));
  expect(put.body.secrets).toEqual([
    expect.objectContaining({ kind: "webhook", last4: "5566", url: null, setBy: "Ana" }),
  ]);
  for (const who of ["ana", "di", "cy"] as const) {
    const read = await call("/api/labs/a/secrets", { on, cookie: await as(who) });
    seen.push(JSON.stringify(read.body));
  }
  const bad = await call("/api/labs/a/secrets/webhook", {
    on,
    method: "PUT",
    cookie: await as("ana"),
    body: { value: "WEBHOOKPLAIN not an address" },
  });
  expect(bad.status).toBe(400);
  seen.push(JSON.stringify(bad.body));
  for (const text of seen) {
    expect(text).not.toContain("WEBHOOKPLAIN");
    expect(text).not.toContain("hooks.test");
  }
});

const budgetOf = async (lab: string) =>
  (await call("/api/operator/labs", { cookie: await as("op") })).body.find(
    (each: { slug: string }) => each.slug === lab,
  ).starterBudgetUsd;

test("approving a hosted lab gives it $5, once: approving again keeps what the operator set", async () => {
  const hosted = appFor(true);
  await call("/api/apply", {
    on: hosted,
    headers: { origin: "https://admin.test" },
    body: {
      slug: "starter",
      name: "Starter",
      institution: "U",
      study: "s",
      email: "sam@starter.org",
      person: "Sam",
      password: "a long password",
    },
  });
  expect(await budgetOf("starter")).toBeNull();
  const cookie = (
    await call("/api/sign-in", {
      on: hosted,
      headers: { origin: "https://admin.test" },
      body: { email: "op@host.org", password: passwords.op },
    })
  ).cookie as string;
  const post = (path: string, body: unknown) =>
    call(`/api/operator/labs/starter${path}`, {
      on: hosted,
      headers: { origin: "https://admin.test" },
      cookie,
      body,
    });
  expect((await post("", { status: "approved" })).status).toBe(200);
  expect(await budgetOf("starter")).toBe(5);
  expect((await post("/starter-budget", { usd: 12.5 })).status).toBe(200);
  expect((await post("", { status: "suspended" })).status).toBe(200);
  expect((await post("", { status: "approved" })).status).toBe(200);
  expect(await budgetOf("starter")).toBe(12.5);
});

test("a lab not on a hosted server gets no starter budget when approved", async () => {
  await setUpLab(conn, { slug: "own", name: "Own", email: "own@own.org", person: "Own" });
  await setLabStatus(conn, "own", "suspended");
  await setLabStatus(conn, "own", "approved");
  expect(await budgetOf("own")).toBeNull();
});

test("the operator sets a lab's starter budget, or none, and it must be zero or more", async () => {
  const op = await as("op");
  const set = (lab: string, usd: unknown) =>
    call(`/api/operator/labs/${lab}/starter-budget`, { cookie: op, body: { usd } });
  expect((await set("b", 7.25)).status).toBe(200);
  expect(await budgetOf("b")).toBe(7.25);
  expect((await set("b", 0)).status).toBe(200);
  expect(await budgetOf("b")).toBe(0);
  expect((await set("b", null)).status).toBe(200);
  expect(await budgetOf("b")).toBeNull();
  expect((await set("b", -1)).status).toBe(400);
  expect((await set("b", "5")).status).toBe(400);
  expect((await set("nobody", 5)).status).toBe(404);
});

test("a non-operator can't set a starter budget (404, as the operator's other routes)", async () => {
  const response = await call("/api/operator/labs/b/starter-budget", {
    cookie: await as("ana"),
    body: { usd: 100 },
  });
  expect(response.status).toBe(404);
  expect(await budgetOf("b")).toBeNull();
});

test("the operator's labs list has the hosting counts and no run's content; a lab sees its own use", async () => {
  const owner = createDb(made.ownerUrl);
  try {
    await owner.sql`update labs set starter_budget_usd = 5 where slug = 'a'`;
    await owner.sql`insert into host_spending (lab, run, model, cost_usd)
      values ('a', 'who-1', 'm', 0.25), ('a', 'who-1', 'm', 0.5), ('b', 'theirs', 'm', 9)`;
    const { id } = await saveUpload(conn, "a", {
      name: "hosting",
      by: "Ana",
      files: [{ path: "plan.yaml", text: `# ${MARK}\nline: x\ncommunity: {}\n` }],
    });
    for (const [at, state] of ["waiting", "running", "stopped"].entries()) {
      await owner.sql`insert into jobs (lab, upload, kind, path, run, by, state)
        values ('a', ${id}, 'launch', 'plan.yaml', ${`h-${at}`}, 'Ana', ${state})`;
    }
  } finally {
    await owner.close();
  }
  const listed = await call("/api/operator/labs", { cookie: await as("op") });
  const a = listed.body.find((lab: { slug: string }) => lab.slug === "a");
  expect(a).toMatchObject({
    starterBudgetUsd: 5,
    hostUsedUsd: 0.75,
    runsGoing: 2,
    runsStopped: 1,
  });
  expect(JSON.stringify(listed.body)).not.toContain(MARK);
  const mine = await call("/api/labs/a/hosting", { cookie: await as("cy") });
  expect(mine.body).toEqual({ starterBudgetUsd: 5, usedUsd: 0.75 });
  const other = await call("/api/labs/b/hosting", { cookie: await as("ana") });
  expect(other.status).toBe(404);
});

test("the operator sets a lab's job cap, or none, and it must be 1 to 1000", async () => {
  const op = await as("op");
  const set = (lab: string, cap: unknown) =>
    call(`/api/operator/labs/${lab}/job-cap`, { cookie: op, body: { cap } });
  const capOf = async (lab: string) =>
    (await call("/api/operator/labs", { cookie: op })).body.find(
      (each: { slug: string }) => each.slug === lab,
    ).jobCap;
  expect((await set("b", 25)).status).toBe(200);
  expect(await capOf("b")).toBe(25);
  expect((await set("b", null)).status).toBe(200);
  expect(await capOf("b")).toBeNull();
  for (const bad of [0, 1001, 2.5, "5", -1]) expect((await set("b", bad)).status).toBe(400);
  expect((await set("nobody", 5)).status).toBe(404);
  const refused = await call("/api/operator/labs/b/job-cap", {
    cookie: await as("ana"),
    body: { cap: 5 },
  });
  expect(refused.status).toBe(404);
  expect(await capOf("b")).toBeNull();
});
