import { lstat, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Connection } from "@long-commons/db";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { routePath } from "hono/route";
import { z } from "zod";
import { type Account, labsOf, tokenBy } from "../accounts/index.ts";
import { launchOf } from "../jobs/jobs.ts";
import { writeRunFolder } from "../place/copy.ts";
import { inLab } from "../place/database.ts";
import { labShelf } from "../place/open.ts";
import type { RunPlace } from "../place/place.ts";
import { folderShelf, inside, type RunShelf } from "../place/shelf.ts";
import { loadPlan, PlanProblems } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { warnings } from "../plan/warnings.ts";
import { sealer } from "../secrets/index.ts";
import { controlProblem } from "../worlds/checks.ts";
import { changeControls } from "../worlds/controls.ts";
import { hasState, readState } from "../worlds/state.ts";
import { liveView } from "./live.ts";
import { memberRoutes } from "./members.ts";
import { decide, reviewQueue } from "./review.ts";
import { secretRoutes } from "./secrets.ts";
import { type AdminEnv, accountOf, clientAddress, SESSION_COOKIE, signInRoutes } from "./signin.ts";
import { tokenRoutes } from "./token-routes.ts";
import {
  bearerOf,
  COOKIE_AND_TOKEN,
  tokenSignIn as makeTokenSignIn,
  refusedRoute,
} from "./tokens.ts";
import type { ExportFile, LaunchView, Measure, RunSummary } from "./types.ts";
import { lineView, mandateHistory, runSummary } from "./views.ts";
import { workRoutes } from "./work.ts";

/**
 * A decision, with its item in the body: an item's id holds slashes (an event, then a model whose
 * name may have its own), which a path can't carry through every server. `by` is for run folders:
 * signed in, a decision is by the person signed in.
 */
const Decision = z.strictObject({
  item: z.string().min(1).max(500),
  decision: z.enum(["upheld", "overturned"]),
  note: z.string().max(2000).default(""),
  by: z.string().trim().min(1).max(100).optional(),
});

/** A change to a run's switches, as the page sends it. */
const Control = z.strictObject({
  what: z.enum(["pause", "unpause", "budget"]),
  level: z.enum(["line", "world", "resident"]),
  target: z.string().max(200),
  dollars: z.number().optional(),
  why: z.string().max(500).default(""),
  by: z.string().trim().min(1).max(100).optional(),
});

/** What a request may reach: one lab's runs and plans, or the run folders under the root. */
export interface Scope {
  shelf: RunShelf;
  /** Where plans are read from. */
  plansRoot: string;
  /** Why this person can't change a run, or null if they can. */
  cant: string | null;
  /** Who a decision or a change is by: the person signed in, or null for a typed name. */
  by: string | null;
}

/** Every path that isn't there, or isn't the asker's, gets the same answer. */
const notFound = { error: "Not found." };

/** A Hono app whose unknown paths answer as the rest do. */
function newApp(): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();
  app.notFound((c) => c.json(notFound, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Something went wrong." }, 500);
  });
  return app;
}

/**
 * The routes for runs and plans, below `/api` for run folders or `/api/labs/:lab` for a lab. They
 * read what they may reach from the request's scope.
 */
