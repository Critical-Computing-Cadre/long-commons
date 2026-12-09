import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { Hono } from "hono";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  addMember,
  makeToken,
  revokeToken,
  setLabStatus,
  setOperator,
  setUpLab,
  type TokenRole,
} from "../accounts/index.ts";
import { smallNorms } from "../jobs/testing.ts";
import { closePlaces } from "../place/open.ts";
import type { UploadFile } from "../uploads/index.ts";
import { createAdminApp } from "./server.ts";
import { TOKEN_REFUSED } from "./tokens.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let norms: UploadFile[];
const passwords: Record<string, string> = {};

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  norms = (await smallNorms()).files;
  // Lab a: Ana owns it, Di edits. Lab b: Bo owns it. Labs p and s are for pending and suspended.
  passwords.ana =
    (await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" }))
      .password ?? "";
  passwords.bo =
    (await setUpLab(conn, { slug: "b", name: "Lab B", email: "bo@b.org", person: "Bo" }))
      .password ?? "";
  passwords.di =
    (await addMember(conn, { lab: "a", email: "di@a.org", person: "Di", role: "editor" }))
      .password ?? "";
  passwords.op =
    (await addMember(conn, { lab: "b", email: "op@host.org", person: "Op", role: "viewer" }))
      .password ?? "";
  await setOperator(conn, "op@host.org", true);
  await setUpLab(conn, { slug: "p", name: "Lab P", email: "pa@p.org", person: "Pa" });
  await setUpLab(conn, { slug: "s", name: "Lab S", email: "sa@s.org", person: "Sa" });
}, 120_000);
afterAll(async () => {
  await closePlaces();
  await conn.close();
  await made.destroy();
});

// biome-ignore lint/suspicious/noExplicitAny: the tests read the API's JSON loosely.
type Json = any;

const NOT_VALID = "This token isn't valid.";

const appFor = (hosted = false) => createAdminApp({ root: "/nowhere", database: { conn, hosted } });
let shared: ReturnType<typeof appFor> | null = null;
const app = () => {
  shared ??= appFor();
  return shared;
};

