import type { Connection } from "@long-commons/db";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  answer,
  askEnd,
  askJob,
  askStop,
  JobRefused,
  jobFilesOf,
  jobOf,
  jobsOf,
  launchSignoff,
  NO_SUCH_JOB,
  OverCap,
  planOf,
} from "../jobs/index.ts";
import type { Job } from "../jobs/jobs.ts";
import { saveUpload, UploadProblem, uploadOf, uploadsOf } from "../uploads/index.ts";
import type { AdminEnv } from "./signin.ts";

/** An upload's JSON may be a little over its 5 MB of text, for the names and quotes around it. */
const UPLOAD_BODY_BYTES = 6_000_000;

const Upload = z.strictObject({
  name: z.string().trim().max(200),
  files: z.array(z.strictObject({ path: z.string().max(500), text: z.string() })).max(1000),
});

const Stop = z.strictObject({ why: z.string().max(500).default("") });
const End = z.strictObject({ name: z.string().max(200), why: z.string().max(500).default("") });
const Answer = z.union([
  z.strictObject({ made: z.string().max(1000) }),
  z.strictObject({ madeNothing: z.literal(true) }),
  z.strictObject({ carryOn: z.literal(true) }),
]);

const Ask = z.strictObject({
  upload: z.string().max(100),
  kind: z.enum(["simulate", "sweep", "launch"]),
  path: z.string().max(500),
  run: z.string().max(200).optional(),
});

/** A job as a list shows it: its log is only on its own page. */
const listed = ({ log: _log, ...job }: Job) => job;

/**
 * A lab's uploads and jobs, under `/api/labs/:lab`, over the database only (ADR 30). Anyone in the
 * lab reads them; an editor or an owner of an approved lab uploads and asks for jobs.
 */
export function workRoutes(
  conn: Connection,
  hosted: boolean,
  env: Record<string, string | undefined> = {},
): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>();
  app.notFound((c) => c.json({ error: "Not found." }, 404));
  const lab = (c: Context<AdminEnv>) => c.get("membership").slug;
  const by = (c: Context<AdminEnv>) => c.get("account").name;
  const notFound = (c: Context<AdminEnv>) => c.json({ error: "Not found." }, 404);
  /** Why this person can't change anything here, as the run routes say it, or null. */
  const cant = (c: Context<AdminEnv>) => c.get("scope").cant;

  app.get("/uploads", async (c) => c.json(await uploadsOf(conn, lab(c))));

  app.get("/uploads/:id", async (c) => {
    const found = await uploadOf(conn, lab(c), c.req.param("id"));
    return found ? c.json(found) : notFound(c);
  });

  /** What an owner reads before Launch: the plan's human worlds, who pays, and what would refuse. */
  app.get("/uploads/:id/launch", async (c) => {
    if (c.get("membership").role !== "owner") {
      return c.json({ error: "Only a lab's owners launch a plan." }, 403);
    }
    const path = c.req.query("path") ?? "";
    const found = await uploadOf(conn, lab(c), c.req.param("id"));
    const plan = found?.checked.find((each) => each.path === path && each.kind === "plan");
    if (!found || !plan) return notFound(c);
    if (plan.problems.length > 0) {
      return c.json({ error: `${path} has problems. Fix them and upload again.` }, 400);
    }
    const frozen = await planOf(conn, lab(c), found.id, path);
    return c.json(await launchSignoff(conn, lab(c), frozen, { env, hosted, now: new Date() }));
  });

  app.post(
    "/uploads",
    bodyLimit({
      maxSize: UPLOAD_BODY_BYTES,
      onError: (c) => c.json({ error: "An upload may be at most 5 MB." }, 413),
    }),
    async (c) => {
      const why = cant(c);
      if (why) return c.json({ error: why }, 403);
      const parsed = Upload.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          { error: "An upload is a name and a list of files, each a path and its text." },
          400,
        );
      }
      try {
        const { id } = await saveUpload(conn, lab(c), { ...parsed.data, by: by(c) });
        return c.json(await uploadOf(conn, lab(c), id));
      } catch (error) {
        if (error instanceof UploadProblem) return c.json({ error: error.message }, 400);
        throw error;
      }
    },
  );

  app.get("/jobs", async (c) => c.json((await jobsOf(conn, lab(c))).map(listed)));

  app.post("/jobs", async (c) => {
    const why = cant(c);
    if (why) return c.json({ error: why }, 403);
    const parsed = Ask.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "A job is a simulate or a sweep of a file in an upload." }, 400);
    }
    const { run, ...rest } = parsed.data;
    if (rest.kind === "launch" && c.get("membership").role !== "owner") {
      return c.json({ error: "Only a lab's owners launch a plan." }, 403);
    }
    try {
      const job = await askJob(conn, lab(c), {
        ...rest,
        ...(run === undefined ? {} : { run }),
        by: by(c),
        hosted,
        env,
      });
      return c.json(listed(job));
    } catch (error) {
      if (error instanceof OverCap) return c.json({ error: error.message }, 429);
      if (error instanceof JobRefused) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.get("/jobs/:id", async (c) => {
    const job = await jobOf(conn, lab(c), c.req.param("id"));
    return job ? c.json(job) : notFound(c);
  });

  /** A person's change to a launched run's job: a refusal is a 400, and a job that isn't ours a 404. */
  const control = async (c: Context<AdminEnv>, change: (id: string) => Promise<Job>) => {
    try {
      return c.json(await change(c.req.param("id") ?? ""));
    } catch (error) {
      if (error instanceof JobRefused) {
        return c.json({ error: error.message }, error.message === NO_SUCH_JOB ? 404 : 400);
      }
      throw error;
    }
  };

  app.post("/jobs/:id/stop", async (c) => {
    const why = cant(c);
    if (why) return c.json({ error: why }, 403);
    const parsed = Stop.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "A stop is a reason, which may be empty." }, 400);
    return control(c, (id) => askStop(conn, lab(c), id, { by: by(c), why: parsed.data.why }));
  });

  app.post("/jobs/:id/end", async (c) => {
    if (c.get("membership").role !== "owner") {
      return c.json({ error: "Only a lab's owners end a run." }, 403);
    }
    const why = cant(c);
    if (why) return c.json({ error: why }, 403);
    const parsed = End.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Ending a run is its name and a reason." }, 400);
    return control(c, (id) => askEnd(conn, lab(c), id, { by: by(c), ...parsed.data }));
  });

  app.post("/jobs/:id/answer", async (c) => {
    const why = cant(c);
    if (why) return c.json({ error: why }, 403);
    const parsed = Answer.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: "Answer with what was made, that nothing was made, or carry on." },
        400,
      );
    }
    return control(c, (id) => answer(conn, lab(c), id, { by: by(c), ...parsed.data }));
  });

  app.get("/jobs/:id/files", async (c) => {
    const job = await jobOf(conn, lab(c), c.req.param("id"));
    return job ? c.json(await jobFilesOf(conn, lab(c), job.id)) : notFound(c);
  });

  return app;
}
