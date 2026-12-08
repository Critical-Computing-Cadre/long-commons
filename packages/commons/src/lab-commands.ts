import {
  AccountProblem,
  addMember,
  type LabStatus,
  listLabs,
  type Role,
  resetPassword,
  setLabStatus,
  setOperator,
  setUpLab,
} from "./accounts/index.ts";
import { adoptLocal, checkOwner, LOCAL_LAB, localRuns, openConnection } from "./place/open.ts";

/** The flags these commands read. */
export interface LabFlags {
  slug?: string | undefined;
  name?: string | undefined;
  email?: string | undefined;
  person?: string | undefined;
  role?: string | undefined;
  "adopt-local"?: boolean | undefined;
  "leave-local"?: boolean | undefined;
  off?: boolean | undefined;
}

const ROLES: Role[] = ["owner", "editor", "viewer"];

function needs(flags: LabFlags, ...names: (keyof LabFlags)[]): void {
  const missing = names.filter((name) => typeof flags[name] !== "string" || flags[name] === "");
  if (missing.length > 0) {
    throw new AccountProblem(`This needs ${missing.map((name) => `--${name}`).join(", ")}.`);
  }
}

/** A new password, said once, or that the account was there already. */
const passwordLine = (password: string | null) =>
  password === null
    ? "They already had an account: their password is unchanged."
    : `Their password, shown this once: ${password}`;

/**
 * `commons lab ...` and `commons account ...`, run on the server with DATABASE_URL (ADR 29). Each
 * prints what it did. A person's mistake is an AccountProblem or a PlaceProblem.
 */
export async function labCommand(
  group: "lab" | "account",
  args: string[],
  flags: LabFlags,
  env: Record<string, string | undefined>,
  out: (line: string) => void,
): Promise<void> {
  const conn = await openConnection(env);
  const [what, target] = args;
  if (group === "account") {
    if (!target) throw new AccountProblem(`commons account ${what ?? "..."} needs an email.`);
    if (what === "reset-password") {
      const password = await resetPassword(conn, target);
      if (password === null) throw new AccountProblem(`There's no account for ${target}.`);
      out(`New password for ${target}, shown this once: ${password}`);
      out("They're signed out everywhere.");
      return;
    }
    if (what === "operator") {
      if (!(await setOperator(conn, target, flags.off !== true))) {
        throw new AccountProblem(`There's no account for ${target}.`);
      }
      out(flags.off ? `${target} is no longer an operator.` : `${target} is an operator.`);
      return;
    }
    throw new AccountProblem("commons account is reset-password or operator.");
  }

  switch (what) {
    case "setup": {
      needs(flags, "slug", "name", "email", "person");
      const slug = flags.slug as string;
      const waiting = await localRuns(conn);
      if (waiting > 0 && !flags["adopt-local"] && !flags["leave-local"]) {
        throw new AccountProblem(
          `${LOCAL_LAB} has ${waiting} run${waiting === 1 ? "" : "s"} from before there were labs. Add --adopt-local to move them into ${slug}, or --leave-local to keep them, reached with --lab ${LOCAL_LAB}.`,
        );
      }
      const ownerUrl = env.DATABASE_OWNER_URL;
      if (flags["adopt-local"] && !ownerUrl) {
        throw new AccountProblem(
          "--adopt-local needs DATABASE_OWNER_URL: moving runs between labs is the database owner's to do.",
        );
      }
      // Checked first, so a wrong login leaves no lab behind without its runs.
      if (flags["adopt-local"] && ownerUrl) await checkOwner(ownerUrl);
      const { password } = await setUpLab(conn, {
        slug,
        name: flags.name as string,
        email: flags.email as string,
        person: flags.person as string,
      });
      out(`Made lab ${slug} (${flags.name}), approved, with ${flags.person} as its owner.`);
      out(passwordLine(password));
      if (flags["adopt-local"] && ownerUrl) {
        const moved = await adoptLocal(ownerUrl, slug);
        out(`Moved ${moved} run${moved === 1 ? "" : "s"} from ${LOCAL_LAB} into ${slug}.`);
      }
      return;
    }
    case "add": {
      if (!target) throw new AccountProblem("commons lab add needs the lab.");
      needs(flags, "email", "person");
      const role = (flags.role ?? "viewer") as Role;
      if (!ROLES.includes(role)) throw new AccountProblem("--role is owner, editor or viewer.");
      const { password } = await addMember(conn, {
        lab: target,
        email: flags.email as string,
        person: flags.person as string,
        role,
      });
      out(`${flags.person} is in ${target}, as ${role === "owner" ? "an" : "a"} ${role}.`);
      out(passwordLine(password));
      return;
    }
    case "adopt-local": {
      if (!target) throw new AccountProblem("commons lab adopt-local needs the lab.");
      const ownerUrl = env.DATABASE_OWNER_URL;
      if (!ownerUrl) {
        throw new AccountProblem(
          "lab adopt-local needs DATABASE_OWNER_URL: moving runs between labs is the database owner's to do.",
        );
      }
      if (!(await listLabs(conn)).some((lab) => lab.slug === target)) {
        throw new AccountProblem(`There's no lab ${target}.`);
      }
      const moved = await adoptLocal(ownerUrl, target);
      out(`Moved ${moved} run${moved === 1 ? "" : "s"} from ${LOCAL_LAB} into ${target}.`);
      return;
    }
    case "list": {
      const labs = await listLabs(conn);
      if (labs.length === 0) out("There are no labs yet. Run commons lab setup.");
      const width = Math.max(0, ...labs.map((lab) => lab.slug.length));
      for (const lab of labs)
        out(`${lab.slug.padEnd(width)}  ${lab.status.padEnd(9)}  ${lab.name}`);
      return;
    }
    case "approve":
    case "suspend":
    case "reinstate": {
      if (!target) throw new AccountProblem(`commons lab ${what} needs the lab.`);
      const status: LabStatus = what === "suspend" ? "suspended" : "approved";
      await setLabStatus(conn, target, status, { hosted: env.HOSTED === "true" });
      out(`${target} is ${status}.`);
      return;
    }
    default:
      throw new AccountProblem(
        "commons lab is setup, add, adopt-local, list, approve, suspend or reinstate.",
      );
  }
}
