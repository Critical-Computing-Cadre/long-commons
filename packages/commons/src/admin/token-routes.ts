import type { Connection } from "@long-commons/db";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { AccountProblem, makeToken, revokeToken, tokensOf } from "../accounts/index.ts";
import type { AdminEnv } from "./signin.ts";

const Make = z.strictObject({
  name: z.string().max(200),
  role: z.enum(["viewer", "editor", "owner"]),
});

const ONLY = "Only a lab's owners make or revoke tokens.";

/**
 * A lab's tokens, under `/api/labs/:lab/tokens`. Anyone in the lab reads the list; owners make and
 * revoke. A token's value is in the answer that makes it and nowhere else. The guard refuses a
 * token all of these (see TOKEN_REFUSED), so only a person's cookie gets here.
 */
export function tokenRoutes(conn: Connection): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();

  /** Null when the owner may change tokens, else the answer to send. */
  const refuse = (c: Context<AdminEnv>) => {
    const membership = c.get("membership");
    if (membership.role !== "owner") return c.json({ error: ONLY }, 403);
    if (membership.status !== "approved") {
      return c.json({ error: `${membership.slug} is suspended: its tokens can't change.` }, 403);
    }
    return null;
  };

  app.get("/tokens", async (c) => c.json(await tokensOf(conn, c.get("membership").slug)));

  app.post("/tokens", async (c) => {
    const refused = refuse(c);
    if (refused) return refused;
    const parsed = Make.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Give the token a name, and a role: viewer, editor or owner." }, 400);
    }
    try {
      return c.json(
        await makeToken(conn, c.get("membership").slug, {
          name: parsed.data.name,
          role: parsed.data.role,
          by: c.get("account").name,
        }),
      );
    } catch (error) {
      if (error instanceof AccountProblem) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.post("/tokens/:id/revoke", async (c) => {
    const refused = refuse(c);
    if (refused) return refused;
    try {
      return c.json(
        await revokeToken(conn, c.get("membership").slug, c.req.param("id"), c.get("account").name),
      );
    } catch (error) {
      if (error instanceof AccountProblem) {
        return c.json({ error: error.message }, error.message.startsWith("There's no") ? 404 : 400);
      }
      throw error;
    }
  });

  return app;
}
