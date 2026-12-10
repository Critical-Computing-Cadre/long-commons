import { getConnInfo } from "@hono/node-server/conninfo";
import type { Connection } from "@long-commons/db";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import {
  type Account,
  AccountProblem,
  accountFor,
  applyForLab,
  type LabStatus,
  labsOf,
  listLabs,
  type Role,
  rateLimiter,
  SESSION_DAYS,
  setJobCap,
  setLabStatus,
  setStarterBudget,
  signIn,
  signOut,
  type TokenHolder,
} from "../accounts/index.ts";
import type { Scope } from "./server.ts";
import { bearerOf, COOKIE_AND_TOKEN, TOO_MANY, type TokenSignIn } from "./tokens.ts";
import type { Me } from "./types.ts";

/** The cookie a signed-in browser carries. Only its hash is in the database. */
export const SESSION_COOKIE = "commons_session";

/** What a request carries once the guard in front of a lab has let it through. */
export type AdminEnv = {
  Variables: {
    scope: Scope;
    account: Account;
    membership: { slug: string; name: string; role: Role; status: LabStatus };
    /** The token the request carries, when it carries one rather than a cookie. */
    token?: TokenHolder;
  };
};

/** Who's signed in, from the request's cookie, or null. */
export async function accountOf(c: Context, conn: Connection): Promise<Account | null> {
  const token = getCookie(c, SESSION_COOKIE);
  return token ? accountFor(conn, token) : null;
}

const SignIn = z.strictObject({
  email: z.string().max(320),
  password: z.string().max(1000),
});

const Apply = z.strictObject({
  slug: z.string().max(100),
  name: z.string().trim().min(1).max(200),
  institution: z.string().trim().min(1).max(200),
  web: z.string().trim().max(500).optional(),
  study: z.string().trim().min(1).max(4000),
  email: z.string().trim().min(3).max(320),
  person: z.string().trim().min(1).max(100),
  password: z.string().max(1000),
});

const Status = z.strictObject({ status: z.enum(["pending", "approved", "suspended"]) });

const JobCap = z.strictObject({ cap: z.number().int().min(1).max(1000).nullable() });
const Budget = z.strictObject({ usd: z.number().min(0).max(99_999_999).nullable() });

/**
 * The client's address. Behind `proxies` proxies, each adds the address it saw to the end of
 * X-Forwarded-For, so the proxies are counted from the end: the client is that many places from
 * the end. Any address before it came from the client, who could send a new one on every try.
 * With none, or no header, the socket's own address.
 */
