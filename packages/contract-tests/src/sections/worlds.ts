import { describe, expect, test } from "vitest";
import { type MakePlatform, setUp } from "../suite.ts";

export function worldsSection(make: MakePlatform): void {
  describe("worlds", () => {
    test("a world is made as asked and starts planned", async () => {
      const { client, p, inTheFuture } = await setUp(make);
      const w = await client.makeWorld(inTheFuture({ size: 3, values: { script: "a" } }));
      expect(w).toMatchObject({
        state: "planned",
        people: 0,
        seats: 0,
        arm: p.arm,
        values: { script: "a" },
        size: 3,
        simulated: false,
      });
      expect(await client.readWorld(w.id)).toMatchObject({ id: w.id, state: "planned" });
    });

    test("it opens at its time, and runs when full", async () => {
      const { client, p, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow({ size: 2 }));
      expect((await client.readWorld(w.id)).state).toBe("open");
      await p.addParticipant(w.id);
      expect(await client.readWorld(w.id)).toMatchObject({ state: "open", people: 1 });
      await p.addParticipant(w.id);
      expect(await client.readWorld(w.id)).toMatchObject({ state: "running", people: 2 });
    });

    test("pause, resume, and close", async () => {
      const { client, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow());
      expect((await client.pauseWorld(w.id)).state).toBe("paused");
      expect((await client.readWorld(w.id)).state).toBe("paused");
      expect((await client.resumeWorld(w.id)).state).toBe("open");
      expect((await client.closeWorld(w.id)).state).toBe("closed");
      expect((await client.closeWorld(w.id)).state).toBe("closed");
      await expect(client.resumeWorld(w.id)).rejects.toMatchObject({
        status: 409,
        code: "world-closed",
      });
    });

    test("a join link fills worlds evenly", async () => {
      const { client, p, openNow } = await setUp(make);
      const a = await client.makeWorld(openNow({ size: 4 }));
      const b = await client.makeWorld(openNow({ size: 4 }));
      const link = await client.makeJoinLink({ worldIds: [a.id, b.id], fill: "balanced" });
      const joined = [];
      for (let i = 0; i < 4; i++) joined.push(await p.followJoinLink(link.url));
      expect((await client.readWorld(a.id)).people).toBe(2);
      expect((await client.readWorld(b.id)).people).toBe(2);
      expect(new Set(joined.map((j) => j.pseudonym)).size).toBe(4);
    });

    test("a join link in order fills the first world before the next", async () => {
      const { client, p, openNow } = await setUp(make);
      const a = await client.makeWorld(openNow({ size: 2 }));
      const b = await client.makeWorld(openNow({ size: 2 }));
      const link = await client.makeJoinLink({ worldIds: [a.id, b.id], fill: "in-order" });
      const joined = [];
      for (let i = 0; i < 3; i++) joined.push(await p.followJoinLink(link.url));
      expect(joined.map((j) => j.worldId)).toEqual([a.id, a.id, b.id]);
    });

    test("a join link can't name a world that isn't there", async () => {
      const { client, openNow } = await setUp(make);
      const a = await client.makeWorld(openNow());
      await expect(
        client.makeJoinLink({ worldIds: [a.id, "no-such-world"], fill: "balanced" }),
      ).rejects.toMatchObject({ status: 404, code: "not-found" });
    });

    test("a full world takes no more people", async () => {
      const { client, p, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow({ size: 1 }));
      await p.addParticipant(w.id);
      await expect(p.addParticipant(w.id)).rejects.toThrow();
      expect((await client.readWorld(w.id)).people).toBe(1);
    });

    test("no grant is 401", async () => {
      const { client, withGrant, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow());
      await expect(withGrant("").readWorld(w.id)).rejects.toMatchObject({
        status: 401,
        code: "no-grant",
      });
      await expect(withGrant("not-a-grant").about()).rejects.toMatchObject({
        status: 401,
        code: "no-grant",
      });
    });

    test("another study's grant can't make a world here, or tell whether one exists", async () => {
      const { client, p, withGrant, openNow } = await setUp(make);
      const w = await client.makeWorld(openNow());
      const other = withGrant(p.otherStudyGrant);
      await expect(other.makeWorld(openNow())).rejects.toMatchObject({
        status: 403,
        code: "wrong-study",
      });
      const real = await other.readWorld(w.id).catch((e) => e);
      const missing = await other.readWorld("no-such-world").catch((e) => e);
      expect(real).toMatchObject({ status: 404, code: "not-found" });
      expect(missing).toMatchObject({ status: 404, code: "not-found" });
      expect(real.message).toBe(missing.message);
      await expect(other.closeWorld(w.id)).rejects.toMatchObject({ status: 404 });
      expect((await client.readWorld(w.id)).state).toBe("open");
    });

    test("a world that would close before it opens is refused", async () => {
      const { client, openNow } = await setUp(make);
      const world = openNow();
      await expect(
        client.makeWorld({ ...world, closesAt: new Date(0).toISOString() }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });
  });
}
