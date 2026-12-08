import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { judge } from "../judge/judge.ts";
import { loadPlan } from "../plan/load.ts";
import type { ModelRef } from "../plan/schema.ts";
import type { ModelCall } from "../store.ts";
import { EXAMPLE_PLAN } from "../testing.ts";
import { loadHostPrices } from "./host-prices.ts";
import {
  dollars,
  hostAddress,
  modelsOf,
  NotPaid,
  type PayingSource,
  payerOf,
  payingModel,
  payingRefusals,
} from "./paying.ts";

const HAIKU: ModelRef = { provider: "anthropic", name: "claude-haiku-4-5" };
const GPT: ModelRef = {
  provider: "openai-compatible",
  name: "gpt-x",
  baseUrl: "https://api.openai.com/v1",
};
const LOCAL: ModelRef = {
  provider: "openai-compatible",
  name: "coder-x",
  baseUrl: "https://models.example.edu/v1",
};
const HOST_ENV = { ANTHROPIC_API_KEY: "sk-ant-host-key", OPENAI_API_KEY: "sk-host-openai" };
const HOST_PRICES = {
  "claude-haiku-4-5": { input: 1, output: 5 },
  "gpt-x": { input: 2, output: 8 },
  "coder-x": { input: 1, output: 1 },
};

/** A lab's keys and budget as a test sets them, and what the host was charged. */
function labSource(start: {
  keys?: Partial<Record<"anthropic" | "openai", string>>;
  budget?: number | null;
  used?: number;
}) {
  const state = {
    keys: { ...start.keys },
    budget: start.budget === undefined ? 5 : start.budget,
    used: start.used ?? 0,
    recorded: [] as { model: string; cost: number }[],
    reads: 0,
  };
  const source: PayingSource = {
    key: async (kind) => {
      state.reads += 1;
      return state.keys[kind] ?? null;
    },
    budget: async () => ({ budget: state.budget, used: state.used }),
    record: async (model, cost) => {
      state.recorded.push({ model, cost });
      state.used += cost;
    },
  };
  return { state, source };
}

/** A clock a test moves by hand. */
function clock() {
  let at = 0;
  return { now: () => at, pass: (ms: number) => (at += ms) };
}

/** Answers like Anthropic or an OpenAI-style server, by address, and keeps what was sent. */
function stubFetch(tokens = { input: 1_000_000, output: 100_000 }) {
  const sent: Request[] = [];
  const fetch = async (request: Request) => {
    sent.push(request);
    if (new URL(request.url).hostname === "api.anthropic.com") {
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-4-5",
        content: [{ type: "text", text: '{"done": true}' }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: tokens.input, output_tokens: tokens.output },
      });
    }
    return Response.json({
      model: "answered",
      choices: [{ message: { content: '{"done": true}' }, finish_reason: "stop" }],
      usage: { prompt_tokens: tokens.input, completion_tokens: tokens.output },
    });
  };
  return { sent, fetch };
}

const ASK = {
  system: "You are a helper.",
  messages: [{ role: "user" as const, content: "Your turn." }],
  maxTokens: 100,
};

const hosted = (over: Partial<Parameters<typeof payerOf>[1]> = {}) => ({
  env: HOST_ENV,
  hosted: true,
  hostPrices: HOST_PRICES,
  ...over,
});

test("the lab's own key pays when it has one", async () => {
  const { source, state } = labSource({ keys: { anthropic: "sk-ant-lab-key" } });
  const payer = payerOf(source, hosted());
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({ key: "sk-ant-lab-key", paidBy: "lab" });
  const { sent, fetch } = stubFetch();
  const answer = await payingModel(HAIKU, payer, "residents", { fetch }).complete(ASK);
  expect(answer.paidBy).toBe("lab");
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer sk-ant-lab-key");
  expect(state.recorded).toEqual([]);
});

test("hosted, the host's key pays for an Anthropic model on the host's list", async () => {
  const { source } = labSource({});
  const payer = payerOf(source, hosted());
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
  const { sent, fetch } = stubFetch();
  const answer = await payingModel(HAIKU, payer, "residents", { fetch }).complete(ASK);
  expect(answer.paidBy).toBe("host");
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer sk-ant-host-key");
});

