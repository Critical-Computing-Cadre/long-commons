import type { Connection } from "@long-commons/db";
import { type Context, Hono, type Next } from "hono";
import { z } from "zod";
import { AccountProblem, addMember, members, removeMember, setRole } from "../accounts/index.ts";
import type { AdminEnv } from "./signin.ts";

const Role = z.enum(["owner", "editor", "viewer"]);
const Add = z.strictObject({
  email: z.string().trim().min(3).max(320),
  person: z.string().trim().min(1).max(100),
  role: Role,
});
const Change = z.strictObject({ role: Role });

/**
 * A lab's members, for its owners: who's in it, adding someone, changing a role, taking someone
 * out. A new account's password is in the answer to adding them, and nowhere else, ever.
 */
export function memberRoutes(conn: Connection): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();
  const ownersOnly = async (c: Context<AdminEnv>, next: Next) => {
    if (c.get("membership").role !== "owner") {
      return c.json({ error: "Only a lab's owners manage its members." }, 403);
    }
    // A suspended lab's members stay as they are until it's reinstated.
    if (c.req.method !== "GET" && c.get("membership").status !== "approved") {
      return c.json(
        { error: `${c.get("membership").slug} is suspended: its members can't change.` },
        403,
      );
    }
    await next();
  };
  app.use("/members", ownersOnly);
  app.use("/members/*", ownersOnly);

  /** A person's mistake is a 400 with what was wrong. */
  const handled = async (work: () => Promise<Response>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AccountProblem) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
  };

  app.get("/members", async (c) => c.json(await members(conn, c.get("membership").slug)));

  app.post("/members", async (c) => {
    const parsed = Add.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Give their email, their name, and owner, editor or viewer." }, 400);
    }
    const lab = c.get("membership").slug;
    return handled(async () => {
      const { password } = await addMember(conn, { lab, ...parsed.data });
      return c.json({ password, members: await members(conn, lab) });
    });
  });

  app.patch("/members/:account", async (c) => {
    const parsed = Change.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "A role is owner, editor or viewer." }, 400);
    const lab = c.get("membership").slug;
    return handled(async () => {
      await setRole(conn, lab, c.req.param("account"), parsed.data.role);
      return c.json(await members(conn, lab));
    });
  });

  app.delete("/members/:account", async (c) => {
    const lab = c.get("membership").slug;
    return handled(async () => {
      await removeMember(conn, lab, c.req.param("account"));
      return c.json(await members(conn, lab));
    });
  });

  return app;
}
