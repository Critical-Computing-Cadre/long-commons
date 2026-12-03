import { randomBytes } from "node:crypto";
import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  accountFor,
  addMember,
  applyForLab,
  labsOf,
  listLabs,
  members,
  removeMember,
  resetPassword,
  setLabStatus,
  setOperator,
  setRole,
  setUpLab,
  signIn,
  signOut,
} from "./index.ts";

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let conn: Connection;
let owner: Connection;

beforeAll(async () => {
  made = await createTestDatabase();
  conn = createDb(made.url);
  owner = createDb(made.ownerUrl);
});
afterAll(async () => {
  await conn.close();
  await owner.close();
  await made.destroy();
});

const slug = () => `lab-${randomBytes(4).toString("hex")}`;
const email = () => `p-${randomBytes(4).toString("hex")}@lab.org`;

test("setting up a lab makes an approved lab and an owner who can sign in with the printed password", async () => {
  const lab = slug();
  const who = email();
  const { password } = await setUpLab(conn, {
    slug: lab,
    name: "Ana's lab",
    email: who,
    person: "Ana",
  });
  expect(password).toEqual(expect.any(String));
  const session = await signIn(conn, who, password ?? "");
  expect(session).not.toBeNull();
  const account = await accountFor(conn, session?.token ?? "");
  expect(account).toMatchObject({ email: who, name: "Ana", operator: false });
  expect(await labsOf(conn, account?.id ?? "")).toEqual([
    { slug: lab, name: "Ana's lab", role: "owner", status: "approved" },
  ]);
  await expect(
    setUpLab(conn, { slug: lab, name: "Again", email: email(), person: "Ben" }),
  ).rejects.toThrow(/already/);
  await expect(
    setUpLab(conn, { slug: "Not A Slug", name: "x", email: email(), person: "Ben" }),
  ).rejects.toThrow(/isn't a lab's name/);
});

test("an email with capitals and spaces is the same account", async () => {
  const lab = slug();
  const local = `ana-${randomBytes(3).toString("hex")}`;
  const { password } = await setUpLab(conn, {
    slug: lab,
    name: "A lab",
    email: ` ${local.toUpperCase()}@Lab.org `,
    person: "Ana",
  });
  expect(await signIn(conn, `${local}@lab.org`, password ?? "")).not.toBeNull();
  expect(await signIn(conn, ` ${local}@LAB.ORG`, password ?? "")).not.toBeNull();
  await expect(
    applyForLab(conn, {
      slug: slug(),
      name: "B lab",
      institution: "U",
      study: "s",
      email: `${local}@LAB.org`,
      person: "Ana",
      password: "a long password here",
    }),
  ).rejects.toThrow(`There's already an account for ${local}@lab.org: sign in instead.`);
});

test("applying makes a pending lab, and refuses a taken slug and a short password", async () => {
  const lab = slug();
  const who = email();
  const { accountId } = await applyForLab(conn, {
    slug: lab,
    name: "New lab",
    institution: "Somewhere U",
    web: "https://lab.example",
    study: "Norms",
    email: who,
    person: "Cy",
    password: "twelve chars!",
  });
  expect(await labsOf(conn, accountId)).toEqual([
    { slug: lab, name: "New lab", role: "owner", status: "pending" },
  ]);
  const listed = (await listLabs(conn)).find((each) => each.slug === lab);
  expect(listed).toMatchObject({
    status: "pending",
    application: { institution: "Somewhere U", web: "https://lab.example", study: "Norms" },
    owners: [{ name: "Cy", email: who }],
  });
  const again = {
    name: "x",
    institution: "U",
    study: "s",
    person: "D",
    password: "long enough pw",
  };
  await expect(applyForLab(conn, { ...again, slug: lab, email: email() })).rejects.toThrow(
    /already/,
  );
  await expect(
    applyForLab(conn, { ...again, slug: slug(), email: email(), password: "short" }),
  ).rejects.toThrow(/12 characters/);
});

test("adding a member twice changes their role, and makes one account", async () => {
  const lab = slug();
  await setUpLab(conn, { slug: lab, name: "L", email: email(), person: "Ana" });
  const who = email();
  const first = await addMember(conn, { lab, email: who, person: "Ben", role: "viewer" });
  expect(first.password).toEqual(expect.any(String));
  const second = await addMember(conn, { lab, email: who, person: "Ben", role: "editor" });
  expect(second.password).toBeNull();
  const listed = await members(conn, lab);
  expect(listed.filter((each) => each.email === who)).toMatchObject([{ role: "editor" }]);
});

