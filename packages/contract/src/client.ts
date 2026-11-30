import type { z } from "zod";
import { BASE_PATH } from "./routes.ts";
import {
  About,
  type ActRequest,
  ActResult,
  CatalogAction,
  JoinLink,
  type LookRequest,
  LookResult,
  type Motion,
  Motions,
  type NewJoinLink,
  type NewSeat,
  type NewVote,
  type NewWorld,
  Placed,
  RecordPage,
  Refusal,
  type RefusalCode,
  Scheduled,
  Seat,
  type SeatDocument,
  Vote,
  World,
} from "./schemas.ts";

/** The platform answered with an error. */
export class CommonsError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "CommonsError";
    this.status = status;
  }
}

/** The platform refused, and said why. */
export class CommonsRefusal extends CommonsError {
  readonly code: RefusalCode;
  constructor(status: number, code: RefusalCode, message: string) {
    super(status, message);
    this.name = "CommonsRefusal";
    this.code = code;
  }
}

/** `fetch`, or anything shaped like it, such as a Hono app's `app.fetch`. */
export type Fetch = (input: Request) => Response | Promise<Response>;

export interface CommonsClient {
  about(): Promise<About>;
  makeWorld(world: z.input<typeof NewWorld>): Promise<World>;
  readWorld(worldId: string): Promise<World>;
  pauseWorld(worldId: string): Promise<World>;
  resumeWorld(worldId: string): Promise<World>;
  closeWorld(worldId: string): Promise<World>;
  makeJoinLink(link: NewJoinLink): Promise<JoinLink>;
  makeSeat(worldId: string, seat: z.input<typeof NewSeat>): Promise<Seat>;
  readCatalog(seatId: string): Promise<CatalogAction[]>;
  act(seatId: string, request: ActRequest): Promise<ActResult>;
  look(seatId: string, request: LookRequest): Promise<LookResult>;
  pauseSeat(seatId: string): Promise<Seat>;
  resumeSeat(seatId: string): Promise<Seat>;
  removeSeat(seatId: string): Promise<Seat>;
  readRecord(worldId: string, query?: { after?: string; limit?: number }): Promise<RecordPage>;
  moveClock(worldId: string, to: string): Promise<World>;
  setDocument(seatId: string, document: SeatDocument): Promise<Seat>;
  openVote(worldId: string, vote: NewVote): Promise<Vote>;
  readVote(worldId: string, voteId: string): Promise<Vote>;
  closeVote(worldId: string, voteId: string): Promise<Vote>;
  setMotions(worldId: string, motions: Motion[]): Promise<Motion[]>;
  placeItem(seatId: string, item: Placed): Promise<Placed>;
  scheduleItems(worldId: string, items: Scheduled["items"]): Promise<Scheduled["items"]>;
}

export function createCommonsClient(opts: {
  baseUrl: string;
  grant: string;
  fetch?: Fetch;
}): CommonsClient {
  const send: Fetch = opts.fetch ?? ((request) => fetch(request));
  const base = opts.baseUrl.replace(/\/+$/, "") + BASE_PATH;
  const id = encodeURIComponent;

  async function call<S extends z.ZodType>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.output<S>> {
    const headers = new Headers();
    if (opts.grant) headers.set("authorization", `Bearer ${opts.grant}`);
    if (body !== undefined) headers.set("content-type", "application/json");
    const response = await send(
      new Request(base + path, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    const text = await response.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (!response.ok) {
      const refusal = Refusal.safeParse(data);
      if (refusal.success) {
        throw new CommonsRefusal(response.status, refusal.data.error, refusal.data.message);
      }
      throw new CommonsError(
        response.status,
        `The platform answered ${response.status} to ${method} ${path}, with no reason the contract knows.`,
      );
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new CommonsError(
        response.status,
        `The platform's reply to ${method} ${path} doesn't match the contract: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  }

  return {
    about: () => call("GET", "/about", About),
    makeWorld: (world) => call("POST", "/worlds", World, world),
    readWorld: (worldId) => call("GET", `/worlds/${id(worldId)}`, World),
    pauseWorld: (worldId) => call("POST", `/worlds/${id(worldId)}/pause`, World),
    resumeWorld: (worldId) => call("POST", `/worlds/${id(worldId)}/resume`, World),
    closeWorld: (worldId) => call("POST", `/worlds/${id(worldId)}/close`, World),
    makeJoinLink: (link) => call("POST", "/join-links", JoinLink, link),
    makeSeat: (worldId, seat) => call("POST", `/worlds/${id(worldId)}/seats`, Seat, seat),
    readCatalog: (seatId) => call("GET", `/seats/${id(seatId)}/catalog`, CatalogAction.array()),
    act: (seatId, request) => call("POST", `/seats/${id(seatId)}/act`, ActResult, request),
    look: (seatId, request) => call("POST", `/seats/${id(seatId)}/look`, LookResult, request),
    pauseSeat: (seatId) => call("POST", `/seats/${id(seatId)}/pause`, Seat),
    resumeSeat: (seatId) => call("POST", `/seats/${id(seatId)}/resume`, Seat),
    removeSeat: (seatId) => call("DELETE", `/seats/${id(seatId)}`, Seat),
    readRecord: (worldId, query = {}) => {
      const search = new URLSearchParams();
      if (query.after !== undefined) search.set("after", query.after);
      if (query.limit !== undefined) search.set("limit", String(query.limit));
      const qs = search.size > 0 ? `?${search}` : "";
      return call("GET", `/worlds/${id(worldId)}/record${qs}`, RecordPage);
    },
    moveClock: (worldId, to) => call("POST", `/worlds/${id(worldId)}/clock`, World, { to }),
    setDocument: (seatId, document) =>
      call("POST", `/seats/${id(seatId)}/document`, Seat, document),
    openVote: (worldId, vote) => call("POST", `/worlds/${id(worldId)}/votes`, Vote, vote),
    readVote: (worldId, voteId) => call("GET", `/worlds/${id(worldId)}/votes/${id(voteId)}`, Vote),
    closeVote: (worldId, voteId) =>
      call("POST", `/worlds/${id(worldId)}/votes/${id(voteId)}/close`, Vote),
    setMotions: async (worldId, motions) =>
      (await call("POST", `/worlds/${id(worldId)}/motions`, Motions, { motions })).motions,
    placeItem: (seatId, item) => call("POST", `/seats/${id(seatId)}/placed`, Placed, item),
    scheduleItems: async (worldId, items) =>
      (await call("POST", `/worlds/${id(worldId)}/scheduled`, Scheduled, { items })).items,
  };
}
