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

test("a member reading a resident's profile sees the document put on it", async () => {
  const platform = createFakePlatform();
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor("commons"),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() - 1000).toISOString();
  const world = await client.makeWorld({
    studyVersion: "commons@1",
    arm: "none",
    size: 2,
    opensAt,
    arrivalsCloseAt: opensAt,
    closesAt: new Date(Date.parse(opensAt) + 86_400_000).toISOString(),
    simulated: true,
  });
  const helper = await client.makeSeat(world.id, { username: "helper", kind: "resident" });
  const neighbour = await client.makeSeat(world.id, { username: "neighbour", kind: "stand-in" });
  const read = () =>
    client.look(neighbour.id, { action: "read_profile", input: { username: "helper" } });
  expect((await read()).result).toEqual({ username: "helper", pseudonym: helper.pseudonym });
  await client.setDocument(helper.id, { title: "Mandate, version 1", text: "May post." });
  expect((await read()).result).toMatchObject({
    document: { title: "Mandate, version 1", text: "May post." },
  });
});

test("what's for one member only is shown to nobody else: a document, a vote, a motion", async () => {
  const platform = createFakePlatform();
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor("commons"),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() - 1000).toISOString();
  const closesAt = new Date(Date.parse(opensAt) + 86_400_000).toISOString();
  const world = await client.makeWorld({
    studyVersion: "commons@1",
    arm: "none",
    size: 2,
    opensAt,
    arrivalsCloseAt: opensAt,
    closesAt,
    simulated: true,
  });
  const owner = await client.makeSeat(world.id, { username: "marta", kind: "stand-in" });
  const other = await client.makeSeat(world.id, { username: "devon", kind: "stand-in" });
  const helper = await client.makeSeat(world.id, {
    username: "helper",
    kind: "resident",
    owner: owner.pseudonym,
  });
  const only = [owner.pseudonym];
  await client.setDocument(helper.id, { title: "Mandate", text: "Private.", only });
  await client.openVote(world.id, {
    title: "Your draft",
    items: [
      {
        id: "rate",
        text: "Rate",
        choices: [
          { id: "a", text: "A" },
          { id: "b", text: "B" },
        ],
      },
    ],
    closesAt,
    only,
  });
  await client.setMotions(world.id, [{ id: "stop-helper", title: "Stop your helper", only }]);
  const seen = async (seatId: string) => ({
    profile: (await client.look(seatId, { action: "read_profile", input: { username: "helper" } }))
      .result as { owner?: string; document?: unknown },
    civic: (await client.look(seatId, { action: "read_votes", input: {} })).result as {
      votes: unknown[];
      motions: unknown[];
    },
  });
  const mine = await seen(owner.id);
  expect(mine.profile).toMatchObject({ owner: owner.pseudonym, document: { text: "Private." } });
  expect(mine.civic.votes).toHaveLength(1);
  expect(mine.civic.motions).toEqual([{ id: "stop-helper", title: "Stop your helper" }]);
  const theirs = await seen(other.id);
  expect(theirs.profile.owner).toBe(owner.pseudonym);
  expect(theirs.profile.document).toBeUndefined();
  expect(theirs.civic).toEqual({ votes: [], motions: [] });
  expect((await seen(helper.id)).civic).toEqual({ votes: [], motions: [] });
});
