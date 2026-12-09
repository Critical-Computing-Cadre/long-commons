import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { addMember, makeToken, setUpLab } from "../accounts/index.ts";
import { createAdminApp } from "../admin/server.ts";
import { type Io, runCommand } from "../cli.ts";
import { fakePlatform } from "../jobs/launch.ts";
import { smallNorms } from "../jobs/testing.ts";
import { workOne } from "../jobs/worker.ts";
import { closePlaces } from "../place/open.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let dir: string;
let scratch: string;
const tokens: Record<"owner" | "editor" | "viewer", string> = { owner: "", editor: "", viewer: "" };

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  dir = (await smallNorms()).dir;
  scratch = await mkdtemp(join(tmpdir(), "remote-out-"));
  await setUpLab(conn, { slug: "a", name: "Lab A", email: "ana@a.org", person: "Ana" });
  await addMember(conn, { lab: "a", email: "di@a.org", person: "Di", role: "editor" });
  for (const role of ["owner", "editor", "viewer"] as const) {
    tokens[role] = (await makeToken(conn, "a", { name: `${role} token`, role, by: "Ana" })).value;
  }
}, 120_000);
afterAll(async () => {
  await closePlaces();
  await conn.close();
  await made.destroy();
  await rm(scratch, { recursive: true, force: true });
});

const TO = "http://localhost:5190";

let shared: ReturnType<typeof createAdminApp> | null = null;
const app = () => {
  shared ??= createAdminApp({ root: "/nowhere", database: { conn, hosted: true } });
  return shared;
};

/**
 * The command line against the app over the test database. Each wait works the next job, so a
 * test takes no real time and needs no worker running beside it.
 */
async function commons(
  args: string[],
  role: keyof typeof tokens = "editor",
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env: { COMMONS_TOKEN: tokens[role] },
    fetch: async (input, init) => app().fetch(new Request(input, init)),
    sleep: async () => {
      await workOne(conn, { DATABASE_URL: made.url }, { command: runCommand, log: () => {} });
    },
  };
  const code = await runCommand(args, io);
  for (const line of [...out, ...err]) expect(line).not.toContain(tokens[role]);
  return { code, out, err };
}

test("sweep --to --wait --out writes steady.csv from the service", async () => {
  const out = join(scratch, "sweep");
  const ran = await commons(["sweep", join(dir, "sweep.yaml"), "--to", TO, "--wait", "--out", out]);
  expect(ran.code).toBe(0);
  expect(ran.out.join("\n")).toMatch(/Lab A/);
  expect(ran.out.join("\n")).toMatch(/Asked for sweep: job /);
  expect(ran.out.join("\n")).toMatch(new RegExp(`${TO}/jobs/`));
  const steady = await readFile(join(out, "steady.csv"), "utf8");
  expect(steady.split("\n")[0]).toMatch(/,/);
  expect(ran.out.join("\n")).toContain(join(out, "steady.csv"));
});

test("simulate --to --wait names the run's measures", async () => {
  const ran = await commons([
    "simulate",
    join(dir, "plan.yaml"),
    "--to",
    TO,
    "--out",
    "remote-1",
    "--wait",
  ]);
  expect(ran.code).toBe(0);
  const said = ran.out.join("\n");
  expect(said).toMatch(/Asked for simulate: job /);
  expect(said).toMatch(/participation/);
  expect(said).toContain(`${TO}/runs/remote-1`);
});

test("simulate --to --json prints one object on stdout", async () => {
  const ran = await commons([
    "simulate",
    join(dir, "plan.yaml"),
    "--to",
    TO,
    "--out",
    "remote-2",
    "--wait",
    "--json",
  ]);
  expect(ran.code).toBe(0);
  expect(ran.out.length).toBe(1);
  expect(JSON.parse(ran.out[0] ?? "")).toMatchObject({ state: "done", reason: null });
});

test("launch --to without --yes prints the sign-off and its refusals", async () => {
  const ran = await commons(
    ["launch", join(dir, "plan.yaml"), "--to", TO, "--out", "remote-launch"],
    "owner",
  );
  expect(ran.code).toBe(1);
  const said = [...ran.out, ...ran.err].join("\n");
  expect(said).toContain(fakePlatform());
  // Nothing was asked for.
  expect(said).not.toMatch(/Asked for launch/);
});

test("launch --to prints a pilot's human worlds, batches, models and grant after its refusals", async () => {
  const ran = await commons(
    ["launch", join(dir, "pilot.yaml"), "--to", TO, "--out", "remote-pilot"],
    "owner",
  );
  expect(ran.code).toBe(1);
  const said = ran.out.join("\n");
  expect(said.indexOf("It can't launch:")).toBeLessThan(said.indexOf("world"));
  expect(said).toContain("Add your lab's Truman grant for commons on Your lab.");
  expect(said).toMatch(/world\s+arm/);
  expect(said).toMatch(/none-h1/);
  expect(said).toMatch(/Batch 1 opens at 2027-06-01T15:00:00/);
  expect(said).toMatch(/Models:/);
  expect(said).toContain("No Truman grant for this plan's study.");
});

test("a viewer's token is refused the upload with the service's line", async () => {
  const ran = await commons(["sweep", join(dir, "sweep.yaml"), "--to", TO], "viewer");
  expect(ran.code).toBe(1);
  // The line the app gives a viewer who tries to change something.
  const shown = await app().fetch(
    new Request("http://localhost:5190/api/labs/a/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${tokens.viewer}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "x", files: [] }),
    }),
  );
  const { error } = (await shown.json()) as { error: string };
  expect(shown.status).toBe(403);
  expect(ran.err.at(-1)).toBe(error);
});

test("a local flag with --to is refused", async () => {
  const ran = await commons(["simulate", join(dir, "plan.yaml"), "--to", TO, "--minds", "script"]);
  expect(ran.code).toBe(1);
  expect(ran.err).toEqual(["--minds isn't used with --to."]);
  const here = await commons(["sweep", join(dir, "sweep.yaml"), "--out", "x", "--wait"]);
  expect([here.code, here.err]).toEqual([1, ["--wait is used with --to."]]);
});
