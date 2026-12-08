import { expect, test } from "vitest";
import { ApiError, shouldRetry } from "./api.ts";

test("a refusal is shown at once, never asked again", () => {
  expect(shouldRetry(0, new ApiError(403, "e2e-lab is waiting for approval."))).toBe(false);
  expect(shouldRetry(0, new ApiError(404, "no such run"))).toBe(false);
});

test("a server error or a lost connection is asked again, three times", () => {
  expect(shouldRetry(0, new ApiError(503, "down"))).toBe(true);
  expect(shouldRetry(2, new TypeError("Failed to fetch"))).toBe(true);
  expect(shouldRetry(3, new ApiError(500, "down"))).toBe(false);
});
