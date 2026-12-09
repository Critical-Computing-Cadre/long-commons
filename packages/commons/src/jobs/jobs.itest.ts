import { afterAll, beforeAll, expect, test } from "vitest";
import { main } from "../cli.ts";
import { filesOf, NORMS } from "../testing.ts";
import { askJob, JobRefused, jobOf, jobsOf, OverCap } from "./jobs.ts";
import { jobsDatabase } from "./testing.ts";

let db: Awaited<ReturnType<typeof jobsDatabase>>;

beforeAll(async () => {
  db = await jobsDatabase();
});
afterAll(async () => {
  await db.close();
});

const ask = (request: {
  upload?: string;
  kind: "simulate" | "sweep";
  path: string;
  run?: string;
  hosted?: boolean;
}) =>
  askJob(db.conn, "a", {
    upload: request.upload ?? db.norms,
    kind: request.kind,
    path: request.path,
    ...(request.run === undefined ? {} : { run: request.run }),
    by: "Ada",
    hosted: request.hosted ?? true,
  });

async function refusal(request: Parameters<typeof ask>[0]): Promise<string> {
  try {
    await ask(request);
  } catch (error) {
    if (error instanceof JobRefused) return error.message;
    throw error;
  }
  return "not refused";
}

test("asking for a simulation of plan.yaml makes a waiting job", async () => {
  const job = await ask({ kind: "simulate", path: "plan.yaml", run: "norms-1" });
  expect(job).toMatchObject({
    lab: "a",
    upload: db.norms,
    kind: "simulate",
    path: "plan.yaml",
    run: "norms-1",
    by: "Ada",
    state: "waiting",
    attempts: 0,
    reason: null,
    startedAt: null,
  });
  expect((await jobOf(db.conn, "a", job.id))?.id).toBe(job.id);
  expect((await jobsOf(db.conn, "a")).map((each) => each.id)).toContain(job.id);
});

test("each refusal says why", async () => {
  expect(await refusal({ kind: "simulate", path: "pilot.yaml", run: "p-1" })).toBe(
    "Simulate runs on the fake platform. This plan is for truman3: Launch runs its human worlds.",
  );
  expect(await refusal({ kind: "simulate", path: "nothing.yaml", run: "p-1" })).toBe(
    "This upload has no plan or sweep at nothing.yaml.",
  );
  expect(await refusal({ kind: "simulate", path: "sweep.yaml", run: "p-1" })).toBe(
    "sweep.yaml is a sweep, not a plan.",
  );
  expect(await refusal({ kind: "sweep", path: "plan.yaml" })).toBe(
    "plan.yaml is a plan, not a sweep.",
  );
  expect(await refusal({ kind: "simulate", path: "plan.yaml" })).toMatch(/needs a run name/);
  expect(await refusal({ kind: "simulate", path: "plan.yaml", run: "Not A Name" })).toMatch(
    /isn't a run name/,
  );
});

test("a plan with problems is refused", async () => {
  const files = (await filesOf(NORMS)).map((file) =>
    file.path === "plan.yaml"
      ? { ...file, text: file.text.replace(/rules: [^,}\n]+/, "rules: missing.yaml") }
      : file,
  );
  const upload = await db.upload(files);
  expect(await refusal({ upload, kind: "simulate", path: "plan.yaml", run: "x-1" })).toBe(
    "plan.yaml has problems. Fix them and upload again.",
  );
});

test("a run name the lab already has is refused", async () => {
  const code = await main(["simulate", `${db.normsDir}/plan.yaml`, "--out", "taken-1"], {
    out: () => {},
    err: () => {},
    env: db.env,
  });
  expect(code).toBe(0);
  expect(await refusal({ kind: "simulate", path: "plan.yaml", run: "taken-1" })).toBe(
    "a already has a run called taken-1. Give another name.",
  );
});

