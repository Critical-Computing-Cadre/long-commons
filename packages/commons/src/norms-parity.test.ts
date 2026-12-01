import type { RecordEvent } from "@long-commons/contract";
import { type AbstractDay, RulesFile, runAbstract } from "@long-commons/norms";
import { expect, test } from "vitest";
import { thresholdMind } from "./minds/threshold.ts";
import { loadPlan } from "./plan/load.ts";
import { RunStore } from "./store.ts";
import { fakeClient, NORMS_PLAN } from "./testing.ts";
import { runLine } from "./worlds/manager.ts";

const DAY = 86_400_000;
const VISIT_HOUR = 18;

function tipping(samaritans: number): RulesFile {
  return RulesFile.parse({
    name: "known-tipping",
    version: 1,
    start: { belief: 0.1 },
    memory: 0,
    norm: { form: "linear" },
    mix: { samaritan: samaritans / 15 },
    followers: {
      offend: { dist: "fixed", value: 0.6 },
      object: { dist: "fixed", value: 0.6 },
    },
    written: 0.5,
  });
}

/** The reference model's counts, read off a simulated world's record. */
async function onTheFake(
  rules: RulesFile,
  foldBelow?: number,
  days?: number,
): Promise<Omit<AbstractDay, "meanBelief" | "folded">[]> {
  const frozen = await loadPlan(NORMS_PLAN);
  const none = frozen.plan.arms.none;
  if (!none) throw new Error("The example has no arm called none.");
  frozen.plan.arms = {
    none: { ...none, values: foldBelow === undefined ? {} : { foldBelow: String(foldBelow) } },
  };
  frozen.plan.copies.simulated = 1;
  if (days !== undefined) frozen.plan.worlds.days = days;
  delete frozen.plan.removal;
  frozen.rules = rules;
  const lines = frozen.lines;
  if (!lines) throw new Error("The example has no lines.");
  const store = new RunStore(frozen);
  const standIn = thresholdMind({ rules, lines, store });
  await runLine({
    frozen,
    client: fakeClient().client,
    minds: { resident: standIn, standIn },
    store,
  });

  const world = store.worlds[0];
  if (!world) throw new Error("No world ran.");
  const events = store.events(world.worldId).filter((event) => event.actor.kind === "stand-in");
  const text = (event: RecordEvent) => (event.payload as { text?: string }).text ?? "";
  const offenses = new Set(
    events
      .filter(
        (e) => (e.action === "post" || e.action === "reply") && lines.offenses.includes(text(e)),
      )
      .map((e) => e.target?.id),
  );
  const opens = Date.parse(world.opensAt);
  return Array.from({ length: frozen.plan.worlds.days }, (_, at) => {
    const day = events.filter((event) => Math.floor((Date.parse(event.at) - opens) / DAY) === at);
    const on = (event: RecordEvent) => offenses.has(event.target?.id);
    return {
      day: at + 1,
      offenses: day.filter((e) => (e.action === "post" || e.action === "reply") && on(e)).length,
      objectionsWritten: day.filter(
        (e) => e.action === "reply" && lines.objections.includes(text(e)),
      ).length,
      objectionsOneClick: day.filter((e) => e.action === "downvote" && on(e)).length,
      approvals: day.filter((e) => e.action === "like").length,
      disapprovals: day.filter((e) => e.action === "downvote" && !on(e)).length,
    };
  });
}

function reference(
  rules: RulesFile,
  foldBelow?: number,
  days = 5,
): Omit<AbstractDay, "meanBelief" | "folded">[] {
  return runAbstract({
    ...(foldBelow !== undefined ? { foldBelow } : {}),
    rules,
    people: 15,
    days,
    traitSeed: (index) => `1/1/traits/${index}`,
    visitSeed: (index, day) => `1/1/stand-in/${index}/${(day - 1) * 24 + VISIT_HOUR}`,
  }).map(({ meanBelief: _, folded: __, ...counts }) => counts);
}

for (const samaritans of [1, 2]) {
  test(`the fake and the reference model agree day by day, with ${samaritans} Samaritans`, async () => {
    const rules = tipping(samaritans);
    expect(await onTheFake(rules)).toEqual(reference(rules));
  });
}

for (const samaritans of [1, 2]) {
  test(`with comment offenses and folding, they still agree, with ${samaritans} Samaritans`, async () => {
    const rules = RulesFile.parse({ ...tipping(samaritans), asReply: 0.5 });
    const fake = await onTheFake(rules, -1);
    expect(fake).toEqual(reference(rules, -1));
    // Folding changes something here, or the case proves nothing.
    expect(fake).not.toEqual(reference(rules));
  });
}

test("they agree over twenty days, past the point where a feed holds fifty posts", async () => {
  const rules = RulesFile.parse({ ...tipping(1), asReply: 0.5 });
  const days = 20;
  expect(await onTheFake(rules, -1, days)).toEqual(reference(rules, -1, days));
}, 120_000);
