import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { sealer } from "./seal.ts";

const env = () => ({ COMMONS_SECRET_KEY: randomBytes(32).toString("base64") });

test("a sealed value opens with its context", () => {
  const made = sealer(env());
  const sealed = made?.seal("sk-ant-abc123", "a/anthropic") ?? "";
  expect(sealed.startsWith("v1.")).toBe(true);
  expect(sealed).not.toContain("sk-ant-abc123");
  expect(made?.open(sealed, "a/anthropic")).toBe("sk-ant-abc123");
});

test("it won't open with another lab's or kind's context", () => {
  const made = sealer(env());
  const sealed = made?.seal("value", "a/anthropic") ?? "";
  expect(() => made?.open(sealed, "b/anthropic")).toThrow();
  expect(() => made?.open(sealed, "a/openai")).toThrow();
});

test("a wrong or missing COMMONS_SECRET_KEY gives no sealer", () => {
  expect(sealer({})).toBeNull();
  expect(sealer({ COMMONS_SECRET_KEY: "" })).toBeNull();
  expect(sealer({ COMMONS_SECRET_KEY: "short" })).toBeNull();
  expect(sealer({ COMMONS_SECRET_KEY: randomBytes(16).toString("base64") })).toBeNull();
  const one = sealer(env())?.seal("v", "a/k") ?? "";
  expect(() => sealer(env())?.open(one, "a/k")).toThrow();
});

test("two seals of one value differ", () => {
  const made = sealer(env());
  expect(made?.seal("v", "a/k")).not.toBe(made?.seal("v", "a/k"));
});
