import { createCommonsClient } from "@long-commons/contract";
import { runContractSuite } from "@long-commons/contract-tests";
import { describe, expect, test } from "vitest";
import { createFakePlatform } from "./app.ts";
import { fakeHarness } from "./harness.ts";

// A platform without documents, votes, and motions, as Truman 3 is today. Everything else has to
// pass, and the civic door's tests are skipped.
describe("without the civic door", () => {
  runContractSuite(() => fakeHarness({ civicDoor: false }));

  test("it has none of the door's routes, and offers no member a vote", async () => {
    const platform = createFakePlatform({ civicDoor: false });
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
    const seat = await client.makeSeat(world.id, { username: "neighbour", kind: "stand-in" });
    expect((await client.readCatalog(seat.id)).some((entry) => entry.class === "vote")).toBe(false);
    await expect(client.setMotions(world.id, [])).rejects.toMatchObject({ status: 404 });
    await expect(client.setDocument(seat.id, { title: "t", text: "x" })).rejects.toMatchObject({
      status: 404,
    });
  });
});
