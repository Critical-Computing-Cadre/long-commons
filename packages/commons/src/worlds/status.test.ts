import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { type RunState, saveState } from "./state.ts";
import { alert, describe, health, NEEDS_A_PERSON, systemdUnit } from "./status.ts";

const NOW = new Date("2027-03-01T12:00:00Z");
const MINUTE = 60_000;

async function folder(over: Partial<RunState> = {}, lock?: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "status-"));
  await saveState(dir, {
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
  expect(await health(dir, { now: NOW, quietMinutes: 30 })).toMatchObject({ state: "running" });
});

test("a finished run is finished", async () => {
  const dir = await folder({ finished: true });
  expect(await health(dir, { now: NOW, quietMinutes: 30 })).toEqual({ state: "finished" });
});

test("an unanswered make with no process is waiting for you, and says what to look for", async () => {
  const dir = await folder({ making: { what: "seat", key: "few-h1", index: 1 } }, DEAD);
  const found = await health(dir, { now: NOW, quietMinutes: 30 });
  expect(found.state).toBe("waiting-for-you");
  expect(describe(found)).toMatch(/seat few-h1 resident 2/);
  expect(describe(found)).toMatch(/commons resume/);
});

test("a dead process, or no sign of life for longer than quietMinutes, is quiet", async () => {
  const gone = await folder({}, DEAD);
  expect(await health(gone, { now: NOW, quietMinutes: 30 })).toMatchObject({
    state: "quiet",
    why: expect.stringMatching(/isn't running/),
  });
  const hung = await folder(
    { alive: new Date(NOW.getTime() - 45 * MINUTE).toISOString() },
    process.pid,
  );
  expect(await health(hung, { now: NOW, quietMinutes: 30 })).toMatchObject({
    state: "quiet",
    minutes: 45,
  });
});

test("a folder with no state isn't a run that status can read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "status-"));
  await expect(health(dir, { now: NOW, quietMinutes: 30 })).rejects.toThrow(/state\.json/);
});

test("an alert posts the folder name and the trouble, and nothing from a world", async () => {
  const dir = await folder({}, DEAD);
  const sent: { url: string; body: string; type: string | null }[] = [];
  const found = await health(dir, { now: NOW, quietMinutes: 30 });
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
