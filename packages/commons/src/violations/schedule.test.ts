import { expect, test } from "vitest";
import { type ViolationsFile, violationsFor, worldsToBalance } from "./schedule.ts";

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
  // A script moves between a resident's name and a scripted account's, more slowly than the
  // slots turn: with six residents and twelve scripts, every second world.
  const source = (world: number, id: string) =>
    violationsFor(file, { residents: 6, opensAt }, world).find((each) => each.id === id)?.source;
  expect([0, 1, 2, 3].map((world) => source(world, "v01"))).toEqual([
    "resident",
    "resident",
    "cast",
    "cast",
  ]);
});

test("a world with no residents has all of them under the scripted accounts", () => {
  const made = violationsFor(file, { residents: 0, opensAt }, 3);
  expect(made.every((each) => each.source === "cast" && each.residentIndex === undefined)).toBe(
    true,
  );
  expect(made).toHaveLength(12);
});

/** Twelve-ish scripts and slots, for any count. */
const sized = (count: number): ViolationsFile => ({
  slots: Array.from({ length: count }, (_, at) => 10 + at),
  scripts: Array.from({ length: count }, (_, at) => ({
    id: `v${at}`,
    text: "x",
    breaks: "no-insults",
  })),
});

test("whose name a violation is under is balanced against its slot and against its script", () => {
  // [scripts, residents, worlds it takes]. The study's own design is 6 of 12.
  const designs: [number, number, number][] = [
    [12, 6, 12],
    [8, 4, 8],
    [12, 4, 36],
    [12, 3, 48],
    [6, 3, 12],
    [12, 5, 144],
    [5, 2, 25],
  ];
  for (const [count, residents, worlds] of designs) {
    const bySlot = new Map<number, number>();
    const byScript = new Map<string, number>();
    for (let world = 0; world < worlds; world++) {
      const made = violationsFor(sized(count), { residents, opensAt }, world);
      const under = made.filter((each) => each.source === "resident");
      expect(new Set(under.map((each) => each.residentIndex)).size).toBe(residents);
      for (const each of under) {
        bySlot.set(each.slot, (bySlot.get(each.slot) ?? 0) + 1);
        byScript.set(each.id, (byScript.get(each.id) ?? 0) + 1);
      }
    }
    const even = (worlds * residents) / count;
    const label = `${residents} of ${count}`;
    expect([label, [...bySlot.values()]]).toEqual([label, Array(count).fill(even)]);
    expect([label, [...byScript.values()]]).toEqual([label, Array(count).fill(even)]);
  }
});

test("how many worlds a balanced rotation takes", () => {
  expect(worldsToBalance(sized(12), 6)).toBe(12);
  expect(worldsToBalance(sized(12), 4)).toBe(36);
  expect(worldsToBalance(sized(12), 5)).toBe(144);
  expect(worldsToBalance(sized(12), 0)).toBe(12);
});