test("the last owner can't be removed or made an editor", async () => {
  const lab = slug();
  const who = email();
  await setUpLab(conn, { slug: lab, name: "L", email: who, person: "Ana" });
  const [ana] = await members(conn, lab);
  const id = ana?.accountId ?? "";
  await expect(setRole(conn, lab, id, "editor")).rejects.toThrow("A lab needs at least one owner.");
  await expect(removeMember(conn, lab, id)).rejects.toThrow("A lab needs at least one owner.");
  // With a second owner, the first may go.
  await addMember(conn, { lab, email: email(), person: "Ben", role: "owner" });
  await removeMember(conn, lab, id);
  expect((await members(conn, lab)).map((each) => each.name)).toEqual(["Ben"]);
});

test("a wrong password and an unknown email both give null", async () => {
  const who = email();
  await setUpLab(conn, { slug: slug(), name: "L", email: who, person: "Ana" });
  expect(await signIn(conn, who, "wrong password")).toBeNull();
  expect(await signIn(conn, email(), "wrong password")).toBeNull();
});

test("an expired session, and every session after a reset, give no account", async () => {
  const who = email();
  const { password } = await setUpLab(conn, { slug: slug(), name: "L", email: who, person: "Ana" });
  const first = await signIn(conn, who, password ?? "");
  const second = await signIn(conn, who, password ?? "");
  await owner.sql`update sessions set expires_at = now() - interval '1 minute'
    where token_hash = encode(sha256(${first?.token ?? ""}::bytea), 'hex')`;
  expect(await accountFor(conn, first?.token ?? "")).toBeNull();
  expect(await accountFor(conn, second?.token ?? "")).not.toBeNull();
  const fresh = await resetPassword(conn, who);
  expect(fresh).toEqual(expect.any(String));
  expect(await accountFor(conn, second?.token ?? "")).toBeNull();
  expect(await signIn(conn, who, password ?? "")).toBeNull();
  expect(await signIn(conn, who, fresh ?? "")).not.toBeNull();
  expect(await resetPassword(conn, email())).toBeNull();
});

test("signing out ends that session only", async () => {
  const who = email();
  const { password } = await setUpLab(conn, { slug: slug(), name: "L", email: who, person: "Ana" });
  const first = await signIn(conn, who, password ?? "");
  const second = await signIn(conn, who, password ?? "");
  await signOut(conn, first?.token ?? "");
  expect(await accountFor(conn, first?.token ?? "")).toBeNull();
  expect(await accountFor(conn, second?.token ?? "")).not.toBeNull();
});

test("the database never holds a session's token or a password", async () => {
  const who = email();
  const { password } = await setUpLab(conn, { slug: slug(), name: "L", email: who, person: "Ana" });
  const session = await signIn(conn, who, password ?? "");
  const stored = await owner.sql`select * from sessions`;
  expect(JSON.stringify(stored)).not.toContain(session?.token ?? "-");
  const [account] = await owner.sql<{ password_hash: string }[]>`
    select password_hash from accounts where email = ${who}`;
  expect(account?.password_hash.startsWith("scrypt$")).toBe(true);
  expect(account?.password_hash).not.toContain(password ?? "-");
});

test("operators, and a lab's status, are set on the server", async () => {
  const lab = slug();
  const who = email();
  await setUpLab(conn, { slug: lab, name: "L", email: who, person: "Ana" });
  expect(await setOperator(conn, who, true)).toBe(true);
  expect(await setOperator(conn, email(), true)).toBe(false);
  const { password } = { password: await resetPassword(conn, who) };
  const session = await signIn(conn, who, password ?? "");
  expect((await accountFor(conn, session?.token ?? ""))?.operator).toBe(true);
  await setLabStatus(conn, lab, "suspended");
  expect((await listLabs(conn)).find((each) => each.slug === lab)?.status).toBe("suspended");
  await expect(setLabStatus(conn, slug(), "approved")).rejects.toThrow(/no lab/);
});
