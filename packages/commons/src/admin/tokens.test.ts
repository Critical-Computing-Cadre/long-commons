import type { Connection } from "@long-commons/db";
import { Hono } from "hono";
import { expect, test } from "vitest";
import { createAdminApp } from "./server.ts";
import { bearerOf, TOKEN_REFUSED, tokenRefusal } from "./tokens.ts";

/**
 * The lab routes a token reaches. A route that's in neither this list nor `TOKEN_REFUSED` fails the
 * test below, so each new route is placed on one side by someone who thought about it.
 */
const TOKEN_ALLOWED = [
  "GET /runs",
  "GET /runs/:run/line",
  "GET /runs/:run/worlds/:world/mandates/:resident",
  "GET /runs/:run/review",
  "GET /runs/:run/measures",
  "GET /runs/:run/export",
  "GET /runs/:run/live",
  "GET /plans",
  "GET /uploads",
  "GET /uploads/:id",
  "GET /uploads/:id/launch",
  "POST /uploads",
  "GET /jobs",
  "POST /jobs",
  "GET /jobs/:id",
  "GET /jobs/:id/files",
  "GET /hosting",
];

const LAB = "/api/labs/:lab";

test("every lab route is placed for tokens", () => {
  // Building the app touches no database, so a stub connection does.
  const app = createAdminApp({
    root: "/nowhere",
    database: { conn: {} as Connection, hosted: false, env: {} },
  });
  const inLab = app.routes.filter(
    (route) => route.path === LAB || route.path.startsWith(`${LAB}/`),
  );
  // A route for every method (ALL) is a middleware here. Any other would be a route a token
  // might reach unplaced, so the known ones are named.
  expect(
    inLab.filter((route) => route.method === "ALL").map((route) => route.path.slice(LAB.length)),
  ).toEqual(["/*", "/members", "/members/*", "/secrets", "/secrets/*"]);
  const routes = new Set(
    inLab
      .filter((route) => route.method !== "ALL")
      .map((route) => `${route.method} ${route.path.slice(LAB.length) || "/"}`),
  );
  expect(routes.size).toBeGreaterThan(20);
  const refused = new Set(TOKEN_REFUSED.map((each) => `${each.method} ${each.path}`));
  const unplaced = [...routes].filter(
    (route) => !refused.has(route) && !TOKEN_ALLOWED.includes(route),
  );
  expect(unplaced).toEqual([]);
  // And none is on both sides.
  expect(TOKEN_ALLOWED.filter((route) => refused.has(route))).toEqual([]);
});

test("the refused routes are members, secrets, tokens, a run's going and its review decisions", () => {
  const who = "A token can't change who's in a lab or its keys.";
  const going = "A token can't change a run that's going. Do it in the app.";
  expect(tokenRefusal("GET", "/members")).toBe(who);
  expect(tokenRefusal("DELETE", "/members/:account")).toBe(who);
  expect(tokenRefusal("GET", "/secrets")).toBe(who);
  expect(tokenRefusal("PUT", "/secrets/:kind")).toBe(who);
  expect(tokenRefusal("POST", "/tokens")).toBe("A token can't make or revoke tokens.");
  expect(tokenRefusal("GET", "/tokens")).toBe("A token can't make or revoke tokens.");
  expect(tokenRefusal("POST", "/jobs/:id/stop")).toBe(going);
  expect(tokenRefusal("POST", "/runs/:run/controls")).toBe(going);
  expect(tokenRefusal("POST", "/runs/:run/review")).toBe(
    "A token can't decide on the review queue.",
  );
  // Reading the review queue is allowed; deciding on it isn't.
  expect(tokenRefusal("GET", "/runs/:run/review")).toBeNull();
  expect(tokenRefusal("POST", "/uploads")).toBeNull();
  // HEAD is answered by a GET route, so it's refused as the GET is.
  expect(tokenRefusal("HEAD", "/members")).toBe(who);
  expect(tokenRefusal("head", "/secrets")).toBe(who);
});

test("bearerOf reads the value after Bearer, and nothing from any other header", async () => {
  const app = new Hono();
  app.get("/", (c) => c.json({ value: bearerOf(c) }));
  const of = async (headers: Record<string, string>) =>
    ((await (await app.request("/", { headers })).json()) as { value: string | null }).value;
  expect(await of({ authorization: "Bearer lct_abc" })).toBe("lct_abc");
  expect(await of({ authorization: "bearer  lct_abc " })).toBe("lct_abc");
  // A Bearer with no value is still a try at a token, and finds nothing.
  expect(await of({ authorization: "Bearer " })).toBe("");
  expect(await of({ authorization: "Basic dXNlcjpwYXNz" })).toBeNull();
  expect(await of({})).toBeNull();
});
