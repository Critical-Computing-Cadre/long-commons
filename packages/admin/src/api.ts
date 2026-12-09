import type {
  ControlRequest,
  ExportFile,
  Job,
  JobAsk,
  LabHosting,
  LabSecrets,
  LabToken,
  LineRow,
  LiveView,
  MandateVersion,
  Me,
  Measure,
  Member,
  OperatorLab,
  PlanAnswer,
  ReviewQueue,
  RunSummary,
  Signoff,
  TokenRole,
  UploadFile,
  UploadSummary,
} from "@long-commons/commons/admin-types";

export type {
  Checked,
  ControlRequest,
  Decision,
  ExportFile,
  Job,
  JobAsk,
  LabHosting,
  LabSecret,
  LabSecrets,
  LabToken,
  LaunchView,
  LineRow,
  LiveView,
  MandateVersion,
  Me,
  Measure,
  Member,
  OperatorLab,
  PlanAnswer,
  ReviewItem,
  ReviewQueue,
  RunSummary,
  Signoff,
  TokenRole,
  UploadFile,
  UploadSummary,
  WorldDay,
} from "@long-commons/commons/admin-types";
export { platformRefusal } from "@long-commons/commons/admin-types";

/** An answer from the API that wasn't a success, with what it said. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * Whether a failed read is asked again. A refusal (4xx), such as a lab waiting for approval, won't
 * change on asking, so it's shown at once. Anything else is asked again, three times.
 */
export function shouldRetry(failures: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failures < 3;
}

