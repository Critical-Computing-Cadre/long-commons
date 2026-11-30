import { expect, test } from "vitest";
import { CONTRACT_VERSION } from "./index.ts";

test("the contract has a version", () => {
  expect(CONTRACT_VERSION).toBe("0.3");
});
