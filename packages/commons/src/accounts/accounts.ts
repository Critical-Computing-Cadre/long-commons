import type { Connection, TransactionSql } from "@long-commons/db";
import { generatePassword, hashPassword } from "./passwords.ts";

export type Role = "owner" | "editor" | "viewer";
export type LabStatus = "pending" | "approved" | "suspended";

/** A lab's slug: the same rule as a run's name, safe in a URL, a path and a shell. */
const SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/;

/** The shortest password a person may choose. One made for them is longer. */
export const SHORTEST_PASSWORD = 12;

/** An account's email as it's stored: lower-case, without spaces around it. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** A problem with what was asked, said in one line for the person who asked. */
export class AccountProblem extends Error {}

function checkSlug(slug: string): void {
  // Runs from before there were labs are in `local`: a lab named so would hold them unapproved.
  if (slug === "local") {
    throw new AccountProblem(
      `"local" is kept for runs from before there were labs: choose another name for the lab.`,
    );
  }
  if (!SLUG.test(slug)) {
    throw new AccountProblem(
      `${JSON.stringify(slug)} isn't a lab's name: use lower-case letters, digits, '.', '_' and '-', up to 100 characters.`,
    );
  }
}

async function makeLab(
  tx: TransactionSql,
  lab: {
    slug: string;
    name: string;
    status: LabStatus;
    application?: unknown;
    /** `null` is no cap. Left out, the column's default. */
    jobCap?: null;
  },
): Promise<void> {
  checkSlug(lab.slug);
  const made = await tx`
    insert into labs (slug, name, status, application, job_cap)
    values (${lab.slug}, ${lab.name}, ${lab.status}, ${lab.application === undefined ? null : JSON.stringify(lab.application)}::json, ${lab.jobCap === null ? null : tx`default`})
    on conflict (slug) do nothing returning slug`;
  if (made.length === 0) throw new AccountProblem(`There's already a lab called ${lab.slug}.`);
}

/** The account for an email, made with a new password if there isn't one. */
async function accountByEmail(
  tx: TransactionSql,
  email: string,
  person: string,
): Promise<{ id: string; password: string | null }> {
  const normalized = normalizeEmail(email);
  const [found] = await tx<{ id: string }[]>`select id from accounts where email = ${normalized}`;
  if (found) return { id: found.id, password: null };
  const password = generatePassword();
  const [made] = await tx<{ id: string }[]>`
    insert into accounts (email, name, password_hash)
    values (${normalized}, ${person}, ${await hashPassword(password)}) returning id`;
  return { id: (made as { id: string }).id, password };
}

/**
 * Makes an approved lab and its first owner, on the server. The password comes back only for a new
 * account, since it can't be read later.
 */
export async function setUpLab(
  conn: Connection,
  request: { slug: string; name: string; email: string; person: string },
): Promise<{ password: string | null }> {
  return (await conn.sql.begin(async (tx) => {
    await makeLab(tx, { slug: request.slug, name: request.name, status: "approved", jobCap: null });
    const account = await accountByEmail(tx, request.email, request.person);
    await tx`insert into lab_members (lab, account, role)
      values (${request.slug}, ${account.id}, 'owner')`;
    return { password: account.password };
  })) as { password: string | null };
}

/**
 * A lab applies, on a hosted Long Commons: a pending lab with the applicant as its owner, and the
 * password they chose.
 */