/** Told when a call finds the session gone, so the app asks who's using it again. */
let whenSignedOut = () => {};
export function onSignedOut(listener: () => void): void {
  whenSignedOut = listener;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (response.status === 401 && !path.endsWith("/sign-in")) whenSignedOut();
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(response.status, body?.error ?? `${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

/** Where a lab's runs and plans are: under its own path once signed in, else under /api. */
let prefix = "/api";
export function setLab(slug: string | null): void {
  prefix = slug === null ? "/api" : `/api/labs/${encodeURIComponent(slug)}`;
}

const run = (name: string) => `${prefix}/runs/${encodeURIComponent(name)}`;

/** A JSON request that changes something. */
const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  me: () => call<Me>("/api/me"),
  signIn: (email: string, password: string) =>
    call<Me>("/api/sign-in", send("POST", { email, password })),
  signOut: () => call<{ ok: true }>("/api/sign-out", send("POST", {})),
  apply: (application: {
    slug: string;
    name: string;
    institution: string;
    web?: string;
    study: string;
    email: string;
    person: string;
    password: string;
  }) => call<Me>("/api/apply", send("POST", application)),
  secrets: () => call<LabSecrets>(`${prefix}/secrets`),
  setSecret: (kind: string, body: { value: string; url?: string }) =>
    call<LabSecrets>(`${prefix}/secrets/${encodeURIComponent(kind)}`, send("PUT", body)),
  clearSecret: (kind: string) =>
    call<LabSecrets>(`${prefix}/secrets/${encodeURIComponent(kind)}`, send("DELETE", {})),
  tokens: () => call<LabToken[]>(`${prefix}/tokens`),
  makeToken: (body: { name: string; role: TokenRole }) =>
    call<{ token: LabToken; value: string }>(`${prefix}/tokens`, send("POST", body)),
  revokeToken: (id: string) =>
    call<LabToken>(`${prefix}/tokens/${encodeURIComponent(id)}/revoke`, send("POST", {})),
  hosting: () => call<LabHosting>(`${prefix}/hosting`),
  members: () => call<Member[]>(`${prefix}/members`),
  addMember: (member: { email: string; person: string; role: Member["role"] }) =>
    call<{ password: string | null; members: Member[] }>(`${prefix}/members`, send("POST", member)),
  setRole: (accountId: string, role: Member["role"]) =>
    call<Member[]>(`${prefix}/members/${encodeURIComponent(accountId)}`, send("PATCH", { role })),
  removeMember: (accountId: string) =>
    call<Member[]>(`${prefix}/members/${encodeURIComponent(accountId)}`, send("DELETE", {})),
  operatorLabs: () => call<OperatorLab[]>("/api/operator/labs"),
  setLabStatus: (slug: string, status: OperatorLab["status"]) =>
    call<{ ok: true }>(`/api/operator/labs/${encodeURIComponent(slug)}`, send("POST", { status })),
  setStarterBudget: (slug: string, usd: number | null) =>
    call<{ ok: true }>(
      `/api/operator/labs/${encodeURIComponent(slug)}/starter-budget`,
      send("POST", { usd }),
    ),
  setJobCap: (slug: string, cap: number | null) =>
    call<{ ok: true }>(
      `/api/operator/labs/${encodeURIComponent(slug)}/job-cap`,
      send("POST", { cap }),
    ),
  runs: () => call<RunSummary[]>(`${prefix}/runs`),
  line: (name: string) => call<LineRow[]>(`${run(name)}/line`),
  mandates: (name: string, world: string, resident: string) =>
    call<MandateVersion[]>(
      `${run(name)}/worlds/${encodeURIComponent(world)}/mandates/${encodeURIComponent(resident)}`,
    ),
  review: (name: string) => call<ReviewQueue>(`${run(name)}/review`),
  decide: (
    name: string,
    item: string,
    decision: { decision: "upheld" | "overturned"; note: string; by: string },
  ) =>
    // The item goes in the body: its id holds slashes, which a path can't carry.
    call<ReviewQueue>(`${run(name)}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ item, ...decision }),
    }),
  plan: (path: string) => call<PlanAnswer>(`${prefix}/plans?path=${encodeURIComponent(path)}`),
  live: (name: string) => call<LiveView>(`${run(name)}/live`),
  measures: (name: string) => call<Measure[]>(`${run(name)}/measures`),
  exportRun: (name: string) => call<ExportFile[]>(`${run(name)}/export`),
  uploads: () => call<UploadSummary[]>(`${prefix}/uploads`),
  upload: (id: string) => call<UploadSummary>(`${prefix}/uploads/${encodeURIComponent(id)}`),
  sendUpload: (name: string, files: UploadFile[]) =>
    call<UploadSummary>(`${prefix}/uploads`, send("POST", { name, files })),
  signoff: (id: string, path: string) =>
    call<Signoff>(
      `${prefix}/uploads/${encodeURIComponent(id)}/launch?path=${encodeURIComponent(path)}`,
    ),
  askJob: (request: JobAsk) => call<Job>(`${prefix}/jobs`, send("POST", request)),
  jobs: () => call<Job[]>(`${prefix}/jobs`),
  job: (id: string) => call<Job>(`${prefix}/jobs/${encodeURIComponent(id)}`),
  jobFiles: (id: string) =>
    call<{ path: string; text: string }[]>(`${prefix}/jobs/${encodeURIComponent(id)}/files`),
  stopJob: (id: string, body: { why: string }) =>
    call<Job>(`${prefix}/jobs/${encodeURIComponent(id)}/stop`, send("POST", body)),
  endJob: (id: string, body: { name: string; why: string }) =>
    call<Job>(`${prefix}/jobs/${encodeURIComponent(id)}/end`, send("POST", body)),
  answerJob: (id: string, body: { made: string } | { madeNothing: true } | { carryOn: true }) =>
    call<Job>(`${prefix}/jobs/${encodeURIComponent(id)}/answer`, send("POST", body)),
  control: (name: string, change: ControlRequest) =>
    call<LiveView>(`${run(name)}/controls`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    }),
};

const REVIEWER = "long-commons.reviewer";

/** The signed-in person's name, which every decision and change records, or null for run folders. */
let signedInName: string | null = null;
export function setSignedIn(name: string | null): void {
  signedInName = name;
}
export const isSignedIn = () => signedInName !== null;

/**
 * The reviewer's name: the signed-in person's, or for run folders the one kept in this browser.
 * Empty until they give it.
 */
export function reviewerName(): string {
  if (signedInName !== null) return signedInName;
  try {
    return localStorage.getItem(REVIEWER) ?? "";
  } catch {
    return "";
  }
}

export function setReviewerName(name: string): void {
  try {
    localStorage.setItem(REVIEWER, name);
  } catch {
    // A browser that keeps nothing asks again next time.
  }
}
