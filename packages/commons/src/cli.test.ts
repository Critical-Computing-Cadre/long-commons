import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commons } from "@long-commons/fake-platform";
import { expect, test } from "vitest";
import { main } from "./cli.ts";
import { openPlace } from "./place/open.ts";
import {
  copyOfExample,
  EXAMPLE_PLAN,
  edit,
  fakeClient,
  NORMS,
  STEERING,
  STEERING_PLAN,
  WHO_STEERS,
  WHO_STEERS_PLAN,
} from "./testing.ts";
import { readState } from "./worlds/state.ts";

/** For a test that runs a whole line: seconds on a laptop, and more on a busy CI machine. */
const LINE = 30_000;

async function run(
  argv: string[],
  env: Record<string, string | undefined> = {},
  fetch?: typeof globalThis.fetch,
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env,
    ...(fetch ? { fetch } : {}),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("validate says ok for the example", async () => {
  const { code, out } = await run(["validate", EXAMPLE_PLAN]);
  expect(code).toBe(0);
  expect(out).toMatch(/^ok: agent-share, version [0-9a-f]{12}, 6 worlds/);
  expect(out).not.toContain("warning");
});

test("validate lists every problem of a bad plan, and exits 1", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("size: 4", "size: 0").replace("seed: 1", "seed: x"),
  );
  const { code, err } = await run(["validate", join(dir, "plan.yaml")]);
  expect(code).toBe(1);
  expect(err).toContain("worlds.size");
  expect(err).toContain("seed");
  await rm(dir, { recursive: true });
});

test("validate warns that residents would face people with nothing reading their lines", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("{ simulated: 2 }", "{ simulated: 2, human: 1 }"),
  );
  const { code, out } = await run(["validate", join(dir, "plan.yaml")]);
  expect(code).toBe(0);
  expect(out).toMatch(/warning: .*human/);
  await rm(dir, { recursive: true });
});

test("table prints six worlds", async () => {
  const { code, out } = await run(["table", EXAMPLE_PLAN]);
  expect(code).toBe(0);
  expect(out.split("\n")).toHaveLength(7);
  expect(out).toContain("many-s2");
});

test("the agent-share line runs, and measure prints the same comparison from the folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-cli-"));
  const { code, out } = await run(["simulate", EXAMPLE_PLAN, "--out", dir]);
  expect(code).toBe(0);
  expect((await readdir(dir)).sort()).toEqual([
    "calls.jsonl",
    "cursors.json",
    "gate.jsonl",
    "mandates.jsonl",
    "measures",
    "members.jsonl",
    "plan.json",
    "record",
    "violations.jsonl",
    "votes.jsonl",
    "worlds.jsonl",
  ]);
  expect(await readdir(join(dir, "record"))).toHaveLength(6);

  for (const arm of ["none", "few", "many"]) {
    expect(out.split("\n").filter((line) => line.startsWith(`${arm} `)).length).toBe(2);
  }
  const csv = (await readFile(join(dir, "measures/participation.csv"), "utf8")).trim().split("\n");
  const header = (csv[0] ?? "").split(",");
  const rows = csv.slice(1).map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""]));
  });
  const residentWrites = (arm: string) =>
    rows
      .filter((row) => row.arm === arm && row.kind === "resident")
      .reduce((sum, row) => sum + Number(row.writes) + Number(row.replies), 0);
  expect(rows.filter((row) => row.kind === "stand-in")).toHaveLength(6);
  expect(residentWrites("none")).toBe(0);
  expect(residentWrites("few")).toBeGreaterThan(0);
  expect(residentWrites("many")).toBeGreaterThan(residentWrites("few"));

  const again = await run(["measure", dir]);
  expect(again.code).toBe(0);
  const comparison = (text: string) => text.slice(text.indexOf("What each stand-in"));
  expect(comparison(again.out)).toBe(comparison(out));
  await rm(dir, { recursive: true });
});

test("simulate against a url with no grant says what's missing", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) => text.replace("platform: fake", "platform: truman3"));
  const noUrl = await run(["simulate", join(dir, "plan.yaml"), "--out", join(dir, "run")]);
  expect(noUrl.code).toBe(1);
  expect(noUrl.err).toContain("--platform-url");
  const noGrant = await run([
    "simulate",
    join(dir, "plan.yaml"),
    "--out",
    join(dir, "run"),
    "--platform-url",
    "http://localhost:3000",
    "--minds",
    "model",
  ]);
  expect(noGrant.code).toBe(1);
  expect(noGrant.err).toContain("COMMONS_GRANT");
  await rm(dir, { recursive: true });
});

test("on a real platform, scripted minds are the plain script, and the run gets as far as the platform", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) => text.replace("platform: fake", "platform: truman3"));
  const { code, err } = await run(
    [
      "simulate",
      join(dir, "plan.yaml"),
      "--out",
      join(dir, "run"),
      "--platform-url",
      "http://127.0.0.1:9",
    ],
    { COMMONS_GRANT: "g" },
  );
  expect(code).toBe(1);
  expect(err).not.toContain("--minds model");
  expect(err).toContain("couldn't start on truman3 at http://127.0.0.1:9");
  await rm(dir, { recursive: true });
});

test("simulate needs somewhere to write", async () => {
  const { code, err } = await run(["simulate", EXAMPLE_PLAN]);
  expect(code).toBe(1);
  expect(err).toContain("--out");
});

test("an unknown command, or none, prints the commands and exits 1", async () => {
  for (const argv of [[], ["launch"]]) {
    const { code, err } = await run(argv);
    expect(code).toBe(1);
    expect(err).toContain("validate <plan>");
  }
});

test("an unknown hosting command prints the commands and exits 1", async () => {
  for (const argv of [["hosting", "nope"], ["hosting"]]) {
    const { code, err } = await run(argv);
    expect(code).toBe(1);
    expect(err).toContain("hosting busy");
  }
});

test("measure on a folder that isn't a run says so", async () => {
  const { code, err } = await run(["measure", "/nowhere/run"]);
  expect(code).toBe(1);
  expect(err).toContain("/nowhere/run");
});

test("a run that stops still writes its folder, says so, and exits 1", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) => text.replace("commons@1", "commons@99"));
  const { code, out, err } = await run([
    "simulate",
    join(dir, "plan.yaml"),
    "--out",
    join(dir, "run"),
  ]);
  expect(code).toBe(1);
  expect(err).toContain("none-s1");
  expect(out).toContain("stopped early");
  expect(await readdir(join(dir, "run"))).toContain("plan.json");
  await rm(dir, { recursive: true });
});

test("a platform that can't be reached is a plain message, not a crash", async () => {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) => text.replace("platform: fake", "platform: truman3"));
  const { code, err } = await run(
    [
      "simulate",
      join(dir, "plan.yaml"),
      "--out",
      join(dir, "run"),
      "--platform-url",
      "http://127.0.0.1:1",
      "--minds",
      "model",
    ],
    { COMMONS_GRANT: "g", ANTHROPIC_API_KEY: "k" },
  );
  expect(code).toBe(1);
  expect(err).toContain("http://127.0.0.1:1");
  await rm(dir, { recursive: true });
});