export function runRoutes(
  now: () => Date,
  launchOf?: (lab: string, run: string) => Promise<LaunchView | null>,
): Hono<AdminEnv> {
  const app = newApp();

  /** A run as it goes, with its launch job's state when the app launched it. */
  const liveOf = async (c: Context<AdminEnv>, place: RunPlace) => {
    const view = await liveView(place, now());
    const lab = c.get("membership")?.slug;
    return lab && launchOf
      ? { ...view, launch: await launchOf(lab, c.req.param("run") ?? "") }
      : view;
  };

  /** A run by its name on the shelf, or null. */
  const runAt = async (shelf: RunShelf, name: string) => {
    const place = await shelf.open(name);
    return place && (await place.exists()) ? place : null;
  };
  const withRun = async (shelf: RunShelf, name: string) => {
    const place = await runAt(shelf, name);
    return place ? { place, store: await place.read() } : null;
  };

  app.get("/runs", async (c) => {
    const names = await c.get("scope").shelf.list();
    const runs: (RunSummary | { name: string; unreadable: true })[] = [];
    for (const name of names) {
      // One run that can't be read, such as one being written, doesn't hide the others.
      try {
        const found = await withRun(c.get("scope").shelf, name);
        if (found) runs.push(runSummary(name, found.store));
      } catch {
        runs.push({ name, unreadable: true });
      }
    }
    return c.json(runs);
  });

  app.get("/runs/:run/line", async (c) => {
    const found = await withRun(c.get("scope").shelf, c.req.param("run"));
    return found ? c.json(lineView(found.store)) : c.notFound();
  });

  app.get("/runs/:run/worlds/:world/mandates/:resident", async (c) => {
    const found = await withRun(c.get("scope").shelf, c.req.param("run"));
    if (!found) return c.notFound();
    return c.json(mandateHistory(found.store, c.req.param("world"), c.req.param("resident")));
  });

  app.get("/runs/:run/review", async (c) => {
    const found = await withRun(c.get("scope").shelf, c.req.param("run"));
    return found ? c.json(reviewQueue(found.store)) : c.notFound();
  });

  app.post("/runs/:run/review", async (c) => {
    const scope = c.get("scope");
    const found = await withRun(scope.shelf, c.req.param("run"));
    if (!found) return c.notFound();
    if (scope.cant) return c.json({ error: scope.cant }, 403);
    const parsed = Decision.safeParse(await c.req.json().catch(() => null));
    const by = scope.by ?? parsed.data?.by;
    if (!parsed.success || by === undefined)
      return c.json({ error: "A decision is upheld or overturned, by someone." }, 400);
    try {
      await decide(found.store, found.place, { ...parsed.data, by }, now());
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404);
    }
    return c.json(reviewQueue(found.store));
  });

  app.get("/runs/:run/measures", async (c) => {
    const place = await runAt(c.get("scope").shelf, c.req.param("run"));
    if (!place) return c.notFound();
    const measures: Measure[] = [];
    for (const path of await place.listFiles("measures/")) {
      if (!path.endsWith(".csv")) continue;
      measures.push({
        name: path.slice("measures/".length, -".csv".length),
        csv: (await place.readText(path)) ?? "",
      });
    }
    return c.json(measures);
  });

  // The run as `export --folder` writes it, made by the same code in a folder of its own.
  app.get("/runs/:run/export", async (c) => {
    const found = await withRun(c.get("scope").shelf, c.req.param("run"));
    if (!found) return c.notFound();
    const dir = await mkdtemp(join(tmpdir(), "commons-export-"));
    try {
      const folder = join(dir, "run");
      await writeRunFolder(found.place, found.store, folder);
      const names = (await readdir(folder, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"))
        .sort();
      const files: ExportFile[] = [];
      for (const path of names) {
        files.push({ path, text: await readFile(join(folder, path), "utf8") });
      }
      return c.json(files);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  /** A live or launched run as it goes. A run without `state.json` has none. */
  /** A run with a live part: one made by launch or live. */
  const liveAt = async (shelf: RunShelf, name: string) => {
    const place = await runAt(shelf, name);
    return place && (await hasState(place)) ? place : null;
  };

  app.get("/runs/:run/live", async (c) => {
    const place = await liveAt(c.get("scope").shelf, c.req.param("run"));
    return place ? c.json(await liveOf(c, place)) : c.notFound();
  });

  app.post("/runs/:run/controls", async (c) => {
    const place = await liveAt(c.get("scope").shelf, c.req.param("run"));
    if (!place) return c.notFound();
    const scope = c.get("scope");
    if (scope.cant) return c.json({ error: scope.cant }, 403);
    const parsed = Control.safeParse(await c.req.json().catch(() => null));
    const by = scope.by ?? parsed.data?.by;
    if (!parsed.success || by === undefined) {
      return c.json(
        { error: "A change is a pause, an unpause or a budget, for a target, by someone." },
        400,
      );
    }
    const change = parsed.data;
    const store = await place.read();
    const problem = controlProblem(store.frozen, await readState(place), {
      what: change.what,
      level: change.level,
      target: change.target,
      ...(change.dollars !== undefined ? { dollars: change.dollars } : {}),
    });
    if (problem !== null) return c.json({ error: problem }, 400);
    await changeControls(place, {
      at: now().toISOString(),
      by,
      why: change.why,
      what: change.what,
      level: change.level,
      target: change.level === "line" ? "" : change.target,
      ...(change.what === "budget" && change.dollars !== undefined
        ? { dollars: change.dollars }
        : {}),
    });
    return c.json(await liveOf(c, place));
  });

  app.get("/plans", async (c) => {
    const asked = c.req.query("path") ?? "";
    const root = c.get("scope").plansRoot;
    const base = await realpath(root).catch(() => null);
    if (base === null) return c.notFound();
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

/**
 * The admin app's API (ADR 29). Over run folders it reads the runs and plans under one root, with no
 * sign-in. Over the database, people sign in and each lab's runs are under `/api/labs/:lab`, for
 * its members only. It writes only a person's decisions and a run's switches.
 */
export function createAdminApp(opts: {
  /** Where the runs are, for run folders: the run folders under `root`, unless said. */
  shelf?: RunShelf;
  /** The folder plans are read from: for a lab, its own folder `plans/<lab>/` under it. */
  root: string;
  now?: () => Date;
  /**
   * The hosts this server answers to, such as 127.0.0.1:5190. Any other is refused, so a page
   * elsewhere can't reach it by giving its own name this address (DNS rebinding).
   */
  hosts?: () => string[];
  /** Runs in the database, behind sign-in. `hosted` lets labs apply, and is behind HTTPS. */
  database?: {
    conn: Connection;
    hosted: boolean;
    /** The proxies in front, counted from the end of X-Forwarded-For. 0 unless hosted. */
    proxies?: number;
    /** Where COMMONS_SECRET_KEY and COMMONS_TRUMAN_URL are read: the process's, unless said. */
    env?: Record<string, string | undefined>;
  };
}): Hono<AdminEnv> {
  const { root } = opts;
  const now = opts.now ?? (() => new Date());
  const hosted = opts.database?.hosted ?? false;
  const proxies = hosted ? (opts.database?.proxies ?? 1) : 0;
  const app = newApp();

  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? "";
    // A load balancer's health check sends the target's IP as its host.
    const health = c.req.method === "GET" && c.req.path === "/api/health";
    if (opts.hosts && !health && !opts.hosts().includes(host)) {
      return c.text("This server only answers on its own address.", 403);
    }
    // A write only from this app: as JSON, which a page elsewhere can't send without asking
    // first, and from no other site. Hosted, the app is behind HTTPS.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      if (!(c.req.header("content-type") ?? "").startsWith("application/json")) {
        return c.json({ error: "Send it as JSON." }, 415);
      }
      const origin = c.req.header("origin");
      const ours = hosted ? [`https://${host}`, `http://${host}`] : [`http://${host}`];
      if (origin !== undefined && !ours.includes(origin)) {
        return c.json({ error: "A change can only come from this app." }, 403);
      }
    }
    await next();
  });

  // For a container's health check: it answers without reading any run.
  app.get("/api/health", (c) => c.json({ ok: true }));

  if (!opts.database) {
    const shelf = opts.shelf ?? folderShelf(root);
    const folders = newApp();
    folders.use("*", async (c, next) => {
      c.set("scope", { shelf, plansRoot: root, cant: null, by: null });
      await next();
    });
    folders.route("/", runRoutes(now));
    app.get("/api/me", (c) => c.json({ mode: "folders" }));
    app.route("/api", folders);
    return app;
  }

  const { conn } = opts.database;
  const tokenSignIn = makeTokenSignIn(conn, (c) => clientAddress(c, proxies));
  app.route("/api", signInRoutes({ conn, hosted, proxies, tokenSignIn }));
  const LAB = "/api/labs/:lab";
  const lab = newApp();
  /** What a member, or a token, may do here once let in. */
  const letIn = (
    c: Context<AdminEnv>,
    account: Account,
    membership: AdminEnv["Variables"]["membership"],
  ) => {
    const slug = membership.slug;
    c.set("account", account);
    c.set("membership", membership);
    c.set("scope", {
      shelf: labShelf(conn, slug),
      plansRoot: join(root, "plans", slug),
      cant:
        membership.status === "suspended"
          ? `${slug} is suspended: its runs can be read, not changed.`
          : membership.role === "viewer"
            ? "A viewer can read this lab's runs, not change them."
            : null,
      by: account.name,
    });
  };
  /** A lab waiting for approval has nothing to show or change yet. */
  const waiting = (c: Context<AdminEnv>, slug: string) =>
    c.json({ error: `${slug} is waiting for approval.` }, 403);
  lab.use("*", async (c, next) => {
    const slug = c.req.param("lab") ?? "";
    const value = bearerOf(c);
    if (value !== null) {
      // A browser sends its cookie on its own; with a token too, it's refused, so a page can't
      // steer a browser into using a token it didn't mean to.
      if (getCookie(c, SESSION_COOKIE) !== undefined) {
        return c.json({ error: COOKIE_AND_TOKEN }, 400);
      }
      const holder = await tokenSignIn(c, value);
      if (holder instanceof Response) return holder;
      if (holder.lab !== slug) return c.json(notFound, 404);
      if (holder.labStatus === "pending") return waiting(c, slug);
      // Checked against the route that would answer, before it runs. Where the lab routes are is
      // read from this guard's own route, so it holds wherever the app is mounted; if it can't be
      // read, the token is refused.
      const base = routePath(c).replace(/\/\*$/, "");
      if (!base.endsWith(LAB)) return c.json(notFound, 404);
      const refused = refusedRoute(c, base);
      if (refused) return c.json({ error: refused }, 403);
      c.set("token", holder);
      letIn(
        c,
        { id: `token:${holder.id}`, email: "", name: tokenBy(holder), operator: false },
        { slug, name: holder.labName, role: holder.role, status: holder.labStatus },
      );
      return next();
    }
    const account = await accountOf(c, conn);
    if (!account) return c.json({ error: "Sign in first." }, 401);
    const membership = (await labsOf(conn, account.id)).find((each) => each.slug === slug);
    if (!membership) return c.json(notFound, 404);
    if (membership.status === "pending") return waiting(c, slug);
    letIn(c, account, membership);
    await next();
  });
  lab.route(
    "/",
    runRoutes(now, (slug, run) => launchOf(conn, slug, run)),
  );
  lab.route("/", memberRoutes(conn));
  const env = opts.database.env ?? process.env;
  lab.route("/", workRoutes(conn, hosted, env));
  lab.get("/hosting", async (c) => {
    const slug = c.get("membership").slug;
    return c.json(
      await inLab(conn, slug, async (tx) => {
        const [row] = await tx<{ budget: string | null }[]>`
          select starter_budget_usd as budget from labs where slug = ${slug}`;
        const [spent] = await tx<{ used: string }[]>`
          select coalesce(sum(cost_usd), 0) as used from host_spending where lab = ${slug}`;
        return {
          starterBudgetUsd: row?.budget == null ? null : Number(row.budget),
          usedUsd: Number(spent?.used ?? 0),
        };
      }),
    );
  });
  lab.route("/", secretRoutes(conn, sealer(env), env.COMMONS_TRUMAN_URL || null));
  lab.route("/", tokenRoutes(conn));
  app.route(LAB, lab);
  return app;
}
