import {
  type About,
  ActRequest,
  BASE_PATH,
  CONTRACT_VERSION,
  LookRequest,
  Motions,
  MoveClock,
  NewJoinLink,
  NewSeat,
  NewVote,
  NewWorld,
  Placed,
  RecordQuery,
  type Refusal,
  Scheduled,
  SeatDocument,
} from "@long-commons/contract";
import { Hono } from "hono";
import type { z } from "zod";
import { Refused, Store } from "./store.ts";

const GRANT_PREFIX = "fake_grant_";

export interface FakePlatform {
  /** Serves the contract under /commons/v0. */
  app: Hono<Env>;
  /** Makes a grant for a study, as a researcher would on a real platform. */
  grantFor(study: string): string;
  now(): Date;
  addParticipant(worldId: string): { pseudonym: string };
  followJoinLink(url: string): { pseudonym: string; worldId: string };
  participantActs(
    worldId: string,
    pseudonym: string,
    action: string,
    input: Record<string, unknown>,
  ): void;
  withdraw(worldId: string, pseudonym: string): void;
}

type Env = { Variables: { study: string } };

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Refused(422, "invalid", first ? first.message : "The request doesn't fit.");
  }
  return result.data;
}

/** A small forum in memory that offers the Long Commons contract. For tests and for building. */
export function createFakePlatform(
  opts: {
    /** The platform's present starts here and runs on at the machine's pace. */
    start?: Date;
    /** Or the platform's present is whatever this says, for tests that move it. */
    clock?: () => Date;
    /** False for a platform like one that hasn't built the moved clock. */
    clockDoor?: boolean;
    /** False for a platform without documents, votes, and motions. */
    civicDoor?: boolean;
    /** False for a platform that places and schedules nothing for a study to watch. */
    scheduledDoor?: boolean;
  } = {},
): FakePlatform {
  const clockDoor = opts.clockDoor ?? true;
  const civicDoor = opts.civicDoor ?? true;
  const scheduledDoor = opts.scheduledDoor ?? true;
  const store = new Store({ ...opts, simulatedWorlds: clockDoor, civic: civicDoor });
  const grants = new Set<string>();
  const app = new Hono<Env>().basePath(BASE_PATH);

  app.onError((error, c) => {
    if (error instanceof Refused) {
      const refusal: Refusal = { error: error.code, message: error.message };
      return c.json(refusal, error.status);
    }
    throw error;
  });

  // The grant is checked before anything else, so a refusal here says nothing about what exists.
  app.use(async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const grant = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (!grants.has(grant)) {
      throw new Refused(401, "no-grant", "Send a commons grant as a bearer token.");
    }
    c.set("study", grant.slice(GRANT_PREFIX.length));
    await next();
  });

  const body = async (c: { req: { json(): Promise<unknown> } }) => c.req.json().catch(() => ({}));

  app.get("/about", (c) => {
    const about: About = {
      contract: CONTRACT_VERSION,
      platform: "fake-platform",
      doors: {
        worlds: true,
        seats: true,
        record: true,
        clock: clockDoor,
        civic: civicDoor,
        scheduled: scheduledDoor,
      },
    };
    return c.json(about);
  });

  app.post("/worlds", async (c) =>
    c.json(store.makeWorld(c.var.study, parse(NewWorld, await body(c)))),
  );
  app.get("/worlds/:worldId", (c) => c.json(store.readWorld(c.var.study, c.req.param("worldId"))));
  app.post("/worlds/:worldId/pause", (c) =>
    c.json(store.pauseWorld(c.var.study, c.req.param("worldId"))),
  );
  app.post("/worlds/:worldId/resume", (c) =>
    c.json(store.resumeWorld(c.var.study, c.req.param("worldId"))),
  );
  app.post("/worlds/:worldId/close", (c) =>
    c.json(store.closeWorld(c.var.study, c.req.param("worldId"))),
  );
  app.post("/join-links", async (c) =>
    c.json(store.makeJoinLink(c.var.study, parse(NewJoinLink, await body(c)))),
  );

  app.post("/worlds/:worldId/seats", async (c) =>
    c.json(store.makeSeat(c.var.study, c.req.param("worldId"), parse(NewSeat, await body(c)))),
  );
  app.get("/seats/:seatId/catalog", (c) =>
    c.json(store.readCatalog(c.var.study, c.req.param("seatId"))),
  );
  app.post("/seats/:seatId/act", async (c) =>
    c.json(store.act(c.var.study, c.req.param("seatId"), parse(ActRequest, await body(c)))),
  );
  app.post("/seats/:seatId/look", async (c) =>
    c.json(store.look(c.var.study, c.req.param("seatId"), parse(LookRequest, await body(c)))),
  );
  app.post("/seats/:seatId/pause", (c) =>
    c.json(store.pauseSeat(c.var.study, c.req.param("seatId"), true)),
  );
  app.post("/seats/:seatId/resume", (c) =>
    c.json(store.pauseSeat(c.var.study, c.req.param("seatId"), false)),
  );
  app.delete("/seats/:seatId", (c) => c.json(store.removeSeat(c.var.study, c.req.param("seatId"))));

  app.get("/worlds/:worldId/record", (c) => {
    const { after, limit } = parse(RecordQuery, c.req.query());
    return c.json(
      store.readRecord(c.var.study, c.req.param("worldId"), {
        limit,
        ...(after !== undefined ? { after } : {}),
      }),
    );
  });

  // The same for the civic door.
  if (civicDoor) {
    app.post("/seats/:seatId/document", async (c) =>
      c.json(
        store.setDocument(c.var.study, c.req.param("seatId"), parse(SeatDocument, await body(c))),
      ),
    );
    app.post("/worlds/:worldId/votes", async (c) =>
      c.json(store.openVote(c.var.study, c.req.param("worldId"), parse(NewVote, await body(c)))),
    );
    app.get("/worlds/:worldId/votes/:voteId", (c) =>
      c.json(store.readVote(c.var.study, c.req.param("worldId"), c.req.param("voteId"))),
    );
    app.post("/worlds/:worldId/votes/:voteId/close", (c) =>
      c.json(store.closeVote(c.var.study, c.req.param("worldId"), c.req.param("voteId"))),
    );
    app.post("/worlds/:worldId/motions", async (c) =>
      c.json(
        store.setMotions(
          c.var.study,
          c.req.param("worldId"),
          parse(Motions, await body(c)).motions,
        ),
      ),
    );
  }

  if (scheduledDoor) {
    app.post("/seats/:seatId/placed", async (c) =>
      c.json(store.placeItem(c.var.study, c.req.param("seatId"), parse(Placed, await body(c)))),
    );
    app.post("/worlds/:worldId/scheduled", async (c) =>
      c.json(
        store.scheduleItems(
          c.var.study,
          c.req.param("worldId"),
          parse(Scheduled, await body(c)).items,
        ),
      ),
    );
  }

  // A platform without the clock door has no such route at all.
  if (clockDoor) {
    app.post("/worlds/:worldId/clock", async (c) =>
      c.json(
        store.moveClock(c.var.study, c.req.param("worldId"), parse(MoveClock, await body(c)).to),
      ),
    );
  }

  return {
    app,
    grantFor(study) {
      const grant = GRANT_PREFIX + study;
      grants.add(grant);
      return grant;
    },
    now: () => store.now(),
    addParticipant: (worldId) => store.addParticipant(worldId),
    followJoinLink: (url) => store.followJoinLink(url),
    participantActs: (worldId, pseudonym, action, input) =>
      store.participantActs(worldId, pseudonym, action, input),
    withdraw: (worldId, pseudonym) => store.withdraw(worldId, pseudonym),
  };
}