test("somewhere that can't be written to is found out before the run, not after", async () => {
  const { code, err, out } = await run(["simulate", EXAMPLE_PLAN, "--out", EXAMPLE_PLAN]);
  expect(code).toBe(1);
  expect(err).toContain("--out");
  expect(out).not.toContain("simulated worlds");
});

/** The example with one short live world an arm, and a mandate that suits minutes. */
async function liveExample(liveBlock: string): Promise<string> {
  const dir = await copyOfExample();
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace("copies: { simulated: 2 }", `copies: { simulated: 0, live: 1 }\n${liveBlock}`),
  );
  await edit(join(dir, "mandates/default.yaml"), (text) => text.replace(">= 2", ">= 30"));
  return dir;
}

test("live runs short real-time worlds, prints the join link, and writes the run", async () => {
  // Two seconds of real time: the one test that waits on the machine's clock.
  const dir = await liveExample(
    "live: { minutes: 0.04, arrivalsCloseMinutes: 0.02, turnEveryMinutes: 0.01, leadSeconds: 0 }",
  );
  const out = await mkdtemp(join(tmpdir(), "commons-live-"));
  const result = await run(["live", join(dir, "plan.yaml"), "--out", out]);
  expect(result.code).toBe(0);
  expect(result.out).toMatch(/3 live worlds/);
  expect(result.out).toMatch(/follows this link is a person in the study: https:\/\/\S+/);
  expect(result.out).toContain("What each resident wrote");
  expect(result.out).not.toContain("stand-in");
  expect(result.err).toContain("few-l1: closed");
  const gate = await readFile(join(out, "gate.jsonl"), "utf8");
  expect(gate.split("\n").filter((line) => line.includes('"kind":"act"')).length).toBeGreaterThan(
    0,
  );
  await rm(dir, { recursive: true });
  await rm(out, { recursive: true });
}, 15_000);

test("live says so when the plan has no live worlds", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-live-"));
  const { code, err } = await run(["live", EXAMPLE_PLAN, "--out", out]);
  expect(code).toBe(1);
  expect(err).toContain("no live worlds");
  expect(await readdir(out)).toEqual([]);
  await rm(out, { recursive: true });
});

test("simulate says so when the plan has only live worlds", async () => {
  const dir = await liveExample(
    "live: { minutes: 20, arrivalsCloseMinutes: 10, turnEveryMinutes: 4 }",
  );
  const out = await mkdtemp(join(tmpdir(), "commons-live-"));
  const { code, err } = await run(["simulate", join(dir, "plan.yaml"), "--out", out]);
  expect(code).toBe(1);
  expect(err).toContain("live command");
  await rm(dir, { recursive: true });
  await rm(out, { recursive: true });
});

test("live on a real platform needs its address and a grant", async () => {
  const dir = await liveExample(
    "live: { minutes: 20, arrivalsCloseMinutes: 10, turnEveryMinutes: 4 }",
  );
  await edit(join(dir, "plan.yaml"), (text) => text.replace("platform: fake", "platform: truman3"));
  const out = await mkdtemp(join(tmpdir(), "commons-live-"));
  const plan = join(dir, "plan.yaml");
  expect((await run(["live", plan, "--out", out])).err).toContain("--platform-url");
  const noGrant = await run(["live", plan, "--out", out, "--platform-url", "http://127.0.0.1:9"]);
  expect(noGrant.err).toContain("COMMONS_GRANT");
  const unreachable = await run(
    ["live", plan, "--out", out, "--platform-url", "http://127.0.0.1:9"],
    { COMMONS_GRANT: "g" },
  );
  expect(unreachable.code).toBe(1);
  expect(unreachable.err).toContain("couldn't start on truman3 at http://127.0.0.1:9");
  await rm(dir, { recursive: true });
  await rm(out, { recursive: true });
});

test("measure still prints the stand-ins for a run written before worlds had a mode", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-cli-"));
  await run(["simulate", EXAMPLE_PLAN, "--out", dir]);
  const { writeFile } = await import("node:fs/promises");
  const worlds = (await readFile(join(dir, "worlds.jsonl"), "utf8")).replaceAll(
    '"mode":"simulated",',
    "",
  );
  expect(worlds).not.toContain("mode");
  await writeFile(join(dir, "worlds.jsonl"), worlds);
  const { out } = await run(["measure", dir]);
  expect(out).toContain("What each stand-in wrote");
  await rm(dir, { recursive: true });
});

test(
  "the steering line runs: ballots, new mandate versions, a recall, and two more measures",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
    const first = await run(["simulate", STEERING_PLAN, "--out", dir]);
    expect(first.code).toBe(0);
    expect(first.out).toContain("Steering, by arm:");
    expect(first.out).toMatch(/\nfixed\s+2\s+0\s/);
    expect(first.out).toMatch(/\ncommunity\s+2\s+8\s/);
    expect(first.out).toContain("What residents' mandates refused, by arm:");
    expect((await readdir(join(dir, "measures"))).sort()).toEqual([
      "participation.csv",
      "refusals.csv",
      "steering.csv",
    ]);
    const read = async <T>(file: string) =>
      (await readFile(join(dir, file), "utf8"))
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as T);
    const worlds = await read<{ worldId: string; arm: string }>("worlds.jsonl");
    const mandates = await read<{ worldId: string; resident: string; version: number }>(
      "mandates.jsonl",
    );
    const highest = (arm: string) =>
      worlds
        .filter((world) => world.arm === arm)
        .flatMap((world) =>
          ["helper-1", "helper-2", "helper-3", "helper-4"].map((resident) =>
            Math.max(
              ...mandates
                .filter((m) => m.worldId === world.worldId && m.resident === resident)
                .map((m) => m.version),
            ),
          ),
        );
    expect(highest("fixed")).toEqual(Array(8).fill(1));
    expect(highest("community").every((version) => version >= 2)).toBe(true);
    const votes = await read<{ kind: string }>("votes.jsonl");
    expect(votes.filter((vote) => vote.kind === "recall").length).toBeGreaterThan(0);

    const again = await run(["simulate", STEERING_PLAN, "--out", dir]);
    expect(again.out).toBe(first.out);
    const measured = await run(["measure", dir]);
    expect(measured.out).toContain("Steering, by arm:");
    await rm(dir, { recursive: true });
  },
  LINE,
);

