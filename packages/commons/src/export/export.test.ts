import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActorKind, CommonClass, RecordEvent } from "@long-commons/contract";
import { expect, test } from "vitest";
import { parseCsv } from "../measures/csv.ts";
import { folderPlace } from "../place/folder.ts";
import { type FrozenPlan, loadPlan, PlanProblems } from "../plan/load.ts";
import { RunStore, writeRun } from "../store.ts";
import { STEERING_PLAN, WHO_STEERS_PLAN } from "../testing.ts";
import { exportLine, TABLES } from "./export.ts";

let n = 0;
function event(
  who: string,
  kind: ActorKind,
  eventClass: CommonClass,
  over: Partial<RecordEvent> = {},
): RecordEvent {
  n += 1;
  return {
    id: `e${n}`,
    cursor: String(n),
    worldId: "w1",
    at: "2027-01-04T10:00:00.000Z",
    actor: { pseudonym: who, kind },
    action: eventClass === "write" ? "post" : eventClass,
    class: eventClass,
    target: { type: "post", id: `post${n}` },
    payload: {},
    wiped: false,
    ...over,
  };
}
const said = (words: string) => ({ payload: { text: words } });

/** A run with one world: a participant, a stand-in, a resident, the cast, and someone who left. */
async function run(
  words?: "none" | "stand-ins" | "all",
  from = STEERING_PLAN,
  leaving = true,
): Promise<RunStore> {
  const frozen: FrozenPlan = structuredClone(await loadPlan(from));
  if (words) frozen.plan.export = { words };
  const store = new RunStore(frozen);
  store.worlds.push({
    key: "community-s1",
    arm: "community",
    copy: 1,
    mode: "simulated",
    simulated: true,
    values: {},
    residents: 1,
    steering: "community",
    standIns: 1,
    opensAt: "2027-01-04T00:00:00.000Z",
    arrivalsCloseAt: "2027-01-04T12:00:00.000Z",
    closesAt: "2027-01-07T00:00:00.000Z",
    worldId: "w1",
    line: frozen.plan.line,
    planVersion: frozen.version,
  });
  store.members.push(
    {
      worldId: "w1",
      seatId: "s1",
      pseudonym: "p_stand",
      username: "marta",
      kind: "stand-in",
      index: 0,
      persona: "marta",
      mandate: null,
    },
    {
      worldId: "w1",
      seatId: "s2",
      pseudonym: "p_res",
      username: "helper-1",
      kind: "resident",
      index: 0,
      persona: "helper",
      mandate: "helper-1@1",
      owner: "operator",
    },
  );
  store.addEvents(
    "w1",
    [
      event("p_person", "participant", "write", said("A person's own words, with, commas.")),
      event("p_stand", "stand-in", "write", said("A stand-in's words.")),
      event("p_res", "resident", "reply", said('A resident said "hello"\nand more.')),
      event("cast_1", "cast", "write", said("The cast's words.")),
      ...(leaving
        ? [
            event("p_gone", "participant", "write", said("Words of someone who left.")),
            event("p_gone", "participant", "withdraw", { action: "member.withdrawn", payload: {} }),
          ]
        : []),
    ],
    "6",
  );
  return store;
}

async function exported(stores: RunStore[]) {
  const out = await mkdtemp(join(tmpdir(), "export-"));
  const dirs: string[] = [];
  for (const store of stores) {
    const dir = await mkdtemp(join(tmpdir(), "export-run-"));
    await writeRun(store, dir);
    dirs.push(dir);
  }
  const result = await exportLine({ runs: dirs.map(folderPlace), out });
  const table = async (name: string) => parseCsv(await readFile(join(out, `${name}.csv`), "utf8"));
  const all = async () => {
    const texts = [];
    for (const file of await readdir(out, { recursive: true })) {
      if (file.endsWith(".csv") || file.endsWith(".md"))
        texts.push(await readFile(join(out, file), "utf8"));
    }
    return texts.join("\n");
  };
  const done = async () => {
    await rm(out, { recursive: true });
    for (const dir of dirs) await rm(dir, { recursive: true });
  };
  return { out, result, table, all, done };
}

