import type { CommonsClient, Seat, World } from "@long-commons/contract";
import { describe, expect, test } from "vitest";
import type { PlatformUnderTest } from "../harness.ts";
import { type MakePlatform, setUp } from "../suite.ts";

/** How many times a platform's own reply mentions a word. */
function mentions(result: unknown, word: string): number {
  return JSON.stringify(result).split(word).length - 1;
}

export function seatsSection(make: MakePlatform): void {
  /** An open world with one resident seated in it. */
  async function seated(): Promise<{
    p: PlatformUnderTest;
    client: CommonsClient;
    w: World;
    seat: Seat;
    openNow: Awaited<ReturnType<typeof setUp>>["openNow"];
    write(clientId: string): ReturnType<CommonsClient["act"]>;
    feed(seatId?: string): Promise<unknown>;
  }> {
    const { p, client, openNow } = await setUp(make);
    const w = await client.makeWorld(openNow());
    const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
    return {
      p,
      client,
      w,
      seat,
      openNow,
      write: (clientId) =>
        client.act(seat.id, { action: p.writeAction.name, input: p.writeAction.input, clientId }),
      feed: async (seatId = seat.id) =>
        (await client.look(seatId, { action: p.feedAction.name, input: p.feedAction.input }))
          .result,
    };
  }

  describe("seats", () => {
    test("a seat is made as asked", async () => {
      const { w, seat } = await seated();
      expect(seat).toMatchObject({
        worldId: w.id,
        username: "helper",
        kind: "resident",
        paused: false,
      });
      expect(seat.pseudonym).not.toBe("helper");
    });

    test("a seat doesn't count toward the world's size", async () => {
      const { client, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow({ size: 1 }));
      await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      await client.makeSeat(w.id, { username: "someone", kind: "stand-in" });
      expect(await client.readWorld(w.id)).toMatchObject({ people: 0, seats: 2, state: "open" });
    });

    test("every action in the catalog has a class and a schema", async () => {
      const { client, seat, p } = await seated();
      const catalog = await client.readCatalog(seat.id);
      expect(catalog.some((a) => a.class === "write" && a.kind === "act")).toBe(true);
      expect(catalog.some((a) => a.class === "look" && a.kind === "look")).toBe(true);
      expect(catalog.map((a) => a.name)).toContain(p.writeAction.name);
      expect(catalog.map((a) => a.name)).toContain(p.feedAction.name);
      expect(new Set(catalog.map((a) => a.name)).size).toBe(catalog.length);
    });

    test("what a seat writes, a seat can see", async () => {
      const { write, feed } = await seated();
      expect(mentions(await feed(), "hello")).toBe(0);
      await write("client-0001");
      expect(mentions(await feed(), "hello")).toBe(1);
    });

    test("the same client id twice happens once", async () => {
      const { write, feed } = await seated();
      const first = await write("client-0002");
      const second = await write("client-0002");
      expect(second.eventId).toBe(first.eventId);
      expect(mentions(await feed(), "hello")).toBe(1);
      await write("client-0003");
      expect(mentions(await feed(), "hello")).toBe(2);
    });

    test("an unknown action, or input that doesn't fit, is refused", async () => {
      const { client, seat, p, feed } = await seated();
      await expect(
        client.act(seat.id, { action: "no-such-action", input: {}, clientId: "client-0004" }),
      ).rejects.toMatchObject({ status: 422, code: "unknown-action" });
      await expect(
        client.act(seat.id, { action: p.writeAction.name, input: {}, clientId: "client-0005" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
      await expect(
        client.look(seat.id, { action: "no-such-action", input: {} }),
      ).rejects.toMatchObject({ status: 422, code: "unknown-action" });
      expect(mentions(await feed(), "hello")).toBe(0);
    });

    test("a seat can't act before its world opens", async () => {
      const { p, client, inTheFuture } = await setUp(make);
      const w = await client.makeWorld(inTheFuture());
      const seat = await client.makeSeat(w.id, { username: "early", kind: "resident" });
      await expect(
        client.act(seat.id, {
          action: p.writeAction.name,
          input: p.writeAction.input,
          clientId: "client-0006",
        }),
      ).rejects.toMatchObject({ status: 409, code: "world-not-open" });
    });

    test("a seat can't act while its world is paused, or after it closes", async () => {
      const { client, w, write } = await seated();
      await client.pauseWorld(w.id);
      await expect(write("client-0007")).rejects.toMatchObject({
        status: 409,
        code: "world-paused",
      });
      await client.resumeWorld(w.id);
      await write("client-0008");
      await client.closeWorld(w.id);
      await expect(write("client-0009")).rejects.toMatchObject({
        status: 409,
        code: "world-closed",
      });
      await expect(
        client.makeSeat(w.id, { username: "late", kind: "resident" }),
      ).rejects.toMatchObject({ status: 409, code: "world-closed" });
    });

    test("a paused seat can't act or look until it's resumed", async () => {
      const { client, seat, write, feed } = await seated();
      expect((await client.pauseSeat(seat.id)).paused).toBe(true);
      await expect(write("client-0010")).rejects.toMatchObject({
        status: 409,
        code: "seat-paused",
      });
      await expect(feed()).rejects.toMatchObject({ status: 409, code: "seat-paused" });
      expect((await client.resumeSeat(seat.id)).paused).toBe(false);
      await write("client-0011");
      expect(mentions(await feed(), "hello")).toBe(1);
    });

    test("a seat can name an owner who is in the world", async () => {
      const { client, p, w } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      const delegate = await client.makeSeat(w.id, {
        username: "delegate",
        kind: "resident",
        owner: pseudonym,
      });
      expect(delegate.owner).toBe(pseudonym);
      await expect(
        client.makeSeat(w.id, { username: "d2", kind: "resident", owner: "nobody" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("two seats in one world can't share a username", async () => {
      const { client, w, openNow } = await seated();
      await expect(
        client.makeSeat(w.id, { username: "helper", kind: "stand-in" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
      const other = await client.makeWorld(openNow());
      await client.makeSeat(other.id, { username: "helper", kind: "resident" });
    });

    test("a removed seat can't act, and what it wrote stays", async () => {
      const { client, w, seat, write, feed } = await seated();
      const watcher = await client.makeSeat(w.id, { username: "watcher", kind: "stand-in" });
      await write("client-0012");
      await client.removeSeat(seat.id);
      await expect(write("client-0013")).rejects.toMatchObject({ status: 404, code: "not-found" });
      expect(mentions(await feed(watcher.id), "hello")).toBe(1);
      expect((await client.readWorld(w.id)).seats).toBe(1);
    });

    test("another study's grant can't use a seat", async () => {
      const { p, seat } = await seated();
      const { withGrant } = await setUp(() => p);
      await expect(withGrant(p.otherStudyGrant).readCatalog(seat.id)).rejects.toMatchObject({
        status: 404,
        code: "not-found",
      });
    });

    test("what a person writes, a seat can see", async () => {
      const { p, w, feed } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      expect(mentions(await feed(), "hello")).toBe(1);
    });
  });
}
