import { readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { loadPlan, PlanProblems } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { warnings } from "../plan/warnings.ts";
import { readRun } from "../store.ts";
import { decide, reviewQueue } from "./review.ts";
import { lineView, mandateHistory, runSummary } from "./views.ts";

/** A path under the root, with links followed, or null if it leaves the root or isn't there. */
async function inside(root: string, path: string): Promise<string | null> {
  try {
    const base = await realpath(root);
    const found = await realpath(join(base, path));
    return found === base || found.startsWith(base + sep) ? found : null;
  } catch {
    return null;
  }
}

/**
 * A decision, with its item in the body: an item's id holds slashes (an event, then a model whose
 * name may have its own), which a path can't carry through every server.
 */
const Decision = z.strictObject({
  item: z.string().min(1).max(500),
  decision: z.enum(["upheld", "overturned"]),
  note: z.string().max(2000).default(""),
  by: z.string().trim().min(1).max(100),
});

/**
 * The admin app's API, over the run folders and plans under one root. It reads, and writes only a
 * person's decisions on the review queue. Nothing outside the root is ever read.
 */
export function createAdminApp(opts: { root: string; now?: () => Date }): Hono {
  const { root } = opts;
  const now = opts.now ?? (() => new Date());
  const app = new Hono();

  /** A run folder by its name under the root, or null. */
  const runDir = async (name: string) => {
    if (name.includes("/") || name.includes("\\")) return null;
    const dir = await inside(root, name);
    if (!dir) return null;
    const plan = await stat(join(dir, "plan.json")).catch(() => null);
    return plan?.isFile() ? dir : null;
  };
  const withRun = async (name: string) => {
    const dir = await runDir(name);
    return dir ? { dir, store: await readRun(dir) } : null;
  };

  app.get("/api/runs", async (c) => {
    const names = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const runs = [];
    for (const name of names) {
      const found = await withRun(name);
      if (found) runs.push(runSummary(name, found.store));
    }
    return c.json(runs);
  });

  app.get("/api/runs/:run/line", async (c) => {
    const found = await withRun(c.req.param("run"));
    return found ? c.json(lineView(found.store)) : c.notFound();
  });

  app.get("/api/runs/:run/worlds/:world/mandates/:resident", async (c) => {
    const found = await withRun(c.req.param("run"));
    if (!found) return c.notFound();
    return c.json(mandateHistory(found.store, c.req.param("world"), c.req.param("resident")));
  });

  app.get("/api/runs/:run/review", async (c) => {
    const found = await withRun(c.req.param("run"));
    return found ? c.json(reviewQueue(found.store)) : c.notFound();
  });

  app.post("/api/runs/:run/review", async (c) => {
    const found = await withRun(c.req.param("run"));
    if (!found) return c.notFound();
    const parsed = Decision.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "A decision is upheld or overturned, by someone." }, 400);
    try {
      await decide(found.store, found.dir, parsed.data, now());
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404);
    }
    return c.json(reviewQueue(found.store));
  });

  app.get("/api/plans", async (c) => {
    const asked = c.req.query("path") ?? "";
    const base = await realpath(root);
    // A plan that isn't there yet is still under the root, as long as its folder is.
    const folder = await inside(root, join(asked, ".."));
    if (!folder || asked.startsWith("/") || asked.split(/[\\/]/).includes(".."))
      return c.notFound();
    const path = join(base, asked);
    try {
      const frozen = await loadPlan(path);
      return c.json({
        version: frozen.version,
        rows: table(frozen),
        problems: [],
        warnings: warnings(frozen),
      });
    } catch (error) {
      if (error instanceof PlanProblems) {
        return c.json({ version: null, rows: [], problems: error.problems, warnings: [] });
      }
      throw error;
    }
  });

  return app;
}
