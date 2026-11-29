import { createCommonsClient, type RecordEvent } from "@long-commons/contract";
import { hoursAfter } from "@long-commons/contract-tests";
import { expect, test } from "vitest";
import { createFakePlatform } from "./app.ts";
import { commons } from "./community.ts";

// A small version of what the Long Commons will do with these doors: a line of three worlds that
// differ only in how many residents they have. If this can't be written, the contract is missing
// something.
test("three arms, residents, stand-ins, a moved clock, and a count by arm", async () => {
  const platform = createFakePlatform();
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() + 3_600_000).toISOString();
  const residentsIn = { none: 0, few: 1, many: 3 };
  const counts: Record<string, Record<string, number>> = {};

  for (const [arm, residents] of Object.entries(residentsIn)) {
    const world = await client.makeWorld({
      studyVersion: commons.version,
      arm,
      size: 2,
      opensAt,
      arrivalsCloseAt: hoursAfter(opensAt, 12),
      closesAt: hoursAfter(opensAt, 72),
      simulated: true,
    });
    const seats = [];
    for (let i = 0; i < residents; i++) {
      seats.push(await client.makeSeat(world.id, { username: `resident-${i}`, kind: "resident" }));
    }
    for (let i = 0; i < 2; i++) {
      seats.push(await client.makeSeat(world.id, { username: `person-${i}`, kind: "stand-in" }));
    }
    for (const seat of seats) {
      const catalog = await client.readCatalog(seat.id);
      const write = catalog.find((action) => action.class === "write");
      expect(write).toBeDefined();
      await client.act(seat.id, {
        action: write?.name ?? "",
        input: { text: `Hello from ${seat.username}.` },
        clientId: `walk-${seat.id}`,
      });
    }
    await client.moveClock(world.id, hoursAfter(opensAt, 24));

    const events: RecordEvent[] = [];
    for (let after: string | undefined; ; ) {
      const page = await client.readRecord(world.id, {
        limit: 2,
        ...(after !== undefined ? { after } : {}),
      });
      if (page.next === null) break;
      events.push(...page.events);
      after = page.next;
    }
    const writes = events.filter((event) => event.class === "write");
    counts[arm] = Object.fromEntries(
      ["resident", "stand-in", "cast"].map((kind) => [
        kind,
        writes.filter((event) => event.actor.kind === kind).length,
      ]),
    );
    expect((await client.readWorld(world.id)).arm).toBe(arm);
  }

  expect(counts).toEqual({
    none: { resident: 0, "stand-in": 2, cast: 3 },
    few: { resident: 1, "stand-in": 2, cast: 3 },
    many: { resident: 3, "stand-in": 2, cast: 3 },
  });
});
