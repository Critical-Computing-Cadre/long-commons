import { afterAll, expect, test } from "vitest";
import { closePlaces, openPlace } from "./open.ts";

// Nothing here connects: a folder and a refused name are decided before any connection.
const DB = { DATABASE_URL: "postgres://commons_app:x@127.0.0.1:9/commons" };

afterAll(() => closePlaces());

test("a name with a slash is a folder, even with DATABASE_URL", async () => {
  for (const name of ["./try", "runs/who-1", "/tmp/x", "../x"]) {
    const place = await openPlace(name, DB);
    expect(place.kind).toBe("folder");
    expect(place.name).toBe(name);
  }
});

test("without DATABASE_URL every name is a folder", async () => {
  expect((await openPlace("who-1", {})).kind).toBe("folder");
});

test("a database name that isn't safe is refused", async () => {
  for (const name of ["..", "a b", "", "A", ".hidden", "x".repeat(101), "who-1\u0000"]) {
    await expect(openPlace(name, DB)).rejects.toThrow(/isn't a run name: use lower-case letters/);
  }
});
