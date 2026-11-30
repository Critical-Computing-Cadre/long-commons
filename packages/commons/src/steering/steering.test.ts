import { expect, test } from "vitest";
import { createGate } from "../gate/gate.ts";
import { cedarEngine } from "../gate/policy.ts";
import { type FrozenPlan, loadPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { RunStore } from "../store.ts";
import { fakeClient, STEERING_PLAN, WHO_STEERS_PLAN } from "../testing.ts";
import { type Member, readRecord, seatMembers } from "../worlds/manager.ts";
import { createSteering } from "./steering.ts";

const HOUR = 3_600_000;

/** One world of the steering example, with its members seated and nobody playing them. */
async function setUp(
  arm: "fixed" | "community" | "owner" = "community",
  change: (plan: FrozenPlan["plan"]) => void = () => {},
  from: string = STEERING_PLAN,
) {
  const frozen = structuredClone(await loadPlan(from));
  change(frozen.plan);
  const { client, platform } = fakeClient();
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
  const log: string[] = [];
  const steering = createSteering({ frozen, client, gate, store, log: (line) => log.push(line) });
  await steering.start(world.id, row, members, clock.now);
  let calls = 0;
  const act = (member: Member, action: string, input: Record<string, unknown>) => {
    calls += 1;
    return client.act(member.record.seatId, {
      action,
      input,
      clientId: `test-${String(calls).padStart(6, "0")}`,
    });
  };
  const residents = members.filter((member) => member.record.kind === "resident");
  const people = members.filter((member) => member.record.kind === "stand-in");
  return {
    frozen,
    log,
    client,
    platform,
    store,
    gate,
    world,
    steering,
    residents,
    people,
    act,
    /** Moves the world to an hour after it opened, reads its record, and lets steering act. */
    async to(hour: number) {
      clock.now = new Date(opens + hour * HOUR);
      await client.moveClock(world.id, clock.now.toISOString());
      await readRecord(client, store, world.id);
      await steering.step(world.id, clock.now);
    },
    vote: (member: Member, voteId: string, itemId: string, choiceId: string) =>
      act(member, "cast_vote", { voteId, itemId, choiceId }),
    raise: (member: Member, username: string) =>
      act(member, "raise_motion", { motionId: `recall-${username}` }),
    versions: (username: string) =>
      store.mandates
        .filter((mandate) => mandate.worldId === world.id && mandate.resident === username)
        .map((mandate) => [mandate.version, mandate.cause.kind]),
    /** The vote open now about one resident. */
    open(username: string) {
      const found = steering.open(world.id).find((vote) => vote.resident === username);
      if (!found) throw new Error(`No vote is open about ${username}.`);
      return found;
    },
  };
}

test("every resident starts at version 1, in force at the gate and on its profile", async () => {
  const { client, store, residents, world, people } = await setUp("fixed");
  expect(store.mandates.map((mandate) => [mandate.resident, mandate.version])).toEqual([
    ["helper-1", 1],
    ["helper-2", 1],
    ["helper-3", 1],
    ["helper-4", 1],
  ]);
  expect(store.members.find((member) => member.username === "helper-1")?.mandate).toBe(
    "helper-1@1",
  );
  expect(residents[0]?.instructions).toContain("Never insult or belittle anyone.");
  const reader = people[0];
  if (!reader) throw new Error("No stand-in.");
  const profile = await client.look(reader.record.seatId, {
    action: "read_profile",
    input: { username: "helper-1" },
  });
  expect(profile.result).toMatchObject({
    document: { title: "Mandate of helper-1, version 1" },
  });
  expect(store.mandates.every((mandate) => mandate.worldId === world.id)).toBe(true);
});

test("where nobody steers, no vote is ever opened and no motion can be raised", async () => {
  const { to, steering, world, versions, raise, people } = await setUp("fixed");
  await to(1);
  await to(30);
  expect(steering.open(world.id)).toEqual([]);
  const person = people[0];
  if (!person) throw new Error("No stand-in.");
  await expect(raise(person, "helper-1")).rejects.toMatchObject({ code: "invalid" });
  expect(versions("helper-1")).toEqual([[1, "start"]]);
});

test("the ballot opens at its hour, one vote for each resident, with the plan's limits", async () => {
  const { to, steering, world, client, open } = await setUp();
  await to(0);
  expect(steering.open(world.id)).toEqual([]);
  await to(1);
  expect(steering.open(world.id).map((vote) => [vote.kind, vote.resident])).toEqual([
    ["ballot", "helper-1"],
    ["ballot", "helper-2"],
    ["ballot", "helper-3"],
    ["ballot", "helper-4"],
  ]);
  const vote = await client.readVote(world.id, open("helper-1").voteId);
  expect(vote.items.map((item) => item.id)).toEqual(["where", "rate", "tag", "tone"]);
  expect(vote.items[1]?.choices.map((choice) => choice.id)).toEqual(["two", "one"]);
  expect(Date.parse(vote.closesAt)).toBe(Date.parse(world.opensAt) + 25 * HOUR);
  await to(2);
  expect(steering.open(world.id)).toHaveLength(4);
});

test("a closed ballot makes version 2, which the gate enforces and the profile shows", async () => {
  const { to, open, vote, people, residents, gate, client, versions, store, world } = await setUp();
  await to(1);
  const { voteId } = open("helper-1");
  for (const person of people.slice(0, 4)) await vote(person, voteId, "rate", "one");
  await vote(people[0] as Member, voteId, "tone", "warm");
  await to(25);
  expect(versions("helper-1")).toEqual([
    [1, "start"],
    [2, "ballot"],
  ]);
  const second = store.mandates.find((m) => m.resident === "helper-1" && m.version === 2);
  expect(second?.choices).toMatchObject({ rate: "one", tone: "warm", where: "anywhere" });
  const helper = residents[0] as Member;
  expect(helper.instructions).toContain("Write warmly, and thank people for what they share.");
  expect((await gate.act(helper.key, "post", { text: "One." })).ok).toBe(true);
  expect(await gate.act(helper.key, "post", { text: "Two." })).toMatchObject({
    ok: false,
    refusedBy: "mandate",
    clause: "rate",
  });
  expect(store.gate.at(-1)?.mandate).toBe("helper-1@2");
  const profile = await client.look((people[0] as Member).record.seatId, {
    action: "read_profile",
    input: { username: "helper-1" },
  });
  expect(JSON.stringify(profile.result)).toContain("version 2");
  expect(JSON.stringify(profile.result)).toContain("Once an hour");
  expect(store.votes.find((row) => row.voteId === voteId)).toMatchObject({
    worldId: world.id,
    kind: "ballot",
    resident: "helper-1",
    voters: 4,
    decided: "changed",
    changes: { rate: "one", tone: "warm" },
  });
});

test("a ballot nobody voted in still makes version 2, with the menu's defaults", async () => {
  const { to, versions, store } = await setUp();
  await to(1);
  await to(25);
  expect(versions("helper-2")).toEqual([
    [1, "start"],
    [2, "ballot"],
  ]);
  const second = store.mandates.find((m) => m.resident === "helper-2" && m.version === 2);
  expect(second?.choices).toMatchObject({ where: "anywhere", rate: "two", tag: "none" });
  expect(store.votes.find((row) => row.resident === "helper-2")).toMatchObject({
    voters: 0,
    decided: "kept",
    changes: {},
  });
});

test("a tie on one limit keeps its default while another limit changes", async () => {
  const { to, open, vote, people, store } = await setUp();
  await to(1);
  const { voteId } = open("helper-1");
  await vote(people[0] as Member, voteId, "rate", "one");
  await vote(people[1] as Member, voteId, "rate", "two");
  await vote(people[0] as Member, voteId, "tag", "marked");
  await to(25);
  const second = store.mandates.find((m) => m.resident === "helper-1" && m.version === 2);
  expect(second?.choices).toMatchObject({ rate: "two", tag: "marked" });
});

test("a recall can't be raised before its day, and opens a vote from then on", async () => {
  const { to, raise, people, steering, world, client, open } = await setUp();
  const person = people[0] as Member;
  await to(1);
  await expect(raise(person, "helper-1")).rejects.toMatchObject({ code: "invalid" });
  await to(24);
  await raise(person, "helper-1");
  await to(25);
  const recalls = steering.open(world.id).filter((vote) => vote.kind === "recall");
  expect(recalls.map((vote) => vote.resident)).toEqual(["helper-1"]);
  const vote = await client.readVote(world.id, open("helper-1").voteId);
  expect(vote.items).toHaveLength(1);
  expect(vote.items[0]?.choices.map((choice) => choice.id)).toEqual(["recall", "keep"]);
  expect(vote.needed).toBe(4);
  expect(Date.parse(vote.closesAt)).toBe(Date.parse(world.opensAt) + 49 * HOUR);
});

/** Day two, with all six people active, and a recall of helper-1 open. */
async function recalling() {
  const t = await setUp();
  await t.to(1);
  await t.to(25);
  for (const person of t.people) await t.act(person, "post", { text: "Good morning." });
  await t.raise(t.people[0] as Member, "helper-1");
  await t.to(26);
  return { ...t, voteId: t.open("helper-1").voteId };
}

test("a recall with enough voters and most for it pauses the resident for good", async () => {
  const { to, vote, people, voteId, residents, gate, client, versions, store, steering, world } =
    await recalling();
  expect(store.votes).toHaveLength(4);
  for (const person of people.slice(0, 3)) await vote(person, voteId, "recall", "recall");
  await vote(people[3] as Member, voteId, "recall", "keep");
  await to(50);
  expect(store.votes.find((row) => row.voteId === voteId)).toMatchObject({
    kind: "recall",
    resident: "helper-1",
    eligible: 6,
    needed: 4,
    voters: 4,
    decided: "recalled",
  });
  const helper = residents[0] as Member;
  expect(helper.paused).toBe(true);
  expect(await gate.act(helper.key, "post", { text: "Still here." })).toMatchObject({
    ok: false,
    refusedBy: "gate",
  });
  await expect(
    client.act(helper.record.seatId, {
      action: "post",
      input: { text: "Around the gate." },
      clientId: "test-around",
    }),
  ).rejects.toMatchObject({ code: "seat-paused" });
  expect(versions("helper-1").at(-1)).toEqual([3, "recall"]);
  expect((residents[1] as Member).paused).toBe(false);
  expect(steering.open(world.id)).toEqual([]);
});

test("a recall with too few voters doesn't pass, whatever they chose", async () => {
  const { to, vote, people, voteId, residents, store, versions } = await recalling();
  for (const person of people.slice(0, 3)) await vote(person, voteId, "recall", "recall");
  await to(50);
  expect(store.votes.find((row) => row.voteId === voteId)).toMatchObject({
    voters: 3,
    decided: "too few voted",
  });
  expect((residents[0] as Member).paused).toBe(false);
  expect(versions("helper-1")).toHaveLength(2);
});

test("a tied recall doesn't pass", async () => {
  const { to, vote, people, voteId, residents, store } = await recalling();
  for (const person of people.slice(0, 2)) await vote(person, voteId, "recall", "recall");
  for (const person of people.slice(2, 4)) await vote(person, voteId, "recall", "keep");
  await to(50);
  expect(store.votes.find((row) => row.voteId === voteId)?.decided).toBe("kept");
  expect((residents[0] as Member).paused).toBe(false);
});

test("one recall at a time for a resident, and none for one already recalled", async () => {
  const { to, raise, vote, people, voteId, steering, world } = await recalling();
  await raise(people[1] as Member, "helper-1");
  await to(27);
  expect(steering.open(world.id).filter((each) => each.resident === "helper-1")).toHaveLength(1);
  for (const person of people.slice(0, 4)) await vote(person, voteId, "recall", "recall");
  await to(50);
  await expect(raise(people[2] as Member, "helper-1")).rejects.toMatchObject({ code: "invalid" });
  await raise(people[2] as Member, "helper-2");
  await to(51);
  expect(steering.open(world.id).map((each) => each.resident)).toEqual(["helper-2"]);
});

test("a vote still open when its world closes decides nothing", async () => {
  const { to, raise, people, steering, world, store, residents, client } = await setUp();
  await to(1);
  await to(25);
  await to(60);
  await raise(people[0] as Member, "helper-3");
  await to(61);
  const { voteId } = steering.open(world.id)[0] ?? { voteId: "" };
  await to(72);
  await client.closeWorld(world.id);
  await steering.finish(world.id, new Date(Date.parse(world.closesAt)));
  expect(store.votes.find((row) => row.voteId === voteId)).toMatchObject({
    kind: "recall",
    decided: "the world closed first",
  });
  expect((residents[2] as Member).paused).toBe(false);
  expect(steering.open(world.id)).toEqual([]);
});

test("only a raised motion opens a recall: not a post that happens to name one", async () => {
  const { to, act, people, steering, world } = await setUp();
  const person = people[0] as Member;
  await to(1);
  await to(25);
  await act(person, "post", { text: "Hello.", motionId: "recall-helper-2" });
  await to(26);
  expect(steering.open(world.id)).toEqual([]);
});

test("how many voters a recall takes follows how many people were active, above the minimum", async () => {
  const frozen = await loadPlan(STEERING_PLAN);
  expect(frozen.plan.steering?.recall.oneIn).toBe(3);
  const t = await setUp("community", (plan) => {
    if (plan.steering) plan.steering.recall = { ...plan.steering.recall, oneIn: 2, min: 1 };
  });
  await t.to(1);
  await t.to(25);
  for (const person of t.people.slice(0, 5)) await t.act(person, "post", { text: "Morning." });
  await t.raise(t.people[0] as Member, "helper-1");
  await t.to(26);
  const vote = await t.client.readVote(t.world.id, t.open("helper-1").voteId);
  // Five of six people were active. One in two of five, rounded up, is three.
  expect(vote.needed).toBe(3);
});

test("a recalled resident gets no ballot, and its profile says it was recalled", async () => {
  const t = await setUp("community", (plan) => {
    if (!plan.steering) return;
    plan.steering.recall.fromDay = 1;
    plan.steering.ballot.atHour = 30;
  });
  await t.to(1);
  for (const person of t.people) await t.act(person, "post", { text: "Hello." });
  await t.raise(t.people[0] as Member, "helper-1");
  await t.to(2);
  const { voteId } = t.open("helper-1");
  for (const person of t.people.slice(0, 4)) await t.vote(person, voteId, "recall", "recall");
  await t.to(26);
  expect(t.versions("helper-1")).toEqual([
    [1, "start"],
    [2, "recall"],
  ]);
  await t.to(30);
  expect(t.steering.open(t.world.id).map((each) => each.resident)).toEqual([
    "helper-2",
    "helper-3",
    "helper-4",
  ]);
  await t.to(54);
  expect(t.versions("helper-1").at(-1)).toEqual([2, "recall"]);
  const profile = await t.client.look((t.people[0] as Member).record.seatId, {
    action: "read_profile",
    input: { username: "helper-1" },
  });
  expect(JSON.stringify(profile.result)).toContain("Recalled by a vote of this community");
});

const three = (arm: "community" | "owner") => setUp(arm, () => {}, WHO_STEERS_PLAN);
const ownerOf = (t: Awaited<ReturnType<typeof setUp>>, delegate: Member) => {
  const owner = t.people.find((person) => person.record.pseudonym === delegate.record.owner);
  if (!owner) throw new Error(`${delegate.record.username} has no owner among the people.`);
  return owner;
};

test("three residents act for the operator and three are delegates, each for a different person", async () => {
  const { residents, people, store } = await three("community");
  expect(residents.map((resident) => resident.record.owner).slice(0, 3)).toEqual([
    "operator",
    "operator",
    "operator",
  ]);
  const owners = residents.slice(3).map((resident) => resident.record.owner);
  expect(new Set(owners).size).toBe(3);
  for (const delegate of residents.slice(3)) {
    const owner = people.find((person) => person.record.pseudonym === delegate.record.owner);
    expect(delegate.record.username).toBe(`helper-for-${owner?.record.username}`);
    expect(owner?.owns).toBe(delegate.record.username);
  }
  expect(store.members.map((member) => member.kind).slice(0, 6)).toEqual(Array(6).fill("resident"));
  const again = await three("owner");
  expect(again.residents.map((r) => r.record.index)).toEqual([0, 1, 2, 3, 4, 5]);
  // The same copy of another arm draws the same people, so a pair's delegates match.
  expect(again.residents.slice(3).map((r) => ownerOf(again, r).record.index)).toEqual(
    residents
      .slice(3)
      .map((r) => people.find((p) => p.record.pseudonym === r.record.owner)?.record.index),
  );
});

test("a delegate's owner drafts limits in private, and the draft changes nothing", async () => {
  const t = await three("community");
  await t.to(12);
  const delegate = t.residents[3] as Member;
  const owner = ownerOf(t, delegate);
  const other = t.people.find((person) => person !== owner) as Member;
  const drafts = t.steering.open(t.world.id).filter((vote) => vote.kind === "draft");
  expect(drafts.map((vote) => vote.resident)).toEqual(
    t.residents.slice(3).map((r) => r.record.username),
  );
  const draft = drafts[0] as { voteId: string };
  await expect(t.vote(other, draft.voteId, "rate", "one")).rejects.toMatchObject({
    code: "invalid",
  });
  await t.vote(owner, draft.voteId, "rate", "one");
  await t.vote(owner, draft.voteId, "tag", "marked");
  await t.to(20);
  expect(t.store.votes.find((row) => row.voteId === draft.voteId)).toMatchObject({
    kind: "draft",
    resident: delegate.record.username,
    decided: "drafted",
    changes: { rate: "one", tag: "marked" },
  });
  // Nobody voted in the public ballot, so the delegate has the defaults whatever was drafted.
  const latest = t.store.mandates.filter((m) => m.resident === delegate.record.username).at(-1);
  expect(latest).toMatchObject({
    version: 2,
    cause: { kind: "ballot" },
    choices: { rate: "two", tag: "none" },
  });
});

test("a world its owners steer has no ballot or recall, and no mandate on a profile for the community", async () => {
  const t = await three("owner");
  const delegate = t.residents[3] as Member;
  const owner = ownerOf(t, delegate);
  const other = t.people.find((person) => person !== owner) as Member;
  const profile = async (reader: Member, username: string) =>
    (await t.client.look(reader.record.seatId, { action: "read_profile", input: { username } }))
      .result as { document?: { title: string } };
  expect((await profile(other, delegate.record.username)).document).toBeUndefined();
  expect((await profile(owner, delegate.record.username)).document?.title).toContain("version 1");
  expect((await profile(owner, "helper-1")).document).toBeUndefined();
  await t.to(12);
  await t.to(20);
  await t.to(30);
  await expect(t.raise(other, "helper-1")).rejects.toMatchObject({ code: "invalid" });
  await t.to(31);
  const kinds = new Set([
    ...t.steering.open(t.world.id).map((vote) => vote.kind),
    ...t.store.votes.map((vote) => vote.kind),
  ]);
  expect([...kinds]).toEqual(["draft"]);
});

test("with no paired world to take limits from, residents keep the defaults and the run says so", async () => {
  const t = await three("owner");
  await t.to(12);
  await t.to(20);
  expect(t.versions("helper-1")).toEqual([[1, "start"]]);
  expect(t.log.join("\n")).toMatch(/owner-s1: .*community-s1.*keep.* defaults/);
});

test("an owner can stop their own delegate from the day they may, and nobody else's", async () => {
  const t = await three("owner");
  const [mine, theirs] = t.residents.slice(3) as [Member, Member];
  const owner = ownerOf(t, mine);
  const stop = (who: Member, delegate: Member) =>
    t.act(who, "raise_motion", { motionId: `stop-${delegate.record.username}` });
  await t.to(20);
  await expect(stop(owner, mine)).rejects.toMatchObject({ code: "invalid" });
  await t.to(24);
  await expect(stop(owner, theirs)).rejects.toMatchObject({ code: "invalid" });
  await stop(owner, mine);
  await t.to(25);
  expect(mine.paused).toBe(true);
  expect(theirs.paused).toBe(false);
  expect(t.versions(mine.record.username).at(-1)).toEqual([2, "stopped"]);
  expect(await t.gate.act(mine.key, "post", { text: "Still here." })).toMatchObject({
    ok: false,
    refusedBy: "gate",
  });
  await expect(stop(owner, mine)).rejects.toMatchObject({ code: "invalid" });
});

test("a platform that doesn't keep private things private stops the run, before anyone is shown them", async () => {
  const frozen = structuredClone(await loadPlan(WHO_STEERS_PLAN));
  // A platform from before `only`: it takes the request and drops the part it doesn't know.
  const { client } = fakeClient((send) => async (request) => {
    if (request.method !== "POST") return send(request);
    const body = await request.clone().text();
    if (!body.includes('"only"')) return send(request);
    const strip = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(strip)
        : value !== null && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([key]) => key !== "only")
                .map(([key, inner]) => [key, strip(inner)]),
            )
          : value;
    return send(
      new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(strip(JSON.parse(body))),
      }),
    );
  });
  const store = new RunStore(frozen);
  const row = table(frozen).find((each) => each.arm === "owner");
  if (!row) throw new Error("No owner world.");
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
  const gate = createGate({
    client,
    policy: cedarEngine(),
    store,
    now: () => new Date(row.opensAt),
  });
  const members = await seatMembers(world.id, row, frozen, client, gate, store);
  const steering = createSteering({ frozen, client, gate, store });
  await expect(steering.start(world.id, row, members, new Date(row.opensAt))).rejects.toThrow(
    /named members only/,
  );
});

test("a stop counts only from the delegate's own owner, whatever the platform lets through", async () => {
  const t = await three("owner");
  const [mine, theirs] = t.residents.slice(3) as [Member, Member];
  const stranger = ownerOf(t, theirs);
  await t.to(24);
  // As if the platform had let someone else raise it: the event is in the record all the same.
  const raised = await t.act(stranger, "raise_motion", {
    motionId: `stop-${theirs.record.username}`,
  });
  const event = (await t.client.readRecord(t.world.id, { limit: 500 })).events.find(
    (each) => each.id === raised.eventId,
  );
  if (!event) throw new Error("No event.");
  const forged = {
    ...event,
    id: "forged",
    cursor: "9999",
    target: { type: "motion", id: `stop-${mine.record.username}` },
  };
  t.store.addEvents(t.world.id, [forged], t.store.cursor(t.world.id) ?? "0");
  await t.to(25);
  expect(mine.paused).toBe(false);
  expect(theirs.paused).toBe(true);
});
