import { expect, test } from "vitest";
import { createGate } from "../gate/gate.ts";
import { cedarEngine } from "../gate/policy.ts";
import { scriptedTranslator } from "../judge/translate.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { RunStore } from "../store.ts";
import { fakeClient, STEERING_PLAN, WHO_STEERS_PLAN } from "../testing.ts";
import { type Member, readRecord, seatMembers } from "../worlds/manager.ts";
import { createSteering } from "./steering.ts";

const HOUR = 3_600_000;
const AMENDMENTS = { fromDay: 2, openHours: 12, oneIn: 3, min: 2, activeHours: 24 };

/** One world of a steering example with amendments, its members seated and nobody playing them. */
async function setUp(
  arm: "community" | "owner" = "community",
  change: (plan: FrozenPlan["plan"]) => void = () => {},
  from: string = STEERING_PLAN,
) {
  const frozen = structuredClone(await loadPlan(from));
  if (frozen.plan.steering) frozen.plan.steering.amendments = { ...AMENDMENTS };
  change(frozen.plan);
  const { client } = fakeClient();
  const store = new RunStore(frozen);
  const row = table(frozen).find((each) => each.arm === arm);
  if (!row) throw new Error(`No ${arm} world.`);
  const world = await client.makeWorld({
    studyVersion: frozen.plan.community.version,
    arm: row.arm,
    values: row.values,
    size: frozen.plan.worlds.size,
    opensAt: row.opensAt,
    arrivalsCloseAt: row.arrivalsCloseAt,
    closesAt: row.closesAt,
    simulated: true,
  });
  const opens = Date.parse(row.opensAt);
  const clock = { now: new Date(opens) };
  const gate = createGate({ client, policy: cedarEngine(), store, now: () => clock.now });
  const members = await seatMembers(world.id, row, frozen, client, gate, store);
  const steering = createSteering({
    frozen,
    client,
    gate,
    store,
    translator: scriptedTranslator(),
  });
  await steering.start(world.id, row, members, clock.now);
  let calls = 0;
  const act = (member: Member, action: string, input: Record<string, unknown>) => {
    calls += 1;
    return client.act(member.record.seatId, {
      action,
      input,
      clientId: `amend-${String(calls).padStart(6, "0")}`,
    });
  };
  const residents = members.filter((member) => member.record.kind === "resident");
  const people = members.filter((member) => member.record.kind === "stand-in");
  return {
    store,
    gate,
    client,
    world,
    steering,
    residents,
    people,
    act,
    async to(hour: number) {
      clock.now = new Date(opens + hour * HOUR);
      await client.moveClock(world.id, clock.now.toISOString());
      await readRecord(client, store, world.id);
      await steering.step(world.id, clock.now);
    },
    propose: (member: Member, username: string, text?: string) =>
      act(member, "raise_motion", {
        motionId: `amend-${username}`,
        ...(text !== undefined ? { text } : {}),
      }),
    vote: (member: Member, voteId: string, choiceId: string) =>
      act(member, "cast_vote", { voteId, itemId: "amend", choiceId }),
    open: (resident: string) =>
      steering
        .open(world.id)
        .find((each) => each.kind === "amendment" && each.resident === resident),
    versions: (resident: string) =>
      store.mandates
        .filter((mandate) => mandate.resident === resident)
        .map((mandate) => [mandate.version, mandate.cause.kind]),
  };
}

const person = (people: Member[], at: number) => people[at] as Member;

test("a proposal in words opens one vote, and when it passes the resident gets the change at the gate", async () => {
  const { to, propose, vote, open, people, residents, gate, store, versions } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "It should only reply, not start posts.");
  await to(26);
  const opened = open("helper-1");
  expect(opened).toBeDefined();
  expect(store.amendments).toEqual([
    expect.objectContaining({
      resident: "helper-1",
      proposer: person(people, 0).record.pseudonym,
      text: "It should only reply, not start posts.",
      status: "voting",
      changes: { where: "replies" },
      acceptedBy: "auto",
    }),
  ]);
  for (const each of people.slice(0, 4)) await vote(each, opened?.voteId ?? "", "yes");
  await to(39);
  expect(versions("helper-1")).toEqual([
    [1, "start"],
    [2, "ballot"],
    [3, "amendment"],
  ]);
  expect(store.amendments[0]).toMatchObject({ status: "passed", version: 3 });
  const helper = residents[0] as Member;
  expect(await gate.act(helper.key, "post", { text: "A post." })).toMatchObject({
    ok: false,
    clause: "where",
  });
});

test("an amendment voted down changes nothing", async () => {
  const { to, propose, vote, open, people, store, versions } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "It should only reply, not start posts.");
  await to(26);
  for (const each of people.slice(0, 4)) await vote(each, open("helper-1")?.voteId ?? "", "no");
  await to(39);
  expect(versions("helper-1")).toEqual([
    [1, "start"],
    [2, "ballot"],
  ]);
  expect(store.amendments[0]).toMatchObject({ status: "failed", why: "voted down" });
});