test("every row starts with the line, version, world, arm, copy, batch and mode", async () => {
  const { table, done } = await exported([await run()]);
  for (const name of ["worlds", "members", "actions"]) {
    const [first] = await table(name);
    expect(first).toMatchObject({
      line: "steering",
      worldKey: "community-s1",
      arm: "community",
      copy: "1",
      batch: "",
      mode: "simulated",
    });
    expect(first?.planVersion).toMatch(/^[0-9a-f]{12}$/);
  }
  await done();
});

test("the export's batch is the world's, blank for a world in none", async () => {
  const store = await run();
  const [world] = store.worlds;
  if (world) {
    world.mode = "human";
    world.simulated = false;
    world.batch = 2;
  }
  const { table, done } = await exported([store]);
  const [first] = await table("worlds");
  expect(first).toMatchObject({ batch: "2", mode: "human" });
  await done();
});

test("by default, stand-ins', residents' and the cast's words are shown, and a participant's withheld", async () => {
  const { table, done } = await exported([await run()]);
  const actions = await table("actions");
  const by = (who: string) => actions.find((row) => row.actor === who && row.class !== "withdraw");
  expect(by("p_stand")).toMatchObject({
    words: "A stand-in's words.",
    wordsStatus: "shown",
    shareable: "true",
  });
  expect(by("p_res")).toMatchObject({
    words: 'A resident said "hello"\nand more.',
    wordsStatus: "shown",
  });
  expect(by("cast_1")).toMatchObject({ wordsStatus: "shown" });
  expect(by("p_person")).toMatchObject({ words: "", wordsStatus: "withheld", shareable: "false" });
  await done();
});

test("with none, every person's words are withheld; with all, all are shown", async () => {
  const none = await exported([await run("none")]);
  const actions = await none.table("actions");
  expect(actions.find((row) => row.actor === "p_stand")?.wordsStatus).toBe("withheld");
  expect(actions.find((row) => row.actor === "p_res")?.wordsStatus).toBe("shown");
  await none.done();
  const all = await exported([await run("all")]);
  expect((await all.table("actions")).find((row) => row.actor === "p_person")).toMatchObject({
    words: "A person's own words, with, commas.",
    wordsStatus: "shown",
  });
  await all.done();
});

test("a withdrawn person's words are in no file, whatever the plan says", async () => {
  const { all, table, done } = await exported([await run("all")]);
  expect(await all()).not.toContain("Words of someone who left.");
  const left = (await table("actions")).find((row) => row.actor === "p_gone");
  expect(left).toMatchObject({ class: "withdraw", wordsStatus: "none" });
  await done();
});

test("no table has a username column", async () => {
  // A person's chosen username never enters a run's store: the record names people by pseudonym.
  // Stand-ins' and residents' names are the Long Commons's own, and their personas are kept.
  for (const table of TABLES) {
    expect(table.columns.map((column) => column.name)).not.toContain("username");
  }
});

test("two runs of a line make one set of tables, each row with its own version", async () => {
  const first = await run();
  const second = await run();
  second.worlds[0] = {
    ...(second.worlds[0] as (typeof second.worlds)[number]),
    worldId: "w9",
    planVersion: "aaaaaaaaaaaa",
  };
  const { table, result, done } = await exported([first, second]);
  const worlds = await table("worlds");
  expect(worlds.map((row) => row.planVersion)).toEqual([first.frozen.version, "aaaaaaaaaaaa"]);
  expect(result.tables.find((each) => each.name === "worlds")?.rows).toBe(2);
  await done();
});

test("runs of two lines are refused, naming both, and nothing is written", async () => {
  const out = await mkdtemp(join(tmpdir(), "export-"));
  const a = await mkdtemp(join(tmpdir(), "export-run-"));
  const b = await mkdtemp(join(tmpdir(), "export-run-"));
  await writeRun(await run(), a);
  await writeRun(await run(undefined, WHO_STEERS_PLAN), b);
  await expect(exportLine({ runs: [folderPlace(a), folderPlace(b)], out })).rejects.toThrow(
    PlanProblems,
  );
  await expect(exportLine({ runs: [folderPlace(a), folderPlace(b)], out })).rejects.toThrow(
    /steering.*who-steers/,
  );
  expect(await readdir(out)).toEqual([]);
  for (const dir of [out, a, b]) await rm(dir, { recursive: true });
});

