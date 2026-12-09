import type { Checked, Job, Measure, Signoff, UploadFile } from "../admin/types.ts";
import type { Io } from "../cli.ts";

/** Something the command line can't send or the service won't take: the person's to read. */
export class RemoteProblem extends Error {}

/** The service answered with a 4xx. The message is the service's own line. */
export class RemoteRefused extends RemoteProblem {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The service answered with a 5xx, or couldn't be reached, after the retries a GET gets. */
export class RemoteLost extends RemoteProblem {}

/** What `GET /api/token` says of the token in hand. */
export interface WhoAmI {
  lab: { slug: string; name: string };
  name: string;
  role: string;
}

/** An upload as the service answers it. */
export interface RemoteUpload {
  id: string;
  name: string;
  checked: Pick<Checked, "path" | "kind" | "problems" | "warnings">[];
}

/** The promised routes of a hosted Long Commons, as a lab's token reaches them. */
export interface ServiceClient {
  /** The address the service is at, without a trailing slash. */
  readonly base: string;
  whoAmI(): Promise<WhoAmI>;
  upload(folder: { name: string; files: UploadFile[] }): Promise<RemoteUpload>;
  signoff(upload: string, path: string): Promise<Signoff>;
  ask(request: {
    upload: string;
    kind: "simulate" | "sweep" | "launch";
    path: string;
    run?: string;
  }): Promise<Job>;
  job(id: string): Promise<Job>;
  files(id: string): Promise<{ path: string; text: string }[]>;
  measures(run: string): Promise<Measure[]>;
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** The waits before each retry of a GET. */
const RETRIES = [1000, 2000, 4000];

export const NOT_HTTPS = "--to must be https, except for localhost.";
export const NO_TOKEN = "Set COMMONS_TOKEN to a token from Your lab.";

const realSleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * A client for the hosted Long Commons at `to`, with the token in COMMONS_TOKEN. The token goes
 * only in the Authorization header, and never into a message.
 */
export function serviceClient(to: string, io: Io): ServiceClient {
  let url: URL;
  try {
    url = new URL(to);
  } catch {
    throw new RemoteProblem(NOT_HTTPS);
  }
  const plain = url.protocol === "http:" && LOCAL.has(url.hostname);
  if (url.protocol !== "https:" && !plain) throw new RemoteProblem(NOT_HTTPS);
  const token = io.env.COMMONS_TOKEN?.trim();
  if (!token) throw new RemoteProblem(NO_TOKEN);
  const base = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  const fetch = io.fetch ?? globalThis.fetch;
  const sleep = io.sleep ?? realSleep;
  let lab: string | null = null;

  /** One request, and its JSON. A GET is tried again on a 5xx or a lost connection. */
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const tries = method === "GET" ? RETRIES.length + 1 : 1;
    let lost = "";
    for (let attempt = 0; attempt < tries; attempt++) {
      if (attempt > 0) await sleep(RETRIES[attempt - 1] as number);
      let response: Response;
      try {
        response = await fetch(
          new Request(`${base}${path}`, {
            method,
            headers: {
              authorization: `Bearer ${token}`,
              ...(body === undefined ? {} : { "content-type": "application/json" }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        );
      } catch (error) {
        lost = `Couldn't reach ${base}: ${error instanceof Error ? error.message : String(error)}`;
        continue;
      }
      const text = await response.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      if (response.ok) return json as T;
      const said =
        json && typeof json === "object" && "error" in json && typeof json.error === "string"
          ? json.error
          : "";
      if (response.status >= 400 && response.status < 500) {
        throw new RemoteRefused(
          said || `The service refused it (${response.status}).`,
          response.status,
        );
      }
      lost = `The service answered ${response.status}${said ? `: ${said}` : "."}`;
    }
    throw new RemoteLost(lost);
  }

  const whoAmI = async () => {
    const who = await call<WhoAmI>("GET", "/api/token");
    lab = who.lab.slug;
    return who;
  };
  /** The lab's routes, under the lab the token is for. */
  const labPath = async (path: string) => {
    lab ??= (await whoAmI()).lab.slug;
    return `/api/labs/${encodeURIComponent(lab)}${path}`;
  };
  const part = encodeURIComponent;

  return {
    base,
    whoAmI,
    upload: async (folder) => call("POST", await labPath("/uploads"), folder),
    signoff: async (upload, path) =>
      call("GET", await labPath(`/uploads/${part(upload)}/launch?path=${part(path)}`)),
    ask: async (request) => call("POST", await labPath("/jobs"), request),
    job: async (id) => call("GET", await labPath(`/jobs/${part(id)}`)),
    files: async (id) => call("GET", await labPath(`/jobs/${part(id)}/files`)),
    measures: async (run) => call("GET", await labPath(`/runs/${part(run)}/measures`)),
  };
}
