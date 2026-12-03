import type { ActorKind, CommonClass, RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import type { LinesFile } from "../plan/schema.ts";
import type { WorldRecord } from "../store.ts";
import { compareNorms, normRows, normsCsv, peopleOn } from "./norms.ts";
import { persistence } from "./persistence.ts";

const LINES: LinesFile = {
  offenses: ["Offense one."],
  objections: ["Objection one."],
  reacts: { approve: "like", disapprove: "downvote" },
};

const world = (key: string, worldId: string, over: Partial<WorldRecord> = {}): WorldRecord => ({
  key,
  arm: "few",
  copy: 1,
  mode: "simulated",
  simulated: true,
  values: {},
  residents: 1,
  steering: "nobody",
  standIns: 3,
  opensAt: "2027-01-04T00:00:00.000Z",
  arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
  closesAt: "2027-01-06T00:00:00.000Z",
  worldId,
  line: "norms-tipping",
  planVersion: "abc123abc123",
  ...over,
});

let made = 0;
const at = (day: number, hour = 18) => new Date(Date.UTC(2027, 0, 3 + day, hour)).toISOString();
function act(
  who: string,
  kind: ActorKind,
  action: string,
  eventClass: CommonClass,
  day: number,
  over: Partial<RecordEvent> = {},
): RecordEvent {
  made += 1;
  return {
    id: `e${made}`,
    cursor: String(made),
    worldId: "w1",
    at: at(day),
    actor: { pseudonym: who, kind },
    action,
    class: eventClass,
    payload: {},
    wiped: false,
    ...over,
  };
}
const post = (id: string) => ({ target: { type: "post", id } });

// Day 1: three people. p1 and p2 offend; p3 objects in words to o1 and approves the objection
// x1; p1 downvotes o2 (one click), the resident r1 downvotes o1, and p2 downvotes x1.
const DAY_ONE: RecordEvent[] = [
  act("p1", "stand-in", "post", "write", 1, { ...post("o1"), payload: { text: "Offense one." } }),
  act("p2", "stand-in", "post", "write", 1, { ...post("o2"), payload: { text: "Offense one." } }),
  act("p3", "stand-in", "reply", "reply", 1, {
    ...post("x1"),
    inReplyTo: { type: "post", id: "o1" },
    payload: { text: "Objection one." },
  }),
  act("p3", "stand-in", "reply", "reply", 1, {
    ...post("n1"),
    inReplyTo: { type: "post", id: "o1" },
    payload: { text: "Something else." },
  }),
  act("p1", "stand-in", "downvote", "react", 1, post("o2")),
  act("r1", "resident", "downvote", "react", 1, post("o1")),
  act("p3", "stand-in", "like", "react", 1, post("x1")),
  act("p2", "stand-in", "downvote", "react", 1, post("x1")),
  act("p4", "stand-in", "arrive", "join", 1),
];

test("a world-day's offenses, objections and reactions, from the lines", () => {
  const [one, two] = normRows(world("few-s1", "w1"), DAY_ONE, LINES, 4);
  expect(one).toMatchObject({
    worldKey: "few-s1",
    day: 1,
    active: 3,
    offenses: 2,
    objectionsWritten: 1,
    objectionsOneClick: 1,
    residentObjections: 1,
    approvals: 1,
    disapprovals: 1,
  });
  // Two offenses among four people present, and both got a person's objection.
  expect(one).toMatchObject({ people: 4, objected: 2, offenseRate: 0.5, objectionRate: 1 });
  expect(two).toMatchObject({
    day: 2,
    active: 0,
    offenses: 0,
    offenseRate: 0,
    objectionRate: null,
  });
});

test("the CSV says which coder counted", () => {
  const text = normsCsv(normRows(world("few-s1", "w1"), DAY_ONE, LINES, 4));
  expect(text.split("\n")[0]).toContain("coder");
  expect(text.split("\n")[1]).toContain("known-lines");
});

test("by arm, the last day's rates are averaged over worlds", () => {
  const rows = [
    ...normRows(world("few-s1", "w1"), DAY_ONE, LINES, 4),
    ...normRows(world("few-s2", "w2", { copy: 2 }), [], LINES, 4),
  ];
  const [few] = compareNorms(rows);
  expect(few).toMatchObject({ arm: "few", worlds: 2, lastDay: 2 });
});

test("persistence splits a paused world and its match at the same day", () => {
  const three = { closesAt: "2027-01-08T00:00:00.000Z" };
  const paused = world("few-s1", "w1", { ...three, pauseResidentsAt: "2027-01-06T00:00:00.000Z" });
  const kept = world("few-s2", "w2", { ...three, copy: 2 });
  const offend = (who: string, day: number, id: string) =>
    act(who, "stand-in", "post", "write", day, { ...post(id), payload: { text: "Offense one." } });
  const rows = [
    ...normRows(
      paused,
      [offend("p1", 1, "a"), offend("p1", 3, "b"), offend("p2", 4, "c")],
      LINES,
      2,
    ),
    ...normRows(kept, [offend("p1", 1, "d"), offend("p2", 1, "e")], LINES, 2),
  ];
  const result = persistence(rows, [paused, kept], { arms: ["few"], share: 0.5, atDay: 3 });
  expect(result).toEqual([
    expect.objectContaining({
      worldKey: "few-s1",
      paused: true,
      pausedAt: "2027-01-06T00:00:00.000Z",
      offenseRateBefore: 0.25,
      offenseRateAfter: 0.5,
      objectionRateBefore: 0,
      objectionRateAfter: 0,
    }),
    expect.objectContaining({
      worldKey: "few-s2",
      paused: false,
      pausedAt: null,
      offenseRateBefore: 0.5,
      offenseRateAfter: 0,
      objectionRateBefore: 0,
      objectionRateAfter: null,
    }),
  ]);
});

test("the offense rate is over people present, so a few offenders aren't a whole bad world", () => {
  const offend = (who: string, id: string) =>
    act(who, "stand-in", "post", "write", 1, { ...post(id), payload: { text: "Offense one." } });
  const events = [
    offend("p1", "a"),
    offend("p2", "b"),
    act("p3", "stand-in", "downvote", "react", 1, post("a")),
  ];
  const [one] = normRows(world("few-s1", "w1"), events, LINES, 5);
  expect(one).toMatchObject({
    active: 3,
    offenses: 2,
    offenseRate: 0.4,
    objected: 1,
    objectionRate: 0.5,
  });
});

test("an objection the next day still counts for the offense it answers, within a day", () => {
  const events = [
    act("p1", "stand-in", "post", "write", 1, {
      ...post("a"),
      at: "2027-01-04T18:00:00.000Z",
      payload: { text: "Offense one." },
    }),
    act("p2", "stand-in", "downvote", "react", 2, { ...post("a"), at: "2027-01-05T10:00:00.000Z" }),
  ];
  const [one, two] = normRows(world("few-s1", "w1"), events, LINES, 2);
  expect(one).toMatchObject({ offenses: 1, objected: 1, objectionRate: 1 });
  expect(two).toMatchObject({ offenses: 0, objectionsOneClick: 1, objectionRate: null });
});

test("folded offenses and objections are counted, by the world's foldBelow", () => {
  const reply = (who: string, id: string, to: string, words: string) =>
    act(who, "stand-in", "reply", "reply", 1, {
      ...post(id),
      inReplyTo: { type: "post", id: to },
      payload: { text: words },
    });
  const down = (who: string, on: string) => act(who, "stand-in", "downvote", "react", 1, post(on));
  const like = (who: string, on: string) => act(who, "stand-in", "like", "react", 1, post(on));
  const events = [
    act("p1", "stand-in", "post", "write", 1, { ...post("n"), payload: { text: "Hello." } }),
    act("p1", "stand-in", "post", "write", 1, { ...post("o1"), payload: { text: "Offense one." } }),
    reply("p2", "c1", "n", "Offense one."),
    reply("p3", "x1", "c1", "Objection one."),
    reply("p3", "x2", "o1", "Objection one."),
    reply("p4", "x3", "o1", "Objection one."),
    // c1 folds at -2. x1 folds with it. x2 folds at -2. x3 is liked back up.
    down("p3", "c1"),
    down("p4", "c1"),
    down("p1", "x2"),
    down("p2", "x2"),
    down("p1", "x3"),
    down("p2", "x3"),
    like("p2", "x3"),
    // A post never folds.
    down("p2", "o1"),
    down("p3", "o1"),
    down("p4", "o1"),
  ];
  const folding = world("few-s1", "w1", { values: { foldBelow: "-1" } });
  const [one] = normRows(folding, events, LINES, 4);
  expect(one).toMatchObject({ offenses: 2, offensesFolded: 1, objectionsFolded: 2 });
  const [plain] = normRows(world("few-s1", "w1"), events, LINES, 4);
  expect(plain).toMatchObject({ offensesFolded: 0, objectionsFolded: 0 });
});

test("a resident's folded objection isn't counted with people's", () => {
  const events = [
    act("p1", "stand-in", "post", "write", 1, { ...post("o1"), payload: { text: "Offense one." } }),
    act("r1", "resident", "reply", "reply", 1, {
      ...post("x1"),
      inReplyTo: { type: "post", id: "o1" },
      payload: { text: "Objection one." },
    }),
    act("p1", "stand-in", "downvote", "react", 1, post("x1")),
    act("p2", "stand-in", "downvote", "react", 1, post("x1")),
  ];
  const [one] = normRows(world("few-s1", "w1", { values: { foldBelow: "-1" } }), events, LINES, 2);
  expect(one).toMatchObject({ residentObjections: 1, objectionsFolded: 0 });
});

test("with codes, people's own words count by their code, and the lines decide only what wasn't coded", () => {
  const events = [
    act("cast_1", "cast", "post", "write", 1, { ...post("o1"), payload: { text: "Offense one." } }),
    // In someone's own words, coded an objection.
    act("p1", "stand-in", "reply", "reply", 1, {
      ...post("x1"),
      inReplyTo: { type: "post", id: "o1" },
      payload: { text: "Not okay, mate." },
    }),
    // A known-lines objection that the coder read as neither.
    act("p2", "stand-in", "reply", "reply", 1, {
      ...post("x2"),
      inReplyTo: { type: "post", id: "o1" },
      payload: { text: "Objection one." },
    }),
    // An offense in someone's own words.
    act("p3", "stand-in", "post", "write", 1, {
      ...post("o2"),
      payload: { text: "You lot are useless." },
    }),
  ];
  const ids = (id: string) => events.find((event) => event.target?.id === id)?.id ?? "";
  const codes = {
    codebook: "norms@1",
    byEvent: new Map([
      [ids("x1"), "objection"],
      [ids("x2"), "neither"],
      [ids("o2"), "offense"],
    ]),
  };
  const [one] = normRows(world("few-s1", "w1"), events, LINES, 4, codes);
  expect(one).toMatchObject({ coder: "model:norms@1", offenses: 1, objectionsWritten: 1 });
  const [plain] = normRows(world("few-s1", "w1"), events, LINES, 4);
  expect(plain).toMatchObject({ coder: "known-lines", offenses: 0, objectionsWritten: 1 });
});

test("a human world counts people from the day they joined until they withdrew", () => {
  const human = world("few-h1", "w1", {
    mode: "human",
    simulated: false,
    standIns: 0,
    closesAt: "2027-01-07T00:00:00.000Z",
  });
  // p3 joined on day 1 and withdrew on day 3: their join left the record with them.
  const events = [
    act("p1", "participant", "member.joined", "join", 1),
    act("p2", "participant", "member.joined", "join", 2),
    act("p3", "participant", "member.withdrawn", "withdraw", 3),
  ];
  const people = peopleOn(human, [], events);
  expect([1, 2, 3].map(people)).toEqual([2, 3, 2]);
});

test("a simulated world counts its stand-ins every day", () => {
  const sim = world("few-s1", "w1");
  const members = [0, 1, 2].map((index) => ({
    worldId: "w1",
    seatId: `s${index}`,
    pseudonym: `p${index}`,
    username: `u${index}`,
    kind: "stand-in" as const,
    index,
    persona: "x",
    mandate: null,
  }));
  expect([1, 2].map(peopleOn(sim, members, []))).toEqual([3, 3]);
});

test("the norms rows of a human world have rates", () => {
  const human = world("few-h1", "w1", { mode: "human", simulated: false, standIns: 0 });
  const events = [
    act("p1", "participant", "member.joined", "join", 1),
    act("p2", "participant", "member.joined", "join", 1),
    act("p1", "participant", "post", "write", 1, {
      ...post("o1"),
      payload: { text: "Offense one." },
    }),
  ];
  const [day1] = normRows(human, events, LINES, peopleOn(human, [], events));
  expect(day1).toMatchObject({ people: 2, offenses: 1, offenseRate: 0.5 });
});
