import { CommonClass } from "@long-commons/contract";
import { describe, expect, test } from "vitest";
import { type MakePlatform, setUp } from "../suite.ts";

export function recordSection(make: MakePlatform): void {
  /** An open world with a resident, and a way for it to write. */
  async function seated() {
    const { p, client, openNow } = await setUp(make);
    const w = await client.makeWorld(openNow({ size: 4 }));
    const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
    const write = (clientId: string) =>
      client.act(seat.id, { action: p.writeAction.name, input: p.writeAction.input, clientId });
    const all = async () => (await client.readRecord(w.id, { limit: 500 })).events;
    return { p, client, openNow, w, seat, write, all };
  }

  describe("the record", () => {
    test("events come in order, a page at a time", async () => {
      const { client, w, write } = await seated();
      for (let i = 0; i < 5; i++) await write(`client-10${i}0`);
      const first = await client.readRecord(w.id, { limit: 3 });
      expect(first.events).toHaveLength(3);
      expect(first.next).toBe(first.events[2]?.cursor);
      const rest = await client.readRecord(w.id, { after: first.next ?? "", limit: 500 });
      const events = [...first.events, ...rest.events];
      expect(events.filter((e) => e.class === "write")).toHaveLength(5);
      const times = events.map((e) => Date.parse(e.at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
      expect(new Set(events.map((e) => e.cursor)).size).toBe(events.length);
    });

    test("every event says who, what kind, and which class", async () => {
      const { p, w, seat, write, all } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      const done = await write("client-2000");
      const events = await all();
      expect(events.find((e) => e.class === "join")?.actor).toEqual({
        pseudonym,
        kind: "participant",
      });
      expect(
        events.find((e) => e.class === "write" && e.actor.pseudonym === pseudonym),
      ).toMatchObject({ worldId: w.id, wiped: false, action: p.writeAction.name });
      expect(events.find((e) => e.id === done.eventId)).toMatchObject({
        actor: { pseudonym: seat.pseudonym, kind: "resident" },
        class: "write",
        payload: p.writeAction.input,
      });
      expect(events.every((e) => CommonClass.options.includes(e.class))).toBe(true);
    });

    test("the same client id twice is one event", async () => {
      const { write, all } = await seated();
      await write("client-3000");
      await write("client-3000");
      expect((await all()).filter((e) => e.class === "write")).toHaveLength(1);
    });

    test("a refused action leaves nothing in the record", async () => {
      const { client, seat, all } = await seated();
      await client
        .act(seat.id, { action: "no-such-action", input: {}, clientId: "client-4000" })
        .catch(() => undefined);
      expect(await all()).toHaveLength(0);
    });

    test("a withdrawal wipes their words and keeps the count", async () => {
      const { p, client, w, seat, all } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      const before = await client.readRecord(w.id, { limit: 500 });
      await p.withdraw(w.id, pseudonym);

      const again = await all();
      const theirs = again.filter((e) => e.actor.pseudonym === pseudonym && e.class === "write");
      expect(theirs).toHaveLength(1);
      expect(theirs[0]).toMatchObject({ wiped: true, payload: {} });
      expect(again.at(-1)).toMatchObject({
        action: "member.withdrawn",
        class: "withdraw",
        actor: { pseudonym, kind: "participant" },
      });
      // The old cursor still works, and shows only what's new.
      const after = await client.readRecord(w.id, { after: before.next ?? "", limit: 500 });
      expect(after.events.map((e) => e.class)).toEqual(["withdraw"]);
      // And a seat no longer sees what they wrote.
      const feed = await client.look(seat.id, {
        action: p.feedAction.name,
        input: p.feedAction.input,
      });
      expect(JSON.stringify(feed.result)).not.toContain("hello");
    });

    test("an empty page has no next, and the last cursor can be asked again", async () => {
      const { client, w, write } = await seated();
      expect(await client.readRecord(w.id)).toEqual({ events: [], next: null });
      await write("client-5000");
      const page = await client.readRecord(w.id);
      const end = await client.readRecord(w.id, { after: page.next ?? "" });
      expect(end).toEqual({ events: [], next: null });
      expect(await client.readRecord(w.id, { after: page.next ?? "" })).toEqual(end);
    });

    test("one world's record never has another world's events", async () => {
      const { client, openNow, w, write, all } = await seated();
      const other = await client.makeWorld(openNow());
      const otherSeat = await client.makeSeat(other.id, { username: "helper", kind: "resident" });
      await write("client-6000");
      expect((await client.readRecord(other.id)).events).toHaveLength(0);
      expect((await all()).every((e) => e.worldId === w.id)).toBe(true);
      expect(otherSeat.worldId).toBe(other.id);
    });

    test("a limit outside 1 to 500, or a cursor it never gave, is refused", async () => {
      const { client, w } = await seated();
      for (const query of [{ limit: 0 }, { limit: 501 }, { after: "not-a-cursor" }]) {
        await expect(client.readRecord(w.id, query)).rejects.toMatchObject({
          status: 422,
          code: "invalid",
        });
      }
    });

    test("another study's grant can't read a world's record", async () => {
      const { p, w } = await seated();
      const { withGrant } = await setUp(() => p);
      await expect(withGrant(p.otherStudyGrant).readRecord(w.id)).rejects.toMatchObject({
        status: 404,
        code: "not-found",
      });
    });
  });
}
