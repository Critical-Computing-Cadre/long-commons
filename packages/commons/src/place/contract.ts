import type { RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import { forumResident, forumStandIn } from "../minds/forum-script.ts";
import { loadPlan } from "../plan/load.ts";
import type { CheckRecord, RunStore } from "../store.ts";
import { RunStore as Store } from "../store.ts";
import { EXAMPLE_PLAN, fakeClient } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import type { RunPlace } from "./place.ts";

/** A place to test, a second opening of the same run as another process would, and the clean-up. */
export interface Opened {
  place: RunPlace;
  another: () => RunPlace;
  done: () => Promise<void>;
}

/** The agent-share example, run on the fake platform. */
export async function simulated(): Promise<RunStore> {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  const store = new Store(frozen);
  const { client } = fakeClient();
  await runLine({
    frozen,
    client,
    minds: { resident: forumResident(), standIn: forumStandIn() },
    store,
  });
  return store;
}

/** Everything a store holds, to compare two stores. */
function contents(store: RunStore) {
  return {
    frozen: store.frozen,
    worlds: store.worlds,
    members: store.members,
    gate: store.gate,
    calls: store.calls,
    mandates: store.mandates,
    votes: store.votes,
    violations: store.violations,
    amendments: store.amendments,
    checks: store.checks,
    decisions: store.decisions,
    codes: store.codes,
    beliefs: store.beliefs,
    // A folder reads worlds back in its files' order, so records compare by world.
    records: store
      .worldIds()
      .sort()
      .map((worldId) => [worldId, store.cursor(worldId), store.events(worldId)]),
  };
}

export const CHECK: CheckRecord = {
  worldId: "w1",
  eventId: "e-check",
  seatId: "seat_1",
  mandate: "helper-1@1",
  clause: "tone",
  model: "script",
  verdict: "borderline",
  why: "It was curt.",
  seeded: false,
  quotes: [],
};

function post(id: string, pseudonym: string, over: Partial<RecordEvent> = {}): RecordEvent {
  return {
    id,
    cursor: id,
    worldId: "w-people",
    at: "2027-01-04T01:00:00.000Z",
    actor: { pseudonym, kind: "participant" },
    action: "post",
    class: "write",
    payload: { text: "my own words" },
    wiped: false,
    ...over,
  };
}

/** The tests every place passes, so a folder and the database hold a run the same way. */
export function describePlace(label: string, open: () => Promise<Opened>): void {
  const withPlace = (name: string, body: (opened: Opened) => Promise<void>) =>
    test(`${label}: ${name}`, async () => {
      const opened = await open();
      try {
        await body(opened);
      } finally {
        await opened.done();
      }
    }, 60_000);

  withPlace("a saved run reads back the same", async ({ place }) => {
    const store = await simulated();
    await place.save(store);
    expect(contents(await place.read())).toEqual(contents(store));
  });

  withPlace("a second save after more turns reads back the same", async ({ place }) => {
    const store = await simulated();
    await place.save(store);
    const [first] = store.gate;
    if (!first) throw new Error("no gate rows");
    store.gate.push({ ...first, at: "2027-01-09T00:00:00.000Z" });
    store.checks.push(CHECK);
    await place.save(store);
    expect(contents(await place.read())).toEqual(contents(store));
  });

  withPlace(
    "a decision another process appended survives this store's save",
    async ({ place, another }) => {
      const store = await simulated();
      await place.save(store);
      const decision = {
        item: "e-check/script",
        decision: "upheld" as const,
        note: "Agreed.",
        by: "Ana",
        at: "2027-01-05T00:00:00.000Z",
      };
      await another().appendDecision(decision);
      store.gate.push({ ...(store.gate[0] as RunStore["gate"][number]) });
      await place.save(store);
      expect((await place.read()).decisions).toContainEqual(decision);
      expect(await place.readDecisions()).toContainEqual(decision);
    },
  );

  withPlace("a withdrawal empties words on the next save", async ({ place }) => {
    const store = await simulated();
    store.addEvents("w-people", [post("p1", "p_ana")], "p1");
    store.calls.push({
      worldId: "w-people",
      seatId: "seat_1",
      at: "2027-01-04T02:00:00.000Z",
      model: "script",
      answeredBy: "script",
      stopReason: null,
      system: "You are a helper.",
      messages: [{ role: "user", content: "p_ana wrote: my own words" }],
      output: "Thanks.",
      inputTokens: 1,
      outputTokens: 1,
    });
    await place.save(store);
    store.addEvents(
      "w-people",
      [post("p2", "p_ana", { action: "withdraw", class: "withdraw", payload: {} })],
      "p2",
    );
    await place.save(store);
    const back = await place.read();
    expect(back.events("w-people").map((event) => event.id)).toEqual(["p2"]);
    const call = back.calls.find((each) => each.worldId === "w-people");
    expect(call?.system).toMatch(/^Emptied: /);
    expect(JSON.stringify(back.calls)).not.toContain("my own words");
  });

  withPlace(
    "a withdrawal empties a note on a flag of their words that another process added meanwhile",
    async ({ place, another }) => {
      const store = await simulated();
      store.addEvents("w-people", [post("p1", "p_ana")], "p1");
      const flag = { ...CHECK, worldId: "w-people", eventId: "p1" };
      store.checks.push(flag);
      await place.save(store);
      // While the runner holds the run, a reviewer decides the flag in the admin app.
      await another().appendDecision({
        item: "p1/script",
        decision: "upheld",
        note: "She wrote: my own words",
        by: "Ana",
        at: "2027-01-04T03:00:00.000Z",
      });
      store.addEvents(
        "w-people",
        [post("p2", "p_ana", { action: "withdraw", class: "withdraw", payload: {} })],
        "p2",
      );
      await place.save(store);
      const back = await another().read();
      expect(back.decisions.map((each) => [each.by, each.note])).toEqual([["Ana", ""]]);
      expect(JSON.stringify(await another().readDecisions())).not.toContain("my own words");
    },
  );

  withPlace(
    "files: missing is null, written reads back, appended lines keep their order, listFiles is sorted by prefix",
    async ({ place }) => {
      await place.save(await simulated());
      expect(await place.readText("state.json")).toBeNull();
      await place.writeText("state.json", "{}\n");
      await place.writeText("state.json", '{"life":1}\n');
      expect(await place.readText("state.json")).toBe('{"life":1}\n');
      await place.appendText("controls.jsonl", "one\n");
      await place.appendText("controls.jsonl", "two\n");
      expect(await place.readText("controls.jsonl")).toBe("one\ntwo\n");
      await place.writeText("measures/steady.csv", "a\n");
      await place.writeText("measures/norms.csv", "b\n");
      expect(await place.listFiles("measures/")).toEqual([
        "measures/norms.csv",
        "measures/steady.csv",
      ]);
    },
  );

  withPlace(
    "the lock: a second lock is refused while the first holds it, and taken once it's let go",
    async ({ place, another }) => {
      await place.save(await simulated());
      const release = await place.lock();
      expect(await another().holder()).not.toBeNull();
      await expect(another().lock()).rejects.toThrow(/is running this run\. Stop it first\./);
      await release();
      expect(await another().holder()).toBeNull();
      const again = await another().lock();
      await again();
    },
  );

  withPlace("exists is false before the first save, and true after", async ({ place }) => {
    expect(await place.exists()).toBe(false);
    await place.save(await simulated());
    expect(await place.exists()).toBe(true);
  });
}
