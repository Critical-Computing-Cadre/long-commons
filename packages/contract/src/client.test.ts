import { expect, test } from "vitest";
import { createCommonsClient } from "./client.ts";

test("it sends the grant and the path", async () => {
  const seen: Request[] = [];
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: (r) => {
      seen.push(r);
      return Response.json({
        contract: "0.2",
        platform: "stub",
        doors: {
          worlds: true,
          seats: true,
          record: true,
          clock: false,
          civic: false,
          scheduled: false,
        },
      });
    },
  });
  await c.about();
  expect(seen[0]!.url).toBe("http://p/commons/v0/about");
  expect(seen[0]!.headers.get("authorization")).toBe("Bearer g1");
});

test("a refusal is thrown with its code", async () => {
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: () =>
      Response.json({ error: "world-closed", message: "The world has closed." }, { status: 409 }),
  });
  await expect(c.readWorld("w1")).rejects.toMatchObject({ status: 409, code: "world-closed" });
});

test("a reply that doesn't match the contract is an error, not passed on", async () => {
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: () => Response.json({ id: 5 }),
  });
  await expect(c.readWorld("w1")).rejects.toThrow(/contract/);
});

test("a body and a query are sent as the routes say", async () => {
  const seen: Request[] = [];
  const c = createCommonsClient({
    baseUrl: "http://p/",
    grant: "g1",
    fetch: (r) => {
      seen.push(r);
      return Response.json({ events: [], next: null });
    },
  });
  await c.readRecord("w 1", { after: "7", limit: 3 });
  expect(seen[0]!.url).toBe("http://p/commons/v0/worlds/w%201/record?after=7&limit=3");
  expect(seen[0]!.method).toBe("GET");
});

test("an error page that isn't a refusal is still an error with its status", async () => {
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: () => new Response("<html>Bad gateway</html>", { status: 502 }),
  });
  await expect(c.readWorld("w1")).rejects.toMatchObject({ status: 502 });
});
