import type { Connection } from "@long-commons/db";
import type { Context } from "hono";
import { matchedRoutes } from "hono/route";
import { rateLimiter, type TokenHolder, tokenFor } from "../accounts/index.ts";

/** The answer to a token that's unknown, revoked, or not a token at all. */
export const NOT_VALID = "This token isn't valid.";
/** The answer to a request that carries both. */
export const COOKIE_AND_TOKEN = "Send a cookie or a token, not both.";
/** As sign-in says it. */
export const TOO_MANY = "Too many attempts. Please wait a minute and try again.";

const WHO = "A token can't change who's in a lab or its keys.";
const TOKENS = "A token can't make or revoke tokens.";
const GOING = "A token can't change a run that's going. Do it in the app.";
const REVIEW = "A token can't decide on the review queue.";

/**
 * The lab routes no token reaches, whatever its role, with the line it gets. A path is written as
 * the lab app registers it, below `/api/labs/:lab`. A leaked token can't add a member, read which
 * keys are set, make a token that outlives revoking it, or change a run that's going or its record.
 */
export const TOKEN_REFUSED: { method: string; path: string; why: string }[] = [
  { method: "GET", path: "/members", why: WHO },
  { method: "POST", path: "/members", why: WHO },
  { method: "PATCH", path: "/members/:account", why: WHO },
  { method: "DELETE", path: "/members/:account", why: WHO },
  { method: "GET", path: "/secrets", why: WHO },
  { method: "PUT", path: "/secrets/:kind", why: WHO },
  { method: "DELETE", path: "/secrets/:kind", why: WHO },
  { method: "GET", path: "/tokens", why: TOKENS },
  { method: "POST", path: "/tokens", why: TOKENS },
  { method: "POST", path: "/tokens/:id/revoke", why: TOKENS },
  { method: "POST", path: "/jobs/:id/stop", why: GOING },
  { method: "POST", path: "/jobs/:id/end", why: GOING },
  { method: "POST", path: "/jobs/:id/answer", why: GOING },
  { method: "POST", path: "/runs/:run/controls", why: GOING },
  { method: "POST", path: "/runs/:run/review", why: REVIEW },
];

/** Why a token can't reach this route, or null if it can. A HEAD is answered by the GET route. */
export function tokenRefusal(method: string, routePath: string): string | null {
  const asked = method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase();
  return (
    TOKEN_REFUSED.find((each) => each.method === asked && each.path === routePath)?.why ?? null
  );
}

/**
 * Why a token can't reach what this request would run, or null. It reads the routes Hono matched
 * for the request, before any of them runs, so what's checked is the route that would answer, not
 * the path as the client spelled it. `base` is the lab routes' mount path, as the matched routes
 * spell it (`/api/labs/:lab`, under any prefix the app is mounted at).
 */
export function refusedRoute(c: Context, base: string): string | null {
  for (const route of matchedRoutes(c)) {
    if (route.path !== base && !route.path.startsWith(`${base}/`)) continue;
    const path = route.path.slice(base.length) || "/";
    // A middleware (ALL) is checked as the request's own method; a route as the one it was made for.
    const why =
      tokenRefusal(route.method === "ALL" ? c.req.method : route.method, path) ??
      tokenRefusal(c.req.method, path);
    if (why) return why;
  }
  return null;
}

/** The value after `Bearer ` in `Authorization`, or null if there isn't one. */
export function bearerOf(c: Context): string | null {
  const header = c.req.header("authorization");
  const found = header?.match(/^Bearer(?:\s+(.*))?$/is);
  return found ? (found[1] ?? "").trim() : null;
}

/**
 * Finds a request's token, or answers it: a 401 for one that isn't valid, a 429 once an address
 * has sent ten of those in a minute. Every try is counted before the lookup and a good one is
 * forgiven after, so tries sent at once can't all slip past the count, and past the limit a good
 * token gets the same 429 as a bad one.
 */
export function tokenSignIn(conn: Connection, addressOf: (c: Context) => string) {
  const tries = rateLimiter({ max: 10, windowMs: 60_000 });
  return async (c: Context, value: string): Promise<TokenHolder | Response> => {
    const address = addressOf(c);
    if (!tries(address)) return c.json({ error: TOO_MANY }, 429);
    const holder = await tokenFor(conn, value);
    if (!holder) return c.json({ error: NOT_VALID }, 401);
    tries.forgive(address);
    return holder;
  };
}

export type TokenSignIn = ReturnType<typeof tokenSignIn>;
