import type { Model } from "../minds/model.ts";
import { modelFor } from "../minds/providers.ts";
import type { Role } from "../paying/index.ts";
import type { ModelRef } from "../plan/schema.ts";
import { scriptedModel } from "./scripted.ts";

/**
 * The model a `--model` flag names: `script` (free, for tests and dry runs), `anthropic:<name>`,
 * or `openai-compatible:<name>` with a base URL. Null when it names none of them.
 */
export function judgeModel(
  flag: string,
  baseUrl: string | undefined,
  io: { env: Record<string, string | undefined>; models?: (ref: ModelRef, role: Role) => Model },
  role: Role,
): { model: Model; ref: ModelRef | null } | null {
  if (flag === "script") return { model: scriptedModel(), ref: null };
  const [provider, ...rest] = flag.split(":");
  const name = rest.join(":");
  if (name === "") return null;
  if (provider === "anthropic") {
    const ref: ModelRef = { provider, name };
    return { model: io.models?.(ref, role) ?? modelFor(ref, io.env), ref };
  }
  if (provider === "openai-compatible" && baseUrl !== undefined) {
    const ref: ModelRef = { provider, name, baseUrl };
    return { model: io.models?.(ref, role) ?? modelFor(ref, io.env), ref };
  }
  return null;
}