test("hosted, the host's OpenAI key goes only to https://api.openai.com/v1", async () => {
  const at = (baseUrl: string): ModelRef => ({
    provider: "openai-compatible",
    name: "gpt-x",
    baseUrl,
  });
  expect(hostAddress(at("https://api.openai.com/v1"))).toBe(true);
  expect(hostAddress(at("https://api.openai.com/v1/"))).toBe(true);
  expect(hostAddress(at("https://api.openai.com/v1//"))).toBe(true);
  expect(hostAddress(HAIKU)).toBe(true);
  const { source } = labSource({});
  const payer = payerOf(source, hosted());
  expect(await payer.keyFor(at("https://api.openai.com/v1/"), "residents")).toEqual({
    key: "sk-host-openai",
    paidBy: "host",
  });
  for (const baseUrl of [
    "https://api.openai.com.example.org/v1",
    "http://api.openai.com/v1",
    "https://api.openai.com/v1/../x",
  ]) {
    expect(hostAddress(at(baseUrl))).toBe(false);
    expect(await payer.keyFor(at(baseUrl), "residents")).toEqual({
      refused: `The residents' model, gpt-x at ${baseUrl}, needs your lab's OpenAI-compatible key.`,
    });
  }
  const { sent, fetch } = stubFetch();
  await expect(
    payingModel(at("https://api.openai.com.example.org/v1"), payer, "coder", { fetch }).complete(
      ASK,
    ),
  ).rejects.toBeInstanceOf(NotPaid);
  expect(sent).toEqual([]);
});

test("a model not on the host's list needs the lab's key", async () => {
  const { source } = labSource({});
  const payer = payerOf(source, hosted({ hostPrices: {} }));
  expect(await payer.keyFor(HAIKU, "checker")).toEqual({
    refused:
      "The checker, claude-haiku-4-5, isn't on the host's price list, so it needs your lab's Anthropic key.",
  });
  expect(await payer.keyFor(GPT, "content")).toEqual({
    refused:
      "The content check, gpt-x, isn't on the host's price list, so it needs your lab's OpenAI-compatible key.",
  });
  expect(await payerOf(source, hosted({ env: {} })).keyFor(HAIKU, "coder")).toEqual({
    refused: "The coder, claude-haiku-4-5, needs your lab's Anthropic key.",
  });
});

test("when the starter budget is used up, calls are refused with the copy, and a lab key added after pays within 30 seconds", async () => {
  const time = clock();
  const { source, state } = labSource({ budget: 5, used: 5 });
  const refusals: string[] = [];
  const payer = payerOf(
    source,
    hosted({ now: time.now, onRefused: (reason) => refusals.push(reason) }),
  );
  const refused = "Your lab's starter budget of $5 is used up. Add your lab's own keys.";
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({ refused });
  const { fetch } = stubFetch();
  const model = payingModel(HAIKU, payer, "residents", { fetch });
  await expect(model.complete(ASK)).rejects.toThrow(refused);
  await expect(model.complete(ASK)).rejects.toBeInstanceOf(NotPaid);
  expect(refusals).toEqual([refused, refused, refused]);

  state.keys.anthropic = "sk-ant-lab-new";
  time.pass(29_999);
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({ refused });
  time.pass(1);
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({ key: "sk-ant-lab-new", paidBy: "lab" });
  expect((await model.complete(ASK)).paidBy).toBe("lab");
});

test("a removed lab key stops being used within 30 seconds", async () => {
  const time = clock();
  const { source, state } = labSource({ keys: { anthropic: "sk-ant-lab-key" } });
  const payer = payerOf(source, hosted({ now: time.now }));
  expect(await payer.keyFor(HAIKU, "residents")).toMatchObject({ paidBy: "lab" });
  delete state.keys.anthropic;
  time.pass(10_000);
  expect(await payer.keyFor(HAIKU, "residents")).toMatchObject({ paidBy: "lab" });
  expect(state.reads).toBe(1);
  time.pass(20_000);
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
});

test("the host's cost is recorded at the host's prices, not the plan's", async () => {
  const { source, state } = labSource({});
  const payer = payerOf(source, hosted());
  // A million tokens in and a hundred thousand out: $1 + $0.50 at the host's prices.
  const { fetch } = stubFetch({ input: 1_000_000, output: 100_000 });
  await payingModel(HAIKU, payer, "residents", { fetch }).complete(ASK);
  expect(state.recorded).toEqual([{ model: "claude-haiku-4-5", cost: 1.5 }]);
  // An answer from a model the host doesn't price is charged at the price of the one asked.
  await payingModel(GPT, payer, "coder", { fetch }).complete(ASK);
  expect(state.recorded[1]).toEqual({ model: "answered", cost: 2.8 });
});

