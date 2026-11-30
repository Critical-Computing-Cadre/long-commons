import { type CommonsClient, createCommonsClient, type NewWorld } from "@long-commons/contract";
import { describe } from "vitest";
import type { z } from "zod";
import type { PlatformUnderTest } from "./harness.ts";
import { aboutSection } from "./sections/about.ts";
import { civicSection } from "./sections/civic.ts";
import { clockSection } from "./sections/clock.ts";
import { grantsSection } from "./sections/grants.ts";
import { recordSection } from "./sections/record.ts";
import { scheduledSection } from "./sections/scheduled.ts";
import { seatsSection } from "./sections/seats.ts";
import { worldsSection } from "./sections/worlds.ts";

export type MakePlatform = () => Promise<PlatformUnderTest> | PlatformUnderTest;
type WorldInput = z.input<typeof NewWorld>;

const HOUR = 3_600_000;

/** An ISO time some hours after another. */
export function hoursAfter(time: string, hours: number): string {
  return new Date(Date.parse(time) + hours * HOUR).toISOString();
}

/** A fresh platform, a client for it, and helpers for building worlds. */
export async function setUp(make: MakePlatform): Promise<{
  p: PlatformUnderTest;
  client: CommonsClient;
  withGrant(grant: string): CommonsClient;
  /** A world that opened a second ago. Arrivals close in 12 hours, and it closes in 3 days. */
  openNow(over?: Partial<WorldInput>): WorldInput;
  /** A world that opens in an hour. */
  inTheFuture(over?: Partial<WorldInput>): WorldInput;
}> {
  const p = await make();
  const withGrant = (grant: string) =>
    createCommonsClient({ baseUrl: p.baseUrl, grant, fetch: p.fetch });
  const world = (opensInMs: number, over: Partial<WorldInput> = {}): WorldInput => {
    const opensAt = new Date(p.now().getTime() + opensInMs).toISOString();
    return {
      studyVersion: p.studyVersion,
      arm: p.arm,
      size: 2,
      opensAt,
      arrivalsCloseAt: hoursAfter(opensAt, 12),
      closesAt: hoursAfter(opensAt, 72),
      ...over,
    };
  };
  return {
    p,
    client: withGrant(p.grant),
    withGrant,
    openNow: (over) => world(-1000, over),
    inTheFuture: (over) => world(HOUR, over),
  };
}

/**
 * The contract's tests. Call this from a test file, with a function that makes a fresh platform.
 * Every test gets its own.
 */
export function runContractSuite(make: MakePlatform): void {
  describe("the Long Commons contract", () => {
    aboutSection(make);
    worldsSection(make);
    seatsSection(make);
    recordSection(make);
    clockSection(make);
    civicSection(make);
    scheduledSection(make);
    grantsSection(make);
  });
}
