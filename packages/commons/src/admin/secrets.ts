import type { Connection } from "@long-commons/db";
import { type Context, Hono, type Next } from "hono";
import { z } from "zod";
import {
  clearSecret,
  isSecretKind,
  type Sealer,
  SecretProblem,
  setSecret,
  shownSecrets,
} from "../secrets/index.ts";
import type { AdminEnv } from "./signin.ts";
import type { LabSecret, LabSecrets } from "./types.ts";

export const NO_SECRET_KEY =
  "The server needs COMMONS_SECRET_KEY to keep keys. Ask whoever runs it.";

const Put = z.strictObject({
  value: z.string().max(5000),
  url: z.string().max(2000).nullish(),
});

/**
 * A lab's keys, Truman 3 grants and alert webhook, under `/api/labs/:lab/secrets`. Anyone in the
 * lab sees which are set; owners also see the last four characters, who set it and when. A value
 * is never in any answer.
 */
export function secretRoutes(
  conn: Connection,
  keeper: Sealer | null,
  trumanUrl: string | null,
): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();
  const ownersOnly = async (c: Context<AdminEnv>, next: Next) => {
    if (c.req.method !== "GET") {
      if (c.get("membership").role !== "owner") {
        return c.json({ error: "Only a lab's owners change its keys." }, 403);
      }
      if (c.get("membership").status !== "approved") {
        return c.json(
          { error: `${c.get("membership").slug} is suspended: its keys can't change.` },
          403,
        );
      }
    }
    await next();
  };
  app.use("/secrets", ownersOnly);
  app.use("/secrets/*", ownersOnly);

  const answer = async (c: Context<AdminEnv>): Promise<LabSecrets> => {
    const owner = c.get("membership").role === "owner";
    const kept = await shownSecrets(conn, c.get("membership").slug);
    const secrets: LabSecret[] = kept.map((each) =>
      owner
        ? {
            kind: each.kind,
            last4: each.last4,
            url: each.url,
            setBy: each.setBy,
            setAt: each.setAt,
          }
        : { kind: each.kind },
    );
    return { canKeep: keeper !== null, secrets };
  };

  app.get("/secrets", async (c) => c.json(await answer(c)));

  app.put("/secrets/:kind", async (c) => {
    const kind = c.req.param("kind");
    if (!isSecretKind(kind)) {
      return c.json({ error: "A secret is anthropic, openai, webhook, or truman:<study>." }, 400);
    }
    if (!keeper) return c.json({ error: NO_SECRET_KEY }, 503);
    const parsed = Put.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "Give the value, and an address if it has one." }, 400);
    try {
      await setSecret(
        conn,
        c.get("membership").slug,
        kind,
        { value: parsed.data.value, url: parsed.data.url ?? null, by: c.get("account").name },
        keeper,
        { trumanUrl },
      );
    } catch (error) {
      if (error instanceof SecretProblem) return c.json({ error: error.message }, 400);
      throw error;
    }
    return c.json(await answer(c));
  });

  app.delete("/secrets/:kind", async (c) => {
    await clearSecret(conn, c.get("membership").slug, c.req.param("kind"));
    return c.json(await answer(c));
  });

  return app;
}
