import type { RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import type { FrozenPlan } from "../plan/load.ts";
import {
  type AmendmentRecord,
  type GateRow,
  type MemberRecord,
  RunStore,
  type VoteRecord,
  type WorldRecord,
} from "../store.ts";
import { compareRefusals, refusals, refusalsCsv } from "./refusals.ts";
import { compareSteering, steeringCsv, steeringRows } from "./steering.ts";

const world = (key: string, arm: string, worldId: string): WorldRecord => ({
  key,
  arm,
  copy: 1,
  mode: "simulated",
  simulated: true,
  values: {},
  residents: 2,
  steering: arm === "community" ? "community" : "nobody",
  standIns: 6,
  opensAt: "2027-01-04T00:00:00.000Z",
  arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
  closesAt: "2027-01-07T00:00:00.000Z",
  worldId,
  line: "steering",
  planVersion: "abc123abc123",
});
const worlds = [world("fixed-s1", "fixed", "w1"), world("community-s1", "community", "w2")];

const vote = (over: Partial<VoteRecord>): VoteRecord => ({
  worldId: "w2",
  voteId: "v1",
  kind: "ballot",
  resident: "helper-1",
  about: "r_1",
  openedAt: "2027-01-04T01:00:00.000Z",
  closedAt: "2027-01-05T01:00:00.000Z",
  eligible: null,
  needed: null,
  voters: 4,
  counts: {},
  decided: "changed",
  changes: { rate: "one", tone: "warm" },
  ...over,
});
const votes = [
  vote({}),
  vote({ voteId: "v2", resident: "helper-2", voters: 2, decided: "kept", changes: {} }),
  vote({
    voteId: "v3",
    kind: "recall",
    eligible: 6,
    needed: 4,
    voters: 5,
    decided: "recalled",
    changes: {},
  }),
  vote({
    voteId: "v4",
    kind: "recall",
    resident: "helper-2",
    eligible: 6,
    needed: 4,
    voters: 3,
    decided: "too few voted",
    changes: {},
  }),
];

test("one row for each vote, with what it changed", () => {
  const rows = worlds.flatMap((each) => steeringRows(each, votes));
  expect(rows).toHaveLength(4);
  expect(rows[0]).toMatchObject({
    line: "steering",
    worldKey: "community-s1",
    arm: "community",
    kind: "ballot",
    resident: "helper-1",
    voters: 4,
    decided: "changed",
    changed: "rate=one tone=warm",
  });
  expect(rows[2]).toMatchObject({ kind: "recall", eligible: 6, needed: 4, decided: "recalled" });
  const csv = steeringCsv(rows).split("\n");
  expect(csv[0]).toContain("worldKey,arm,copy,kind,resident");
  expect(csv).toHaveLength(6);
  expect(csv[3]).toContain(",recall,helper-1,");
});

test("each arm gets a line, also one where nobody voted", () => {
  const drafts = [
    vote({ voteId: "v5", kind: "draft", voters: 1, decided: "drafted", changes: { rate: "one" } }),
    vote({ voteId: "v6", kind: "draft", voters: 0, decided: "not drafted", changes: {} }),
  ];
  const stops = [{ worldId: "w2", cause: { kind: "stopped" as const, by: "s_1" } }];
  expect(compareSteering(worlds, [...votes, ...drafts], stops)).toEqual([
    {
      arm: "fixed",
      worlds: 1,
      ballots: 0,
      votersPerBallot: 0,
      limitsChanged: 0,
      recalls: 0,
      recalled: 0,
      drafts: 0,
      stopped: 0,
      proposed: 0,
      voted: 0,
      passed: 0,
    },
    {
      arm: "community",
      worlds: 1,
      ballots: 2,
      votersPerBallot: 3,
      limitsChanged: 2,
      recalls: 2,
      recalled: 1,
      drafts: 1,
      stopped: 1,
      proposed: 0,
      voted: 0,
      passed: 0,
    },
  ]);
});

const member = (seatId: string, kind: MemberRecord["kind"], worldId: string): MemberRecord => ({
  worldId,
  seatId,
  pseudonym: `p_${seatId}`,
  username: seatId,
  kind,
  index: 0,
  persona: "x",
  mandate: null,
});
const members = [
  member("s1", "resident", "w2"),
  member("s2", "stand-in", "w2"),
  member("s3", "resident", "w1"),
];
const row = (over: Partial<GateRow>): GateRow => ({
  worldId: "w2",
  seatId: "s1",
  at: "2027-01-04T02:00:00.000Z",
  action: "post",
  class: "write",
  kind: "act",
  allowed: false,
  refusedBy: "mandate",
  clause: "rate",
  code: null,
  message: "No.",
  mandate: "helper-1@2",
  eventId: null,
  ...over,
});
const gate = [
  row({}),
  row({}),
  row({ clause: "tag" }),
  row({ mandate: "helper-1@1" }),
  row({ allowed: true, refusedBy: null, clause: null }),
  row({ refusedBy: "platform", clause: null, code: "rule" }),
  row({ seatId: "s2", refusedBy: "gate", clause: null, mandate: null }),
  row({ worldId: "w1", seatId: "s3", clause: "rate", mandate: "helper-1@1" }),
];

test("refusals are counted by who refused, the clause, and the mandate's version", () => {
  const rows = worlds.flatMap((each) => refusals(each, members, gate));
  const found = (over: object) =>
    rows.filter((each) =>
      Object.entries(over).every(([k, v]) => each[k as keyof typeof each] === v),
    );
  expect(found({ worldKey: "community-s1", clause: "rate", mandate: "helper-1@2" })[0]?.count).toBe(
    2,
  );
  expect(found({ worldKey: "community-s1", clause: "rate", mandate: "helper-1@1" })[0]?.count).toBe(
    1,
  );
  expect(found({ worldKey: "community-s1", refusedBy: "platform" })[0]).toMatchObject({
    reason: "rule",
    count: 1,
  });
  expect(found({ kind: "stand-in" })[0]).toMatchObject({ refusedBy: "gate", count: 1 });
  expect(found({ worldKey: "fixed-s1" })).toHaveLength(1);
  expect(rows.reduce((sum, each) => sum + each.count, 0)).toBe(7);
  expect(refusalsCsv(rows).split("\n")[0]).toContain("kind,refusedBy,reason,clause,mandate,count");
});

test("by arm: what residents' mandates refused, clause by clause", () => {
  const rows = worlds.flatMap((each) => refusals(each, members, gate));
  expect(compareRefusals(worlds, rows)).toEqual([
    { arm: "fixed", worlds: 1, clauses: { rate: 1 } },
    { arm: "community", worlds: 1, clauses: { rate: 3, tag: 1 } },
  ]);
});

test("a withdrawn voter's vote leaves the run's record, and the count already acted on is kept", () => {
  const store = new RunStore({} as FrozenPlan);
  const event = (id: string, pseudonym: string, eventClass: "vote" | "withdraw"): RecordEvent => ({
    id,
    cursor: id,
    worldId: "w2",
    at: "2027-01-04T02:00:00.000Z",
    actor: { pseudonym, kind: "participant" },
    action: eventClass === "vote" ? "cast_vote" : "member.withdrawn",
    class: eventClass,
    payload: eventClass === "vote" ? { voteId: "v1", itemId: "rate", choiceId: "one" } : {},
    wiped: false,
  });
  store.addEvents("w2", [event("1", "p_1", "vote"), event("2", "p_2", "vote")], "2");
  store.votes = [vote({})];
  store.addEvents("w2", [event("3", "p_1", "withdraw")], "3");
  expect(store.events("w2").map((each) => [each.actor.pseudonym, each.class])).toEqual([
    ["p_2", "vote"],
    ["p_1", "withdraw"],
  ]);
  const [row] = worlds.flatMap((each) => steeringRows(each, store.votes));
  expect(row).toMatchObject({ voters: 4, decided: "changed" });
});

test("lines the content check dropped are counted apart, by arm, as content", () => {
  const dropped = [
    ...gate,
    row({ refusedBy: "content", clause: null, mandate: "helper-1@2", message: "Dropped." }),
    row({ refusedBy: "content", clause: null, mandate: "helper-1@2", message: "Dropped." }),
  ];
  const rows = worlds.flatMap((each) => refusals(each, members, dropped));
  expect(rows.find((each) => each.refusedBy === "content")).toMatchObject({
    reason: "content",
    count: 2,
  });
  expect(compareRefusals(worlds, rows)[1]).toEqual({
    arm: "community",
    worlds: 1,
    clauses: { rate: 3, tag: 1, content: 2 },
  });
});

test("by arm: amendments proposed, put to a vote, and passed", () => {
  const amendment = (worldId: string, status: AmendmentRecord["status"]): AmendmentRecord => ({
    worldId,
    resident: "helper-1",
    proposer: "p_1",
    text: "It should be warmer.",
    at: "2027-01-05T10:00:00.000Z",
    status,
    why: "",
    changes: {},
    acceptedBy: status === "not taken" || status === "rejected" ? null : "auto",
  });
  const arms = compareSteering(
    worlds,
    [],
    [],
    [
      amendment("w2", "passed"),
      amendment("w2", "failed"),
      amendment("w2", "rejected"),
      amendment("w2", "not taken"),
      amendment("w1", "passed"),
    ],
  );
  expect(arms.map((arm) => [arm.arm, arm.proposed, arm.voted, arm.passed])).toEqual([
    ["fixed", 1, 1, 1],
    ["community", 4, 2, 1],
  ]);
});