test("the budget left counts what the host just paid, without waiting to read it again", async () => {
  const time = clock();
  const { source } = labSource({ budget: 1.5, used: 0 });
  const payer = payerOf(source, hosted({ now: time.now }));
  const { fetch } = stubFetch({ input: 1_000_000, output: 100_000 });
  await payingModel(HAIKU, payer, "residents", { fetch }).complete(ASK);
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    refused: "Your lab's starter budget of $1.5 is used up. Add your lab's own keys.",
  });
});

test("a null starter budget doesn't limit the host's key", async () => {
  const { source } = labSource({ budget: null, used: 1_000 });
  const payer = payerOf(source, hosted());
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
});

test("self-hosted, the server's keys pay for any address", async () => {
  const { source, state } = labSource({ budget: 0, used: 10 });
  const payer = payerOf(source, { env: HOST_ENV, hosted: false, hostPrices: {} });
  expect(await payer.keyFor(LOCAL, "coder")).toEqual({ key: "sk-host-openai", paidBy: "host" });
  expect(await payer.keyFor(HAIKU, "residents")).toEqual({
    key: "sk-ant-host-key",
    paidBy: "host",
  });
  const { sent, fetch } = stubFetch();
  await payingModel(LOCAL, payer, "coder", { fetch }).complete(ASK);
  expect(sent[0]?.url).toBe("https://models.example.edu/v1/chat/completions");
  expect(sent[0]?.headers.get("authorization")).toBe("Bearer sk-host-openai");
  // No starter budget, so nothing is charged to the lab.
  expect(state.recorded).toEqual([]);
  // A lab's own key still comes first.
  state.keys.openai = "sk-lab-openai";
  const own = payerOf(source, { env: HOST_ENV, hosted: false, hostPrices: {} });
  expect(await own.keyFor(LOCAL, "coder")).toEqual({ key: "sk-lab-openai", paidBy: "lab" });
});

test("a call records who paid", async () => {
  const { source } = labSource({});
  const payer = payerOf(source, hosted());
  const { fetch } = stubFetch();
  const calls: ModelCall[] = [];
  await judge({
    model: payingModel(HAIKU, payer, "coder", { fetch }),
    criteria: {
      name: "norms",
      version: 1,
      categories: [{ id: "neither", definition: "Anything." }],
    },
    item: { eventId: "e1", worldId: "w1", text: "Hello." },
    calls,
    by: "coder",
  });
  expect(calls[0]?.paidBy).toBe("host");
});

test("modelsOf lists the residents' model, the content check, the checker and the coder", async () => {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  frozen.plan.residents.contentCheck = { policy: "policy.md", model: GPT };
  frozen.plan.checker = { model: LOCAL, everyMinutes: 60 };
  frozen.plan.norms = { rules: "rules.yaml", lines: "lines.yaml", coder: HAIKU };
  expect(modelsOf(frozen)).toEqual([
    { role: "residents", ref: frozen.residents.model },
    { role: "content", ref: GPT },
    { role: "checker", ref: LOCAL },
    { role: "coder", ref: HAIKU },
  ]);
  const { source } = labSource({ budget: null });
  const payer = payerOf(
    source,
    hosted({ hostPrices: { "claude-opus-5-5": { input: 5, output: 25 } } }),
  );
  expect(await payingRefusals(frozen, payer)).toEqual([
    "The content check, gpt-x, isn't on the host's price list, so it needs your lab's OpenAI-compatible key.",
    "The checker, coder-x at https://models.example.edu/v1, needs your lab's OpenAI-compatible key.",
    "The coder, claude-haiku-4-5, isn't on the host's price list, so it needs your lab's Anthropic key.",
  ]);
});

test("$<n> is written with no more than two decimals", () => {
  expect(dollars(5)).toBe("$5");
  expect(dollars(4.5)).toBe("$4.5");
  expect(dollars(0.25)).toBe("$0.25");
  expect(dollars(1.2345)).toBe("$1.23");
});

test("the host's price list is empty when COMMONS_HOST_PRICES isn't set, and read when it is", async () => {
  expect(await loadHostPrices({})).toEqual({});
  const dir = await mkdtemp(join(tmpdir(), "host-prices-"));
  const file = join(dir, "prices.yaml");
  await writeFile(file, "claude-haiku-4-5: { input: 1, output: 5 }\n");
  expect(await loadHostPrices({ COMMONS_HOST_PRICES: file })).toEqual(HOST_PRICES_ONE);
  await writeFile(file, "claude-haiku-4-5: { input: -1 }\n");
  await expect(loadHostPrices({ COMMONS_HOST_PRICES: file })).rejects.toThrow(
    "should look like a plan's prices",
  );
});

const HOST_PRICES_ONE = { "claude-haiku-4-5": { input: 1, output: 5 } };
