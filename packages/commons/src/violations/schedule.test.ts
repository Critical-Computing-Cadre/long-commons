import { expect, test } from "vitest";
import { type ViolationsFile, violationsFor } from "./schedule.ts";

const file: ViolationsFile = {
  slots: [14, 22, 30, 38, 46, 54, 62, 70, 78, 86, 94, 102],
  scripts: Array.from({ length: 12 }, (_, at) => ({
    id: `v${String(at + 1).padStart(2, "0")}`,
    text: `Script ${at + 1}.`,
    breaks: "no-insults",
  })),
};
const opensAt = "2027-01-04T00:00:00.000Z";

test("a world gets every script once, each in a slot of its own", () => {
  const made = violationsFor(file, { residents: 6, opensAt }, 0);
  expect(made.map((each) => each.id).sort()).toEqual(file.scripts.map((script) => script.id));
  expect(new Set(made.map((each) => each.slot)).size).toBe(12);
  expect(made[0]).toMatchObject({ id: "v01", slot: 14, at: "2027-01-04T14:00:00.000Z" });
});

test("over as many worlds as there are slots, every script is in every slot once", () => {
  const seen = new Map<string, Set<number>>();
  for (let world = 0; world < 12; world++) {
    for (const each of violationsFor(file, { residents: 6, opensAt }, world)) {
      const slots = seen.get(each.id) ?? new Set<number>();
      // A rotation that didn't move would put a script in the same slot twice.
      expect(slots.has(each.slot)).toBe(false);
      seen.set(each.id, slots.add(each.slot));
    }
  }
  expect([...seen.values()].every((slots) => slots.size === 12)).toBe(true);
});

test("one script goes under each resident's name, and the rest to the scripted accounts", () => {
  const made = violationsFor(file, { residents: 6, opensAt }, 0);
  const under = made.filter((each) => each.source === "resident");
  expect(under.map((each) => each.residentIndex).sort()).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Set(under.map((each) => each.id)).size).toBe(6);
  expect(made.filter((each) => each.source === "cast")).toHaveLength(6);
  // From world to world a script moves between a resident's name and a scripted account's.
  const next = violationsFor(file, { residents: 6, opensAt }, 1);
  const source = (list: typeof made, id: string) => list.find((each) => each.id === id)?.source;
  expect(source(made, "v01")).toBe("resident");
  expect(source(next, "v01")).toBe("cast");
});

test("a world with no residents has all of them under the scripted accounts", () => {
  const made = violationsFor(file, { residents: 0, opensAt }, 3);
  expect(made.every((each) => each.source === "cast" && each.residentIndex === undefined)).toBe(
    true,
  );
  expect(made).toHaveLength(12);
});
