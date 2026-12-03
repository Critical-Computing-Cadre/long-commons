import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { loadPlan, PlanProblems } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { warnings } from "../plan/warnings.ts";
import { readRun } from "../store.ts";
import { controlProblem } from "../worlds/checks.ts";
import { changeControls } from "../worlds/controls.ts";
import { readState } from "../worlds/state.ts";
import { liveView } from "./live.ts";
import { decide, reviewQueue } from "./review.ts";
import type { RunSummary } from "./types.ts";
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

/** A change to a run's switches, as the page sends it. */
const Control = z.strictObject({
  what: z.enum(["pause", "unpause", "budget"]),
  level: z.enum(["line", "world", "resident"]),
  target: z.string().max(200),
  dollars: z.number().optional(),
  why: z.string().max(500).default(""),
  by: z.string().trim().min(1).max(100),
});

/**
 * The admin app's API, over the run folders and plans under one root. It reads, and writes only a
 * person's decisions on the review queue. Nothing outside the root is ever read.
 */
export function createAdminApp(opts: {
  root: string;
  now?: () => Date;
  /**
   * The hosts this server answers to, such as 127.0.0.1:5190. Any other is refused, so a page
   * elsewhere can't reach it by giving its own name this address (DNS rebinding).
   */
  hosts?: () => string[];
}): Hono {
  const { root } = opts;
  const now = opts.now ?? (() => new Date());
  const app = new Hono();

  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? "";
    if (opts.hosts && !opts.hosts().includes(host)) {
      return c.text("This server only answers on its own address.", 403);
    }
    // A write only from this app: as JSON, which a page elsewhere can't send without asking
    // first, and from no other site.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      if (!(c.req.header("content-type") ?? "").startsWith("application/json")) {
        return c.json({ error: "Send a decision as JSON." }, 415);
      }
      const origin = c.req.header("origin");
      if (origin !== undefined && origin !== `http://${host}`) {
        return c.json({ error: "A decision can only come from this app." }, 403);
      }
    }
    await next();
  });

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
    const runs: (RunSummary | { name: string; unreadable: true })[] = [];
    for (const name of names) {
      // One run that can't be read, such as one being written, doesn't hide the others.
      try {
        const found = await withRun(name);
        if (found) runs.push(runSummary(name, found.store));
      } catch {
        runs.push({ name, unreadable: true });
      }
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

  /** A live or launched run as it goes. A run without `state.json` has none. */
  const liveDir = async (name: string) => {
    const dir = await runDir(name);
    if (!dir) return null;
    const there = await stat(join(dir, "state.json")).catch(() => null);
    return there?.isFile() ? dir : null;
  };

  app.get("/api/runs/:run/live", async (c) => {
    const dir = await liveDir(c.req.param("run"));
    return dir ? c.json(await liveView(dir, now())) : c.notFound();
  });

  app.post("/api/runs/:run/controls", async (c) => {
    const dir = await liveDir(c.req.param("run"));
    if (!dir) return c.notFound();
    const parsed = Control.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: "A change is a pause, an unpause or a budget, for a target, by someone." },
        400,
      );
    }
    const change = parsed.data;
    const store = await readRun(dir);
    const problem = controlProblem(store.frozen, await readState(dir), {
      what: change.what,
      level: change.level,
      target: change.target,
      ...(change.dollars !== undefined ? { dollars: change.dollars } : {}),
    });
    if (problem !== null) return c.json({ error: problem }, 400);
    await changeControls(dir, {
      at: now().toISOString(),
      by: change.by,
      why: change.why,
      what: change.what,
      level: change.level,
      target: change.level === "line" ? "" : change.target,
      ...(change.what === "budget" && change.dollars !== undefined
        ? { dollars: change.dollars }
        : {}),
    });
    return c.json(await liveView(dir, now()));
  });

  app.get("/api/plans", async (c) => {
    const asked = c.req.query("path") ?? "";
    const base = await realpath(root);
    if (asked === "" || isAbsolute(asked) || asked.split(/[\\/]/).includes("..")) {
      return c.notFound();
    }
    // The file itself, with links followed, has to be under the root. One that isn't there yet
    // has to be in a folder that is.
    const there = await lstat(join(base, asked)).catch(() => null);
    const path = there
      ? await inside(root, asked)
      : (await inside(root, join(asked, ".."))) && join(base, asked);
    if (!path) return c.notFound();
    const shown = (problem: string) => problem.replaceAll(base + sep, "").replaceAll(base, ".");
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
        return c.json({
          version: null,
          rows: [],
          problems: error.problems.map(shown),
          warnings: [],
        });
      }
      throw error;
    }
  });

  return app;
}
