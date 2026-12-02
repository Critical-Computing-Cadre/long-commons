import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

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
          <Link to="/plan" className="text-sm hover:text-primary [&.active]:text-primary">
            A plan's table
          </Link>
          <span className="ml-auto text-xs text-slate-500">On this computer only</span>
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