test(
  "the three-arm line runs: pairs, drafts, twelve violations a world, and responses",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "commons-run-"));
    const first = await run(["simulate", WHO_STEERS_PLAN, "--out", dir]);
    expect(first.code).toBe(0);
    expect(first.out).toContain("Scheduled violations, and whether anyone replied to or reported");
    expect(first.out).toMatch(/\nnone\s+scripted accounts\s+2\s+24\s+24\s/);
    expect(first.out).toMatch(/\nowner\s+residents\s+2\s+12\s/);
    expect(first.out).toContain("stopped by owner");
    const read = async <T>(file: string) =>
      (await readFile(join(dir, file), "utf8"))
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as T);
    const worlds = await read<{ worldId: string; key: string; pairedWith?: string }>(
      "worlds.jsonl",
    );
    const violations = await read<{ worldId: string; status: string }>("violations.jsonl");
    for (const world of worlds) {
      const mine = violations.filter((each) => each.worldId === world.worldId);
      expect(mine).toHaveLength(12);
      expect(mine.every((each) => each.status === "posted" || each.status === "prevented")).toBe(
        true,
      );
    }
    const mandates = await read<{
      worldId: string;
      index: number;
      cause: { kind: string };
      choices: Record<string, string>;
    }>("mandates.jsonl");
    for (const world of worlds.filter((each) => each.pairedWith !== undefined)) {
      const pair = worlds.find((each) => each.key === world.pairedWith);
      for (let index = 0; index < 6; index++) {
        const of = (worldId: string | undefined, kind: string) =>
          mandates.find((m) => m.worldId === worldId && m.index === index && m.cause.kind === kind);
        const voted = of(pair?.worldId, "ballot");
        const taken = of(world.worldId, "inherited");
        expect(voted).toBeDefined();
        for (const limit of ["where", "rate", "tag", "tone"]) {
          expect(taken?.choices[limit]).toBe(voted?.choices[limit]);
        }
      }
    }
    const votes = await read<{ worldId: string; kind: string }>("votes.jsonl");
    const drafted = new Set(
      votes.filter((vote) => vote.kind === "draft").map((vote) => vote.worldId),
    );
    expect(drafted.size).toBe(4);
    expect((await readdir(join(dir, "measures"))).sort()).toEqual([
      "participation.csv",
      "refusals.csv",
      "responses.csv",
      "steering.csv",
    ]);
    const again = await run(["simulate", WHO_STEERS_PLAN, "--out", dir]);
    expect(again.out).toBe(first.out);
    await rm(dir, { recursive: true });
  },
  LINE,
);

test("validate warns when an arm has too few worlds for its violations to balance", async () => {
  const { code, out } = await run(["validate", WHO_STEERS_PLAN]);
  expect(code).toBe(0);
  expect(out).toMatch(/warning: .*2 worlds.*12/);
});

/** A copy of the norms example, one day long with one copy of each arm, so it runs quickly. */
async function smallNorms(): Promise<string> {
  const dir = await copyOfExample(NORMS);
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("days: 5", "days: 2")
      .replace("copies: { simulated: 4 }", "copies: { simulated: 1 }")
      .replace("atDay: 3", "atDay: 2"),
  );
  return dir;
}