export function clientAddress(c: Context, proxies: number): string {
  if (proxies > 0) {
    const seen = c.req
      .header("x-forwarded-for")
      ?.split(",")
      .map((each) => each.trim());
    // A header shorter than the proxies' count has only the client's address, or the first one.
    const forwarded = seen?.at(-proxies) ?? seen?.[0];
    if (forwarded) return forwarded;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * How many proxies sit in front of a hosted server: COMMONS_TRUSTED_PROXIES as a whole number from
 * 1, or 1 when unset. Null when it is set to anything else.
 */
export function trustedProxiesFrom(env: Record<string, string | undefined>): number | null {
  const given = env.COMMONS_TRUSTED_PROXIES;
  if (given === undefined) return 1;
  if (!/^\d+$/.test(given)) return null;
  const count = Number(given);
  return count >= 1 ? count : null;
}

/**
 * Signing in and out, applying (hosted only), `me`, a token's own details, and the operator's page,
 * under `/api`. Tries at signing in and applying are limited by the client's address. A token
 * reaches only `/api/token` here: `me`, signing out and the operator's page read the cookie alone.
 */
export function signInRoutes({
  conn,
  hosted,
  proxies,
  tokenSignIn,
}: {
  conn: Connection;
  hosted: boolean;
  /** How many proxies are in front, counted from the end of X-Forwarded-For. 0 when not hosted. */
  proxies: number;
  /** Finds a request's token, counting failed ones by address. */
  tokenSignIn: TokenSignIn;
}): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();
  const signInTries = rateLimiter({ max: 10, windowMs: 60_000 });
  const applyTries = rateLimiter({ max: 10, windowMs: 60_000 });

  const addressOf = (c: Context) => clientAddress(c, proxies);

  const me = async (account: Account | null): Promise<Me> => {
    if (!account) {
      const [row] = await conn.sql<{ n: number }[]>`select count(*)::int as n from labs`;
      return { mode: "signed-out", hosted, labsExist: (row?.n ?? 0) > 0 };
    }
    return {
      mode: "signed-in",
      name: account.name,
      email: account.email,
      operator: account.operator,
      labs: await labsOf(conn, account.id),
    };
  };

  const startSession = async (c: Context, session: { token: string; expiresAt: Date }) => {
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: hosted,
      expires: session.expiresAt,
      maxAge: SESSION_DAYS * 24 * 60 * 60,
    });
    return me(await accountFor(conn, session.token));
  };

  app.get("/me", async (c) => c.json(await me(await accountOf(c, conn))));

  // What a token is for, so a program never has to be told its lab. A cookie isn't a token.
  app.get("/token", async (c) => {
    const value = bearerOf(c);
    if (value === null) return c.json({ error: "Not found." }, 404);
    if (getCookie(c, SESSION_COOKIE) !== undefined) return c.json({ error: COOKIE_AND_TOKEN }, 400);
    const found = await tokenSignIn(c, value);
    if (found instanceof Response) return found;
    // As the lab's routes answer it: a lab waiting for approval has nothing to show yet.
    if (found.labStatus === "pending") {
      return c.json({ error: `${found.lab} is waiting for approval.` }, 403);
    }
    return c.json({
      lab: { slug: found.lab, name: found.labName },
      name: found.name,
      role: found.role,
    });
  });

  app.post("/sign-in", async (c) => {
    if (!signInTries(addressOf(c))) return c.json({ error: TOO_MANY }, 429);
    const parsed = SignIn.safeParse(await c.req.json().catch(() => null));
    const session = parsed.success
      ? await signIn(conn, parsed.data.email, parsed.data.password)
      : null;
    if (!session) return c.json({ error: "That email and password don't match an account." }, 401);
    return c.json(await startSession(c, session));
  });

  app.post("/sign-out", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await signOut(conn, token);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: hosted });
    return c.json({ ok: true });
  });

  app.post("/apply", async (c) => {
    if (!hosted) return c.json({ error: "Not found." }, 404);
    if (!applyTries(addressOf(c))) return c.json({ error: TOO_MANY }, 429);
    const parsed = Apply.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          error:
            "Give the lab's name and slug, your institution, what you'd study, and your name, email and password.",
        },
        400,
      );
    }
    const { web, ...rest } = parsed.data;
    try {
      await applyForLab(conn, { ...rest, ...(web ? { web } : {}) });
    } catch (error) {
      if (error instanceof AccountProblem) return c.json({ error: error.message }, 400);
      throw error;
    }
    const session = await signIn(conn, parsed.data.email, parsed.data.password);
    return c.json(await startSession(c, session as { token: string; expiresAt: Date }));
  });

  // The operator's page: every lab and its counts, never a run's content. To anyone else, it isn't
  // there.
  const operator = new Hono<AdminEnv>();
  operator.use("*", async (c, next) => {
    const account = await accountOf(c, conn);
    if (!account) return c.json({ error: "Sign in first." }, 401);
    if (!account.operator) return c.json({ error: "Not found." }, 404);
    await next();
  });
  operator.get("/labs", async (c) => {
    const counts = await conn.sql<
      {
        lab: string;
        runs: string;
        worlds: string;
        model_calls: string;
        last_saved: string | null;
      }[]
    >`select * from lab_counts()`;
    const activity = await conn.sql<
      {
        lab: string;
        uploads: string;
        jobs_waiting: string;
        jobs_running: string;
        jobs_failed_today: string;
      }[]
    >`select * from lab_activity()`;
    const hosting = await conn.sql<
      {
        lab: string;
        starter_budget_usd: string | null;
        host_used_usd: string;
        runs_going: string;
        runs_stopped: string;
      }[]
    >`select * from lab_hosting()`;
    const labs = await listLabs(conn);
    const caps = await conn.sql<{ slug: string; job_cap: number | null }[]>`
      select slug, job_cap from labs`;
    return c.json(
      labs.map((lab) => {
        const found = counts.find((each) => each.lab === lab.slug);
        const work = activity.find((each) => each.lab === lab.slug);
        const paid = hosting.find((each) => each.lab === lab.slug);
        return {
          ...lab,
          starterBudgetUsd:
            paid?.starter_budget_usd == null ? null : Number(paid.starter_budget_usd),
          jobCap: caps.find((each) => each.slug === lab.slug)?.job_cap ?? null,
          hostUsedUsd: Number(paid?.host_used_usd ?? 0),
          runsGoing: Number(paid?.runs_going ?? 0),
          runsStopped: Number(paid?.runs_stopped ?? 0),
          counts: {
            runs: Number(found?.runs ?? 0),
            worlds: Number(found?.worlds ?? 0),
            modelCalls: Number(found?.model_calls ?? 0),
            lastSaved: found?.last_saved ? new Date(found.last_saved).toISOString() : null,
            uploads: Number(work?.uploads ?? 0),
            jobsWaiting: Number(work?.jobs_waiting ?? 0),
            jobsRunning: Number(work?.jobs_running ?? 0),
            jobsFailedToday: Number(work?.jobs_failed_today ?? 0),
          },
        };
      }),
    );
  });
  operator.post("/labs/:lab", async (c) => {
    const parsed = Status.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "A lab is pending, approved or suspended." }, 400);
    try {
      await setLabStatus(conn, c.req.param("lab"), parsed.data.status, { hosted });
    } catch (error) {
      if (error instanceof AccountProblem) return c.json({ error: error.message }, 404);
      throw error;
    }
    return c.json({ ok: true });
  });
  operator.post("/labs/:lab/starter-budget", async (c) => {
    const parsed = Budget.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Give usd: dollars, zero or more, or null for no limit." }, 400);
    }
    try {
      await setStarterBudget(conn, c.req.param("lab"), parsed.data.usd);
    } catch (error) {
      if (error instanceof AccountProblem) return c.json({ error: error.message }, 404);
      throw error;
    }
    return c.json({ ok: true });
  });
  operator.post("/labs/:lab/job-cap", async (c) => {
    const parsed = JobCap.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: "Give cap: a whole number from 1 to 1000, or null for no limit." },
        400,
      );
    }
    try {
      await setJobCap(conn, c.req.param("lab"), parsed.data.cap);
    } catch (error) {
      if (error instanceof AccountProblem) return c.json({ error: error.message }, 404);
      throw error;
    }
    return c.json({ ok: true });
  });
  app.route("/operator", operator);
  return app;
}
