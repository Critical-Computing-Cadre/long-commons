import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { accountFor, labsOf, listLabs, members, signIn } from "../accounts/index.ts";
import { main } from "../cli.ts";
import { WHO_STEERS_PLAN } from "../testing.ts";
import { simulated } from "./contract.ts";
import { databasePlace, inLab } from "./database.ts";
import { adoptLocal, closePlaces } from "./open.ts";

/**
 * The tests in this file run in order, on one database: no labs, then one, then several. Which lab
 * a command means depends on how many there are.
 */
let made: Awaited<ReturnType<typeof createTestDatabase>>;
let env: Record<string, string | undefined>;
/** The tests' own connection: each command closes the one it opened. */
let mine: Connection;

beforeAll(async () => {
  made = await createTestDatabase();
  env = { DATABASE_URL: made.url };
  mine = createDb(made.url);
});
afterAll(async () => {
  await closePlaces();
  await mine.close();
  await made.destroy();
});

async function run(argv: string[], over: Record<string, string | undefined> = env) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env: over });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** The runs a lab has, read as the app does. */
async function runsOf(lab: string): Promise<string[]> {
  const conn = mine;
  const rows = await inLab(conn, lab, (tx) => tx<{ name: string }[]>`select name from runs`);
  return rows.map((row) => row.name).sort();
}

/** Reads a run out whole, as a way of asking whether a command finds it. */
const readOut = async (name: string, ...rest: string[]) =>
  run(["export", name, "--folder", join(await mkdtemp(join(tmpdir(), "labs-")), name), ...rest]);
const readOutIn = async (
  over: Record<string, string | undefined>,
  name: string,
  ...rest: string[]
) =>
  run(
    ["export", name, "--folder", join(await mkdtemp(join(tmpdir(), "labs-")), name), ...rest],
    over,
  );

const passwordIn = (out: string) => /shown this once: (\S+)/.exec(out)?.[1] ?? "";

test("with no labs, a database run is in lab local", async () => {
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", "first"])).code).toBe(0);
  expect(await runsOf("local")).toEqual(["first"]);
});