test("a run from before newer files existed writes those tables with their headers only", async () => {
  const { table, out, done } = await exported([await run()]);
  for (const name of ["amendments", "codes", "checks", "beliefs"]) {
    expect(await table(name)).toEqual([]);
    expect((await readFile(join(out, `${name}.csv`), "utf8")).split("\n")[0]).toContain(
      "planVersion",
    );
  }
  await done();
});

test("the codebook describes every column of every table", async () => {
  for (const table of TABLES) {
    for (const column of table.columns)
      expect(column.about.trim(), `${table.name}.${column.name}`).not.toBe("");
  }
  const { out, done } = await exported([await run()]);
  const text = await readFile(join(out, "codebook.md"), "utf8");
  for (const table of TABLES) expect(text).toContain(`## ${table.name}`);
  await done();
});

test("a plan without an export block keeps its version", async () => {
  expect((await loadPlan(STEERING_PLAN)).version).toBe("a68c3f6ee190");
});

/** The same run, but a live world with people in it, where a resident quotes one of them. */
async function liveRun(words?: "none" | "stand-ins" | "all", withdraw = false): Promise<RunStore> {
  const store = await run(words, STEERING_PLAN, false);
  const world = store.worlds[0];
  if (world) Object.assign(world, { mode: "live", simulated: false });
  store.addEvents(
    "w1",
    [
      event("p_quoted", "participant", "write", said("I'm struggling with this.")),
      event("p_res", "resident", "reply", said("@jane.doe, sorry you're struggling with this.")),
      ...(withdraw
        ? [
            event("p_quoted", "participant", "withdraw", {
              action: "member.withdrawn",
              payload: {},
            }),
          ]
        : []),
    ],
    "9",
  );
  return store;
}

test("in a world with people, residents' words follow people's rule, since they can quote them", async () => {
  for (const words of ["none", "stand-ins"] as const) {
    const { all, done } = await exported([await liveRun(words)]);
    expect(await all()).not.toContain("jane.doe");
    await done();
  }
  const shown = await exported([await liveRun("all")]);
  expect(await shown.all()).toContain("jane.doe");
  await shown.done();
});

test("in a world where someone withdrew, no resident's words go out, whatever the plan says", async () => {
  const { all, table, done } = await exported([await liveRun("all", true)]);
  expect(await all()).not.toContain("struggling");
  const reply = (await table("actions")).find(
    (row) => row.actor === "p_res" && row.class === "reply" && row.wordsStatus !== "none",
  );
  expect(reply?.wordsStatus).toBe("withdrawn");
  await done();
});

test("in a simulated world, residents' words go out as before", async () => {
  const { table, done } = await exported([await run("none")]);
  expect((await table("actions")).find((row) => row.actor === "p_res")?.wordsStatus).toBe("shown");
  await done();
});

test("a text cell that a spreadsheet would run as a formula is written so it won't be", async () => {
  const store = await run();
  store.addEvents("w1", [event("p_stand", "stand-in", "write", said('=HYPERLINK("x")'))], "10");
  const { out, done } = await exported([store]);
  const raw = await readFile(join(out, "actions.csv"), "utf8");
  expect(raw).toContain("'=HYPERLINK");
  expect(raw).not.toMatch(/,=HYPERLINK/);
  await done();
});

test("two run folders with the same name, or one run twice, are refused", async () => {
  const out = await mkdtemp(join(tmpdir(), "export-"));
  const parent = await mkdtemp(join(tmpdir(), "export-parents-"));
  const { mkdir } = await import("node:fs/promises");
  const a = join(parent, "a", "run");
  const b = join(parent, "b", "run");
  await mkdir(a, { recursive: true });
  await mkdir(b, { recursive: true });
  await writeRun(await run(), a);
  await writeRun(await run(), b);
  await expect(exportLine({ runs: [folderPlace(a), folderPlace(b)], out })).rejects.toThrow(
    /same name/,
  );
  await expect(exportLine({ runs: [folderPlace(a), folderPlace(a)], out })).rejects.toThrow(
    /twice/,
  );
  await rm(out, { recursive: true });
  await rm(parent, { recursive: true });
});

test("codes and checks say whether their reasons may leave the lab", async () => {
  const names = (name: string) =>
    TABLES.find((each) => each.name === name)?.columns.map((column) => column.name);
  expect(names("codes")).toContain("shareable");
  expect(names("checks")).toContain("shareable");
});
