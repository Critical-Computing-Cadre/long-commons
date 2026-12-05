import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { api } from "../api.ts";
import { rememberLab, useSession } from "./Session.tsx";

/** Signs out, and starts the app again at the sign-in page. */
async function signOut() {
  await api.signOut().catch(() => {});
  rememberLab(null);
  window.location.assign("/");
}

/** Who's signed in, their lab, and the links only some of them have. */
function SignedIn() {
  const { me, lab } = useSession();
  if (me.mode !== "signed-in") {
    return <span className="ml-auto text-xs text-slate-500">On this computer only</span>;
  }
  const here = me.labs.find((each) => each.slug === lab);
  return (
    <>
      {here?.role === "owner" && (
        <Link to="/lab" className="text-sm hover:text-primary [&.active]:text-primary">
          Your lab
        </Link>
      )}
      {me.operator && (
        <Link to="/operator" className="text-sm hover:text-primary [&.active]:text-primary">
          Operator
        </Link>
      )}
      <span className="ml-auto text-xs text-slate-600">
        {me.name}
        {here && <> · {here.name}</>}
        {me.labs.length > 1 && (
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => {
              rememberLab(null);
              window.location.assign("/");
            }}
          >
            Switch lab
          </button>
        )}
      </span>
      <button type="button" className="text-xs underline" onClick={() => void signOut()}>
        Sign out
      </button>
    </>
  );
}

/**
 * Where plans are: over the database, a lab's uploads and the jobs run from them (ADR 30); for run
 * folders, a plan's table read from this computer.
 */
function PlanLinks() {
  const { me, lab } = useSession();
  if (me.mode === "signed-in" && lab !== null) {
    return (
      <>
        <Link to="/plans" className="text-sm hover:text-primary [&.active]:text-primary">
          Plans
        </Link>
        <Link to="/jobs" className="text-sm hover:text-primary [&.active]:text-primary">
          Jobs
        </Link>
      </>
    );
  }
  if (me.mode === "signed-in") return null;
  return (
    <Link to="/plan" className="text-sm hover:text-primary [&.active]:text-primary">
      A plan's table
    </Link>
  );
}

/** The frame every page sits in: where you are, and where else you can go. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3" aria-label="Main">
          <span className="font-semibold">Long Commons</span>
          <Link to="/" className="text-sm hover:text-primary [&.active]:text-primary">
            Runs
          </Link>
          <PlanLinks />
          <SignedIn />
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}

/** A page's title, with a line saying what it's for. */
export function Title({ children, about }: { children: ReactNode; about?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-semibold">{children}</h1>
      {about && <p className="mt-1 text-sm text-slate-600">{about}</p>}
    </div>
  );
}

/** Something a page can't show, said plainly. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded border border-slate-200 bg-white p-4 text-sm text-slate-700"
    >
      {children}
    </p>
  );
}