test("lab setup refuses while local has runs, unless --adopt-local or --leave-local", async () => {
  const refused = await run([
    "lab",
    "setup",
    "--slug",
    "ana-lab",
    "--name",
    "Ana's lab",
    "--email",
    "ana@lab.org",
    "--person",
    "Ana",
  ]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("--adopt-local");
  expect(refused.err).toContain("--leave-local");
  const conn = mine;
  expect(await listLabs(conn)).toEqual([]);
});

test("--adopt-local needs the owner's login, and makes nothing without it", async () => {
  const refused = await run([
    "lab",
    "setup",
    "--slug",
    "ana-lab",
    "--name",
    "Ana's lab",
    "--email",
    "ana@lab.org",
    "--person",
    "Ana",
    "--adopt-local",
  ]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("DATABASE_OWNER_URL");
  expect(await listLabs(mine)).toEqual([]);
});

test("lab setup --adopt-local moves every row of a local run, and it reads the same after", async () => {
  const conn = mine;
  const before = JSON.stringify(await databasePlace(conn, { lab: "local", name: "first" }).read());
  const made_ = await run(
    [
      "lab",
      "setup",
      "--slug",
      "ana-lab",
      "--name",
      "Ana's lab",
      "--email",
      "ana@lab.org",
      "--person",
      "Ana",
      "--adopt-local",
    ],
    { ...env, DATABASE_OWNER_URL: made.ownerUrl },
  );
  expect(made_.code).toBe(0);
  expect(made_.out).toContain("Moved 1 run from local into ana-lab.");
  const password = passwordIn(made_.out);
  expect(password).not.toBe("");
  const after = JSON.stringify(await databasePlace(conn, { lab: "ana-lab", name: "first" }).read());
  expect(after).toBe(before);
  expect(await runsOf("local")).toEqual([]);
  // Every table's rows moved, not only the run's.
  const owner = createDb(made.ownerUrl);
  const left = await owner.sql`select 1 from events where lab = 'local'
    union all select 1 from run_files where lab = 'local'
    union all select 1 from worlds where lab = 'local'`;
  await owner.close();
  expect(left).toHaveLength(0);
  // The owner signs in with the password it printed.
  const session = await signIn(conn, "ana@lab.org", password);
  const account = await accountFor(conn, session?.token ?? "");
  expect(await labsOf(conn, account?.id ?? "")).toMatchObject([{ slug: "ana-lab", role: "owner" }]);
  // lab list shows it approved.
  const listed = await run(["lab", "list"]);
  expect(listed.out).toMatch(/ana-lab\s+approved\s+Ana's lab/);
});

test("with one lab, it's chosen without --lab", async () => {
  expect((await run(["simulate", WHO_STEERS_PLAN, "--out", "second"])).code).toBe(0);
  expect(await runsOf("ana-lab")).toEqual(["first", "second"]);
});

test("adopting into a lab that already has a run of the same name refuses, and moves nothing", async () => {
  const conn = mine;
  await databasePlace(conn, { lab: "local", name: "second" }).save(await simulated());
  await expect(adoptLocal(made.ownerUrl, "ana-lab")).rejects.toThrow(/second/);
  expect(await runsOf("local")).toEqual(["second"]);
});

test("--leave-local keeps local's runs reachable with --lab local", async () => {
  const made_ = await run([
    "lab",
    "setup",
    "--slug",
    "ben-lab",
    "--name",
    "Ben's lab",
    "--email",
    "ben@lab.org",
    "--person",
    "Ben",
    "--leave-local",
  ]);
  expect(made_.code).toBe(0);
  const status = await readOut("second", "--lab", "local");
  expect(status.err).toBe("");
  expect(status.code).toBe(0);
});

test("with two labs and no --lab, a command refuses and names them", async () => {
  const refused = await readOut("first");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    "This Long Commons has more than one lab: say which with --lab (ana-lab, ben-lab).",
  );
});

test("--lab beats COMMONS_LAB, which beats the only lab", async () => {
  expect((await readOut("first", "--lab", "ana-lab")).code).toBe(0);
  expect((await readOutIn({ ...env, COMMONS_LAB: "ana-lab" }, "first")).code).toBe(0);
  // ben-lab has no run "first": --lab wins over COMMONS_LAB.
  const theirs = await readOutIn({ ...env, COMMONS_LAB: "ana-lab" }, "first", "--lab", "ben-lab");
  expect(theirs.code).toBe(1);
});

test("--lab naming a lab that doesn't exist stops, names the labs, and writes nothing", async () => {
  const refused = await run(["simulate", WHO_STEERS_PLAN, "--out", "third", "--lab", "nobody"]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("There's no lab nobody. The labs here: ana-lab, ben-lab.");
  for (const lab of ["ana-lab", "ben-lab", "local", "nobody"]) {
    expect(await runsOf(lab)).not.toContain("third");
  }
});

test("lab add, approve, suspend, reinstate, reset-password and operator do what they say", async () => {
  const conn = mine;
  const added = await run([
    "lab",
    "add",
    "ana-lab",
    "--email",
    "cy@lab.org",
    "--person",
    "Cy",
    "--role",
    "editor",
  ]);
  expect(added.code).toBe(0);
  expect(passwordIn(added.out)).not.toBe("");
  expect((await members(conn, "ana-lab")).map((each) => [each.name, each.role])).toEqual([
    ["Ana", "owner"],
    ["Cy", "editor"],
  ]);
  expect((await run(["lab", "suspend", "ben-lab"])).code).toBe(0);
  expect((await listLabs(conn)).find((each) => each.slug === "ben-lab")?.status).toBe("suspended");
  expect((await run(["lab", "reinstate", "ben-lab"])).code).toBe(0);
  expect((await listLabs(conn)).find((each) => each.slug === "ben-lab")?.status).toBe("approved");
  const reset = await run(["account", "reset-password", "cy@lab.org"]);
  expect(reset.code).toBe(0);
  expect(await signIn(conn, "cy@lab.org", passwordIn(reset.out))).not.toBeNull();
  expect((await run(["account", "operator", "cy@lab.org"])).code).toBe(0);
  const session = await signIn(conn, "cy@lab.org", passwordIn(reset.out));
  expect((await accountFor(conn, session?.token ?? ""))?.operator).toBe(true);
  expect((await run(["account", "operator", "cy@lab.org", "--off"])).code).toBe(0);
  expect((await run(["account", "operator", "nobody@lab.org"])).code).toBe(1);
});

test("a suspended lab's run stops with a line saying so, and nothing is saved", async () => {
  expect((await run(["lab", "suspend", "ben-lab"])).code).toBe(0);
  const stopped = await run(["simulate", WHO_STEERS_PLAN, "--out", "fourth", "--lab", "ben-lab"]);
  expect(stopped.code).toBe(1);
  expect(stopped.err).toContain("ben-lab is suspended. Nothing was saved.");
  expect(await runsOf("ben-lab")).toEqual([]);
  expect((await run(["lab", "approve", "ben-lab"])).code).toBe(0);
});

test("--adopt-local with a login that isn't the owner's refuses, and makes no lab", async () => {
  const conn = mine;
  await databasePlace(conn, { lab: "local", name: "fifth" }).save(await simulated());
  const refused = await run(
    [
      "lab",
      "setup",
      "--slug",
      "cy-lab",
      "--name",
      "Cy's lab",
      "--email",
      "cy2@lab.org",
      "--person",
      "Cy",
      "--adopt-local",
    ],
    { ...env, DATABASE_OWNER_URL: made.url },
  );
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("isn't the database's owner");
  expect((await listLabs(conn)).map((each) => each.slug)).not.toContain("cy-lab");
});

test("lab adopt-local moves local's runs into a lab that's already there", async () => {
  const moved = await run(["lab", "adopt-local", "ben-lab"], {
    ...env,
    DATABASE_OWNER_URL: made.ownerUrl,
  });
  expect(moved.err).toBe("");
  expect(moved.out).toContain("into ben-lab.");
  expect(await runsOf("local")).toEqual([]);
  expect(await runsOf("ben-lab")).toEqual(expect.arrayContaining(["fifth", "second"]));
});
