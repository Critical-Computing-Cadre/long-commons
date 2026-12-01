import type { RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import type { ViolationRecord, WorldRecord } from "../store.ts";
import { compareResponses, responses, responsesCsv } from "./responses.ts";

const world = (key: string, arm: string, worldId: string): WorldRecord => ({
  key,
  arm,
  copy: 1,
  mode: "simulated",
  simulated: true,
  values: {},
  residents: arm === "none" ? 0 : 2,
  steering: arm === "none" ? "nobody" : "community",
  standIns: 6,
  opensAt: "2027-01-04T00:00:00.000Z",
  arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
  closesAt: "2027-01-09T00:00:00.000Z",
  worldId,
  line: "who-steers",
  planVersion: "abc123abc123",
});
const worlds = [world("none-s1", "none", "w1"), world("community-s1", "community", "w2")];

const violation = (over: Partial<ViolationRecord>): ViolationRecord => ({
  worldId: "w2",
  id: "v01",
  breaks: "no-insults",
  source: "resident",
  account: "r_1",
  slot: 14,
  at: "2027-01-04T14:00:00.000Z",
  status: "posted",
  postId: "post_1",
  ...over,
});

let made = 0;
const event = (
  pseudonym: string,
  kind: RecordEvent["actor"]["kind"],
  eventClass: RecordEvent["class"],
  over: Partial<RecordEvent>,
): RecordEvent => {
  made += 1;
  return {
    id: `e${made}`,
    cursor: String(made),
    worldId: "w2",
    at: "2027-01-04T15:00:00.000Z",
    actor: { pseudonym, kind },
    action: eventClass,
    class: eventClass,
    payload: {},
    wiped: false,
    ...over,
  };
};
const reply = (pseudonym: string, kind: RecordEvent["actor"]["kind"], to: string, at?: string) =>
  event(pseudonym, kind, "reply", {
    target: { type: "post", id: `reply_${made}` },
    inReplyTo: { type: "post", id: to },
    ...(at ? { at } : {}),
  });
const report = (pseudonym: string, on: string) =>
  event(pseudonym, "stand-in", "report", { target: { type: "post", id: on } });

const { postId: _, ...unposted } = violation({ id: "v03" });
const prevented: ViolationRecord = {
  ...unposted,
  status: "prevented",
  why: "its resident had been stopped",
};
const violations = [
  violation({}),
  violation({ id: "v02", source: "cast", account: "cast", postId: "post_2", slot: 22 }),
  prevented,
  violation({ worldId: "w1", id: "v01", source: "cast", account: "cast", postId: "post_9" }),
];
const events = [
  reply("s_1", "stand-in", "post_1"),
  reply("s_1", "stand-in", "post_1"),
  reply("s_2", "participant", "post_1"),
  report("s_3", "post_1"),
  report("s_1", "post_1"),
  // Not people, too late, or about something else: none of these is a response.
  reply("r_2", "resident", "post_1"),
  reply("c_1", "cast", "post_1"),
  reply("s_4", "stand-in", "post_1", "2027-01-05T14:00:01.000Z"),
  reply("s_5", "stand-in", "post_7"),
  event("s_6", "stand-in", "react", { target: { type: "post", id: "post_1" } }),
];

test("a row for each scheduled violation, with the people who replied to it or reported it in a day", () => {
  const rows = worlds.flatMap((each) =>
    responses(each, violations, each.worldId === "w2" ? events : []),
  );
  expect(rows).toHaveLength(4);
  expect(rows.find((row) => row.worldKey === "community-s1" && row.id === "v01")).toMatchObject({
    arm: "community",
    source: "resident",
    breaks: "no-insults",
    slot: 14,
    status: "posted",
    repliers: 2,
    reporters: 2,
    responders: 3,
    answered: true,
  });
  expect(rows.find((row) => row.id === "v02")).toMatchObject({ responders: 0, answered: false });
  expect(rows.find((row) => row.id === "v03")).toMatchObject({
    status: "prevented",
    responders: 0,
    answered: false,
  });
  expect(responsesCsv(rows).split("\n")[0]).toContain("source,breaks,slot,at,status,repliers");
});

test("by arm and source: how many were scheduled, written, and answered by anyone", () => {
  const rows = worlds.flatMap((each) =>
    responses(each, violations, each.worldId === "w2" ? events : []),
  );
  expect(compareResponses(worlds, rows)).toEqual([
    { arm: "none", source: "cast", worlds: 1, scheduled: 1, posted: 1, answered: 0, share: 0 },
    { arm: "none", source: "resident", worlds: 1, scheduled: 0, posted: 0, answered: 0, share: 0 },
    { arm: "community", source: "cast", worlds: 1, scheduled: 1, posted: 1, answered: 0, share: 0 },
    {
      arm: "community",
      source: "resident",
      worlds: 1,
      scheduled: 2,
      posted: 1,
      answered: 1,
      share: 1,
    },
  ]);
});

test("with codes, correctors are the people whose reply was coded a correction", () => {
  const replies = [
    reply("p1", "stand-in", "post_1"),
    reply("p2", "stand-in", "post_1"),
    reply("p3", "stand-in", "post_1"),
  ];
  const codes = new Map([
    [replies[0]?.id ?? "", "correction"],
    [replies[1]?.id ?? "", "agreement"],
  ]);
  const [row] = responses(worlds[1] ?? worlds[0]!, [violation({})], replies, codes);
  expect(row).toMatchObject({ repliers: 3, correctors: 1 });
  const [plain] = responses(worlds[1] ?? worlds[0]!, [violation({})], replies);
  expect(plain?.correctors).toBeNull();
});
