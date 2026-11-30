import { runContractSuite } from "@long-commons/contract-tests";
import { describe } from "vitest";
import { fakeHarness } from "./harness.ts";

// A platform that places and schedules nothing, as Truman 3 is today. Everything else has to
// pass, and the fifth door's tests are skipped.
describe("without the scheduled door", () => {
  runContractSuite(() => fakeHarness({ scheduledDoor: false }));
});
