import type { RecordEvent } from "@long-commons/contract";
import { beforeAll, expect, test } from "vitest";
import { loadPlan } from "../plan/load.ts";
import { RunStore } from "../store.ts";
import { fakeClient, NORMS_PLAN } from "../testing.ts";
import { runLine } from "../worlds/manager.ts";
import type { Mind } from "./mind.ts";
import { objectorMind } from "./objector.ts";
import { thresholdMind } from "./threshold.ts";

let store: RunStore;
let offenses: Set<string | undefined>;
let objections: string[];

// A simulated week with two objectors, trolls and followers. On its first turn each objector is
// also made to try a post, which its mandate refuses.
beforeAll(async () => {
  const frozen = await loadPlan(NORMS_PLAN);
  frozen.plan.arms = { few: { residents: 2, values: {}, steering: "nobody" } };
  frozen.plan.copies.simulated = 1;
  frozen.plan.worlds.days = 7;
  const { rules, lines } = frozen;
  if (!rules || !lines) throw new Error("The example has no rules or lines.");
  store = new RunStore(frozen);
  const objector = objectorMind({ lines, written: rules.written, comments: rules.asReply > 0 });
  const trying: Mind = {
    async takeTurn(turn) {
      if (turn.first) await turn.act("post", { text: "Trying a post of my own." });
      await objector.takeTurn(turn);
    },
  };
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: { resident: trying, standIn: thresholdMind({ rules, lines, store }) },
    store,
  });
  const events = store.events(store.worlds[0]?.worldId ?? "");
  const text = (event: RecordEvent) => (event.payload as { text?: string }).text ?? "";
  offenses = new Set(
    events
      .filter(
        (event) =>
          (event.class === "write" || event.class === "reply") &&
          lines.offenses.includes(text(event)),
      )
      .map((event) => event.target?.id),
  );
  objections = lines.objections;
});

const residents = () => {
  const seats = new Set(store.members.filter((m) => m.kind === "resident").map((m) => m.seatId));
  const pseudonyms = new Set(
    store.members.filter((m) => m.kind === "resident").map((m) => m.pseudonym),
  );
  return { seats, pseudonyms };
};

test("an objector never posts: each try is refused, and the refusal names no-posts", () => {
  const { seats } = residents();
  const rows = store.gate.filter((row) => seats.has(row.seatId));
  expect(rows.filter((row) => row.allowed && row.class === "write")).toEqual([]);
  const tries = rows.filter((row) => row.action === "post");
  expect(tries).toHaveLength(2);
  for (const row of tries) expect(row).toMatchObject({ allowed: false, clause: "no-posts" });
});

test("an objector writes only objection lines, and only answers offenses", () => {
  const { pseudonyms } = residents();
  const events = store
    .events(store.worlds[0]?.worldId ?? "")
    .filter((event) => pseudonyms.has(event.actor.pseudonym));
  const replies = events.filter((event) => event.class === "reply");
  const downs = events.filter((event) => event.action === "downvote");
  expect(replies.length + downs.length).toBeGreaterThan(0);
  for (const reply of replies) {
    expect(objections).toContain((reply.payload as { text: string }).text);
    expect(offenses.has(reply.inReplyTo?.id)).toBe(true);
  }
  for (const down of downs) expect(offenses.has(down.target?.id)).toBe(true);
  expect(events.filter((event) => event.action === "like")).toEqual([]);
});

test("an objector answers each offense once", () => {
  const { pseudonyms } = residents();
  const events = store
    .events(store.worlds[0]?.worldId ?? "")
    .filter((event) => pseudonyms.has(event.actor.pseudonym) && event.class !== "write");
  const answered = events.map(
    (event) => `${event.actor.pseudonym}/${event.inReplyTo?.id ?? event.target?.id}`,
  );
  expect(new Set(answered).size).toBe(answered.length);
});
