import type { PlatformUnderTest } from "@long-commons/contract-tests";
import { createFakePlatform } from "./app.ts";
import { commons } from "./community.ts";

/** A fresh fake platform, as the contract's tests want it. */
export function fakeHarness(opts: { clockDoor?: boolean } = {}): PlatformUnderTest {
  const platform = createFakePlatform(opts);
  return {
    fetch: (request) => platform.app.fetch(request),
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    otherStudyGrant: platform.grantFor("another-study"),
    studyVersion: commons.version,
    arm: "none",
    now: () => platform.now(),
    addParticipant: async (worldId) => platform.addParticipant(worldId),
    followJoinLink: async (url) => platform.followJoinLink(url),
    participantActs: async (worldId, pseudonym, action, input) =>
      platform.participantActs(worldId, pseudonym, action, input),
    withdraw: async (worldId, pseudonym) => platform.withdraw(worldId, pseudonym),
    writeAction: { name: "post", input: { text: "hello" } },
    feedAction: { name: "read_feed", input: {} },
    scheduled: { hoursAfterOpen: commons.schedule.map((item) => item.hoursAfterOpen) },
  };
}
