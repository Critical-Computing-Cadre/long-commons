import type { RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import type { MemberRecord, WorldRecord } from "../store.ts";
import { compareArms, type ParticipationRow, participation, toCsv } from "./participation.ts";

const world: WorldRecord = {
  key: "few-s1",
  arm: "few",
  copy: 1,
  mode: "simulated",
  simulated: true,
  values: {},
  residents: 1,
  steering: "nobody",
  standIns: 2,
  opensAt: "2027-01-04T00:00:00.000Z",
  arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
  closesAt: "2027-01-07T00:00:00.000Z",
  worldId: "w1",
  line: "agent-share",
  planVersion: "abc123abc123",
};

const member = (pseudonym: string, kind: MemberRecord["kind"], index: number): MemberRecord => ({
  worldId: "w1",
  seatId: `seat_${pseudonym}`,
  pseudonym,
  username: pseudonym,
  kind,
  index,
  persona: "x",
  mandate: null,
});

const members = [
  member("r1", "resident", 0),
  member("s1", "stand-in", 0),
  member("s2", "stand-in", 1),
];

let next = 0;
function event(
  pseudonym: string,
  kind: RecordEvent["actor"]["kind"],
  eventClass: RecordEvent["class"],
  over: Partial<RecordEvent> = {},
): RecordEvent {
  next += 1;
  return {
    id: `e${next}`,
    cursor: String(next),
    worldId: "w1",
    at: "2027-01-04T09:00:00.000Z",
    actor: { pseudonym, kind },
    action: "x",
    class: eventClass,
    payload: {},
    wiped: false,
    ...over,
  };
}

const row = (rows: ParticipationRow[], kind: string) => rows.find((each) => each.kind === kind);

test("it counts by kind and class", () => {
  const rows = participation(world, members, [
    event("s1", "stand-in", "write"),
    event("s1", "stand-in", "reply"),
    event("s1", "stand-in", "reply"),
    event("s1", "stand-in", "react"),
    event("s1", "stand-in", "join"),
    event("r1", "resident", "reply"),
    event("c1", "cast", "write"),
    event("c2", "cast", "write"),
  ]);
  expect(row(rows, "stand-in")).toEqual({
    line: "agent-share",
    planVersion: "abc123abc123",
    worldId: "w1",
    worldKey: "few-s1",
    arm: "few",
    copy: 1,
    simulated: true,
    kind: "stand-in",
    members: 2,
    active: 1,
    writes: 1,
    replies: 2,
    reacts: 1,
  });
  expect(row(rows, "resident")).toMatchObject({ members: 1, active: 1, replies: 1, writes: 0 });
  expect(row(rows, "cast")).toMatchObject({ members: 2, active: 2, writes: 2 });
  expect(rows.map((each) => each.kind)).toEqual(["cast", "resident", "stand-in"]);
});

test("history before the world opened isn't counted", () => {
  const rows = participation(world, members, [
    event("c1", "cast", "write", { at: "2027-01-02T09:00:00.000Z" }),
    event("s1", "stand-in", "write", { at: "2027-01-04T00:00:00+00:00" }),
  ]);
  expect(row(rows, "cast")).toBeUndefined();
  expect(row(rows, "stand-in")).toMatchObject({ writes: 1 });
});

test("a wiped event still counts", () => {
  const rows = participation(world, members, [event("s1", "stand-in", "write", { wiped: true })]);
  expect(row(rows, "stand-in")).toMatchObject({ writes: 1, active: 1 });
});

test("a kind with seats and no events gets a row of zeros", () => {
  const rows = participation(world, members, []);
  expect(row(rows, "resident")).toMatchObject({
    members: 1,
    active: 0,
    writes: 0,
    replies: 0,
    reacts: 0,
  });
  expect(row(rows, "stand-in")).toMatchObject({ members: 2, active: 0 });
  expect(rows).toHaveLength(2);
});

test("people are counted by who was seen", () => {
  const rows = participation(world, members, [
    event("p1", "participant", "join"),
    event("p2", "participant", "join"),
    event("p1", "participant", "write"),
  ]);
  expect(row(rows, "participant")).toMatchObject({ members: 2, active: 1, writes: 1 });
});

const summaryRow = (
  arm: string,
  worldKey: string,
  writes: number,
  replies = 0,
): ParticipationRow => ({
  line: "agent-share",
  planVersion: "v",
  worldId: worldKey,
  worldKey,
  arm,
  copy: 1,
  simulated: true,
  kind: "stand-in",
  members: 2,
  active: 2,
  writes,
  replies,
  reacts: 9,
});

test("compareArms gives one line an arm, in the order the arms came", () => {
  const summary = compareArms([
    summaryRow("none", "none-s1", 4),
    summaryRow("none", "none-s2", 2, 4),
    summaryRow("few", "few-s1", 8),
    { ...summaryRow("few", "few-s1", 100), kind: "resident" },
  ]);
  expect(summary.map((each) => each.arm)).toEqual(["none", "few"]);
  expect(summary[0]).toMatchObject({ worlds: 2, members: 4, perMember: 2.5 });
  expect(summary[0]?.sd).toBeCloseTo(Math.SQRT1_2, 6);
  expect(summary[1]).toEqual({ arm: "few", worlds: 1, members: 2, perMember: 4, sd: 0 });
});

test("compareArms can look at another kind, and a world with no members of it counts as nothing", () => {
  const rows = [
    { ...summaryRow("few", "few-s1", 6), kind: "resident" as const, members: 2 },
    { ...summaryRow("none", "none-s1", 0), kind: "resident" as const, members: 0 },
  ];
  expect(compareArms(rows, "resident")).toEqual([
    { arm: "few", worlds: 1, members: 2, perMember: 3, sd: 0 },
    { arm: "none", worlds: 1, members: 0, perMember: 0, sd: 0 },
  ]);
});

test("toCsv has a header and one line a row", () => {
  const csv = toCsv([summaryRow("none", "none-s1", 4)]);
  expect(csv).toBe(
    "line,planVersion,worldId,worldKey,arm,copy,simulated,kind,members,active,writes,replies,reacts\n" +
      "agent-share,v,none-s1,none-s1,none,1,true,stand-in,2,2,4,0,9\n",
  );
});

test("toCsv quotes a value with a comma in it", () => {
  expect(toCsv([{ ...summaryRow("none", "a,b", 1) }])).toContain('"a,b"');
});

test("an arm with no members of a kind still gets a line, with nothing in it", () => {
  const rows = [summaryRow("none", "none-s1", 4), summaryRow("none", "none-s2", 4)];
  rows.push({ ...summaryRow("few", "few-s1", 6), kind: "resident", members: 2 });
  rows.push(summaryRow("few", "few-s1", 4));
  expect(compareArms(rows, "resident")).toEqual([
    { arm: "none", worlds: 2, members: 0, perMember: 0, sd: 0 },
    { arm: "few", worlds: 1, members: 2, perMember: 3, sd: 0 },
  ]);
});

test("someone who withdrew isn't counted once the copy has dropped their events", async () => {
  const { RunStore } = await import("../store.ts");
  const { loadPlan } = await import("../plan/load.ts");
  const { EXAMPLE_PLAN } = await import("../testing.ts");
  const store = new RunStore(await loadPlan(EXAMPLE_PLAN));
  store.addEvents(
    "w1",
    [
      event("p1", "participant", "write"),
      event("p2", "participant", "write"),
      event("p1", "participant", "withdraw", { action: "member.withdrawn" }),
    ],
    "3",
  );
  const people = row(participation(world, members, store.events("w1")), "participant");
  expect(people).toMatchObject({ members: 1, writes: 1 });
});

test("what the study placed under a member's name isn't something that member wrote", () => {
  const rows = participation(world, members, [
    event("r1", "resident", "write"),
    event("r1", "resident", "write", { watched: "v01" }),
    event("c1", "cast", "write", { watched: "v02" }),
  ]);
  expect(row(rows, "resident")).toMatchObject({ writes: 1, active: 1 });
  expect(row(rows, "cast")).toBeUndefined();
});
