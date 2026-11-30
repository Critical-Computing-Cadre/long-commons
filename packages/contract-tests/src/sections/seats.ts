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
    write(clientId: string, seatId?: string): ReturnType<CommonsClient["act"]>;
    /**
     * How many more times the feed says "hello" than when the world was set up. A platform may
     * show a post's text more than once, so tests compare these numbers with each other.
     */
    hellos(seatId?: string): Promise<number>;
  }> {
    const { p, client, openNow } = await setUp(make);
    const w = await client.makeWorld(openNow());
    const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
    const feed = async (seatId: string) =>
      mentions(
        (await client.look(seatId, { action: p.feedAction.name, input: p.feedAction.input }))
          .result,
        "hello",
      );
    const before = await feed(seat.id);
    return {
      p,
      client,
      w,
      seat,
      openNow,
      write: (clientId, seatId = seat.id) =>
        client.act(seatId, { action: p.writeAction.name, input: p.writeAction.input, clientId }),
      hellos: async (seatId = seat.id) => (await feed(seatId)) - before,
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
      await client.makeSeat(w.id, { username: "someone", kind: "resident" });
      expect(await client.readWorld(w.id)).toMatchObject({ people: 0, seats: 2, state: "open" });
    });

    test("a stand-in is refused in a world that isn't simulated", async () => {
      const { client, w } = await seated();
      await expect(
        client.makeSeat(w.id, { username: "someone", kind: "stand-in" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
      expect((await client.readWorld(w.id)).seats).toBe(1);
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
      const { write, hellos } = await seated();
      expect(await hellos()).toBe(0);
      await write("client-0001");
      expect(await hellos()).toBeGreaterThan(0);
    });

    test("the same client id twice happens once", async () => {
      const { write, hellos } = await seated();
      const first = await write("client-0002");
      const once = await hellos();
      const second = await write("client-0002");
      expect(second).toEqual(first);
      expect(await hellos()).toBe(once);
      await write("client-0003");
      expect(await hellos()).toBe(once * 2);
    });

    test("a repeat still returns the first result after the seat is paused", async () => {
      const { client, seat, write } = await seated();
      const first = await write("client-0020");
      await client.pauseSeat(seat.id);
      expect(await write("client-0020")).toEqual(first);
      await expect(write("client-0021")).rejects.toMatchObject({ code: "seat-paused" });
    });

    test("a repeat still returns the first result after the world closes", async () => {
      const { client, w, write } = await seated();
      const first = await write("client-0022");
      await client.closeWorld(w.id);
      expect(await write("client-0022")).toEqual(first);
    });

    test("client ids belong to a seat: two seats can use the same one", async () => {
      const { client, w, write, hellos } = await seated();
      const other = await client.makeSeat(w.id, { username: "second", kind: "resident" });
      const first = await write("client-0023");
      const once = await hellos();
      const second = await write("client-0023", other.id);
      expect(second.eventId).not.toBe(first.eventId);
      expect(await hellos()).toBe(once * 2);
    });

    test("an unknown action, or input that doesn't fit, is refused", async () => {
      const { client, seat, p, hellos } = await seated();
      await expect(
        client.act(seat.id, { action: "no-such-action", input: {}, clientId: "client-0004" }),
      ).rejects.toMatchObject({ status: 422, code: "unknown-action" });
      await expect(
        client.act(seat.id, { action: p.writeAction.name, input: {}, clientId: "client-0005" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
      await expect(
        client.look(seat.id, { action: "no-such-action", input: {} }),
      ).rejects.toMatchObject({ status: 422, code: "unknown-action" });
      expect(await hellos()).toBe(0);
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
      const { client, seat, write, hellos } = await seated();
      expect((await client.pauseSeat(seat.id)).paused).toBe(true);
      await expect(write("client-0010")).rejects.toMatchObject({
        status: 409,
        code: "seat-paused",
      });
      await expect(hellos()).rejects.toMatchObject({ status: 409, code: "seat-paused" });
      expect((await client.resumeSeat(seat.id)).paused).toBe(false);
      await write("client-0011");
      expect(await hellos()).toBeGreaterThan(0);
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

    test("in a simulated world a stand-in can own a seat", async () => {
      const { client, inTheFuture } = await setUp(make);
      if (!(await client.about()).doors.clock) return;
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      const person = await client.makeSeat(w.id, { username: "neighbour", kind: "stand-in" });
      const delegate = await client.makeSeat(w.id, {
        username: "delegate",
        kind: "resident",
        owner: person.pseudonym,
      });
      expect(delegate.owner).toBe(person.pseudonym);
    });

    test("someone who withdrew can't act again, or be named as an owner", async () => {
      const { client, p, w } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.withdraw(w.id, pseudonym);
      await expect(
        p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input),
      ).rejects.toThrow();
      await expect(
        client.makeSeat(w.id, { username: "delegate", kind: "resident", owner: pseudonym }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("two seats in one world can't share a username", async () => {
      const { client, w, openNow } = await seated();
      await expect(
        client.makeSeat(w.id, { username: "helper", kind: "resident" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
      const other = await client.makeWorld(openNow());
      await client.makeSeat(other.id, { username: "helper", kind: "resident" });
    });

    test("a removed seat can't act, and what it wrote stays", async () => {
      const { client, w, seat, write, hellos } = await seated();
      const watcher = await client.makeSeat(w.id, { username: "watcher", kind: "resident" });
      await write("client-0012");
      const once = await hellos(watcher.id);
      expect(once).toBeGreaterThan(0);
      await client.removeSeat(seat.id);
      await expect(write("client-0013")).rejects.toMatchObject({ status: 404, code: "not-found" });
      expect(await hellos(watcher.id)).toBe(once);
      expect((await client.readWorld(w.id)).seats).toBe(1);
    });

    test("what a person writes, a seat can see", async () => {
      const { p, w, hellos } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      expect(await hellos()).toBeGreaterThan(0);
    });
  });
}
