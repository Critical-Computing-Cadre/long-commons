import { Hono } from "hono";
import { expect, test } from "vitest";
import { clientAddress, trustedProxiesFrom } from "./signin.ts";

async function addressFor(proxies: number, forwarded?: string): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.text(clientAddress(c, proxies)));
  const headers: Record<string, string> =
    forwarded === undefined ? {} : { "x-forwarded-for": forwarded };
  return (await app.request("/", { headers })).text();
}

test("with two proxies, the address is counted from the end", async () => {
  expect(await addressFor(2, "spoof, 203.0.113.5, 130.176.1.1")).toBe("203.0.113.5");
  expect(await addressFor(2, "203.0.113.5, 130.176.1.1")).toBe("203.0.113.5");
  expect(await addressFor(2, "203.0.113.5")).toBe("203.0.113.5");
});

test("with no header, the socket's address is used, else unknown, without throwing", async () => {
  expect(await addressFor(2)).toBe("unknown");
  expect(await addressFor(1)).toBe("unknown");
});

test("with one proxy, the last address; with none, the header is ignored", async () => {
  expect(await addressFor(1, "spoof, 203.0.113.5")).toBe("203.0.113.5");
  expect(await addressFor(0, "203.0.113.5")).toBe("unknown");
});

test("trusted proxies come from COMMONS_TRUSTED_PROXIES: a whole number from 1, else 1 when unset", () => {
  expect(trustedProxiesFrom({})).toBe(1);
  expect(trustedProxiesFrom({ COMMONS_TRUSTED_PROXIES: "2" })).toBe(2);
  for (const bad of ["0", "x", "1.5", ""]) {
    expect(trustedProxiesFrom({ COMMONS_TRUSTED_PROXIES: bad })).toBeNull();
  }
});
