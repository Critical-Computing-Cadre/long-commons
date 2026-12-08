import Anthropic from "@anthropic-ai/sdk";
import type { Fetch } from "@long-commons/contract";
import type { ModelRef } from "../plan/schema.ts";
import type { Model } from "./model.ts";

/** Models whose safety classifiers can decline, and that can hand a declined request to another model. */
const HAS_FALLBACKS = /^claude-(fable-5|opus-5|sonnet-5-5)/;

/**
 * A Claude model, through Anthropic's own API. The key comes from the environment unless given.
 * `fetch` is for tests, which never reach the API.
 */
export function anthropic(opts: { name: string; apiKey?: string; fetch?: Fetch }): Model {
  const send = opts.fetch;
  const client = new Anthropic({
    ...(opts.apiKey !== undefined ? { apiKey: opts.apiKey } : {}),
    ...(send
      ? {
          fetch: (url: string | URL | Request, init?: RequestInit) =>
            Promise.resolve(send(new Request(url, init))),
        }
      : {}),
  });
  return {
    name: opts.name,
    async complete({ system, messages, maxTokens }) {
      const request = {
        model: opts.name,
        max_tokens: maxTokens,
        // The system prompt is the same for every step of a turn, so later steps read it from cache.
        cache_control: { type: "ephemeral" as const },
        system,
        messages,
      };
      const response = HAS_FALLBACKS.test(opts.name)
        ? await client.beta.messages.create({
            ...request,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          })
        : await client.messages.create(request);
      // A refusal has no answer to read. The mind sees an empty answer and ends the turn.
      const text =
        response.stop_reason === "refusal"
          ? ""
          : response.content
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("");
      const { usage } = response;
      return {
        text,
        inputTokens:
          usage.input_tokens +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        outputTokens: usage.output_tokens,
        answeredBy: response.model,
        stopReason: response.stop_reason,
      };
    },
  };
}

/** Any model behind an OpenAI-style `/chat/completions`, which covers most local ones. */
export function openAiCompatible(opts: {
  name: string;
  baseUrl: string;
  apiKey?: string;
  fetch?: Fetch;
}): Model {
  const send: Fetch = opts.fetch ?? ((request) => fetch(request));
  const url = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    name: opts.name,
    async complete({ system, messages, maxTokens }) {
      const headers = new Headers({ "content-type": "application/json" });
      if (opts.apiKey) headers.set("authorization", `Bearer ${opts.apiKey}`);
      const response = await send(
        new Request(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: opts.name,
            max_tokens: maxTokens,
            messages: [{ role: "system", content: system }, ...messages],
          }),
        }),
      );
      if (!response.ok) {
        throw new Error(`${opts.name} answered ${response.status} at ${url}.`);
      }
      const data = (await response.json()) as {
        model?: string;
        choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        text: data.choices?.[0]?.message?.content ?? "",
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
        answeredBy: data.model ?? opts.name,
        stopReason: data.choices?.[0]?.finish_reason ?? null,
      };
    },
  };
}

/** The model a file names. Keys come from the environment: each lab uses its own. */
export function modelFor(ref: ModelRef, env: Record<string, string | undefined>): Model {
  if (ref.provider === "anthropic") {
    return anthropic({
      name: ref.name,
      ...(env.ANTHROPIC_API_KEY !== undefined ? { apiKey: env.ANTHROPIC_API_KEY } : {}),
    });
  }
  if (!ref.baseUrl) {
    throw new Error(`The model ${ref.name} is openai-compatible, so it needs a baseUrl.`);
  }
  return openAiCompatible({
    name: ref.name,
    baseUrl: ref.baseUrl,
    ...(env.OPENAI_API_KEY !== undefined ? { apiKey: env.OPENAI_API_KEY } : {}),
  });
}