export async function applyForLab(
  conn: Connection,
  request: {
    slug: string;
    name: string;
    institution: string;
    web?: string;
    study: string;
    email: string;
    person: string;
    password: string;
  },
): Promise<{ accountId: string }> {
  if (request.password.length < SHORTEST_PASSWORD) {
    throw new AccountProblem(`A password needs at least ${SHORTEST_PASSWORD} characters.`);
  }
  const email = normalizeEmail(request.email);
  const hash = await hashPassword(request.password);
  return (await conn.sql.begin(async (tx) => {
    const [existing] = await tx`select 1 from accounts where email = ${email}`;
    if (existing) {
      throw new AccountProblem(`There's already an account for ${email}: sign in instead.`);
    }
    await makeLab(tx, {
      slug: request.slug,
      name: request.name,
      status: "pending",
      application: {
        institution: request.institution,
        ...(request.web ? { web: request.web } : {}),
        study: request.study,
      },
    });
    const [made] = await tx<{ id: string }[]>`
      insert into accounts (email, name, password_hash)
      values (${email}, ${request.person}, ${hash}) returning id`;
    const id = (made as { id: string }).id;
    await tx`insert into lab_members (lab, account, role) values (${request.slug}, ${id}, 'owner')`;
    return { accountId: id };
  })) as { accountId: string };
}

async function labMustExist(tx: TransactionSql | Connection["sql"], lab: string): Promise<void> {
  const [found] = await tx`select 1 from labs where slug = ${lab}`;
  if (!found) throw new AccountProblem(`There's no lab ${lab}.`);
}

/** Adds someone to a lab, making their account if needed, or sets their role if they're in it. */
export async function addMember(
  conn: Connection,
  request: { lab: string; email: string; person: string; role: Role },
): Promise<{ password: string | null }> {
  return (await conn.sql.begin(async (tx) => {
    await labMustExist(tx, request.lab);
    const account = await accountByEmail(tx, request.email, request.person);
    await tx`insert into lab_members (lab, account, role)
      values (${request.lab}, ${account.id}, ${request.role})
      on conflict (lab, account) do update set role = excluded.role`;
    await keepAnOwner(tx, request.lab);
    return { password: account.password };
  })) as { password: string | null };
}

/** Refuses a change that would leave a lab with nobody to manage it. */
async function keepAnOwner(tx: TransactionSql, lab: string): Promise<void> {
  const [row] = await tx<{ n: number }[]>`
    select count(*)::int as n from lab_members where lab = ${lab} and role = 'owner'`;
  if ((row?.n ?? 0) === 0) throw new AccountProblem("A lab needs at least one owner.");
}

/** Changes a member's role. */
export async function setRole(
  conn: Connection,
  lab: string,
  accountId: string,
  role: Role,
): Promise<void> {
  await conn.sql.begin(async (tx) => {
    // The lab's members are locked first, so two owners demoting each other at once can't both win.
    await tx`select 1 from lab_members where lab = ${lab} for update`;
    const changed = await tx`update lab_members set role = ${role}
      where lab = ${lab} and account = ${accountId} returning account`;
    if (changed.length === 0) throw new AccountProblem("They aren't in this lab.");
    await keepAnOwner(tx, lab);
  });
}

/** Takes someone out of a lab. Their account stays. */
export async function removeMember(
  conn: Connection,
  lab: string,
  accountId: string,
): Promise<void> {
  await conn.sql.begin(async (tx) => {
    await tx`select 1 from lab_members where lab = ${lab} for update`;
    const gone = await tx`delete from lab_members
      where lab = ${lab} and account = ${accountId} returning account`;
    if (gone.length === 0) throw new AccountProblem("They aren't in this lab.");
    await keepAnOwner(tx, lab);
  });
}

/** A lab's members, by name. */
export async function members(
  conn: Connection,
  lab: string,
): Promise<{ accountId: string; email: string; name: string; role: Role }[]> {
  return conn.sql<{ accountId: string; email: string; name: string; role: Role }[]>`
    select a.id as "accountId", a.email, a.name, m.role
    from lab_members m join accounts a on a.id = m.account
    where m.lab = ${lab} order by a.name, a.email`;
}

