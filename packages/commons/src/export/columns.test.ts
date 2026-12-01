import { expect, test } from "vitest";
import { codebook, type Table, tableCsv } from "./columns.ts";

interface Fruit {
  name: string;
  count: number;
  ripe: boolean;
  note: string | null;
}

const FRUIT: Table<Fruit> = {
  name: "fruit",
  one: "One fruit in the bowl.",
  columns: [
    { name: "name", type: "text", about: "What it is.", get: (row) => row.name },
    { name: "count", type: "integer", about: "How many.", get: (row) => row.count },
    { name: "ripe", type: "boolean", about: "Whether it's ripe.", get: (row) => row.ripe },
    { name: "note", type: "text", about: "Anything said about it.", get: (row) => row.note },
  ],
};

test("a table's CSV has the columns' header, and its cells in order", () => {
  const text = tableCsv(FRUIT, [
    { name: "pear", count: 2, ripe: true, note: 'Said "soft, sweet"\nand ripe.' },
    { name: "fig", count: 1, ripe: false, note: null },
  ]);
  expect(text.split("\n")[0]).toBe("name,count,ripe,note");
  expect(text).toContain('pear,2,true,"Said ""soft, sweet""\nand ripe."');
  expect(text).toContain("fig,1,false,\n");
});

test("the codebook lists each table, what one row is, and each column with its type and meaning", () => {
  const text = codebook([FRUIT as Table<unknown>]);
  expect(text).toContain("## fruit");
  expect(text).toContain("One fruit in the bowl.");
  expect(text).toContain("| `name` | text | What it is. |");
  expect(text).toContain("| `ripe` | boolean | Whether it's ripe. |");
  expect(text.indexOf("`count`")).toBeLessThan(text.indexOf("`ripe`"));
});
