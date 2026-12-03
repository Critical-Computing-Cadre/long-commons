import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCommonsClient } from "@long-commons/contract";
import { commons, createFakePlatform } from "@long-commons/fake-platform";
import { expect, test } from "vitest";
import { exportLine } from "../export/export.ts";
import { codeRun } from "../judge/code.ts";
import { CodebookFile } from "../judge/codebook.ts";
import { scriptedModel } from "../judge/scripted.ts";
import { folderPlace } from "../place/folder.ts";
import { loadPlan } from "../plan/load.ts";
import { RunStore, readRun, writeRun } from "../store.ts";
import { STEERING_PLAN } from "../testing.ts";
import { readRecord } from "./manager.ts";
import { syncRun } from "./sync.ts";

const CODEBOOK = CodebookFile.parse({
  name: "norms",
  version: 1,
  unit: "people-writing",
  categories: [
    { id: "offense", definition: "Demeans someone." },
    { id: "neither", definition: "Anything else." },
  ],
});

/** A run of one real-time world on a fake that stays up: two people write, one answers the other. */
async function setUp() {
  const platform = createFakePlatform({ start: new Date("2027-01-04T00:00:00Z") });
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: (request) => platform.app.fetch(request),
  });
  const opensAt = new Date(platform.now().getTime() - 60_000).toISOString();
  const world = await client.makeWorld({
    studyVersion: commons.version,
    arm: "community",
    size: 4,
    opensAt,
    arrivalsCloseAt: new Date(platform.now().getTime() + 3_600_000).toISOString(),
    closesAt: new Date(platform.now().getTime() + 7_200_000).toISOString(),
  });
  const leaving = platform.addParticipant(world.id).pseudonym;
  const staying = platform.addParticipant(world.id).pseudonym;
  platform.participantActs(world.id, leaving, "post", { text: "Words of someone who will leave." });
  const feed = await client.readRecord(world.id, { limit: 100 });
  const post = feed.events.find((event) => event.class === "write")?.target?.id ?? "";
  platform.participantActs(world.id, staying, "reply", { to: post, text: "An answer to them." });

  const frozen = await loadPlan(STEERING_PLAN);
  frozen.plan.export = { words: "all" };
  const store = new RunStore(frozen);
  store.worlds.push({
    key: "community-l1",
    arm: "community",
    copy: 1,
    mode: "live",
    simulated: false,
    values: {},
    residents: 0,
    steering: "community",
    standIns: 0,
    opensAt,
    arrivalsCloseAt: opensAt,
    closesAt: opensAt,
    worldId: world.id,
    line: frozen.plan.line,
    planVersion: frozen.version,
  });
  await readRecord(client, store, world.id);
  await codeRun({ store, codebook: CODEBOOK, model: scriptedModel() });
  const dir = await mkdtemp(join(tmpdir(), "sync-"));
  await writeRun(store, dir);
  return { platform, client, world, store, dir, leaving };
}

test("a person who withdraws after the run leaves every copy it kept, once it's synced", async () => {
  const { platform, client, world, dir, leaving } = await setUp();
  platform.withdraw(world.id, leaving);
  const store = await readRun(dir);
  const synced = await syncRun({ store, client, place: folderPlace(dir) });
  expect(synced.withdrawn).toEqual([leaving]);
  const after = await readRun(dir);
  const words = JSON.stringify([
    ...after.worldIds().flatMap((id) => after.events(id)),
    after.codes,
    after.calls,
  ]);
  expect(words).not.toContain("Words of someone who will leave.");
  expect(after.codes.every((code) => code.why === "")).toBe(true);
  const out = await mkdtemp(join(tmpdir(), "sync-export-"));
  await exportLine({ runs: [folderPlace(dir)], out });
  expect(await readFile(join(out, "actions.csv"), "utf8")).not.toContain("will leave");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("a sample in the run's folder that held their words is named", async () => {
  const { platform, client, world, dir, leaving, store } = await setUp();
  const theirs = store
    .events(world.id)
    .find((event) => event.actor.pseudonym === leaving && event.class === "write");
  await writeFile(
    join(dir, "sample.csv"),
    `eventId,arm,text,answers,coderA,coderB\n${theirs?.id},community,Words of someone who will leave.,,,\n`,
  );
  platform.withdraw(world.id, leaving);
  const synced = await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  expect(synced.samples).toEqual([join(dir, "sample.csv")]);
  await rm(dir, { recursive: true });
});

test("nothing changed on the platform leaves the run as it was", async () => {
  const { client, dir } = await setUp();
  const before = await readFile(join(dir, "codes.jsonl"), "utf8");
  const synced = await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  expect(synced).toMatchObject({ worlds: 1, withdrawn: [], wiped: 0, samples: [] });
  expect(await readFile(join(dir, "codes.jsonl"), "utf8")).toBe(before);
  await rm(dir, { recursive: true });
});

test("a second sync still names a sample that holds a withdrawn person's words, and one whose context was theirs", async () => {
  const { platform, client, world, dir, leaving, store } = await setUp();
  const events = store.events(world.id);
  const theirs = events.find(
    (event) => event.actor.pseudonym === leaving && event.class === "write",
  );
  const answer = events.find((event) => event.class === "reply");
  await writeFile(
    join(dir, "sample.csv"),
    `eventId,arm,text,answers,coderA,coderB\n${answer?.id},community,An answer to them.,Words of someone who will leave.,,\n`,
  );
  await writeFile(
    join(dir, "own.csv"),
    `eventId,arm,text,answers,coderA,coderB\n${theirs?.id},community,Words of someone who will leave.,,,\n`,
  );
  platform.withdraw(world.id, leaving);
  await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  const again = await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  expect(again.samples.sort()).toEqual([join(dir, "own.csv"), join(dir, "sample.csv")].sort());
  await rm(dir, { recursive: true });
});

test("sync leaves the run's measures as they were: counts already made are kept", async () => {
  const { platform, client, world, dir, leaving } = await setUp();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(dir, "measures"), { recursive: true });
  await writeFile(join(dir, "measures", "norms.csv"), "coder\nmodel:norms@1\n");
  platform.withdraw(world.id, leaving);
  await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  expect(await readFile(join(dir, "measures", "norms.csv"), "utf8")).toBe("coder\nmodel:norms@1\n");
  await rm(dir, { recursive: true });
});

test("the count of removed items is never negative, and counts only what was newly removed", async () => {
  const { platform, client, world, dir, leaving } = await setUp();
  platform.withdraw(world.id, leaving);
  const synced = await syncRun({ store: await readRun(dir), client, place: folderPlace(dir) });
  expect(synced.wiped).toBe(0);
  await rm(dir, { recursive: true });
});
