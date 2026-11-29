import { describe, expect, type TestContext, test } from "vitest";
import { hoursAfter, type MakePlatform, setUp } from "../suite.ts";

export function clockSection(make: MakePlatform): void {
  /** A platform with the clock door, or the test is skipped: the door is optional. */
  async function withClock(ctx: TestContext) {
    const t = await setUp(make);
    if (!(await t.client.about()).doors.clock) ctx.skip("This platform has no clock door.");
    return t;
  }
  const at = (time: string) => Date.parse(time);

  describe("the moved clock", () => {
    test("a world with real people can't have its clock moved", async (ctx) => {
      const { client, openNow } = await withClock(ctx);
      const w = await client.makeWorld(openNow());
      const later = hoursAfter(w.opensAt, 1);
      await expect(client.moveClock(w.id, later)).rejects.toMatchObject({
        status: 409,
        code: "not-simulated",
      });
      expect(at((await client.readWorld(w.id)).now)).toBeLessThan(at(later));
    });

    test("a simulated world starts at its opening and stays there", async (ctx) => {
      const { client, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      expect(w).toMatchObject({ simulated: true, state: "open" });
      expect(at(w.now)).toBe(at(w.opensAt));
      expect(at((await client.readWorld(w.id)).now)).toBe(at(w.opensAt));
    });

    test("a simulated world takes no real people", async (ctx) => {
      const { client, p, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      await expect(p.addParticipant(w.id)).rejects.toThrow();
      expect((await client.readWorld(w.id)).people).toBe(0);
    });

    test("moving the clock makes what was due happen, at its own time", async (ctx) => {
      const { client, p, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      const to = hoursAfter(w.opensAt, 7);
      const moved = await client.moveClock(w.id, to);
      expect(at(moved.now)).toBe(at(to));
      const cast = (await client.readRecord(w.id, { limit: 500 })).events.filter(
        (e) => e.actor.kind === "cast",
      );
      const times = cast.map((e) => at(e.at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times.every((time) => time <= at(to))).toBe(true);
      if (p.scheduled) {
        const due = p.scheduled.hoursAfterOpen.filter((hours) => hours <= 7);
        expect(times).toEqual(due.map((hours) => at(hoursAfter(w.opensAt, hours))));
      }
      // Moving to the same time again changes nothing.
      await client.moveClock(w.id, to);
      const again = (await client.readRecord(w.id, { limit: 500 })).events;
      expect(again.filter((e) => e.actor.kind === "cast")).toHaveLength(cast.length);
    });

    test("it can't go backwards", async (ctx) => {
      const { client, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      await client.moveClock(w.id, hoursAfter(w.opensAt, 5));
      await expect(client.moveClock(w.id, hoursAfter(w.opensAt, 4))).rejects.toMatchObject({
        status: 409,
        code: "clock-backwards",
      });
      expect(at((await client.readWorld(w.id)).now)).toBe(at(hoursAfter(w.opensAt, 5)));
    });

    test("arrivals close, and the world closes, by its own clock", async (ctx) => {
      const { client, p, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      const write = (clientId: string) =>
        client.act(seat.id, { action: p.writeAction.name, input: p.writeAction.input, clientId });
      expect((await client.moveClock(w.id, hoursAfter(w.opensAt, 13))).state).toBe("running");
      await write("client-7000");
      expect((await client.moveClock(w.id, w.closesAt)).state).toBe("closed");
      await expect(write("client-7001")).rejects.toMatchObject({
        status: 409,
        code: "world-closed",
      });
    });

    test("a seat's actions are stamped with the world's time", async (ctx) => {
      const { client, p, inTheFuture } = await withClock(ctx);
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "stand-in" });
      const to = hoursAfter(w.opensAt, 3);
      await client.moveClock(w.id, to);
      const done = await client.act(seat.id, {
        action: p.writeAction.name,
        input: p.writeAction.input,
        clientId: "client-7002",
      });
      const event = (await client.readRecord(w.id, { limit: 500 })).events.find(
        (e) => e.id === done.eventId,
      );
      expect(at(event?.at ?? "")).toBe(at(to));
      expect(event?.actor.kind).toBe("stand-in");
    });

    test("two simulated worlds keep their own time", async (ctx) => {
      const { client, inTheFuture } = await withClock(ctx);
      const a = await client.makeWorld(inTheFuture({ simulated: true }));
      const b = await client.makeWorld(inTheFuture({ simulated: true }));
      await client.moveClock(a.id, hoursAfter(a.opensAt, 30));
      expect(at((await client.readWorld(b.id)).now)).toBe(at(b.opensAt));
    });
  });
}
