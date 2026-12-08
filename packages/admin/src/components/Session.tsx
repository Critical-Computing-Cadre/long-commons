import { createContext, useContext } from "react";
import type { Me } from "../api.ts";

/** Who's using the app, and the lab they're in: run folders have no lab. */
export interface Session {
  me: Me;
  lab: string | null;
}

export const SessionContext = createContext<Session>({ me: { mode: "folders" }, lab: null });

export const useSession = () => useContext(SessionContext);

/** Where the app keeps the lab last picked, in this browser. */
const LAB = "long-commons.lab";

export function rememberedLab(): string | null {
  try {
    return localStorage.getItem(LAB);
  } catch {
    return null;
  }
}

export function rememberLab(slug: string | null): void {
  try {
    if (slug === null) localStorage.removeItem(LAB);
    else localStorage.setItem(LAB, slug);
  } catch {
    // A browser that keeps nothing asks again next time.
  }
}

/** Whether the person may upload plans and start jobs: an editor or owner of an approved lab. */
export function canRunJobs(session: Session): boolean {
  if (session.me.mode !== "signed-in") return false;
  const here = session.me.labs.find((each) => each.slug === session.lab);
  return here !== undefined && here.status === "approved" && here.role !== "viewer";
}

/** Whether the person may launch a plan's human worlds: an owner of an approved lab. */
export function canLaunch(session: Session): boolean {
  if (session.me.mode !== "signed-in") return false;
  const here = session.me.labs.find((each) => each.slug === session.lab);
  return here !== undefined && here.status === "approved" && here.role === "owner";
}