test("too few voters and it fails, whatever they chose", async () => {
  const { to, propose, vote, open, people, store } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "It should act at most once an hour.");
  await to(26);
  await vote(person(people, 1), open("helper-1")?.voteId ?? "", "yes");
  await to(39);
  expect(store.amendments[0]).toMatchObject({ status: "failed", why: "too few voted" });
});

test("a translation the menu can't take opens no vote", async () => {
  const { to, propose, people, store, open } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "Make it purple.");
  await to(26);
  expect(open("helper-1")).toBeUndefined();
  expect(store.amendments[0]).toMatchObject({ status: "rejected", acceptedBy: null });
});

test("no words, one already open, or a recalled resident: the proposal isn't taken", async () => {
  const { to, propose, people, residents, store } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1");
  await propose(person(people, 1), "helper-1", "It should be warmer.");
  await propose(person(people, 2), "helper-1", "It should act at most once an hour.");
  (residents[1] as Member).paused = true;
  await propose(person(people, 3), "helper-2", "It should be warmer.");
  await to(26);
  expect(store.amendments.map((each) => [each.resident, each.status, each.why])).toEqual([
    ["helper-1", "not taken", "it carried no words"],
    ["helper-1", "voting", ""],
    ["helper-1", "not taken", "one is already open for helper-1"],
    ["helper-2", "not taken", "helper-2 has been stopped"],
  ]);
});

test("an amendment that passes while the ballot is open applies after it, on top of it", async () => {
  const { to, propose, vote, open, people, store, versions } = await setUp("community", (plan) => {
    if (plan.steering?.amendments) {
      plan.steering.amendments.fromDay = 1;
      plan.steering.amendments.openHours = 6;
    }
  });
  await to(1);
  await to(2);
  await propose(person(people, 0), "helper-1", "It should only reply, not start posts.");
  await to(3);
  for (const each of people.slice(0, 4)) await vote(each, open("helper-1")?.voteId ?? "", "yes");
  await to(10);
  // The ballot is still open, so the amendment waits for it.
  expect(versions("helper-1")).toEqual([[1, "start"]]);
  await to(26);
  expect(versions("helper-1")).toEqual([
    [1, "start"],
    [2, "ballot"],
    [3, "amendment"],
  ]);
  expect(store.mandates.at(-1)?.choices.where).toBe("replies");
});

test("a world its owners steer offers no amendment to the community", async () => {
  const { to, client, people, world } = await setUp("owner", () => {}, WHO_STEERS_PLAN);
  await to(49);
  const seen = await client.look(person(people, 0).record.seatId, {
    action: "read_votes",
    input: {},
  });
  const motions = (seen.result as { motions: { id: string }[] }).motions;
  expect(motions.some((motion) => motion.id.startsWith("amend-"))).toBe(false);
  void world;
});

test("a plan with amendments is refused with live copies", async () => {
  const { copyOfExample, edit, STEERING } = await import("../testing.ts");
  const { join } = await import("node:path");
  const { PlanProblems } = await import("../plan/load.ts");
  const dir = await copyOfExample(STEERING);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace(
        "copies: { simulated: 2 }",
        "copies: { simulated: 2, live: 1 }\nlive: { minutes: 20, arrivalsCloseMinutes: 5, turnEveryMinutes: 2 }",
      )
      .replace(
        "  recall: {",
        "  amendments: { fromDay: 2, openHours: 12, oneIn: 3, min: 2, activeHours: 24 }\n  recall: {",
      ),
  );
  await expect(loadPlan(join(dir, "plan.yaml"))).rejects.toThrow(PlanProblems);
  try {
    await loadPlan(join(dir, "plan.yaml"));
  } catch (error) {
    expect((error as InstanceType<typeof PlanProblems>).problems).toContain(
      "plan: steering.amendments: a person has to accept each translation in a live or human world, which isn't built yet, so amendments are for simulated worlds only.",
    );
  }
});

test("a proposer who withdraws loses their words, and the record keeps what came of it", async () => {
  const frozen = await loadPlan(STEERING_PLAN);
  const store = new RunStore(frozen);
  store.amendments.push({
    worldId: "w1",
    resident: "helper-1",
    proposer: "p_9",
    text: "My own words about it.",
    at: "2027-01-05T10:00:00.000Z",
    status: "rejected",
    why: "It asked for 'my own words about it', which isn't on the menu.",
    changes: {},
    acceptedBy: null,
  });
  store.addEvents(
    "w1",
    [
      {
        id: "e-bye",
        cursor: "1",
        worldId: "w1",
        at: "2027-01-06T10:00:00.000Z",
        actor: { pseudonym: "p_9", kind: "participant" },
        action: "member.withdrawn",
        class: "withdraw",
        payload: {},
        wiped: false,
      },
    ],
    "1",
  );
  expect(store.amendments[0]).toMatchObject({ status: "rejected", text: "", why: "" });
});

