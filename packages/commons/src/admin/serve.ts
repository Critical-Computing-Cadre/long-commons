import { readFile, stat } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, sep } from "node:path";
import { serve } from "@hono/node-server";
import type { Connection } from "@long-commons/db";
import { Hono } from "hono";
import type { RunShelf } from "../place/shelf.ts";
import { createAdminApp } from "./server.ts";

/** Where `pnpm --filter @long-commons/admin build` puts the app. */
export const ADMIN_DIST = join(import.meta.dirname, "../../../admin/dist");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Long Commons</title>
<p>The admin app isn't built yet. From the repository's root, run
<code>pnpm --filter @long-commons/admin build</code>, then reload. The API answers under /api meanwhile.</p>`;

/**
 * Serves the admin API and the built app on this computer only (127.0.0.1). Any path that isn't
 * the API or a file of the app gets the app's page, which routes it.
 */
export async function startAdmin(opts: {
  /** Where the runs are: the run folders under `root`, unless said. */
  shelf?: RunShelf;
  /** The folder plans are read from. */
  root: string;
  port: number;
  /** Where to listen: 127.0.0.1 unless said, such as 0.0.0.0 inside a container. */
  host?: string;
  /**
   * Other addresses the app answers to, such as the port a container is published on. It always
   * answers to 127.0.0.1 and localhost on its own port.
   */
  allowHosts?: string[];
  /** Runs in the database, behind sign-in (ADR 29). */
  database?: {
    conn: Connection;
    hosted: boolean;
    proxies?: number;
    env?: Record<string, string | undefined>;
  };
  dist?: string;
}): Promise<{ url: string; built: boolean; close: () => Promise<void> }> {
  const dist = opts.dist ?? ADMIN_DIST;
  // Checked on every page, so building the app while this runs takes effect on the next load.
  const isBuilt = () =>
    stat(join(dist, "index.html"))
      .then((found) => found.isFile())
      .catch(() => false);
  let port = opts.port;
  const app = new Hono();
  app.route(
    "/",
    createAdminApp({
      ...(opts.shelf ? { shelf: opts.shelf } : {}),
      ...(opts.database ? { database: opts.database } : {}),
      root: opts.root,
      hosts: () => [`127.0.0.1:${port}`, `localhost:${port}`, ...(opts.allowHosts ?? [])],
    }),
  );
  app.get("*", async (c) => {
    if (c.req.path.startsWith("/api/")) return c.notFound();
    let asked: string;
    try {
      asked = decodeURIComponent(c.req.path);
    } catch {
      return c.text("That isn't a path.", 400);
    }
    if (!(await isBuilt())) return c.html(NOT_BUILT);
    // A file of the app, and only under its folder.
    const file = normalize(join(dist, asked));
    if (file.startsWith(dist + sep) && extname(file) !== "") {
      const body = await readFile(file).catch(() => null);
      if (body) {
        return c.body(body, 200, {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        });
      }
      return c.notFound();
    }
    return c.html(await readFile(join(dist, "index.html"), "utf8"));
  });
  const server = await new Promise<ReturnType<typeof serve>>((done, fail) => {
    const started = serve(
      { fetch: app.fetch, port: opts.port, hostname: opts.host ?? "127.0.0.1" },
      () => done(started),
    );
    started.once("error", (error: NodeJS.ErrnoException) =>
      fail(
        new Error(
          error.code === "EADDRINUSE"
            ? `Port ${opts.port} is in use. Give --port another number.`
            : `The admin app couldn't start: ${error.message}`,
        ),
      ),
    );
  });
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/`,
    built: await isBuilt(),
    close: () =>
      new Promise<void>((done, fail) => {
        server.close((error) => (error ? fail(error) : done()));
      }),
  };
}
