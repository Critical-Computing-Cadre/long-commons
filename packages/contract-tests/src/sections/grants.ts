import type { CommonsClient } from "@long-commons/contract";
import { describe, expect, test } from "vitest";
import { hoursAfter, type MakePlatform, setUp } from "../suite.ts";

export function grantsSection(make: MakePlatform): void {
  /** An open world with a seat that has written once, and every call that names a world or seat. */
  async function everything() {
    const t = await setUp(make);
    const { p, client } = t;
    const w = await client.makeWorld(t.openNow());
    const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
    const write = { action: p.writeAction.name, input: p.writeAction.input };
    await client.act(seat.id, { ...write, clientId: "client-8000" });
    // A platform without the clock door needn't have the route at all.
    const { clock } = (await client.about()).doors;
    const calls = (
      c: CommonsClient,
      worldId: string,
      seatId: string,
    ): Record<string, () => Promise<unknown>> => ({
      readWorld: () => c.readWorld(worldId),
      pauseWorld: () => c.pauseWorld(worldId),
      resumeWorld: () => c.resumeWorld(worldId),
      closeWorld: () => c.closeWorld(worldId),
      makeJoinLink: () => c.makeJoinLink({ worldIds: [worldId], fill: "balanced" }),
      makeSeat: () => c.makeSeat(worldId, { username: "intruder", kind: "resident" }),
      readCatalog: () => c.readCatalog(seatId),
      act: () => c.act(seatId, { ...write, clientId: "client-8001" }),
      look: () => c.look(seatId, { action: p.feedAction.name, input: p.feedAction.input }),
      pauseSeat: () => c.pauseSeat(seatId),
      resumeSeat: () => c.resumeSeat(seatId),
      removeSeat: () => c.removeSeat(seatId),
      readRecord: () => c.readRecord(worldId),
      ...(clock ? { moveClock: () => c.moveClock(worldId, hoursAfter(w.opensAt, 1)) } : {}),
    });
    /** What the right grant sees, to check that a refused call changed nothing. */
    const snapshot = async () => ({
      world: { ...(await client.readWorld(w.id)), now: "" },
      events: (await client.readRecord(w.id, { limit: 500 })).events.length,
      catalog: (await client.readCatalog(seat.id)).length,
    });
    return { ...t, w, seat, write, calls, snapshot };
  }
  const refusal = (call: () => Promise<unknown>) =>
    call().then(
      () => ({ status: 200, code: "", message: "" }),
      (e: { status?: number; code?: string; message?: string }) => ({
        status: e.status,
        code: e.code,
        message: e.message,
      }),
    );

  describe("grants", () => {
    test("no grant is 401 on every route", async () => {
      const { withGrant, openNow, calls, w, seat, snapshot } = await everything();
      const before = await snapshot();
      const nobody = withGrant("");
      const all = {
        about: () => nobody.about(),
        makeWorld: () => nobody.makeWorld(openNow()),
        ...calls(nobody, w.id, seat.id),
      };
      for (const [name, call] of Object.entries(all)) {
        expect(await refusal(call), name).toMatchObject({ status: 401, code: "no-grant" });
      }
      expect(await snapshot()).toEqual(before);
    });

    test("another study's grant gets the same 404 on every route, whether or not the thing exists", async () => {
      const { p, withGrant, calls, w, seat, snapshot, client, write } = await everything();
      const before = await snapshot();
      const other = withGrant(p.otherStudyGrant);
      const real = calls(other, w.id, seat.id);
      const missing = calls(other, "no-such-world", "no-such-seat");
      for (const [name, call] of Object.entries(real)) {
        const onReal = await refusal(call);
        expect(onReal, name).toMatchObject({ status: 404, code: "not-found" });
        const onMissing = missing[name];
        if (!onMissing) throw new Error(`no call named ${name}`);
        expect(await refusal(onMissing), name).toEqual(onReal);
      }
      expect(await snapshot()).toEqual(before);
      // The seat wasn't paused or removed, and the world wasn't closed.
      await client.act(seat.id, { ...write, clientId: "client-8002" });
    });

    test("the right grant gets 404 for a world or seat that isn't there", async () => {
      const { client, calls } = await everything();
      const missing = calls(client, "no-such-world", "no-such-seat");
      for (const [name, call] of Object.entries(missing)) {
        expect(await refusal(call), name).toMatchObject({ status: 404, code: "not-found" });
      }
    });
  });
}
