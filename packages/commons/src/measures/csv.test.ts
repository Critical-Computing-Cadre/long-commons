import { expect, test } from "vitest";
import { csv, parseCsv } from "./csv.ts";

test("a lone carriage return in a cell round-trips", () => {
  const text = csv(["a", "b"], [{ a: "x\ry", b: "z" }]);
  expect(parseCsv(text)).toEqual([{ a: "x\ry", b: "z" }]);
});
