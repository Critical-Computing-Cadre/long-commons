import type {
  ControlRequest,
  LineRow,
  LiveView,
  MandateVersion,
  PlanAnswer,
  ReviewQueue,
  RunSummary,
} from "@long-commons/commons/admin-types";

export type {
  ControlRequest,
  Decision,
  LineRow,
  LiveView,
  MandateVersion,
  PlanAnswer,
  ReviewItem,
  ReviewQueue,
  RunSummary,
  WorldDay,
} from "@long-commons/commons/admin-types";

/** An answer from the API that wasn't a success, with what it said. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(response.status, body?.error ?? `${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

const run = (name: string) => `/api/runs/${encodeURIComponent(name)}`;

export const api = {
  runs: () => call<RunSummary[]>("/api/runs"),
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
  plan: (path: string) => call<PlanAnswer>(`/api/plans?path=${encodeURIComponent(path)}`),
  live: (name: string) => call<LiveView>(`${run(name)}/live`),
  control: (name: string, change: ControlRequest) =>
    call<LiveView>(`${run(name)}/controls`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    }),
};

const REVIEWER = "long-commons.reviewer";

/** The reviewer's name, kept in this browser. Empty until they give it. */
export function reviewerName(): string {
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
