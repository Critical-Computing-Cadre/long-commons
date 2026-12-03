import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { folderPlace } from "../place/folder.ts";
import {
  type ControlChange,
  changeControls,
  quietBecause,
  readChanges,
  readControls,
} from "./controls.ts";

const change = (over: Partial<ControlChange>): ControlChange => ({
  at: "2027-03-01T12:00:00.000Z",
  by: "Ana",
  why: "",
  what: "pause",
  level: "resident",
  target: "few-h1/helper-1",
  ...over,
});

const none = { line: 0, worlds: {}, unpriced: [] };

test("nothing is paused until something is", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  expect(await readControls(folderPlace(dir))).toEqual({
    line: false,
    worlds: [],
    residents: [],
    budgets: { world: {} },
  });
  expect(await readChanges(folderPlace(dir))).toEqual([]);
});

test("a change is kept and logged, and the newest state is read back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  await changeControls(folderPlace(dir), change({ why: "Too chatty." }));
  await changeControls(folderPlace(dir), change({ level: "world", target: "many-h1" }));
  await changeControls(folderPlace(dir), change({ what: "unpause" }));
  await changeControls(folderPlace(dir), change({ level: "line", target: "" }));
  const controls = await readControls(folderPlace(dir));
  expect(controls).toMatchObject({ line: true, worlds: ["many-h1"], residents: [] });
  const log = await readChanges(folderPlace(dir));
  expect(log).toHaveLength(4);
  expect(log[0]).toMatchObject({ why: "Too chatty.", by: "Ana" });
  expect(JSON.parse(await readFile(join(dir, "controls.json"), "utf8")).line).toBe(true);
});

test("a hand budget replaces the plan's", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  const controls = await changeControls(
    folderPlace(dir),
    change({ what: "budget", level: "world", target: "few-h1", dollars: 30 }),
  );
  const spent = { line: 25, worlds: { "few-h1": 25 }, unpriced: [] };
  expect(
    quietBecause({
      controls,
      world: "few-h1",
      username: "helper-1",
      spent,
      budgets: { world: 20 },
    }),
  ).toBeNull();
  const lower = await changeControls(
    folderPlace(dir),
    change({ what: "budget", level: "world", target: "few-h1", dollars: 10 }),
  );
  expect(
    quietBecause({
      controls: lower,
      world: "few-h1",
      username: "helper-1",
      spent,
      budgets: { world: 20 },
    }),
  ).toBe("few-h1's budget of $10.00 is spent");
});

test("a resident is quiet while any switch over it is on, and unpausing one level doesn't undo another", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  const at = (controls: Awaited<ReturnType<typeof readControls>>, username = "helper-1") =>
    quietBecause({ controls, world: "few-h1", username, spent: none, budgets: {} });
  let controls = await changeControls(
    folderPlace(dir),
    change({ level: "world", target: "few-h1" }),
  );
  expect(at(controls)).toBe("few-h1 is paused");
  controls = await changeControls(folderPlace(dir), change({}));
  controls = await changeControls(
    folderPlace(dir),
    change({ what: "unpause", level: "world", target: "few-h1" }),
  );
  expect(at(controls)).toBe("few-h1/helper-1 is paused");
  expect(at(controls, "helper-2")).toBeNull();
  controls = await changeControls(folderPlace(dir), change({ level: "line", target: "" }));
  expect(at(controls, "helper-2")).toBe("the line is paused");
  expect(
    quietBecause({
      controls: await readControls(folderPlace(await mkdtemp(join(tmpdir(), "controls-")))),
      world: "few-h1",
      username: "helper-1",
      spent: { line: 100, worlds: { "few-h1": 1 }, unpriced: [] },
      budgets: { line: 100 },
    }),
  ).toBe("the line's budget of $100.00 is spent");
});

test("two changes at the same moment are both kept", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  await Promise.all([
    changeControls(folderPlace(dir), change({ level: "world", target: "few-h1" })),
    changeControls(folderPlace(dir), change({ level: "world", target: "many-h1" })),
  ]);
  expect((await readControls(folderPlace(dir))).worlds.sort()).toEqual(["few-h1", "many-h1"]);
});

test("a line of the log that can't be read is skipped", async () => {
  const dir = await mkdtemp(join(tmpdir(), "controls-"));
  const { appendFile } = await import("node:fs/promises");
  await changeControls(folderPlace(dir), change({ level: "world", target: "few-h1" }));
  await appendFile(join(dir, "controls.jsonl"), "{ not json\n");
  await changeControls(
    folderPlace(dir),
    change({ what: "budget", level: "line", target: "", dollars: 5 }),
  );
  expect(await readControls(folderPlace(dir))).toMatchObject({
    worlds: ["few-h1"],
    budgets: { line: 5 },
  });
});
