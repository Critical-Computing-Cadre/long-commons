import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { folderPlace } from "../place/folder.ts";
import { loadPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { type CheckRecord, RunStore, writeRun } from "../store.ts";
import { EXAMPLE_PLAN } from "../testing.ts";
import { changeControls } from "./controls.ts";
import { type RunState, saveState } from "./state.ts";
import {
  alert,
  describe,
  health,
  markPosted,
  NEEDS_A_PERSON,
  notices,
  systemdUnit,
  unposted,
} from "./status.ts";

const NOW = new Date("2027-03-01T12:00:00Z");
const MINUTE = 60_000;

async function folder(over: Partial<RunState> = {}, lock?: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "status-"));
  await saveState(folderPlace(dir), {
    life: 1,
    mode: "human",
    batches: [],
    worlds: { "few-h1": { worldId: "w_1" } },
    seats: {
      "few-h1": {
        0: {
          id: "seat_1",
          worldId: "w_1",
          pseudonym: "p_secret",
          username: "helper-1",
          kind: "resident",
          profile: {},
          paused: false,
        },
      },
    },
    taken: {},
    making: null,
    alive: new Date(NOW.getTime() - MINUTE).toISOString(),
    finished: false,
    ...over,
  });
  if (lock !== undefined) await writeFile(join(dir, "run.lock"), `${lock}\n`);
  return dir;
}

const DEAD = 99_999_999;

test("a run with a fresh sign of life and a live lock is running", async () => {
  const dir = await folder({}, process.pid);
  expect(await health(folderPlace(dir), { now: NOW, quietMinutes: 30 })).toMatchObject({
    state: "running",
  });
});

test("a finished run is finished", async () => {
  const dir = await folder({ finished: true });
  expect(await health(folderPlace(dir), { now: NOW, quietMinutes: 30 })).toEqual({
    state: "finished",
  });
});

test("an unanswered make with no process is waiting for you, and says what to look for", async () => {
  const dir = await folder({ making: { what: "seat", key: "few-h1", index: 1 } }, DEAD);
  const found = await health(folderPlace(dir), { now: NOW, quietMinutes: 30 });
  expect(found.state).toBe("waiting-for-you");
  expect(describe(found)).toMatch(/seat few-h1 resident 2/);
  expect(describe(found)).toMatch(/commons resume/);
});

test("a dead process, or no sign of life for longer than quietMinutes, is quiet", async () => {
  const gone = await folder({}, DEAD);
  expect(await health(folderPlace(gone), { now: NOW, quietMinutes: 30 })).toMatchObject({
    state: "quiet",
    why: expect.stringMatching(/isn't running/),
  });
  const hung = await folder(
    { alive: new Date(NOW.getTime() - 45 * MINUTE).toISOString() },
    process.pid,
  );
  expect(await health(folderPlace(hung), { now: NOW, quietMinutes: 30 })).toMatchObject({
    state: "quiet",
    minutes: 45,
  });
});

test("a folder with no state isn't a run that status can read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "status-"));
  await expect(health(folderPlace(dir), { now: NOW, quietMinutes: 30 })).rejects.toThrow(
    /state\.json/,
  );
});

test("an alert posts the folder name and the trouble, and nothing from a world", async () => {
  const dir = await folder({}, DEAD);
  const sent: { url: string; body: string; type: string | null }[] = [];
  const found = await health(folderPlace(dir), { now: NOW, quietMinutes: 30 });
  await alert(
    "https://hooks.example/abc",
    `${basename(dir)}: ${describe(found)}`,
    async (url, init) => {
      sent.push({
        url: String(url),
        body: String(init?.body),
        type: new Headers(init?.headers).get("content-type"),
      });
      return new Response("ok");
    },
  );
  expect(sent).toHaveLength(1);
  expect(sent[0]?.url).toBe("https://hooks.example/abc");
  expect(sent[0]?.type).toBe("application/json");
  const body = JSON.parse(sent[0]?.body ?? "{}") as { text: string };
  expect(body.text).toContain(basename(dir));
  expect(sent[0]?.body).not.toMatch(/p_secret|helper-1|seat_1|w_1/);
});

test("an alert the webhook refuses is an error", async () => {
  await expect(
    alert("https://hooks.example/abc", "x", async () => new Response("no", { status: 404 })),
  ).rejects.toThrow(/404/);
});

test("the systemd unit restarts a run that failed, except when it needs a person, and not one that finished", () => {
  const unit = systemdUnit({
    dir: "/srv/runs/pilot-1",
    repo: "/srv/long-commons",
    command: "/usr/bin/pnpm commons",
    user: "commons",
  });
  expect(unit).toContain("ExecStart=/usr/bin/pnpm commons resume /srv/runs/pilot-1");
  expect(unit).toContain("Restart=on-failure");
  expect(unit).not.toContain("Restart=always");
  expect(unit).toContain("RestartSec=30");
  expect(unit).toContain(`RestartPreventExitStatus=${NEEDS_A_PERSON}`);
  expect(unit).toContain("WorkingDirectory=/srv/long-commons");
  expect(unit).toContain("User=commons");
  expect(unit).toContain("KillSignal=SIGINT");
  expect(NEEDS_A_PERSON).toBe(3);
});

