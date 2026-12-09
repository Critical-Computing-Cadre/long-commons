import { expect, test } from "vitest";
import { rateLimiter } from "./rate-limit.ts";

test("the 11th try in a minute is refused, and the first of the next minute is allowed", () => {
  const allow = rateLimiter({ max: 10, windowMs: 60_000 });
  const at = new Date("2027-01-01T10:00:05Z");
  for (let n = 0; n < 10; n += 1) expect(allow("1.2.3.4", at)).toBe(true);
  expect(allow("1.2.3.4", at)).toBe(false);
  // Another address has its own count.
  expect(allow("5.6.7.8", at)).toBe(true);
  expect(allow("1.2.3.4", new Date("2027-01-01T10:01:00Z"))).toBe(true);
});

test("a try forgiven isn't counted, so only the ones kept use up the window", () => {
  const allow = rateLimiter({ max: 10, windowMs: 60_000 });
  const at = new Date("2027-01-01T10:00:05Z");
  for (let n = 0; n < 20; n += 1) {
    expect(allow("1.2.3.4", at)).toBe(true);
    allow.forgive("1.2.3.4", at);
  }
  for (let n = 0; n < 10; n += 1) expect(allow("1.2.3.4", at)).toBe(true);
  expect(allow("1.2.3.4", at)).toBe(false);
  // Forgiving a key with no tries, or one from a window gone, changes nothing.
  allow.forgive("5.6.7.8", at);
  expect(allow("5.6.7.8", at)).toBe(true);
});
