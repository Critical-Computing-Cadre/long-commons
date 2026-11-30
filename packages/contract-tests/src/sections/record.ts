import { CommonClass, type RecordEvent } from "@long-commons/contract";
import { describe, expect, test } from "vitest";
import { type MakePlatform, setUp } from "../suite.ts";

export function recordSection(make: MakePlatform): void {
  /**
   * An open world with a resident. A platform may already have recorded things by now (a seat
   * being made, a cast post at opening), so every test looks only at what comes after `start`.
   */
  async function seated() {
    const { p, client, openNow } = await setUp(make);
    const w = await client.makeWorld(openNow({ size: 4 }));
    const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
    const readAll = async (worldId: string, after?: string) => {
      const events: RecordEvent[] = [];
      let cursor = after;
      for (;;) {
        const page = await client.readRecord(worldId, {
          limit: 500,
          ...(cursor !== undefined ? { after: cursor } : {}),
        });
        if (page.next === null) return { events, cursor };
        events.push(...page.events);
        cursor = page.next;
      }
    };
    const start = (await readAll(w.id)).cursor;
    const from = (after: string | undefined) => (after !== undefined ? { after } : {});
    return {
      p,
      client,
      openNow,
      w,
      seat,
      start,
      from,
      readAll,
      write: (clientId: string) =>
        client.act(seat.id, { action: p.writeAction.name, input: p.writeAction.input, clientId }),
      /** Everything recorded since the world was set up. */
      since: async () => (await readAll(w.id, start)).events,
      /** The cursor of the newest event. */
      latest: async () => (await readAll(w.id, start)).cursor,
    };
  }

  describe("the record", () => {
    test("events come in order, a page at a time", async () => {
      const { client, w, write, start, from } = await seated();
      for (let i = 0; i < 5; i++) await write(`client-10${i}0`);
      const first = await client.readRecord(w.id, { ...from(start), limit: 3 });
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
      const { p, w, seat, write, since } = await seated();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      const done = await write("client-2000");
      const events = await since();
      expect(events.find((e) => e.class === "join")?.actor).toEqual({
        pseudonym,
        kind: "participant",
      });
      expect(
        events.find((e) => e.class === "write" && e.actor.pseudonym === pseudonym),
      ).toMatchObject({ worldId: w.id, wiped: false });
      expect(events.find((e) => e.id === done.eventId)).toMatchObject({
        actor: { pseudonym: seat.pseudonym, kind: "resident" },
        class: "write",
      });
      // `action` is the platform's own name for what happened. It needn't be the catalog's name
      // for what was asked: a platform may record a post and a comment as one kind of event.
      expect(events.every((e) => e.action.length > 0)).toBe(true);
      expect(events.every((e) => CommonClass.options.includes(e.class))).toBe(true);
    });

    test("the same client id twice is one event", async () => {
      const { write, since } = await seated();
      await write("client-3000");
      await write("client-3000");
      expect((await since()).filter((e) => e.class === "write")).toHaveLength(1);
    });

    test("a refused action leaves nothing in the record", async () => {
      const { client, seat, since } = await seated();
      await client
        .act(seat.id, { action: "no-such-action", input: {}, clientId: "client-4000" })
        .catch(() => undefined);
      expect(await since()).toHaveLength(0);
    });

    test("what a seat sees of a person's writing carries their pseudonym", async () => {
      const { p, client, w, seat } = await seated();
      const feed = async () =>
        JSON.stringify(
          (await client.look(seat.id, { action: p.feedAction.name, input: p.feedAction.input }))
            .result,
        );
      const { pseudonym } = await p.addParticipant(w.id);
      expect(await feed()).not.toContain(pseudonym);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      expect(await feed()).toContain(pseudonym);
    });

    test("a withdrawal takes their events out and leaves one that says so", async () => {
      const { p, client, w, seat, since, latest, readAll } = await seated();
      const feed = async () =>
        JSON.stringify(
          (await client.look(seat.id, { action: p.feedAction.name, input: p.feedAction.input }))
            .result,
        ).split("hello").length;
      const feedBefore = await feed();
      const { pseudonym } = await p.addParticipant(w.id);
      await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
      expect(await feed()).toBeGreaterThan(feedBefore);
      expect((await since()).some((e) => e.actor.pseudonym === pseudonym)).toBe(true);
      const cursor = await latest();
      await p.withdraw(w.id, pseudonym);

      // Everything they did is gone, and one event says they withdrew.
      const theirs = (await since()).filter((e) => e.actor.pseudonym === pseudonym);
      expect(theirs).toEqual([
        expect.objectContaining({
          action: "member.withdrawn",
          class: "withdraw",
          actor: { pseudonym, kind: "participant" },
        }),
      ]);
      // A cursor from before still works, and shows only what's new.
      const after = (await readAll(w.id, cursor)).events;
      expect(after.map((e) => e.class)).toContain("withdraw");
      expect(after.some((e) => e.class === "write")).toBe(false);
      // And a seat no longer sees what they wrote.
      expect(await feed()).toBe(feedBefore);
    });

    test("a reply says what it replies to", async (ctx) => {
      const { p, client, openNow } = await setUp(make);
      if (!p.replyAction) return ctx.skip("This platform's harness has no reply action.");
      const w = await client.makeWorld(openNow());
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      const wrote = await client.act(seat.id, {
        action: p.writeAction.name,
        input: p.writeAction.input,
        clientId: "client-6000",
      });
      const events = () => client.readRecord(w.id, { limit: 500 });
      const first = (await events()).events.find((event) => event.id === wrote.eventId);
      expect(first?.inReplyTo).toBeUndefined();
      const replying = p.replyAction(first?.target?.id ?? "");
      const replied = await client.act(seat.id, {
        action: replying.name,
        input: replying.input,
        clientId: "client-6001",
      });
      const second = (await events()).events.find((event) => event.id === replied.eventId);
      expect(second).toMatchObject({ class: "reply", inReplyTo: first?.target });
    });

    test("an empty page has no next, and the last cursor can be asked again", async () => {
      const { client, w, write, latest } = await seated();
      await write("client-5000");
      const last = (await latest()) ?? "";
      const end = await client.readRecord(w.id, { after: last });
      expect(end).toEqual({ events: [], next: null });
      expect(await client.readRecord(w.id, { after: last })).toEqual(end);
    });

    test("one world's record never has another world's events", async () => {
      const { client, openNow, w, write, since, readAll } = await seated();
      const other = await client.makeWorld(openNow());
      await client.makeSeat(other.id, { username: "helper", kind: "resident" });
      await write("client-6000");
      const theirs = (await readAll(other.id)).events;
      expect(theirs.every((e) => e.worldId === other.id)).toBe(true);
      expect(theirs.some((e) => e.class === "write" && e.actor.kind === "resident")).toBe(false);
      expect((await since()).every((e) => e.worldId === w.id)).toBe(true);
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
  });
}