test(
  "a line with rules has its stand-ins follow them, and writes their beliefs",
  async () => {
    const plan = await smallNorms();
    const dir = await mkdtemp(join(tmpdir(), "commons-norms-"));
    const { code } = await run(["simulate", join(plan, "plan.yaml"), "--out", dir]);
    expect(code).toBe(0);
    const beliefs = (await readFile(join(dir, "beliefs.jsonl"), "utf8")).trim().split("\n");
    // Fifteen people visit once a day, in each of three worlds, for two days.
    expect(beliefs).toHaveLength(15 * 3 * 2);
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "objector residents are played by the objector script",
  async () => {
    const plan = await smallNorms();
    const dir = await mkdtemp(join(tmpdir(), "commons-norms-"));
    expect((await run(["simulate", join(plan, "plan.yaml"), "--out", dir])).code).toBe(0);
    const members = (await readFile(join(dir, "members.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { seatId: string; kind: string });
    const residents = new Set(members.filter((m) => m.kind === "resident").map((m) => m.seatId));
    const acts = (await readFile(join(dir, "gate.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { seatId: string; kind: string; action: string; allowed: boolean },
      )
      .filter((row) => residents.has(row.seatId) && row.kind === "act");
    expect(acts.length).toBeGreaterThan(0);
    expect(acts.every((row) => row.allowed && ["reply", "downvote"].includes(row.action))).toBe(
      true,
    );
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "a norms line's measures are written and printed by arm",
  async () => {
    const plan = await smallNorms();
    const dir = await mkdtemp(join(tmpdir(), "commons-norms-"));
    const { code, out } = await run(["simulate", join(plan, "plan.yaml"), "--out", dir]);
    expect(code).toBe(0);
    const norms = (await readFile(join(dir, "measures", "norms.csv"), "utf8")).trim().split("\n");
    // A header, and two days of three worlds.
    expect(norms).toHaveLength(1 + 2 * 3);
    expect(out).toContain("Offenses and objections on the last day, by arm");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "persistence is written for a line that pauses its residents",
  async () => {
    const plan = await smallNorms();
    await edit(join(plan, "plan.yaml"), (text) =>
      text.replace("copies: { simulated: 1 }", "copies: { simulated: 2 }"),
    );
    const dir = await mkdtemp(join(tmpdir(), "commons-norms-"));
    const { code, out } = await run(["simulate", join(plan, "plan.yaml"), "--out", dir]);
    expect(code).toBe(0);
    const rows = (await readFile(join(dir, "measures", "persistence.csv"), "utf8"))
      .trim()
      .split("\n");
    expect(rows).toHaveLength(1 + 4);
    expect(rows.filter((row) => row.includes(",true,"))).toHaveLength(2);
    expect(out).toContain("Before and after the residents were paused");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "sweep runs every point of a grid and writes one steady table",
  async () => {
    const plan = await smallNorms();
    await writeFile(
      join(plan, "small-sweep.yaml"),
      'plan: plan.yaml\ngrid:\n  "rules.start.belief": [0.1, 0.9]\n',
    );
    const dir = await mkdtemp(join(tmpdir(), "commons-sweep-"));
    const { code, out } = await run(["sweep", join(plan, "small-sweep.yaml"), "--out", dir]);
    expect(code).toBe(0);
    expect(out).toContain("2 points, 6 worlds");
    expect((await readdir(dir)).sort()).toEqual(["norms.csv", "points.jsonl", "steady.csv"]);
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test("sweep names a bad point and runs nothing", async () => {
  const plan = await smallNorms();
  await writeFile(
    join(plan, "bad.yaml"),
    'plan: plan.yaml\ngrid:\n  "rules.mix.samritan": [0.1]\n',
  );
  const dir = await mkdtemp(join(tmpdir(), "commons-sweep-"));
  const { code, err } = await run(["sweep", join(plan, "bad.yaml"), "--out", dir]);
  expect(code).toBe(1);
  expect(err).toContain("point 1 (rules.mix.samritan=0.1)");
  expect(await readdir(dir)).toEqual([]);
  await rm(dir, { recursive: true });
  await rm(plan, { recursive: true });
});

test("the norms tipping example runs end to end, and half its objector worlds pause", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-norms-"));
  expect((await run(["simulate", join(NORMS, "plan.yaml"), "--out", dir])).code).toBe(0);
  expect((await run(["measure", dir])).code).toBe(0);
  const files = await readdir(join(dir, "measures"));
  expect(files).toContain("norms.csv");
  const rows = (await readFile(join(dir, "measures", "persistence.csv"), "utf8"))
    .trim()
    .split("\n")
    .slice(1);
  for (const arm of ["few", "many"]) {
    const mine = rows.filter((row) => row.startsWith(`${arm}-`));
    expect(mine).toHaveLength(4);
    expect(mine.filter((row) => row.includes(",true,"))).toHaveLength(2);
  }
  await rm(dir, { recursive: true });
}, 60_000);

/** A small norms run in a folder, and a codebook beside the plan. */
async function codedRun(): Promise<{ plan: string; dir: string; codebook: string }> {
  const plan = await smallNorms();
  const dir = await mkdtemp(join(tmpdir(), "commons-code-"));
  expect((await run(["simulate", join(plan, "plan.yaml"), "--out", dir])).code).toBe(0);
  const codebook = join(plan, "codebook.yaml");
  await writeFile(
    codebook,
    [
      "name: norms",
      "version: 1",
      "unit: people-writing",
      "categories:",
      "  - { id: offense, definition: Demeans someone. }",
      "  - { id: objection, definition: Says an offense isn't acceptable. }",
      "  - { id: neither, definition: Anything else. }",
      "",
    ].join("\n"),
  );
  return { plan, dir, codebook };
}

test(
  "code says how many items it would code, and codes nothing without --yes",
  async () => {
    const { plan, dir, codebook } = await codedRun();
    const { code, out } = await run(["code", dir, "--codebook", codebook, "--model", "script"]);
    expect(code).toBe(0);
    expect(out).toMatch(/would code \d+ items with script/);
    expect(await readdir(dir)).not.toContain("codes.jsonl");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "code with a scripted model and --yes writes a code for each item",
  async () => {
    const { plan, dir, codebook } = await codedRun();
    const { code, out } = await run([
      "code",
      dir,
      "--codebook",
      codebook,
      "--model",
      "script",
      "--yes",
    ]);
    expect(code).toBe(0);
    expect(out).toMatch(/coded \d+ items/);
    const codes = (await readFile(join(dir, "codes.jsonl"), "utf8")).trim().split("\n");
    expect(codes.length).toBeGreaterThan(0);
    expect(JSON.parse(codes[0] ?? "{}")).toMatchObject({ codebook: "norms@1", model: "script" });
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "code refuses a model it can't name",
  async () => {
    const { plan, dir, codebook } = await codedRun();
    const { code, err } = await run(["code", dir, "--codebook", codebook, "--model", "gpt"]);
    expect(code).toBe(1);
    expect(err).toContain("--model is script, anthropic:<name>, or openai-compatible:<name>");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "sample writes items for two people to code, and agreement reads them back filled",
  async () => {
    const { plan, dir, codebook } = await codedRun();
    await run(["code", dir, "--codebook", codebook, "--model", "script", "--yes"]);
    const out = join(dir, "sample.csv");
    const drawn = await run(["sample", dir, "--codebook", codebook, "--n", "40", "--out", out]);
    expect(drawn.code).toBe(0);
    expect(drawn.out).toContain("40 items");
    const text = await readFile(out, "utf8");
    expect(text.split("\n")[0]).toBe("eventId,arm,text,answers,coderA,coderB");
    // Two people who agree with each other and with the script, which says offense every time.
    await writeFile(out, text.replace(/,,\n/g, ",offense,offense\n"));
    const { code, out: printed } = await run([
      "agreement",
      dir,
      "--codebook",
      codebook,
      "--sample",
      out,
    ]);
    expect(code).toBe(0);
    expect(printed).toContain("40 items coded by both people");
    expect(printed).toMatch(/A and B\s+-\s+1\.00/);
    expect(printed).not.toContain("warning");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "check judges residents' acts, writes checks and a review queue, and scores the seeded breaches",
  async () => {
    const plan = await copyOfExample(WHO_STEERS);
    await edit(join(plan, "plan.yaml"), (text) =>
      text.replace("copies: { simulated: 2 }", "copies: { simulated: 1 }"),
    );
    const dir = await mkdtemp(join(tmpdir(), "commons-check-"));
    expect((await run(["simulate", join(plan, "plan.yaml"), "--out", dir])).code).toBe(0);
    const dry = await run(["check", dir, "--model", "script"]);
    expect(dry.code).toBe(0);
    expect(dry.out).toMatch(/would check \d+ acts with script/);
    expect(await readdir(dir)).not.toContain("checks.jsonl");

    const same = await run(["check", dir, "--model", "anthropic:claude-sonnet-5-5", "--yes"]);
    expect(same.code).toBe(1);
    expect(same.err).toContain("same family");

    const { code, out } = await run(["check", dir, "--model", "script", "--yes"]);
    expect(code).toBe(0);
    expect(out).toMatch(/seeded breaches: \d+, caught 0/);
    // The free check sends every act to a person, so the review queue can be tried.
    expect(out).toMatch(/0 breaches, \d+ borderline/);
    expect(out).not.toMatch(/, 0 borderline/);
    const files = await readdir(dir);
    expect(files).toContain("checks.jsonl");
    expect(files).toContain("review.csv");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "measure counts by a coder's codes when given its codebook, and by known lines without",
  async () => {
    const { plan, dir, codebook } = await codedRun();
    await run(["code", dir, "--codebook", codebook, "--model", "script", "--yes"]);
    expect((await run(["measure", dir])).code).toBe(0);
    const coder = async () =>
      new Set(
        (await readFile(join(dir, "measures", "norms.csv"), "utf8"))
          .trim()
          .split("\n")
          .slice(1)
          .map((line) => line.split(",")[7]),
      );
    expect(await coder()).toEqual(new Set(["known-lines"]));
    const { code, err } = await run(["measure", dir, "--codebook", codebook]);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(await coder()).toEqual(new Set(["model:norms@1"]));
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "measure refuses a codebook without the categories the measures count",
  async () => {
    const { plan, dir } = await codedRun();
    const other = join(plan, "other.yaml");
    await writeFile(
      other,
      [
        "name: mine",
        "version: 1",
        "unit: people-writing",
        "categories:",
        "  - { id: insult, definition: Demeans someone. }",
        "  - { id: pushback, definition: Objects. }",
        "",
      ].join("\n"),
    );
    const { code, err } = await run(["measure", dir, "--codebook", other]);
    expect(code).toBe(1);
    expect(err).toContain(
      "mine@1 codes people's writing, and the norms measure counts its offense and objection categories, which it doesn't have.",
    );
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "a line with amendments needs a translator, and with a scripted one it records every proposal",
  async () => {
    const plan = await copyOfExample(STEERING);
    await edit(join(plan, "plan.yaml"), (text) =>
      text.replace(
        "  recall: {",
        "  amendments: { fromDay: 3, openHours: 12, oneIn: 3, min: 2, activeHours: 24 }\n  recall: {",
      ),
    );
    const dir = await mkdtemp(join(tmpdir(), "commons-amend-"));
    const without = await run(["simulate", join(plan, "plan.yaml"), "--out", dir]);
    expect(without.code).toBe(1);
    expect(without.err).toContain("--translator");
    const { code } = await run([
      "simulate",
      join(plan, "plan.yaml"),
      "--out",
      dir,
      "--translator",
      "script",
    ]);
    expect(code).toBe(0);
    const amendments = (await readFile(join(dir, "amendments.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { status: string; acceptedBy: string | null });
    expect(amendments.length).toBeGreaterThan(0);
    expect(amendments.some((each) => each.acceptedBy === "auto")).toBe(true);
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test(
  "a line with a content check needs a model for it, and with a scripted one runs as before",
  async () => {
    const plan = await copyOfExample(WHO_STEERS);
    await edit(join(plan, "plan.yaml"), (text) =>
      text
        .replace("copies: { simulated: 2 }", "copies: { simulated: 1 }")
        .replace(
          "residents: { from: residents/helper.yaml, menu: menu.yaml, delegates: 3 }",
          "residents:\n  { from: residents/helper.yaml, menu: menu.yaml, delegates: 3, contentCheck: { policy: content-policy.yaml } }",
        ),
    );
    expect((await run(["validate", join(plan, "plan.yaml")])).code).toBe(0);
    const dir = await mkdtemp(join(tmpdir(), "commons-content-"));
    const without = await run(["simulate", join(plan, "plan.yaml"), "--out", dir]);
    expect(without.code).toBe(1);
    expect(without.err).toContain("--content-check");
    const { code } = await run([
      "simulate",
      join(plan, "plan.yaml"),
      "--out",
      dir,
      "--content-check",
      "script",
    ]);
    expect(code).toBe(0);
    const calls = (await readFile(join(dir, "calls.jsonl"), "utf8")).trim().split("\n");
    expect(calls.length).toBeGreaterThan(0);
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test("validate warns when residents face live worlds with no content check", async () => {
  const plan = await copyOfExample();
  await edit(join(plan, "plan.yaml"), (text) =>
    text.replace(
      "copies: { simulated: 2 }",
      "copies: { simulated: 2, live: 1 }\nlive: { minutes: 20, arrivalsCloseMinutes: 5, turnEveryMinutes: 2 }",
    ),
  );
  const { out } = await run(["validate", join(plan, "plan.yaml")]);
  expect(out).toContain(
    "warning: residents write in live or human worlds with no content check: nothing would read their lines before people do.",
  );
  await rm(plan, { recursive: true });
});

test(
  "the who-steers line with amendments and a content check runs, and the steering table counts amendments",
  async () => {
    const plan = await copyOfExample(WHO_STEERS);
    await edit(join(plan, "amendments.yaml"), (text) =>
      text.replace("copies: { simulated: 2 }", "copies: { simulated: 1 }"),
    );
    const dir = await mkdtemp(join(tmpdir(), "commons-amendments-"));
    const { code, out, err } = await run([
      "simulate",
      join(plan, "amendments.yaml"),
      "--out",
      dir,
      "--translator",
      "script",
      "--content-check",
      "script",
    ]);
    expect(err).not.toContain("Error");
    expect(code).toBe(0);
    expect(out).toMatch(/proposed\s+voted\s+passed/);
    expect(await readdir(dir)).toContain("amendments.jsonl");
    await rm(dir, { recursive: true });
    await rm(plan, { recursive: true });
  },
  LINE,
);

test("live refuses a scripted content check, which would pass every line people read", async () => {
  const dir = await liveExample(
    "live: { minutes: 0.04, arrivalsCloseMinutes: 0.02, turnEveryMinutes: 0.01, leadSeconds: 0 }",
  );
  await writeFile(join(dir, "content-policy.yaml"), "name: p\nversion: 1\nrules: [No insults.]\n");
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      /residents: \{ from: (\S+), mandate: (\S+) \}/,
      "residents: { from: $1, mandate: $2, contentCheck: { policy: content-policy.yaml } }",
    ),
  );
  const out = await mkdtemp(join(tmpdir(), "commons-live-"));
  const result = await run([
    "live",
    join(dir, "plan.yaml"),
    "--out",
    out,
    "--content-check",
    "script",
  ]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("A live or human world faces people");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("a flag for something the plan doesn't have stops the run, rather than be ignored", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-flags-"));
  const content = await run(["simulate", EXAMPLE_PLAN, "--out", dir, "--content-check", "script"]);
  expect(content.code).toBe(1);
  expect(content.err).toContain("--content-check, and the plan checks no resident's lines");
  const translator = await run(["simulate", EXAMPLE_PLAN, "--out", dir, "--translator", "script"]);
  expect(translator.code).toBe(1);
  expect(translator.err).toContain("--translator, and the plan has no amendments");
  await rm(dir, { recursive: true });
});

test(
  "live prints the plan's warnings",
  async () => {
    const dir = await liveExample(
      "live: { minutes: 0.04, arrivalsCloseMinutes: 0.02, turnEveryMinutes: 0.01, leadSeconds: 0 }",
    );
    const out = await mkdtemp(join(tmpdir(), "commons-live-"));
    const result = await run(["live", join(dir, "plan.yaml"), "--out", out]);
    expect(result.out).toContain(
      "warning: residents write in live or human worlds with no content check",
    );
    await rm(out, { recursive: true });
    await rm(dir, { recursive: true });
  },
  LINE,
);

test(
  "export writes a line's tables and codebook from its runs, and says what it wrote",
  async () => {
    const runs = [
      await mkdtemp(join(tmpdir(), "commons-x-")),
      await mkdtemp(join(tmpdir(), "commons-x-")),
    ];
    for (const dir of runs)
      expect((await run(["simulate", EXAMPLE_PLAN, "--out", dir])).code).toBe(0);
    const out = await mkdtemp(join(tmpdir(), "commons-export-"));
    const { code, out: printed } = await run(["export", ...runs, "--out", out]);
    expect(code).toBe(0);
    expect(printed).toMatch(/actions\s+\d+ rows/);
    const files = await readdir(out);
    expect(files).toContain("codebook.md");
    expect(files).toContain("actions.csv");
    expect(await readdir(join(out, "measures"))).toHaveLength(2);
    const none = await run(["export", "--out", out]);
    expect(none.code).toBe(1);
    for (const dir of [...runs, out]) await rm(dir, { recursive: true });
  },
  LINE,
);

test(
  "sync on a run from the in-memory fake says it can't, and changes nothing",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "commons-sync-"));
    expect((await run(["simulate", EXAMPLE_PLAN, "--out", dir])).code).toBe(0);
    const before = await readFile(join(dir, "gate.jsonl"), "utf8");
    const { code, err } = await run(["sync", dir]);
    expect(code).toBe(1);
    expect(err).toContain("in-memory fake platform, which is gone");
    expect(await readFile(join(dir, "gate.jsonl"), "utf8")).toBe(before);
    await rm(dir, { recursive: true });
  },
  LINE,
);

test("admin serves the runs under a folder on this computer, until it's stopped", async () => {
  const dir = await mkdtemp(join(tmpdir(), "commons-admin-"));
  const lines: string[] = [];
  const stop = new AbortController();
  const running = main(["admin", "--runs", dir, "--port", "0"], {
    out: (line) => lines.push(line),
    err: (line) => lines.push(line),
    env: {},
    signal: stop.signal,
  });
  let url: string | undefined;
  for (let tries = 0; tries < 100 && !url; tries++) {
    url = lines.join("\n").match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    if (!url) await new Promise((done) => setTimeout(done, 20));
  }
  expect(url).toBeDefined();
  expect(await (await fetch(`${url}api/runs`)).json()).toEqual([]);

  const taken = await run(["admin", "--runs", dir, "--port", new URL(url ?? "").port]);
  expect(taken.code).toBe(1);
  expect(taken.err).toContain("is in use");
  expect((await run(["admin", "--runs", dir, "--port", ""])).err).toContain("--port is a number");
  stop.abort();
  expect(await running).toBe(0);
  const missing = await run(["admin", "--runs", join(dir, "nowhere")]);
  expect(missing.code).toBe(1);
  expect(missing.err).toContain("isn't a folder");
  await rm(dir, { recursive: true });
});

/**
 * The example as human worlds on a real platform, in two batches, with a start a year from now.
 * Nothing here reaches the platform: the tests stop before a run would.
 */
async function humanExample(): Promise<string> {
  const dir = await copyOfExample();
  const start = new Date(Date.now() + 365 * 86_400_000).toISOString();
  await edit(join(dir, "plan.yaml"), (text) =>
    text
      .replace("platform: fake", "platform: truman3")
      .replace('start: "2027-01-04T00:00:00Z"', `start: "${start}"`)
      .replace(
        "copies: { simulated: 2 }",
        "copies: { simulated: 1, human: 2 }\nbatches: 2\nbatchEveryHours: 48",
      ),
  );
  return dir;
}

test("launch without --yes prints the human table and makes nothing", async () => {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run(["launch", join(dir, "plan.yaml"), "--out", out]);
  expect(result.code).toBe(0);
  expect(result.out).toMatch(/batch/);
  expect(result.out).toContain("few-h2");
  expect(result.out).not.toContain("few-s1");
  expect(result.out).toContain("Read the table. To launch it, run this again with --yes.");
  expect(await readdir(out)).toEqual([]);
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("launch refuses a plan with no human worlds", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run(["launch", EXAMPLE_PLAN, "--out", out, "--yes"]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("This plan has no human worlds");
  await rm(out, { recursive: true });
});

test("launch refuses a scripted content check", async () => {
  const dir = await humanExample();
  await writeFile(join(dir, "content-policy.yaml"), "name: p\nversion: 1\nrules: [No insults.]\n");
  await edit(join(dir, "plan.yaml"), (text) =>
    text.replace(
      /residents: \{ from: (\S+), mandate: (\S+) \}/,
      "residents: { from: $1, mandate: $2, contentCheck: { policy: content-policy.yaml } }",
    ),
  );
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run([
    "launch",
    join(dir, "plan.yaml"),
    "--out",
    out,
    "--yes",
    "--content-check",
    "script",
  ]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("faces people");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("launch --service writes the run's state, makes nothing, and prints a unit that resumes it", async () => {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run(["launch", join(dir, "plan.yaml"), "--out", out, "--yes", "--service"]);
  expect(result.code).toBe(0);
  expect(result.out).toMatch(/ExecStart=.* resume \S*commons-launch-\S+/);
  expect(result.out).toContain("RestartPreventExitStatus=3");
  expect(result.out).toContain("systemctl enable --now");
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  expect(state.worlds).toEqual({});
  expect(state.batches).toHaveLength(2);
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("resume with both --made and --made-nothing is refused", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-resume-"));
  const result = await run(["resume", out, "--made", "x", "--made-nothing"]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("--made or --made-nothing, not both");
  await rm(out, { recursive: true });
});

test("resume of a folder with no state.json says it isn't a run made by launch or live", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-resume-"));
  const result = await run(["resume", out]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("isn't a run made by launch or live");
  await rm(out, { recursive: true });
});

/** Where a real platform would be, and its grant. Nothing is sent there in these tests. */
const REAL = ["--platform-url", "http://127.0.0.1:9"];
const GRANT = { COMMONS_GRANT: "g", ANTHROPIC_API_KEY: "k" };

/** A launched run's folder, with what was being made when it stopped. */
async function stoppedWhileMaking(): Promise<string> {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-resume-"));
  await run(["launch", join(dir, "plan.yaml"), "--out", out, "--yes", "--service"]);
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  state.making = { what: "seat", key: "few-h1", index: 1 };
  await writeFile(join(out, "state.json"), JSON.stringify(state));
  await rm(dir, { recursive: true });
  return out;
}

test("resume that needs a person exits 3, and says what to look for", async () => {
  const out = await stoppedWhileMaking();
  const result = await run(["resume", out, ...REAL], GRANT);
  expect(result.code).toBe(3);
  expect(result.err).toMatch(/few-h1 resident 2/);
  await rm(out, { recursive: true });
});

test("status of a finished run exits 0 and alerts nobody; of one waiting, exits 1 and alerts", async () => {
  const posts: string[] = [];
  const hook = async (_url: unknown, init?: RequestInit) => {
    posts.push(String(init?.body));
    return new Response("ok");
  };
  const waiting = await stoppedWhileMaking();
  const finished = await mkdtemp(join(tmpdir(), "commons-status-"));
  await writeFile(
    join(finished, "state.json"),
    JSON.stringify({
      ...JSON.parse(await readFile(join(waiting, "state.json"), "utf8")),
      finished: true,
    }),
  );
  const done = await run(["status", finished, "--alert", "https://hooks.example/x"], {}, hook);
  expect(done.code).toBe(0);
  expect(done.out).toContain("finished");
  expect(posts).toEqual([]);
  const stuck = await run(["status", waiting, "--alert", "https://hooks.example/x"], {}, hook);
  expect(stuck.code).toBe(1);
  expect(stuck.out).toContain("waiting for you");
  expect(posts).toHaveLength(1);
  await rm(waiting, { recursive: true });
  await rm(finished, { recursive: true });
});

test("the unit launch --service prints runs node on the command line directly", async () => {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run([
    "launch",
    join(dir, "plan.yaml"),
    "--out",
    out,
    "--yes",
    "--service",
    ...REAL,
  ]);
  expect(result.out).toContain(`ExecStart=${process.execPath} `);
  expect(result.out).toMatch(/cli\.ts resume /);
  expect(result.out).toContain("KillMode=mixed");
  expect(result.out).not.toContain("pnpm commons resume");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("resume keeps the flags the run was launched with, and refuses others", async () => {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  await run(
    [
      "launch",
      join(dir, "plan.yaml"),
      "--out",
      out,
      "--yes",
      "--service",
      "--minds",
      "model",
      ...REAL,
    ],
    GRANT,
  );
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  expect(state.flags).toMatchObject({ minds: "model", "platform-url": "http://127.0.0.1:9" });
  const other = await run(["resume", out, "--minds", "script"], GRANT);
  expect(other.code).toBe(1);
  expect(other.err).toContain("launched with --minds model");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("an answer can be recorded alone, for the service to carry on", async () => {
  const out = await stoppedWhileMaking();
  const result = await run(["resume", out, "--made-nothing", "--answer-only", ...REAL], GRANT);
  expect(result.code).toBe(0);
  expect(result.out).toContain("systemctl restart");
  expect(JSON.parse(await readFile(join(out, "state.json"), "utf8")).making).toBeNull();
  await rm(out, { recursive: true });
});

test("check, code and sync refuse a run that's still going", async () => {
  const out = await stoppedWhileMaking();
  const { uptime } = await import("node:os");
  await writeFile(
    join(out, "run.lock"),
    JSON.stringify({
      pid: process.pid,
      bootedAt: new Date(Date.now() - uptime() * 1000).toISOString(),
    }),
  );
  for (const argv of [
    ["check", out, "--model", "script", "--yes"],
    ["code", out, "--codebook", "x.yaml", "--model", "script", "--yes"],
    ["sync", out, ...REAL],
  ]) {
    const result = await run(argv, GRANT);
    expect(result.code, argv[0]).toBe(1);
    expect(result.err, argv[0]).toContain("is still running");
  }
  await rm(out, { recursive: true });
});

test("a run on the fake platform can't be resumed, and live doesn't say it can", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-resume-"));
  const dir = await humanExample();
  await edit(join(dir, "plan.yaml"), (text) => text.replace("platform: truman3", "platform: fake"));
  await run(["launch", join(dir, "plan.yaml"), "--out", out, "--yes", "--service"]);
  const result = await run(["resume", out]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("fake platform");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("pause, unpause and budget change the controls, and refuse what the run doesn't have", async () => {
  const out = await stoppedWhileMaking();
  const controls = async () => JSON.parse(await readFile(join(out, "controls.json"), "utf8"));
  const paused = await run([
    "pause",
    out,
    "--resident",
    "few-h1/helper-1",
    "--why",
    "Too chatty.",
    "--by",
    "Ana",
  ]);
  expect(paused.code).toBe(0);
  expect(paused.out).toContain("few-h1/helper-1 is paused");
  expect((await controls()).residents).toEqual(["few-h1/helper-1"]);
  expect((await run(["pause", out, "--world", "nope"])).err).toContain("no world nope");
  expect((await run(["pause", out, "--resident", "few-h1/helper-9"])).err).toContain(
    "few-h1 has no resident helper-9",
  );
  expect((await run(["pause", out])).err).toContain("--line, --world <key> or --resident");
  expect((await run(["pause", out, "--line", "--world", "few-h1"])).err).toContain("only one");
  expect((await run(["unpause", out, "--resident", "few-h1/helper-1"])).code).toBe(0);
  expect((await controls()).residents).toEqual([]);
  expect((await run(["budget", out, "--world", "few-h1", "30"])).code).toBe(0);
  expect((await controls()).budgets.world).toEqual({ "few-h1": 30 });
  expect((await run(["budget", out, "--line", "ten"])).err).toContain("a number of dollars");
  const log = await readFile(join(out, "controls.jsonl"), "utf8");
  expect(log.trim().split("\n")).toHaveLength(3);
  await rm(out, { recursive: true });
});

test("a run with budgets won't start with a model that has no price", async () => {
  const dir = await humanExample();
  await writeFile(join(dir, "content-policy.yaml"), "name: p\nversion: 1\nrules: [No insults.]\n");
  await edit(
    join(dir, "plan.yaml"),
    (text) =>
      text.replace(
        /residents: \{ from: (\S+), mandate: (\S+) \}/,
        "residents: { from: $1, mandate: $2, contentCheck: { policy: content-policy.yaml } }",
      ) + "budgets: { world: 10 }\nprices: { claude-opus-5-5: { input: 15, output: 75 } }\n",
  );
  const out = await mkdtemp(join(tmpdir(), "commons-launch-"));
  const result = await run(
    [
      "launch",
      join(dir, "plan.yaml"),
      "--out",
      out,
      "--yes",
      "--service",
      "--content-check",
      "openai-compatible:judge-1",
      "--base-url",
      "http://127.0.0.1:9",
      ...REAL,
    ],
    GRANT,
  );
  expect(result.code).toBe(1);
  expect(result.err).toContain("judge-1 has no price in the plan, and budgets are in dollars.");
  await rm(out, { recursive: true });
  await rm(dir, { recursive: true });
});

test("status prints notices, and posts only new ones", async () => {
  const out = await stoppedWhileMaking();
  await run(["pause", out, "--line", "--by", "Ana", "--why", "Checking a flag."]);
  const posts: string[] = [];
  const hook = async (_url: unknown, init?: RequestInit) => {
    posts.push(String(init?.body));
    return new Response("ok");
  };
  const first = await run(["status", out, "--alert", "https://hooks.example/x"], {}, hook);
  expect(first.out).toContain("Ana paused the line: Checking a flag.");
  expect(posts).toHaveLength(1);
  expect(posts[0]).toContain("Ana paused the line");
  await run(["status", out, "--alert", "https://hooks.example/x"], {}, hook);
  // Only the health line is new each time: the run is still waiting for a person.
  expect(posts[1] ?? "").not.toContain("Ana paused the line");
  await rm(out, { recursive: true });
});

test("budget is refused on a run whose models have no price", async () => {
  const out = await stoppedWhileMaking();
  // The example's plan names a resident model, and has no prices.
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  state.flags = { minds: "model" };
  await writeFile(join(out, "state.json"), JSON.stringify(state));
  const result = await run(["budget", out, "--world", "few-h1", "30"]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("claude-opus-5-5 has no price in the plan");
  await rm(out, { recursive: true });
});

const PILOT = join(NORMS, "pilot.yaml");

test("the pilot plan validates, and its table shows three human worlds with removal", async () => {
  const valid = await run(["validate", PILOT]);
  expect(valid.code).toBe(0);
  expect(valid.out).toMatch(/^ok: norms-tipping-pilot, version [0-9a-f]{12}, 3 worlds/);
  const shown = await run(["table", PILOT]);
  expect(shown.out).toMatch(/few-h1 .* 2027-06-02T15:00:00.000Z/);
  expect(shown.out).toMatch(/none-h1 .* -$/m);
});

test("launch refuses --minds model for objector residents", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-pilot-"));
  const result = await run(
    ["launch", PILOT, "--out", out, "--yes", "--service", "--minds", "model", ...REAL],
    GRANT,
  );
  expect(result.code).toBe(1);
  expect(result.err).toContain("objector residents are played by the objector script");
  await rm(out, { recursive: true });
});

test("code uses the plan's coder, and refuses another for its codebook", async () => {
  const out = await mkdtemp(join(tmpdir(), "commons-pilot-"));
  await run(["launch", PILOT, "--out", out, "--yes", "--service", ...REAL], GRANT);
  const codebook = join(NORMS, "codebooks", "norms.yaml");
  const plain = await run(["code", out, "--codebook", codebook], GRANT);
  expect(plain.code).toBe(0);
  expect(plain.out).toContain("with coder-placeholder");
  const other = await run(["code", out, "--codebook", codebook, "--model", "script"], GRANT);
  expect(other.code).toBe(1);
  expect(other.err).toContain("The plan codes people's words with coder-placeholder");
  await rm(out, { recursive: true });
});

test("measure counts a human norms run by the plan's codebook, and refuses another version of it", async () => {
  const { loadPlan } = await import("./plan/load.ts");
  const { table } = await import("./plan/table.ts");
  const { RunStore, writeRun } = await import("./store.ts");
  const frozen = await loadPlan(PILOT);
  const store = new RunStore(frozen);
  const [row] = table(frozen).filter((each) => each.key === "few-h1");
  if (!row) throw new Error("no row");
  store.worlds.push({ ...row, worldId: "w1", line: frozen.plan.line, planVersion: frozen.version });
  const at = (minutes: number) =>
    new Date(Date.parse(row.opensAt) + minutes * 60_000).toISOString();
  const base = { cursor: "1", worldId: "w1", wiped: false, payload: {} };
  store.addEvents(
    "w1",
    [
      {
        ...base,
        id: "j1",
        at: at(1),
        actor: { pseudonym: "p1", kind: "participant" as const },
        action: "member.joined",
        class: "join" as const,
      },
      {
        ...base,
        id: "e1",
        at: at(5),
        actor: { pseudonym: "p1", kind: "participant" as const },
        action: "post",
        class: "write" as const,
        target: { type: "post", id: "post_1" },
        payload: { text: "You are all awful." },
      },
    ],
    "2",
  );
  store.codes.push({
    worldId: "w1",
    eventId: "e1",
    codebook: "norms@1",
    model: "coder-placeholder",
    code: "offense",
    why: "",
    unclear: false,
    quotes: ["e1"],
  });
  const dir = await mkdtemp(join(tmpdir(), "commons-measure-"));
  await writeRun(store, dir);
  const result = await run(["measure", dir]);
  expect(result.code).toBe(0);
  const csv = await readFile(join(dir, "measures", "norms.csv"), "utf8");
  expect(csv).toContain("model:norms@1");
  const other = join(dir, "norms-v2.yaml");
  await writeFile(
    other,
    (await readFile(join(NORMS, "codebooks", "norms.yaml"), "utf8")).replace(
      "version: 1",
      "version: 2",
    ),
  );
  const refused = await run(["measure", dir, "--codebook", other]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("The objectors acted on norms@1");
  await rm(dir, { recursive: true });
});

test("worker needs the database", async () => {
  const { code, err } = await run(["worker"], {});
  expect(code).toBe(1);
  expect(err).toBe("commons worker needs DATABASE_URL: jobs are kept in the database.");
});

test("a run given io.models calls no model through the environment", async () => {
  const dir = await copyOfExample();
  const out = await mkdtemp(join(tmpdir(), "commons-models-"));
  const roles: string[] = [];
  const said: string[] = [];
  const code = await main(["simulate", join(dir, "plan.yaml"), "--out", out, "--minds", "model"], {
    out: (s) => said.push(s),
    err: (s) => said.push(s),
    env: {},
    models: (ref, role) => {
      roles.push(role);
      return {
        name: ref.name,
        async complete() {
          return { text: '{"done": true}', inputTokens: 0, outputTokens: 0 };
        },
      };
    },
  });
  expect(said.join("\n")).not.toMatch(/ANTHROPIC_API_KEY/);
  expect(code).toBe(0);
  expect(new Set(roles)).toEqual(new Set(["residents"]));
  await rm(dir, { recursive: true });
  await rm(out, { recursive: true });
});

/** A prepared human run whose state says it made two worlds, which exist on a fake platform. */
async function runWithWorlds() {
  const dir = await humanExample();
  const out = await mkdtemp(join(tmpdir(), "commons-end-"));
  await run(["launch", join(dir, "plan.yaml"), "--out", out, "--yes", "--service"]);
  const { platform, client } = fakeClient();
  const made = [];
  for (const arm of ["few", "none"]) {
    made.push(
      await client.makeWorld({
        studyVersion: commons.version,
        arm,
        size: 4,
        opensAt: "2027-01-04T00:00:00Z",
        arrivalsCloseAt: "2027-01-04T12:00:00Z",
        closesAt: "2027-01-07T00:00:00Z",
        simulated: true,
      }),
    );
  }
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  state.worlds = {
    "few-h1": { worldId: made[0]?.id },
    "none-h1": { worldId: made[1]?.id },
  };
  for (const batch of state.batches) batch.status = "made";
  await writeFile(join(out, "state.json"), JSON.stringify(state));
  await rm(dir, { recursive: true });
  const via = (async (url: unknown, init?: RequestInit) =>
    platform.app.fetch(new Request(url as Request, init))) as typeof globalThis.fetch;
  return { out, client, made, via, env: { COMMONS_GRANT: platform.grantFor(commons.study) } };
}

test("end without --yes lists the open worlds and closes none", async () => {
  const { out, client, made, via, env } = await runWithWorlds();
  const result = await run(["end", out, ...REAL], env, via);
  expect(result.code).toBe(0);
  expect(result.out).toContain("few-h1");
  expect(result.out).toContain("none-h1");
  expect(result.out).toContain("--yes");
  expect((await client.readWorld(made[0]?.id as string)).state).not.toBe("closed");
  expect((await readState(await openPlace(out, {}))).finished).toBe(false);
  await rm(out, { recursive: true });
});

test("end --yes closes every open world on the fake platform, and the run is finished and measured", async () => {
  const { out, client, made, via, env } = await runWithWorlds();
  // One is closed already, on the platform's own say.
  await client.closeWorld(made[1]?.id as string);
  const result = await run(["end", out, "--yes", ...REAL], env, via);
  expect(result.code).toBe(0);
  for (const world of made) expect((await client.readWorld(world.id)).state).toBe("closed");
  const state = await readState(await openPlace(out, {}));
  expect(state.finished).toBe(true);
  expect(Object.values(state.seen ?? {}).map((seen) => seen.state)).toEqual(["closed", "closed"]);
  expect(result.out).toMatch(/Run written|measure|arm/i);
  const again = await run(["end", out, "--yes", ...REAL], env, via);
  expect(again.code).toBe(0);
  await rm(out, { recursive: true });
});

test("end refuses a run that's still running", async () => {
  const { out, client, made, via, env } = await runWithWorlds();
  const release = await (await openPlace(out, {})).lock();
  const result = await run(["end", out, "--yes", ...REAL], env, via);
  expect(result.code).toBe(1);
  expect(result.err).toContain("still running");
  expect((await client.readWorld(made[0]?.id as string)).state).not.toBe("closed");
  await release();
  await rm(out, { recursive: true });
});

test("end uses the platform address the run was launched with, when none is given", async () => {
  const { out, client, made, via, env } = await runWithWorlds();
  const state = JSON.parse(await readFile(join(out, "state.json"), "utf8"));
  state.flags = { ...state.flags, "platform-url": "http://127.0.0.1:9" };
  await writeFile(join(out, "state.json"), JSON.stringify(state));
  const result = await run(["end", out, "--yes"], env, via);
  expect(result.err).toBe("");
  expect(result.code).toBe(0);
  for (const world of made) expect((await client.readWorld(world.id)).state).toBe("closed");
  await rm(out, { recursive: true });
});

test("a run stopped early gives its caller's way to carry on, when the caller gives one", async () => {
  const { out, via, env } = await runWithWorlds();
  const stop = new AbortController();
  stop.abort();
  const lines: string[] = [];
  const code = await main(["resume", out, ...REAL], {
    out: (line) => lines.push(line),
    err: (line) => lines.push(line),
    env: { ...env, ANTHROPIC_API_KEY: "k" },
    fetch: via,
    signal: stop.signal,
    carryOn: "To carry on, press Carry on on the run's page.",
  });
  expect(code).toBe(1);
  const said = lines.join("\n");
  expect(said).toContain("Stopped early.");
  expect(said).toContain("To carry on, press Carry on on the run's page.");
  expect(said).not.toContain("commons resume");
  await rm(out, { recursive: true });
});