/** A request as a program sends it: a token, no cookie, no Origin. */
async function call(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    token?: string;
    cookie?: string;
    on?: ReturnType<typeof appFor>;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: Json }> {
  const response = await (opts.on ?? app()).request(path, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers: {
      host: "admin.test",
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
      ...(opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` }),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...opts.headers,
    },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text,
  };
}

const sessions: Record<string, string> = {};
async function as(who: "ana" | "op"): Promise<string> {
  if (!sessions[who]) {
    const email = { ana: "ana@a.org", op: "op@host.org" }[who];
    const response = await app().request("/api/sign-in", {
      method: "POST",
      headers: { host: "admin.test", "content-type": "application/json" },
      body: JSON.stringify({ email, password: passwords[who] }),
    });
    sessions[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  return sessions[who] as string;
}

/** A session for someone who isn't ana or op. */
async function signedIn(who: string, email: string): Promise<string> {
  if (!sessions[who]) {
    const response = await app().request("/api/sign-in", {
      method: "POST",
      headers: { host: "admin.test", "content-type": "application/json" },
      body: JSON.stringify({ email, password: passwords[who] }),
    });
    sessions[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  return sessions[who] as string;
}

let count = 0;
/** A new token's value, made by the lab's owner. */
async function tokenOf(lab: string, role: TokenRole, name = `t${++count}`): Promise<string> {
  const by = { a: "Ana", b: "Bo", p: "Pa", s: "Sa" }[lab] ?? "Ana";
  return (await makeToken(conn, lab, { name, role, by })).value;
}

test("an editor's token uploads and asks for a sweep, recorded as the token and its maker", async () => {
  const token = await tokenOf("a", "editor", "Drew's model");
  const sent = await call("/api/labs/a/uploads", { token, body: { name: "norms", files: norms } });
  expect(sent.status).toBe(200);
  expect(sent.body.by).toBe("Drew's model (token, made by Ana)");
  const asked = await call("/api/labs/a/jobs", {
    token,
    body: { upload: sent.body.id, kind: "sweep", path: "sweep.yaml" },
  });
  expect(asked.status).toBe(200);
  expect(asked.body).toMatchObject({ kind: "sweep", by: "Drew's model (token, made by Ana)" });
  const read = await call(`/api/labs/a/jobs/${asked.body.id}`, { token });
  expect([read.status, read.body.state]).toEqual([200, "waiting"]);
});

test("a viewer's token reads and can't upload", async () => {
  const token = await tokenOf("a", "viewer");
  expect((await call("/api/labs/a/uploads", { token })).status).toBe(200);
  expect((await call("/api/labs/a/jobs", { token })).status).toBe(200);
  const sent = await call("/api/labs/a/uploads", { token, body: { name: "x", files: norms } });
  expect([sent.status, sent.body.error]).toEqual([
    403,
    "A viewer can read this lab's runs, not change them.",
  ]);
});

test("only an owner's token reaches the sign-off and launch", async () => {
  const editor = await tokenOf("a", "editor");
  const owner = await tokenOf("a", "owner");
  const { id } = (
    await call("/api/labs/a/uploads", { token: owner, body: { name: "n", files: norms } })
  ).body;
  const signoff = `/api/labs/a/uploads/${id}/launch?path=pilot.yaml`;
  const launch = { upload: id, kind: "launch", path: "pilot.yaml", run: "pilot-1" };
  const only = "Only a lab's owners launch a plan.";
  const byEditor = await call(signoff, { token: editor });
  expect([byEditor.status, byEditor.body.error]).toEqual([403, only]);
  const askedByEditor = await call("/api/labs/a/jobs", { token: editor, body: launch });
  expect([askedByEditor.status, askedByEditor.body.error]).toEqual([403, only]);
  // The owner's token gets the sign-off. This lab has no grant, so the launch is refused for that,
  // not for who asked.
  const byOwner = await call(signoff, { token: owner });
  expect(byOwner.status).toBe(200);
  expect(byOwner.body.refusals.length).toBeGreaterThan(0);
  const askedByOwner = await call("/api/labs/a/jobs", { token: owner, body: launch });
  expect(askedByOwner.status).toBe(400);
  expect(askedByOwner.body.error).not.toBe(only);
});

test("a token of another lab is a 404", async () => {
  const token = await tokenOf("b", "owner");
  expect(await call("/api/labs/a/uploads", { token })).toEqual({
    status: 404,
    body: { error: "Not found." },
  });
  expect((await call("/api/labs/nowhere/uploads", { token })).status).toBe(404);
  expect((await call("/api/labs/b/uploads", { token })).status).toBe(200);
});

test('a revoked or made-up token is a 401 "This token isn\'t valid."', async () => {
  const made = await makeToken(conn, "a", { name: "soon gone", role: "owner", by: "Ana" });
  expect((await call("/api/labs/a/uploads", { token: made.value })).status).toBe(200);
  await revokeToken(conn, "a", made.token.id, "Ana");
  const gone = { status: 401, body: { error: NOT_VALID } };
  expect(await call("/api/labs/a/uploads", { token: made.value })).toEqual(gone);
  expect(await call("/api/labs/a/uploads", { token: "lct_madeup" })).toEqual(gone);
  expect(await call("/api/labs/a/uploads", { token: "not-even-a-token" })).toEqual(gone);
  expect(await call("/api/labs/a/uploads", { token: "" })).toEqual(gone);
});

test('a token sent with a cookie is a 400 "Send a cookie or a token, not both."', async () => {
  const token = await tokenOf("a", "owner");
  const both = await call("/api/labs/a/uploads", { token, cookie: await as("ana") });
  expect(both).toEqual({ status: 400, body: { error: "Send a cookie or a token, not both." } });
  // Even a token that isn't valid, or a cookie that isn't: the two together are refused.
  expect(
    (await call("/api/labs/a/uploads", { token: "lct_madeup", cookie: "commons_session=x" }))
      .status,
  ).toBe(400);
  expect((await call("/api/token", { token, cookie: await as("ana") })).status).toBe(400);
  // A cookie alone works as it did.
  expect((await call("/api/labs/a/uploads", { cookie: await as("ana") })).status).toBe(200);
});

test("a token is refused every route on the list, with its line", async () => {
  const token = await tokenOf("a", "owner");
  const there = new Set(app().routes.map((route) => `${route.method} ${route.path}`));
  const placed = TOKEN_REFUSED.filter((each) =>
    there.has(`${each.method} /api/labs/:lab${each.path}`),
  );
  // Members, secrets, stop, end, answer, controls and review are there now; the token routes
  // come in a later change, and are checked here once they are.
  expect(placed.length).toBeGreaterThanOrEqual(10);
  const values: Record<string, string> = {
    ":account": "00000000-0000-0000-0000-000000000000",
    ":kind": "anthropic",
    ":id": "00000000-0000-0000-0000-000000000000",
    ":run": "who-1",
  };
  for (const each of placed) {
    const path = `/api/labs/a${each.path.replace(/:[a-z]+/g, (param) => values[param] ?? "x")}`;
    const answer = await call(path, {
      token,
      method: each.method,
      ...(each.method === "GET" ? {} : { body: {} }),
    });
    expect([each.method, path, answer.status, answer.body.error]).toEqual([
      each.method,
      path,
      403,
      each.why,
    ]);
  }
  // A HEAD is answered by the GET route, so it's refused too.
  expect((await call("/api/labs/a/members", { token, method: "HEAD" })).status).toBe(403);
  // A trailing slash or another case reaches no route at all.
  for (const path of ["/api/labs/a/members/", "/api/labs/a/Members", "/api/labs/a/secrets/"]) {
    expect([path, (await call(path, { token })).status]).toEqual([path, 404]);
  }
  // A person who owns the lab still reaches them.
  expect((await call("/api/labs/a/members", { cookie: await as("ana") })).status).toBe(200);
});

test("a pending lab's token is refused, and a suspended lab's reads and changes nothing", async () => {
  const pending = await tokenOf("p", "owner");
  await setLabStatus(conn, "p", "pending");
  expect(await call("/api/labs/p/uploads", { token: pending })).toEqual({
    status: 403,
    body: { error: "p is waiting for approval." },
  });
  // GET /api/token refuses it the same way.
  expect(await call("/api/token", { token: pending })).toEqual({
    status: 403,
    body: { error: "p is waiting for approval." },
  });
  const suspended = await tokenOf("s", "owner");
  await setLabStatus(conn, "s", "suspended");
  expect((await call("/api/labs/s/uploads", { token: suspended })).status).toBe(200);
  const cant = "s is suspended: its runs can be read, not changed.";
  const sent = await call("/api/labs/s/uploads", {
    token: suspended,
    body: { name: "x", files: norms },
  });
  expect([sent.status, sent.body.error]).toEqual([403, cant]);
});

test("a token never reaches /api/me or the operator's routes", async () => {
  const token = await tokenOf("b", "owner");
  const me = await call("/api/me", { token });
  expect([me.status, me.body.mode]).toEqual([200, "signed-out"]);
  expect((await call("/api/operator/labs", { token })).status).toBe(401);
  // The operator's own cookie still reaches them.
  expect((await call("/api/operator/labs", { cookie: await as("op") })).status).toBe(200);
});

test("ten failed tokens from one address in a minute, then the eleventh is a 429", async () => {
  // Hosted, the address is the last one in X-Forwarded-For. A fresh app has a fresh count.
  const on = appFor(true);
  const token = await tokenOf("a", "viewer");
  const from = (address: string) => ({ "x-forwarded-for": address });
  // A valid token polling is never counted.
  for (let n = 0; n < 20; n += 1) {
    expect((await call("/api/labs/a/jobs", { on, token, headers: from("9.9.9.9") })).status).toBe(
      200,
    );
  }
  for (let n = 0; n < 10; n += 1) {
    const tried = await call("/api/labs/a/jobs", {
      on,
      token: `lct_guess${n}`,
      headers: from("6.6.6.6"),
    });
    expect([tried.status, tried.body.error]).toEqual([401, NOT_VALID]);
  }
  const tooMany = "Too many attempts. Please wait a minute and try again.";
  const eleventh = await call("/api/labs/a/jobs", {
    on,
    token: "lct_guess10",
    headers: from("6.6.6.6"),
  });
  expect([eleventh.status, eleventh.body.error]).toEqual([429, tooMany]);
  // Past the limit, a good token from that address gets the same answer, so a guess that would
  // have been right can't be told from one that's wrong.
  expect((await call("/api/labs/a/jobs", { on, token, headers: from("6.6.6.6") })).status).toBe(
    429,
  );
  expect((await call("/api/token", { on, token, headers: from("6.6.6.6") })).status).toBe(429);
  // Another address isn't held up.
  expect((await call("/api/labs/a/jobs", { on, token, headers: from("9.9.9.9") })).status).toBe(
    200,
  );
});

test("GET /api/token answers a token with its lab, name and role", async () => {
  const token = await tokenOf("a", "editor", "CI");
  expect(await call("/api/token", { token })).toEqual({
    status: 200,
    body: { lab: { slug: "a", name: "Lab A" }, name: "CI", role: "editor" },
  });
  expect(await call("/api/token", { token: "lct_madeup" })).toEqual({
    status: 401,
    body: { error: NOT_VALID },
  });
  expect((await call("/api/token", { cookie: await as("ana") })).status).toBe(404);
  expect((await call("/api/token")).status).toBe(404);
});

test("mounted under a prefix, a token is still refused the routes on the list", async () => {
  const outer = new Hono();
  outer.route("/admin", appFor());
  const token = await tokenOf("a", "owner");
  const at = async (path: string) => {
    const response = await outer.request(path, {
      headers: { host: "admin.test", authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.json() };
  };
  expect(await at("/admin/api/labs/a/members")).toEqual({
    status: 403,
    body: { error: "A token can't change who's in a lab or its keys." },
  });
  expect(await at("/admin/api/labs/a/secrets")).toEqual({
    status: 403,
    body: { error: "A token can't change who's in a lab or its keys." },
  });
  // And it reaches what it may, so the refusal above is for the route.
  expect((await at("/admin/api/labs/a/uploads")).status).toBe(200);
});

test("an owner makes and revokes a token, and an editor can't", async () => {
  const ana = await as("ana");
  const di = await signedIn("di", "di@a.org");
  const made = await call("/api/labs/a/tokens", {
    cookie: ana,
    body: { name: "Drew's other model", role: "editor" },
  });
  expect(made.status).toBe(200);
  expect(made.body.value).toMatch(/^lct_/);
  expect(made.body.token).toMatchObject({
    name: "Drew's other model",
    role: "editor",
    madeBy: "Ana",
    revokedAt: null,
  });
  // The new token works.
  expect((await call("/api/labs/a/uploads", { token: made.body.value })).status).toBe(200);
  // An editor can read the list, and can't make or revoke.
  const read = await call("/api/labs/a/tokens", { cookie: di });
  expect(read.status).toBe(200);
  expect(read.body.map((each: Json) => each.id)).toContain(made.body.token.id);
  const only = "Only a lab's owners make or revoke tokens.";
  const byEditor = await call("/api/labs/a/tokens", {
    cookie: di,
    body: { name: "Other", role: "viewer" },
  });
  expect([byEditor.status, byEditor.body.error]).toEqual([403, only]);
  const revokeByEditor = await call(`/api/labs/a/tokens/${made.body.token.id}/revoke`, {
    cookie: di,
    body: {},
  });
  expect([revokeByEditor.status, revokeByEditor.body.error]).toEqual([403, only]);
  // The owner revokes it, and it stops working.
  const revoked = await call(`/api/labs/a/tokens/${made.body.token.id}/revoke`, {
    cookie: ana,
    body: {},
  });
  expect(revoked.status).toBe(200);
  expect(revoked.body).toMatchObject({ id: made.body.token.id, revokedBy: "Ana" });
  expect(revoked.body.revokedAt).not.toBeNull();
  expect((await call("/api/labs/a/uploads", { token: made.body.value })).status).toBe(401);
  // What a person gets wrong is a 400 or a 404, with the line.
  const same = await call("/api/labs/a/tokens", {
    cookie: ana,
    body: { name: " ", role: "viewer" },
  });
  expect(same.status).toBe(400);
  const badRole = await call("/api/labs/a/tokens", {
    cookie: ana,
    body: { name: "x", role: "admin" },
  });
  expect(badRole.status).toBe(400);
  const none = await call("/api/labs/a/tokens/00000000-0000-0000-0000-000000000000/revoke", {
    cookie: ana,
    body: {},
  });
  expect([none.status, none.body.error]).toEqual([404, "There's no such token."]);
  // A token is refused these routes, even to read.
  const owner = await tokenOf("a", "owner");
  const refused = "A token can't make or revoke tokens.";
  expect(await call("/api/labs/a/tokens", { token: owner })).toEqual({
    status: 403,
    body: { error: refused },
  });
  // Another lab's owner doesn't reach this lab's tokens.
  expect(
    (await call("/api/labs/a/tokens", { cookie: await signedIn("bo", "bo@b.org") })).status,
  ).toBe(404);
});

test("the list never holds a value", async () => {
  const ana = await as("ana");
  await call("/api/labs/a/tokens", { cookie: ana, body: { name: "listed", role: "viewer" } });
  const read = await call("/api/labs/a/tokens", { cookie: ana });
  expect(read.status).toBe(200);
  expect(read.body.length).toBeGreaterThan(0);
  for (const each of read.body) {
    expect(each).not.toHaveProperty("value");
    expect(each).not.toHaveProperty("hash");
  }
});
