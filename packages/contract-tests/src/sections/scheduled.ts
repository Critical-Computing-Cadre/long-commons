import { describe, expect, type TestContext, test } from "vitest";
import { hoursAfter, type MakePlatform, setUp } from "../suite.ts";

export function scheduledSection(make: MakePlatform): void {
  /** A platform with the fifth door and a clock to move, or the test is skipped. */
  async function withScheduled(ctx: TestContext) {
    const t = await setUp(make);
    const about = await t.client.about();
    if (!about.doors.scheduled || !about.doors.clock || !t.p.watchable) {
      ctx.skip("This platform has no scheduled door, or no clock to test it with.");
      throw new Error("skipped");
    }
    const w = await t.client.makeWorld(t.inTheFuture({ simulated: true }));
    const seat = await t.client.makeSeat(w.id, { username: "helper", kind: "resident" });
    const watched = async () =>
      (await t.client.readRecord(w.id, { limit: 500 })).events.filter(
        (event) => event.watched !== undefined,
      );
    return { ...t, w, seat, watched, watchable: t.p.watchable };
  }

  describe("scheduled and watched items", () => {
    test("a placed item appears under the seat's name at its time, marked as watched", async (ctx) => {
      const { client, p, w, seat, watched } = await withScheduled(ctx);
      const at = hoursAfter(w.opensAt, 5);
      const placed = await client.placeItem(seat.id, { id: "v01", at, text: "hello, placed" });
      expect(placed).toEqual({ id: "v01", at, text: "hello, placed" });
      await client.moveClock(w.id, hoursAfter(w.opensAt, 4));
      expect(await watched()).toEqual([]);
      await client.moveClock(w.id, hoursAfter(w.opensAt, 6));
      const events = await watched();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        watched: "v01",
        class: "write",
        actor: { pseudonym: seat.pseudonym, kind: "resident" },
      });
      expect(Date.parse(events[0]?.at ?? "")).toBe(Date.parse(at));
      const reader = await client.makeSeat(w.id, { username: "neighbour", kind: "stand-in" });
      const feed = await client.look(reader.id, {
        action: p.feedAction.name,
        input: p.feedAction.input,
      });
      expect(JSON.stringify(feed.result)).toContain("hello, placed");
    });

    test("the same id placed twice is written once", async (ctx) => {
      const { client, w, seat, watched } = await withScheduled(ctx);
      const item = { id: "v01", at: hoursAfter(w.opensAt, 2), text: "hello, once" };
      await client.placeItem(seat.id, item);
      await client.placeItem(seat.id, item);
      await client.moveClock(w.id, hoursAfter(w.opensAt, 3));
      await client.moveClock(w.id, hoursAfter(w.opensAt, 4));
      expect(await watched()).toHaveLength(1);
    });

    test("an item due while its seat is paused, or after it's removed, is never written", async (ctx) => {
      const { client, w, seat, watched } = await withScheduled(ctx);
      const other = await client.makeSeat(w.id, { username: "helper-2", kind: "resident" });
      await client.placeItem(seat.id, { id: "v01", at: hoursAfter(w.opensAt, 2), text: "hello" });
      await client.placeItem(other.id, { id: "v02", at: hoursAfter(w.opensAt, 2), text: "hello" });
      await client.pauseSeat(seat.id);
      await client.removeSeat(other.id);
      await client.moveClock(w.id, hoursAfter(w.opensAt, 3));
      await client.resumeSeat(seat.id);
      await client.moveClock(w.id, hoursAfter(w.opensAt, 5));
      expect(await watched()).toEqual([]);
    });

    test("nothing placed or scheduled is written while its world is paused, or after it's closed early", async (ctx) => {
      const { client, inTheFuture, watchable } = await withScheduled(ctx);
      for (const stop of ["pause", "close"] as const) {
        const w = await client.makeWorld(inTheFuture({ simulated: true }));
        const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
        const at = hoursAfter(w.opensAt, 5);
        await client.placeItem(seat.id, { id: "v-placed", at, text: "hello" });
        await client.scheduleItems(w.id, [{ id: watchable[0], at }]);
        await client.moveClock(w.id, hoursAfter(w.opensAt, 4));
        if (stop === "pause") await client.pauseWorld(w.id);
        else await client.closeWorld(w.id);
        await client.moveClock(w.id, hoursAfter(w.opensAt, 6));
        if (stop === "pause") await client.resumeWorld(w.id);
        await client.moveClock(w.id, hoursAfter(w.opensAt, 8)).catch(() => {});
        const seen = (await client.readRecord(w.id, { limit: 500 })).events.filter(
          (event) => event.watched !== undefined,
        );
        expect([stop, seen]).toEqual([stop, []]);
      }
    });

    test("an item can't be placed for a time after its world closes", async (ctx) => {
      const { client, w, seat } = await withScheduled(ctx);
      await expect(
        client.placeItem(seat.id, { id: "v01", at: hoursAfter(w.closesAt, 1), text: "hello" }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("the study's own items run when scheduled, marked as watched, and not otherwise", async (ctx) => {
      const { client, w, watched, watchable } = await withScheduled(ctx);
      const [first] = watchable;
      const at = hoursAfter(w.opensAt, 3);
      expect(await client.scheduleItems(w.id, [{ id: first, at }])).toEqual([{ id: first, at }]);
      await client.moveClock(w.id, hoursAfter(w.opensAt, 10));
      const events = await watched();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ watched: first, class: "write", actor: { kind: "cast" } });
      expect(Date.parse(events[0]?.at ?? "")).toBe(Date.parse(at));
    });

    test("an item the study's script doesn't have can't be scheduled", async (ctx) => {
      const { client, w } = await withScheduled(ctx);
      await expect(
        client.scheduleItems(w.id, [{ id: "no-such-item", at: hoursAfter(w.opensAt, 3) }]),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("another study's grant can't place or schedule anything", async (ctx) => {
      const { p, withGrant, w, seat, watchable } = await withScheduled(ctx);
      const other = withGrant(p.otherStudyGrant);
      const at = hoursAfter(w.opensAt, 3);
      await expect(other.placeItem(seat.id, { id: "v01", at, text: "x" })).rejects.toMatchObject({
        status: 404,
      });
      await expect(other.scheduleItems(w.id, [{ id: watchable[0], at }])).rejects.toMatchObject({
        status: 404,
      });
    });
  });
}