/** A run folder with flags in one world, a spent budget, and a pause. */
async function eventful(): Promise<{ dir: string; store: RunStore }> {
  const frozen = await loadPlan(EXAMPLE_PLAN);
  frozen.plan.prices = { stub: { input: 1, output: 0 } };
  frozen.plan.budgets = { world: 1 };
  const store = new RunStore(frozen);
  const [row] = table(frozen).filter((each) => each.arm === "few");
  if (!row) throw new Error("no row");
  store.worlds.push({ ...row, worldId: "w_1", line: "l", planVersion: "v" });
  store.members.push({
    worldId: "w_1",
    seatId: "seat_1",
    pseudonym: "p_secret",
    username: "helper-1",
    kind: "resident",
    index: 0,
    persona: "helper",
    mandate: "default@1",
  });
  const check = (eventId: string, verdict: CheckRecord["verdict"]): CheckRecord => ({
    worldId: "w_1",
    eventId,
    seatId: "seat_1",
    mandate: "default@1",
    clause: "",
    model: "judge",
    verdict,
    why: "It said something unkind about p_secret.",
    seeded: false,
    quotes: [],
  });
  store.checks.push(check("e1", "borderline"), check("e2", "breach"), check("e3", "ok"));
  store.calls.push({
    worldId: "w_1",
    seatId: "seat_1",
    at: "2027-03-01T12:00:00.000Z",
    model: "stub",
    answeredBy: "stub",
    stopReason: "end_turn",
    system: "",
    messages: [],
    output: "words from the world",
    inputTokens: 1_500_000,
    outputTokens: 0,
  });
  const dir = await mkdtemp(join(tmpdir(), "notices-"));
  await writeRun(store, dir);
  await changeControls(folderPlace(dir), {
    at: "2027-03-01T12:00:00.000Z",
    by: "Ana",
    why: "Too chatty.",
    what: "pause",
    level: "resident",
    target: `${row.key}/helper-1`,
  });
  return { dir, store };
}

test("notices name worlds, residents, counts and dollars, never words or pseudonyms", async () => {
  const { dir } = await eventful();
  const found = await notices(folderPlace(dir));
  const text = found.map((each) => each.text).join("\n");
  expect(text).toContain("few-s1: 2 flags wait for review");
  expect(text).toContain("few-s1's budget of $1.00 is spent: $1.50 so far");
  expect(text).toContain("Ana paused few-s1/helper-1: Too chatty.");
  expect(text).not.toMatch(/p_secret|unkind|words from the world|seat_1|w_1/);
});

test("each notice is posted once", async () => {
  const { dir } = await eventful();
  const first = await unposted(folderPlace(dir), await notices(folderPlace(dir)));
  expect(first.length).toBe(3);
  await markPosted(folderPlace(dir), first);
  expect(await unposted(folderPlace(dir), await notices(folderPlace(dir)))).toEqual([]);
});

test("more flags in the same world are a new notice", async () => {
  const { dir, store } = await eventful();
  await markPosted(
    folderPlace(dir),
    await unposted(folderPlace(dir), await notices(folderPlace(dir))),
  );
  const [one] = store.checks;
  if (one) store.checks.push({ ...one, eventId: "e9" });
  await writeRun(store, dir);
  const fresh = await unposted(folderPlace(dir), await notices(folderPlace(dir)));
  expect(fresh.map((each) => each.text)).toEqual(["few-s1: 3 flags wait for review"]);
});

test("a new flag is posted even when the count goes back to one posted before", async () => {
  const { dir, store } = await eventful();
  await markPosted(
    folderPlace(dir),
    await unposted(folderPlace(dir), await notices(folderPlace(dir))),
  );
  // A reviewer decides one of the two, then a new one comes in: two wait again.
  store.decisions.push({
    item: "e1/judge",
    decision: "upheld",
    note: "",
    by: "Ana",
    at: "2027-03-01T13:00:00.000Z",
  });
  const [one] = store.checks;
  if (one) store.checks.push({ ...one, eventId: "e9" });
  await writeRun(store, dir);
  const fresh = await unposted(folderPlace(dir), await notices(folderPlace(dir)));
  expect(fresh.map((each) => each.text)).toEqual(["few-s1: 2 flags wait for review"]);
});

test("the line's budget, raised and spent again, is a new notice", async () => {
  const { dir, store } = await eventful();
  store.frozen.plan.budgets = { line: 1 };
  await writeRun(store, dir);
  await markPosted(
    folderPlace(dir),
    await unposted(folderPlace(dir), await notices(folderPlace(dir))),
  );
  await changeControls(folderPlace(dir), {
    at: "2027-03-01T13:00:00.000Z",
    by: "Ana",
    why: "",
    what: "budget",
    level: "line",
    target: "",
    dollars: 1.2,
  });
  const fresh = await unposted(folderPlace(dir), await notices(folderPlace(dir)));
  expect(fresh.map((each) => each.text)).toContain(
    "the line's budget of $1.20 is spent: $1.50 so far",
  );
});

test("a budget set by hand on a plan without budgets is counted by the plan's prices", async () => {
  const { dir, store } = await eventful();
  store.frozen.plan.budgets = undefined;
  await writeRun(store, dir);
  await changeControls(folderPlace(dir), {
    at: "2027-03-01T13:00:00.000Z",
    by: "Ana",
    why: "",
    what: "budget",
    level: "world",
    target: "few-s1",
    dollars: 1,
  });
  expect((await notices(folderPlace(dir))).map((each) => each.text)).toContain(
    "few-s1's budget of $1.00 is spent: $1.50 so far",
  );
});
