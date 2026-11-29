import { expect, test } from "vitest";
import { modelFor, openAiCompatible } from "./providers.ts";

const request = {
  system: "You are marta.",
  messages: [{ role: "user" as const, content: "Your turn." }],
  maxTokens: 500,
};

test("openAiCompatible posts to /chat/completions and reads the text and the token counts", async () => {
  let sent: Request | undefined;
  const model = openAiCompatible({
    name: "local-model",
    baseUrl: "http://localhost:11434/v1/",
    apiKey: "key-123",
    fetch: async (incoming) => {
      sent = incoming;
      return Response.json({
        model: "local-model-q4",
        choices: [{ message: { content: '{"done": true}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 42, completion_tokens: 7 },
      });
    },
  });
  expect(await model.complete(request)).toEqual({
    text: '{"done": true}',
    inputTokens: 42,
    outputTokens: 7,
    answeredBy: "local-model-q4",
    stopReason: "stop",
  });
  expect(model.name).toBe("local-model");
  expect(sent?.url).toBe("http://localhost:11434/v1/chat/completions");
  expect(sent?.headers.get("authorization")).toBe("Bearer key-123");
  expect(await sent?.json()).toEqual({
    model: "local-model",
    max_tokens: 500,
    messages: [
      { role: "system", content: "You are marta." },
      { role: "user", content: "Your turn." },
    ],
  });
});

test("with no key, no authorization is sent, and missing counts are zero", async () => {
  let sent: Request | undefined;
  const model = openAiCompatible({
    name: "local-model",
    baseUrl: "http://localhost:11434/v1",
    fetch: async (incoming) => {
      sent = incoming;
      return Response.json({ choices: [{ message: { content: "hi" } }] });
    },
  });
  expect(await model.complete(request)).toEqual({
    text: "hi",
    inputTokens: 0,
    outputTokens: 0,
    answeredBy: "local-model",
    stopReason: null,
  });
  expect(sent?.headers.has("authorization")).toBe(false);
});

test("a model's error status throws with the status in the message", async () => {
  const model = openAiCompatible({
    name: "local-model",
    baseUrl: "http://localhost:11434/v1",
    fetch: async () => new Response("overloaded", { status: 503 }),
  });
  await expect(model.complete(request)).rejects.toThrow(/503/);
});

test("an openai-compatible model with nowhere to call is an error that says so", () => {
  expect(() => modelFor({ provider: "openai-compatible", name: "local-model" }, {})).toThrow(
    /baseUrl/,
  );
});

test("modelFor names the model it was asked for", () => {
  expect(
    modelFor({ provider: "anthropic", name: "claude-haiku-5-5" }, { ANTHROPIC_API_KEY: "x" }).name,
  ).toBe("claude-haiku-5-5");
});
