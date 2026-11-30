import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { buildOpenApi } from "./openapi.ts";

test("the checked-in file matches the schemas", () => {
  const onDisk = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
  expect(onDisk).toEqual(buildOpenApi());
});

test("every route is under /commons/v0 and needs a grant", () => {
  const doc = buildOpenApi() as {
    paths: Record<string, unknown>;
    security: unknown;
  };
  expect(Object.keys(doc.paths).every((p) => p.startsWith("/commons/v0/"))).toBe(true);
  expect(doc.security).toEqual([{ grant: [] }]);
  expect(Object.keys(doc.paths)).toHaveLength(23);
});