test("a hosted sweep of more than 2,000 worlds is refused, and allowed self-hosted", async () => {
  const seeds = Array.from({ length: 170 }, (_, at) => at + 1);
  const files = [
    ...(await filesOf(NORMS)),
    { path: "big.yaml", text: `plan: plan.yaml\ngrid:\n  "plan.seed": [${seeds.join(", ")}]\n` },
  ];
  const upload = await db.upload(files);
  expect(await refusal({ upload, kind: "sweep", path: "big.yaml" })).toBe(
    "This sweep has 2040 worlds. A sweep here may have at most 2,000.",
  );
  expect((await ask({ upload, kind: "sweep", path: "big.yaml", hosted: false })).state).toBe(
    "waiting",
  );
});

test("a plan that names a model in its residents file is not refused", async () => {
  const job = await ask({
    upload: db.whoSteers,
    kind: "simulate",
    path: "plan.yaml",
    run: "who-1",
  });
  expect(job.state).toBe("waiting");
});

test("lab b sees none of a's jobs", async () => {
  const job = await ask({ kind: "sweep", path: "sweep.yaml" });
  expect(await jobsOf(db.conn, "b")).toEqual([]);
  expect(await jobOf(db.conn, "b", job.id)).toBeNull();
  expect(await jobOf(db.conn, "a", "not-an-id")).toBeNull();
});

test("an upload of another lab is refused as one that isn't there", async () => {
  const theirs = await db.upload(await filesOf(NORMS), "b");
  expect(await refusal({ upload: theirs, kind: "sweep", path: "sweep.yaml" })).toBe(
    "There's no such upload.",
  );
});

test("a run name a waiting job holds is refused, even when two ask at once, and a failed one frees it", async () => {
  await ask({ kind: "simulate", path: "plan.yaml", run: "held-1" });
  expect(await refusal({ kind: "simulate", path: "plan.yaml", run: "held-1" })).toBe(
    "a already has a run called held-1. Give another name.",
  );
  const both = await Promise.allSettled([
    ask({ kind: "simulate", path: "plan.yaml", run: "held-2" }),
    ask({ kind: "simulate", path: "plan.yaml", run: "held-2" }),
  ]);
  expect(both.map((each) => each.status).sort()).toEqual(["fulfilled", "rejected"]);
  const rejected = both.find((each) => each.status === "rejected");
  expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(JobRefused);
  await db.owner.sql`update jobs set state = 'failed' where run in ('held-1', 'held-2')`;
  expect((await ask({ kind: "simulate", path: "plan.yaml", run: "held-1" })).state).toBe("waiting");
});

const askRun = (run: string) => ask({ kind: "simulate", path: "plan.yaml", run });
const fresh = async (cap: number | null, waiting: number, tag: string) => {
  await db.owner.sql`delete from jobs`;
  await db.owner.sql`update labs set job_cap = ${cap} where slug = 'a'`;
  for (let each = 1; each <= waiting; each += 1) await askRun(`${tag}-${each}`);
};

test("an eleventh waiting job is refused, and a running one doesn't count", async () => {
  await fresh(10, 10, "cap");
  const refused = await askRun("cap-11").catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(OverCap);
  expect(refused).toBeInstanceOf(JobRefused);
  expect((refused as Error).message).toBe(
    "a has 10 jobs waiting. Ask again when some have started.",
  );
  await db.owner.sql`update jobs set state = 'running' where run = 'cap-1'`;
  expect((await askRun("cap-11")).state).toBe("waiting");
});

test("two asks at once can't both pass the cap", async () => {
  await fresh(10, 9, "race");
  const both = await Promise.allSettled([askRun("race-10"), askRun("race-11")]);
  expect(both.map((each) => each.status).sort()).toEqual(["fulfilled", "rejected"]);
  const rejected = both.find((each) => each.status === "rejected");
  expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(OverCap);
});

test("a lab with no cap takes more than 10", async () => {
  await fresh(null, 11, "free");
  expect((await jobsOf(db.conn, "a")).length).toBe(11);
  await db.owner.sql`update labs set job_cap = 10 where slug = 'a'`;
});
