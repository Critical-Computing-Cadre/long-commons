import { createCommonsClient } from "@long-commons/contract";
import { hoursAfter } from "@long-commons/contract-tests";
import { expect, test } from "vitest";
import { createFakePlatform } from "./app.ts";
import { commons } from "./community.ts";

async function world() {
  const platform = createFakePlatform();
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() + 3_600_000).toISOString();
  const made = await client.makeWorld({
    studyVersion: commons.version,
    arm: "community",
    size: 2,
    opensAt,
    arrivalsCloseAt: hoursAfter(opensAt, 12),
    closesAt: hoursAfter(opensAt, 72),
    simulated: true,
  });
  const seat = await client.makeSeat(made.id, { username: "person-1", kind: "stand-in" });
  await client.setMotions(made.id, [{ id: "amend-helper-1", title: "Change helper-1's limits" }]);
  return { client, world: made, seat };
}

test("a raised motion can carry words, and the record has them", async () => {
  const { client, world: made, seat } = await world();
  await client.act(seat.id, {
    action: "raise_motion",
    input: { motionId: "amend-helper-1", text: "It should only reply, not start posts." },
    clientId: "motion-text-1",
  });
  const page = await client.readRecord(made.id, { limit: 100 });
  const raised = page.events.find((event) => event.action === "raise_motion");
  expect(raised?.payload).toEqual({
    motionId: "amend-helper-1",
    text: "It should only reply, not start posts.",
  });
});

test("words too long for a proposal are refused", async () => {
  const { client, seat } = await world();
  await expect(
    client.act(seat.id, {
      action: "raise_motion",
      input: { motionId: "amend-helper-1", text: "x".repeat(1001) },
      clientId: "motion-text-2",
    }),
  ).rejects.toThrow();
});
