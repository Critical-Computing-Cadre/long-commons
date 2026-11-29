import { runContractSuite } from "@long-commons/contract-tests";
import { describe } from "vitest";
import { fakeHarness } from "./harness.ts";

// A platform that hasn't built the moved clock, as Truman 3 hasn't yet. Everything else has to
// pass, and the clock's tests are skipped.
describe("without the clock door", () => {
  runContractSuite(() => fakeHarness({ clockDoor: false }));
});
