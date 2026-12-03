import { expect, test } from "vitest";
import { loadPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { type ModelCall, RunStore } from "../store.ts";
import { EXAMPLE_PLAN } from "../testing.ts";
import { spendOf, unpriced } from "./spend.ts";

function call(worldId: string, over: Partial<ModelCall>): ModelCall {
  return {
    worldId,
    seatId: "s",
    at: "2027-03-01T12:00:00.000Z",
    model: "claude-opus-5-5",
    answeredBy: "claude-opus-5-5",
    stopReason: "end_turn",
    system: "",
    messages: [],
    output: "",
    inputTokens: 1_000_000,
    outputTokens: 100_000,
    ...over,
  };
}

async function twoWorlds(): Promise<RunStore> {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new RunStore(frozen);
  const [one, two] = table(frozen);
  if (!one || !two) throw new Error("no rows");
  store.worlds.push({ ...one, worldId: "w1", line: "l", planVersion: "v" });
  store.worlds.push({ ...two, worldId: "w2", line: "l", planVersion: "v" });
  return store;
}

const PRICES = {
  "claude-opus-5-5": { input: 15, output: 75 },
  "judge-1": { input: 1, output: 2 },
};

test("spend counts every call in a world, by its price", async () => {
  const store = await twoWorlds();
  // $15 in and $7.50 out.
  store.calls.push(call("w1", {}));
  // Answered by the cheaper model after a fallback: priced by what answered.
  store.calls.push(call("w1", { answeredBy: "judge-1" }));
  store.calls.push(call("w2", { model: "judge-1", answeredBy: "judge-1", inputTokens: 500_000 }));
  const spent = spendOf(store, PRICES);
  const [one, two] = store.worlds;
  expect(spent.worlds[one?.key ?? ""]).toBeCloseTo(22.5 + 1.2, 6);
  expect(spent.worlds[two?.key ?? ""]).toBeCloseTo(0.5 + 0.2, 6);
  expect(spent.line).toBeCloseTo(22.5 + 1.2 + 0.7, 6);
  expect(spent.unpriced).toEqual([]);
});

test("a call with no price is named, never counted as free", async () => {
  const store = await twoWorlds();
  store.calls.push(call("w1", { model: "mystery", answeredBy: "mystery" }));
  expect(spendOf(store, PRICES).unpriced).toEqual(["mystery"]);
  expect(unpriced(["claude-opus-5-5", "mystery", "other"], PRICES)).toEqual(["mystery", "other"]);
  expect(unpriced(["x"], undefined)).toEqual(["x"]);
});
