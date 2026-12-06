import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import type { Prices } from "../worlds/spend.ts";

const HostPrices = z.record(
  z.string().min(1),
  z.strictObject({ input: z.number().min(0), output: z.number().min(0) }),
);

/**
 * The host's price list: the file `COMMONS_HOST_PRICES` names, YAML or JSON, in the shape of a
 * plan's `prices` (dollars per million tokens, by model name). The host pays only for models on it.
 * Empty when the variable isn't set.
 */
export async function loadHostPrices(env: Record<string, string | undefined>): Promise<Prices> {
  const path = env.COMMONS_HOST_PRICES;
  if (!path) return {};
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`COMMONS_HOST_PRICES names ${path}, and it can't be read.`);
  }
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch {
    throw new Error(`${path} isn't YAML or JSON. It should look like a plan's prices.`);
  }
  const result = HostPrices.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `${path} should look like a plan's prices: {"<model>": {"input": <$ per million>, "output": <$ per million>}}.`,
    );
  }
  return result.data;
}