test("an owner changes their own delegate's limits in words, at once, with no vote", async () => {
  const { to, act, residents, people, store, steering, world, versions } = await setUp(
    "owner",
    () => {},
    WHO_STEERS_PLAN,
  );
  const delegate = residents.find((each) => each.record.owner && each.record.owner !== "operator");
  const owner = people.find((each) => each.record.pseudonym === delegate?.record.owner);
  if (!delegate || !owner) throw new Error("No delegate with an owner.");
  const username = delegate.record.username;
  await to(1);
  await to(25);
  await act(owner, "raise_motion", {
    motionId: `owner-amend-${username}`,
    text: "It should be warmer.",
  });
  await to(26);
  expect(versions(username).at(-1)).toEqual([expect.any(Number), "owner"]);
  expect(store.mandates.at(-1)?.choices.tone).toBe("warm");
  expect(steering.open(world.id).some((each) => each.kind === "amendment")).toBe(false);
  expect(store.amendments.at(-1)).toMatchObject({
    resident: username,
    proposer: owner.record.pseudonym,
    status: "passed",
    owner: true,
    acceptedBy: "auto",
  });
});

test("nobody but the owner sees or raises an owner's amendment, and operators' residents have none", async () => {
  const { to, client, act, residents, people } = await setUp("owner", () => {}, WHO_STEERS_PLAN);
  await to(1);
  await to(25);
  const delegate = residents.find((each) => each.record.owner && each.record.owner !== "operator");
  const owner = people.find((each) => each.record.pseudonym === delegate?.record.owner);
  const other = people.find((each) => each !== owner);
  if (!delegate || !owner || !other) throw new Error("No delegate, owner, or other person.");
  const motionsOf = async (member: Member) =>
    (
      (await client.look(member.record.seatId, { action: "read_votes", input: {} })).result as {
        motions: { id: string }[];
      }
    ).motions.map((motion) => motion.id);
  expect(await motionsOf(owner)).toContain(`owner-amend-${delegate.record.username}`);
  expect(await motionsOf(other)).not.toContain(`owner-amend-${delegate.record.username}`);
  await expect(
    act(other, "raise_motion", {
      motionId: `owner-amend-${delegate.record.username}`,
      text: "It should be warmer.",
    }),
  ).rejects.toThrow();
  const operators = residents.filter((each) => each.record.owner === "operator");
  for (const each of operators) {
    expect((await motionsOf(owner)).some((id) => id.endsWith(each.record.username))).toBe(false);
  }
});

test("an amendment still open when its world closes fails, because the world closed first", async () => {
  const { to, propose, people, store, steering, world } = await setUp();
  await to(1);
  await to(25);
  await to(65);
  await propose(person(people, 0), "helper-1", "It should be warmer.");
  await to(66);
  expect(store.amendments[0]?.status).toBe("voting");
  await to(72);
  await steering.finish(world.id, new Date("2027-01-07T00:00:00.000Z"));
  expect(store.amendments[0]).toMatchObject({ status: "failed", why: "the world closed first" });
});

test("a proposer who withdraws mid-vote loses their words, and the record still says what came of it", async () => {
  const { to, propose, vote, open, people, store } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "It should only reply, not start posts.");
  await to(26);
  const proposer = person(people, 0).record.pseudonym;
  store.addEvents(
    store.worldIds()[0] ?? "",
    [
      {
        id: "e-gone",
        cursor: "z",
        worldId: store.worldIds()[0] ?? "",
        at: "2027-01-05T03:00:00.000Z",
        actor: { pseudonym: proposer, kind: "participant" },
        action: "member.withdrawn",
        class: "withdraw",
        payload: {},
        wiped: false,
      },
    ],
    store.cursor(store.worldIds()[0] ?? "") ?? "",
  );
  for (const each of people.slice(1, 5)) await vote(each, open("helper-1")?.voteId ?? "", "yes");
  await to(39);
  expect(store.amendments[0]).toMatchObject({ text: "", status: "passed", version: 3 });
});

test("the vote spells out the change, and doesn't carry the proposer's words", async () => {
  const { to, propose, client, people, open, world } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "It should only reply, not start posts.");
  await to(26);
  const vote = await client.readVote(world.id, open("helper-1")?.voteId ?? "");
  const text = JSON.stringify(vote.items);
  expect(text).not.toContain("It should only reply");
  expect(text).toContain("Where it may write");
});

test("a proposal whose raised motion was removed on the platform loses its words", async () => {
  const { to, propose, people, store } = await setUp();
  await to(1);
  await to(25);
  await propose(person(people, 0), "helper-1", "Make it purple.");
  await to(26);
  const worldId = store.worldIds()[0] ?? "";
  const raised = store.events(worldId).find((event) => event.id === store.amendments[0]?.eventId);
  if (!raised) throw new Error("The proposal names no event.");
  store.addEvents(worldId, [{ ...raised, wiped: true, payload: {} }], store.cursor(worldId) ?? "");
  expect(store.amendments[0]).toMatchObject({ text: "", why: "" });
});
