import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { addMember, setUpLab } from "../accounts/index.ts";
import { createAdminApp } from "../admin/server.ts";
import { saveUpload } from "../uploads/index.ts";
import { answer, askEnd, askStop, JobRefused, jobOf, launchOf } from "./jobs.ts";
import { smallNorms } from "./testing.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let owner: Connection;
let upload = "";
const passwords: Record<string, string> = {};

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  owner = createDb(made.ownerUrl);
  passwords.ana =
    (await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" }))
      .password ?? "";
  passwords.cy =
    (await addMember(conn, { lab: "a", email: "cy@a.org", person: "Cy", role: "viewer" }))
      .password ?? "";
  passwords.di =
    (await addMember(conn, { lab: "a", email: "di@a.org", person: "Di", role: "editor" }))
      .password ?? "";
  await setUpLab(conn, { slug: "b", name: "Lab B", email: "bo@b.org", person: "Bo" });
  upload = (
    await saveUpload(conn, "a", { name: "u", by: "Ana", files: (await smallNorms()).files })
  ).id;
});
afterAll(async () => {
  await conn.close();
  await owner.close();
  await made.destroy();
});

let n = 0;
/** A launch job in lab a, in the state given, with whatever else a test sets. */
async function launchJob(
  state: string,
  more: { question?: string; reason?: string; takes?: number; nextFlags?: string[] } = {},
): Promise<string> {
  n += 1;
  const [row] = await owner.sql<{ id: string }[]>`
    insert into jobs (lab, upload, kind, path, run, by, state, question, reason, takes, next_flags)
    values ('a', ${upload}, 'launch', 'plan.yaml', ${`pilot-${n}`}, 'Ana', ${state},
      ${more.question ?? null}, ${more.reason ?? null},
      array(select now() from generate_series(1, ${more.takes ?? 0})),
      ${JSON.stringify(more.nextFlags ?? [])}::jsonb)
    returning id`;
  return row?.id ?? "";
}
const reread = async (id: string) => {
  const job = await jobOf(conn, "a", id);
  if (!job) throw new Error("no job");
  return job;
};
const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: Error) => (error instanceof JobRefused ? error.message : Promise.reject(error)),
  );

