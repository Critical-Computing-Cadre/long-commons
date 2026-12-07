import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";

/** What decides who pays for a model, read by the app's sign-off and by the runs worker alike. */
const PAYING = [
  "HOSTED",
  "COMMONS_SECRET_KEY",
  "COMMONS_HOST_PRICES",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "COMMONS_TRUMAN_URL",
];

test("compose gives the app the same paying settings as the runs worker, so the sign-off says what the run will do", async () => {
  const text = await readFile(join(import.meta.dirname, "../../../../compose.yaml"), "utf8");
  const services = (parse(text) as { services: Record<string, { environment: object }> }).services;
  const app = services.commons?.environment ?? {};
  const runs = services.runs?.environment ?? {};
  for (const name of PAYING) {
    expect.soft(Object.keys(app), `commons needs ${name}`).toContain(name);
    expect.soft(Object.keys(runs), `runs needs ${name}`).toContain(name);
  }
});