/** The labs someone is in, with their role in each. */
export async function labsOf(
  conn: Connection,
  accountId: string,
): Promise<{ slug: string; name: string; role: Role; status: LabStatus }[]> {
  return conn.sql<{ slug: string; name: string; role: Role; status: LabStatus }[]>`
    select l.slug, l.name, m.role, l.status
    from lab_members m join labs l on l.slug = m.lab
    where m.account = ${accountId} order by l.name, l.slug`;
}

/** Every lab, those waiting first, with their applications and owners: for an operator. */
export async function listLabs(conn: Connection): Promise<
  {
    slug: string;
    name: string;
    status: LabStatus;
    application: unknown;
    owners: { name: string; email: string }[];
  }[]
> {
  const labs = await conn.sql<
    { slug: string; name: string; status: LabStatus; application: unknown }[]
  >`select slug, name, status, application from labs
    order by (status = 'pending') desc, created_at, slug`;
  const owners = await conn.sql<{ lab: string; name: string; email: string }[]>`
    select m.lab, a.name, a.email from lab_members m join accounts a on a.id = m.account
    where m.role = 'owner' order by a.name, a.email`;
  return labs.map((lab) => ({
    slug: lab.slug,
    name: lab.name,
    status: lab.status,
    application: lab.application,
    owners: owners
      .filter((each) => each.lab === lab.slug)
      .map((each) => ({ name: each.name, email: each.email })),
  }));
}

/** What the host puts on a hosted lab's keys, the first time it's approved. */
export const STARTER_BUDGET_USD = 5;

/**
 * Approves, suspends or reinstates a lab. On a hosted server, a lab with no starter budget gets
 * one when it's approved, so approving it again keeps what the operator set.
 */
export async function setLabStatus(
  conn: Connection,
  slug: string,
  status: LabStatus,
  opts: { hosted?: boolean } = {},
): Promise<void> {
  const gives = opts.hosted === true && status === "approved";
  const changed = await conn.sql`
    update labs set status = ${status},
      starter_budget_usd = case when ${gives} and starter_budget_usd is null
        then ${STARTER_BUDGET_USD} else starter_budget_usd end
    where slug = ${slug} returning slug`;
  if (changed.length === 0) throw new AccountProblem(`There's no lab ${slug}.`);
}

/** Sets what the host will pay for a lab's runs, in dollars, or none (no limit). */
export async function setStarterBudget(
  conn: Connection,
  slug: string,
  usd: number | null,
): Promise<void> {
  const changed = await conn.sql`
    update labs set starter_budget_usd = ${usd === null ? null : usd.toFixed(2)}
    where slug = ${slug} returning slug`;
  if (changed.length === 0) throw new AccountProblem(`There's no lab ${slug}.`);
}

/** Sets how many jobs a lab may have waiting, 1 to 1000, or none (no limit). */
export async function setJobCap(conn: Connection, slug: string, cap: number | null): Promise<void> {
  if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 1000)) {
    throw new AccountProblem("A job cap is a whole number from 1 to 1000.");
  }
  const changed = await conn.sql`
    update labs set job_cap = ${cap} where slug = ${slug} returning slug`;
  if (changed.length === 0) throw new AccountProblem(`There's no lab ${slug}.`);
}

/** Sets a new password and signs them out everywhere. Null if there's no such account. */
export async function resetPassword(conn: Connection, email: string): Promise<string | null> {
  const password = generatePassword();
  const hash = await hashPassword(password);
  return (await conn.sql.begin(async (tx) => {
    const [found] = await tx<{ id: string }[]>`
      update accounts set password_hash = ${hash} where email = ${normalizeEmail(email)}
      returning id`;
    if (!found) return null;
    await tx`delete from sessions where account = ${found.id}`;
    return password;
  })) as string | null;
}

/** Makes someone an operator, or stops it. False if there's no such account. */
export async function setOperator(conn: Connection, email: string, on: boolean): Promise<boolean> {
  const changed = await conn.sql`update accounts set operator = ${on}
    where email = ${normalizeEmail(email)} returning id`;
  return changed.length > 0;
}
