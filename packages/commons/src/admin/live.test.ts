import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, test } from "vitest";
import { folderPlace } from "../place/folder.ts";
import { loadPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { RunStore, writeRun } from "../store.ts";
import { NORMS } from "../testing.ts";
import { changeControls, readChanges } from "../worlds/controls.ts";
import { newState } from "../worlds/runner.ts";
import { saveState } from "../worlds/state.ts";
import { liveView } from "./live.ts";
import { createAdminApp } from "./server.ts";

const PILOT = join(NORMS, "pilot.yaml");
const NOW = new Date("2027-06-02T16:00:00Z");

/**
 * The pilot, a day in: batch 1 made with its link, few-h1's objector seated and paused by hand,
 * many-h1 past its removal by its own clock, and some spend.
 */
async function midRun(): Promise<{ dir: string }> {
  const frozen = await loadPlan(PILOT);
  const store = new RunStore(frozen);
  const state = newState(frozen, "human", new Date("2027-05-01T00:00:00Z"));
  const rows = table(frozen);
  const seat = (worldId: string, index: number) => ({
    id: `seat_${worldId}_${index}`,
    worldId,
    pseudonym: `p_secret_${worldId}_${index}`,
    username: `objector-${index + 1}`,
    kind: "resident" as const,
    profile: {},
    paused: false,
  });
  for (const row of rows) {
    const worldId = `w_${row.key}`;
    store.worlds.push({ ...row, worldId, line: frozen.plan.line, planVersion: frozen.version });
    state.worlds[row.key] = { worldId };
    state.seats[row.key] = {};
    for (let index = 0; index < row.residents; index++) {
      const made = seat(worldId, index);
      (state.seats[row.key] as Record<number, typeof made>)[index] = made;
      store.members.push({
        worldId,
        seatId: made.id,
        pseudonym: made.pseudonym,
        username: made.username,
        kind: "resident",
        index,
        persona: "objector",
        mandate: "object-only-pilot@1",
      });
    }
    state.seen = {
      ...state.seen,
      [row.key]: { state: "running", now: NOW.toISOString() },
    };
  }
  const [batch] = state.batches;
  if (batch) {
    batch.status = "made";
    batch.joinLink = "https://truman.example/join/abc";
  }
  state.alive = new Date(NOW.getTime() - 60_000).toISOString();
  store.calls.push({
    worldId: "w_few-h1",
    seatId: "seat_w_few-h1_0",
    at: NOW.toISOString(),
    model: "coder-placeholder",
    answeredBy: "coder-placeholder",
    stopReason: "end_turn",
    system: "",
    messages: [{ role: "user", content: "You are all awful, says p_secret_person." }],
    output: "words from the world",
    inputTokens: 2_000_000,
    outputTokens: 0,
  });
  const dir = await mkdtemp(join(tmpdir(), "live-"));
  await writeRun(store, dir);
  await saveState(folderPlace(dir), state);
  await writeFile(join(dir, "run.lock"), `${JSON.stringify({ pid: process.pid })}\n`);
  await changeControls(folderPlace(dir), {
    at: NOW.toISOString(),
    by: "Ana",
    why: "Repeating itself.",
    what: "pause",
    level: "resident",
    target: "few-h1/objector-1",
  });
  return { dir };
}

test("the live view of a run: health, batches with links, worlds with spend, residents quiet and why, notices", async () => {
  const { dir } = await midRun();
  const view = await liveView(folderPlace(dir), NOW);
  expect(view.health.state).toBe("running");
  expect(view.finished).toBe(false);
  expect(view.batches).toEqual([
    expect.objectContaining({
      batch: 1,
      status: "made",
      joinLink: "https://truman.example/join/abc",
    }),
  ]);
  const few = view.worlds.find((world) => world.key === "few-h1");
  expect(few).toMatchObject({ state: "running", spent: 2, budget: 10, paused: false });
  expect(view.residents.find((each) => each.world === "few-h1")).toEqual({
    world: "few-h1",
    username: "objector-1",
    quiet: "few-h1/objector-1 is paused",
  });
  expect(view.notices.map((notice) => notice.text)).toContain(
    "Ana paused few-h1/objector-1: Repeating itself.",
  );
  expect(view.prices).toBe(true);
});

test("the live view shows no participant pseudonym and no words", async () => {
  const { dir } = await midRun();
  const text = JSON.stringify(await liveView(folderPlace(dir), NOW));
  expect(text).not.toMatch(/p_secret|awful|words from the world|seat_/);
});

test("a resident is removed once its world's last-seen clock passes the plan's time", async () => {
  const { dir } = await midRun();
  // The pilot removes few and many objectors from day 2, 2027-06-02T15:00Z: the worlds were last
  // seen at 16:00 that day.
  const view = await liveView(folderPlace(dir), NOW);
  const many = view.residents.filter((each) => each.world === "many-h1");
  expect(many.every((each) => each.quiet === "removed by the plan from day 2")).toBe(true);
  expect(view.worlds.find((world) => world.key === "many-h1")?.removedFrom).toBe(
    "2027-06-02T15:00:00.000Z",
  );
});

/** The admin API over the folder holding a run, and that run's name. */
async function served() {
  const { dir } = await midRun();
  const app = createAdminApp({
    root: dirname(dir),
    now: () => NOW,
    hosts: () => ["127.0.0.1:5190"],
  });
  const name = encodeURIComponent(basename(dir));
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request(`http://127.0.0.1:5190/api/runs/${name}/controls`, {
      method: "POST",
      headers: { host: "127.0.0.1:5190", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { dir, app, name, post };
}

test("a control from the page lands in the same log as the commands', and both are read back", async () => {
  const { dir, post, app, name } = await served();
  const answer = await post({
    what: "pause",
    level: "world",
    target: "none-h1",
    why: "",
    by: "Bo",
  });
  expect(answer.status).toBe(200);
  const changes = await readChanges(folderPlace(dir));
  expect(changes.map((change) => [change.by, change.target])).toEqual([
    ["Ana", "few-h1/objector-1"],
    ["Bo", "none-h1"],
  ]);
  const live = await app.request(`http://127.0.0.1:5190/api/runs/${name}/live`, {
    headers: { host: "127.0.0.1:5190" },
  });
  const view = (await live.json()) as { worlds: { key: string; paused: boolean }[] };
  expect(view.worlds.find((world) => world.key === "none-h1")?.paused).toBe(true);
});

test("a control is refused for an unknown target, a budget that can't be counted, or a finished run", async () => {
  const { dir, post } = await served();
  const unknown = await post({
    what: "pause",
    level: "world",
    target: "nope-h1",
    why: "",
    by: "Bo",
  });
  expect(unknown.status).toBe(400);
  expect(((await unknown.json()) as { error: string }).error).toBe(
    "This run has no world nope-h1.",
  );
  const nameless = await post({ what: "pause", level: "line", target: "", why: "", by: "" });
  expect(nameless.status).toBe(400);
  const { readState } = await import("../worlds/state.ts");
  const state = await readState(folderPlace(dir));
  state.finished = true;
  await saveState(folderPlace(dir), state);
  const late = await post({ what: "pause", level: "line", target: "", why: "", by: "Bo" });
  expect(late.status).toBe(400);
  expect(((await late.json()) as { error: string }).error).toContain("has finished");
});

test("a control from another site, or not as JSON, is refused", async () => {
  const { post, app, name } = await served();
  const elsewhere = await post(
    { what: "pause", level: "line", target: "", why: "", by: "x" },
    { origin: "https://evil.example" },
  );
  expect(elsewhere.status).toBe(403);
  const plain = await app.request(`http://127.0.0.1:5190/api/runs/${name}/controls`, {
    method: "POST",
    headers: { host: "127.0.0.1:5190", "content-type": "text/plain" },
    body: "{}",
  });
  expect(plain.status).toBe(415);
});

test("a run with no state.json has no live view", async () => {
  const { dir } = await midRun();
  const { rm } = await import("node:fs/promises");
  await rm(join(dir, "state.json"));
  const app = createAdminApp({ root: dirname(dir) });
  const answer = await app.request(`/api/runs/${encodeURIComponent(basename(dir))}/live`);
  expect(answer.status).toBe(404);
});