test("Stop asks a running launch job to stop, with who and why, and a stopped one can't be stopped", async () => {
  const id = await launchJob("running");
  await askStop(conn, "a", id, { by: "Di", why: "Too many posts" });
  expect(await reread(id)).toMatchObject({
    state: "running",
    ask: "stop",
    askedBy: "Di",
    askedWhy: "Too many posts",
  });
  expect((await reread(id)).log).toMatch(/Di .*stop.*Too many posts/i);
  const idle = await launchJob("stopped");
  expect(await refused(askStop(conn, "a", idle, { by: "Di", why: "" }))).toMatch(/isn't going/);
  expect(await refused(askStop(conn, "b", id, { by: "Di", why: "" }))).toMatch(/no such/i);
});

test("End asks a running job to end, and puts a stopped or waiting job back to waiting to be ended", async () => {
  const run = await launchJob("running");
  const name = (await reread(run)).run ?? "";
  await askEnd(conn, "a", run, { by: "Ana", why: "Done", name });
  expect(await reread(run)).toMatchObject({ state: "running", ask: "end", askedBy: "Ana" });
  for (const state of ["stopped", "waiting"]) {
    const id = await launchJob(state, state === "stopped" ? { question: "Which seat?" } : {});
    await askEnd(conn, "a", id, { by: "Ana", why: "", name: (await reread(id)).run ?? "" });
    expect(await reread(id)).toMatchObject({ state: "waiting", ask: "end", askedBy: "Ana" });
  }
  const finished = await launchJob("done");
  expect(
    await refused(
      askEnd(conn, "a", finished, { by: "Ana", why: "", name: (await reread(finished)).run ?? "" }),
    ),
  ).toMatch(/already/);
});

test("End needs the run's name, copied exactly", async () => {
  const id = await launchJob("running");
  const run = (await reread(id)).run ?? "";
  for (const name of ["", run.toUpperCase(), `${run} `, "other"]) {
    expect(await refused(askEnd(conn, "a", id, { by: "Ana", why: "", name }))).toBe(
      `Type the run's name, ${run}, to end it.`,
    );
  }
  expect((await reread(id)).ask).toBeNull();
});

test("an answer sends a stopped job back to waiting with its flags, keeps the question for the worker, clears the takes, and is logged", async () => {
  const takes = 3;
  const made = await launchJob("stopped", { question: "Did world few-h1 make a seat?", takes });
  await answer(conn, "a", made, { by: "Di", made: "world-77" });
  // Kept until the runs worker takes the answer, so an answer resume refuses asks it again.
  expect(await reread(made)).toMatchObject({
    state: "waiting",
    question: "Did world few-h1 make a seat?",
    nextFlags: ["--made", "world-77"],
    takes: [],
    ask: null,
  });
  expect((await reread(made)).log).toMatch(/Di .*world-77/);

  const nothing = await launchJob("stopped", { question: "Which seat?", takes });
  await answer(conn, "a", nothing, { by: "Di", madeNothing: true });
  expect(await reread(nothing)).toMatchObject({
    state: "waiting",
    question: "Which seat?",
    nextFlags: ["--made-nothing"],
    takes: [],
  });

  const carried = await launchJob("stopped", { reason: "Started 3 times in an hour", takes });
  await answer(conn, "a", carried, { by: "Di", carryOn: true });
  expect(await reread(carried)).toMatchObject({
    state: "waiting",
    reason: null,
    nextFlags: [],
    takes: [],
  });
});

test("an answer to a job that isn't stopped is refused, and so is the wrong kind of answer", async () => {
  for (const state of ["running", "waiting", "done", "failed"]) {
    const id = await launchJob(state);
    expect(await refused(answer(conn, "a", id, { by: "Di", carryOn: true }))).toMatch(
      /isn't stopped/,
    );
  }
  const asking = await launchJob("stopped", { question: "Which seat?" });
  expect(await refused(answer(conn, "a", asking, { by: "Di", carryOn: true }))).toMatch(/question/);
  const quiet = await launchJob("stopped", { reason: "Stopped by Di." });
  expect(await refused(answer(conn, "a", quiet, { by: "Di", madeNothing: true }))).toMatch(
    /no question/,
  );
  for (const made of ["", "two words", "x".repeat(201), "a\tb"]) {
    expect(await refused(answer(conn, "a", asking, { by: "Di", made }))).toMatch(/id/);
  }
  expect((await reread(asking)).state).toBe("stopped");
});

test("an id that starts with - is refused, since resume would read it as a flag", async () => {
  const asking = await launchJob("stopped", { question: "Which seat?" });
  for (const made of ["-x", "--made-nothing"]) {
    expect(await refused(answer(conn, "a", asking, { by: "Di", made }))).toBe(
      "An id doesn't start with -. Give the id of what was made, as Truman's admin shows it.",
    );
  }
  expect((await reread(asking)).state).toBe("stopped");
});

test("a run's launch is its job's state, question, reason and note", async () => {
  const id = await launchJob("stopped", { question: "Which seat?" });
  const job = await reread(id);
  expect(await launchOf(conn, "a", job.run ?? "")).toEqual({
    job: id,
    state: "stopped",
    question: "Which seat?",
    reason: null,
    note: null,
  });
  expect(await launchOf(conn, "a", "no-such-run")).toBeNull();
  expect(await launchOf(conn, "b", job.run ?? "")).toBeNull();
});

let made_app: ReturnType<typeof createAdminApp> | null = null;
const app = () => {
  made_app ??= createAdminApp({ root: "/nowhere", database: { conn, hosted: true } });
  return made_app;
};
const sessions: Record<string, string> = {};
async function post(who: "ana" | "cy" | "di", path: string, body: unknown) {
  if (!sessions[who]) {
    const email = { ana: "ana@a.org", cy: "cy@a.org", di: "di@a.org" }[who];
    const response = await app().request("/api/sign-in", {
      method: "POST",
      headers: { host: "admin.test", "content-type": "application/json" },
      body: JSON.stringify({ email, password: passwords[who] }),
    });
    sessions[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
  const response = await app().request(`/api/labs/a/jobs/${path}`, {
    method: "POST",
    headers: {
      host: "admin.test",
      "content-type": "application/json",
      cookie: sessions[who] ?? "",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, string> };
}

test("editors and owners stop and answer, only owners end, and viewers do none", async () => {
  const running = await launchJob("running");
  expect((await post("cy", `${running}/stop`, { why: "" })).status).toBe(403);
  expect((await post("cy", `${running}/end`, { name: "x" })).status).toBe(403);
  expect((await post("di", `${running}/end`, { name: "x" })).status).toBe(403);
  const stopped = await post("di", `${running}/stop`, { why: "Looks wrong" });
  expect([stopped.status, stopped.body.ask, stopped.body.askedBy]).toEqual([200, "stop", "Di"]);

  const name = (await reread(running)).run ?? "";
  expect((await post("ana", `${running}/end`, { name: "wrong" })).status).toBe(400);
  const ended = await post("ana", `${running}/end`, { name, why: "Study over" });
  expect([ended.status, ended.body.ask, ended.body.askedBy]).toEqual([200, "end", "Ana"]);

  const asking = await launchJob("stopped", { question: "Which seat?" });
  expect((await post("cy", `${asking}/answer`, { madeNothing: true })).status).toBe(403);
  expect((await post("di", `${asking}/answer`, { made: "two words" })).status).toBe(400);
  expect((await post("di", `${asking}/answer`, { made: "a", madeNothing: true })).status).toBe(400);
  const answered = await post("di", `${asking}/answer`, { made: "seat-9" });
  expect([answered.status, answered.body.state]).toEqual([200, "waiting"]);
  expect((await post("di", "00000000-0000-0000-0000-000000000000/stop", {})).status).toBe(404);
});
