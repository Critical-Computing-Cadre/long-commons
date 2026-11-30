import { createRoute, z } from "@hono/zod-openapi";
import {
  About,
  ActRequest,
  ActResult,
  CatalogAction,
  JoinLink,
  LookRequest,
  LookResult,
  Motions,
  NewJoinLink,
  NewSeat,
  NewVote,
  NewWorld,
  Placed,
  RecordPage,
  Refusal,
  Scheduled,
  Seat,
  SeatDocument,
  Vote,
  World,
} from "./schemas.ts";

/** Every route starts with this. */
export const BASE_PATH = "/commons/v0";

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { "application/json": { schema } },
  description,
});

/** What any route can answer when it refuses. */
const refusals = {
  401: json(Refusal, "No grant was sent."),
  403: json(Refusal, "The grant is for another study."),
  404: json(Refusal, "There's no such world or seat in this study."),
  409: json(Refusal, "The world or seat is in a state that doesn't allow this."),
  422: json(Refusal, "The request doesn't fit the contract, or the platform's rules refuse it."),
};

const worldId = z.object({ worldId: z.string() });
const seatId = z.object({ seatId: z.string() });
const voteId = z.object({ worldId: z.string(), voteId: z.string() });

type Method = "get" | "post" | "delete";

function route<P extends string, M extends Method, R extends z.ZodType>(
  method: M,
  path: P,
  summary: string,
  ok: R,
  request: {
    params?: z.ZodObject;
    query?: z.ZodObject;
    body?: z.ZodType;
  } = {},
) {
  const { body, ...rest } = request;
  return createRoute({
    method,
    path: `${BASE_PATH}${path}` as `${typeof BASE_PATH}${P}`,
    summary,
    request: {
      ...rest,
      ...(body
        ? { body: { content: { "application/json": { schema: body } }, required: true } }
        : {}),
    },
    responses: { 200: json(ok, "Done."), ...refusals },
  });
}

export const RecordQuery = z.object({
  after: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const MoveClock = z.object({ to: z.iso.datetime({ offset: true }) });

export const routes = {
  about: route("get", "/about", "Which contract and which doors this platform has", About),

  makeWorld: route("post", "/worlds", "Make a world from a study version", World, {
    body: NewWorld,
  }),
  readWorld: route("get", "/worlds/{worldId}", "Read a world's state", World, { params: worldId }),
  pauseWorld: route("post", "/worlds/{worldId}/pause", "Pause a world", World, {
    params: worldId,
  }),
  resumeWorld: route("post", "/worlds/{worldId}/resume", "Resume a paused world", World, {
    params: worldId,
  }),
  closeWorld: route("post", "/worlds/{worldId}/close", "Close a world for good", World, {
    params: worldId,
  }),
  makeJoinLink: route("post", "/join-links", "Make a link that fills a group of worlds", JoinLink, {
    body: NewJoinLink,
  }),

  makeSeat: route("post", "/worlds/{worldId}/seats", "Seat an outside member in a world", Seat, {
    params: worldId,
    body: NewSeat,
  }),
  readCatalog: route(
    "get",
    "/seats/{seatId}/catalog",
    "List what a seat can do and see",
    z.array(CatalogAction),
    { params: seatId },
  ),
  act: route("post", "/seats/{seatId}/act", "Do something as a seat", ActResult, {
    params: seatId,
    body: ActRequest,
  }),
  look: route("post", "/seats/{seatId}/look", "See something as a seat", LookResult, {
    params: seatId,
    body: LookRequest,
  }),
  pauseSeat: route("post", "/seats/{seatId}/pause", "Pause a seat", Seat, { params: seatId }),
  resumeSeat: route("post", "/seats/{seatId}/resume", "Resume a paused seat", Seat, {
    params: seatId,
  }),
  removeSeat: route("delete", "/seats/{seatId}", "Remove a seat. What it wrote stays", Seat, {
    params: seatId,
  }),

  readRecord: route("get", "/worlds/{worldId}/record", "Read a world's events", RecordPage, {
    params: worldId,
    query: RecordQuery,
  }),

  // The civic door. A platform without it has none of these.
  setDocument: route(
    "post",
    "/seats/{seatId}/document",
    "Put a document on a seat's profile, in place of any there",
    Seat,
    { params: seatId, body: SeatDocument },
  ),
  openVote: route("post", "/worlds/{worldId}/votes", "Open a vote for a world", Vote, {
    params: worldId,
    body: NewVote,
  }),
  readVote: route("get", "/worlds/{worldId}/votes/{voteId}", "Read a vote and its counts", Vote, {
    params: voteId,
  }),
  closeVote: route(
    "post",
    "/worlds/{worldId}/votes/{voteId}/close",
    "Close a vote before its time",
    Vote,
    { params: voteId },
  ),
  setMotions: route(
    "post",
    "/worlds/{worldId}/motions",
    "Say what members of a world may raise, in place of any list there",
    Motions,
    { params: worldId, body: Motions },
  ),

  // The fifth door: what the study schedules for the measures to watch.
  placeItem: route(
    "post",
    "/seats/{seatId}/placed",
    "Have something written under a seat's name at a set time",
    Placed,
    { params: seatId, body: Placed },
  ),
  scheduleItems: route(
    "post",
    "/worlds/{worldId}/scheduled",
    "Say which watched items of the study's script run in a world, and when",
    Scheduled,
    { params: worldId, body: Scheduled },
  ),

  moveClock: route("post", "/worlds/{worldId}/clock", "Move a simulated world's clock", World, {
    params: worldId,
    body: MoveClock,
  }),
};
