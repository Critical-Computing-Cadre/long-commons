import { runContractSuite } from "@long-commons/contract-tests";
import { describe, test } from "vitest";
import { settingsFrom, trumanHarness } from "./truman.ts";

// The contract's tests against a running Truman 3. They need a Truman to talk to, so they're
// skipped unless the environment says where one is. See this package's README.
const settings = settingsFrom(process.env);

if (Array.isArray(settings)) {
  describe("the Long Commons contract, against Truman 3", () => {
    test.skip(`not run: set ${settings.join(", ")} (see packages/truman-check/README.md)`, () => {});
  });
} else {
  describe("against Truman 3", () => {
    runContractSuite(() => trumanHarness(settings));
  });
}
