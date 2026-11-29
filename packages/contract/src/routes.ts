import { createRoute, z } from "@hono/zod-openapi";
import {
  About,
  ActRequest,
  ActResult,
  CatalogAction,
  JoinLink,
  LookRequest,
  LookResult,
  NewJoinLink,
  NewSeat,
  NewWorld,
  RecordPage,
  Refusal,
  Seat,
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

  moveClock: route("post", "/worlds/{worldId}/clock", "Move a simulated world's clock", World, {
    params: worldId,
    body: MoveClock,
  }),
};
