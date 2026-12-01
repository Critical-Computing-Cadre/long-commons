import { csv } from "../measures/csv.ts";

/** One column of an exported table: how to read it from a row, and what it means. */
export interface Column<Row> {
  name: string;
  type: "text" | "integer" | "number" | "boolean" | "time";
  /** What it means, for the codebook. */
  about: string;
  get: (row: Row) => unknown;
}

/** An exported table. The CSV and the codebook are both written from it, so they can't drift. */
export interface Table<Row> {
  name: string;
  /** What one row is. */
  one: string;
  columns: Column<Row>[];
}

/** A table's rows as CSV, with a header from its columns. */
export function tableCsv<Row>(table: Table<Row>, rows: Row[]): string {
  const names = table.columns.map((column) => column.name);
  const cells = rows.map((row) =>
    Object.fromEntries(table.columns.map((column) => [column.name, column.get(row)])),
  );
  return csv(names, cells);
}

/** What every table and column means, in Markdown. */
export function codebook(tables: Table<unknown>[]): string {
  const parts = tables.map((table) =>
    [
      `## ${table.name}`,
      "",
      table.one,
      "",
      "| Column | Type | What it means |",
      "| --- | --- | --- |",
      ...table.columns.map(
        (column) =>
          `| \`${column.name}\` | ${column.type} | ${column.about.replaceAll("|", "\\|")} |`,
      ),
    ].join("\n"),
  );
  return [
    "# Codebook",
    "",
    "What each file of this export holds, one section a file. Every file is CSV with a header row.",
    "An empty cell is a value that doesn't apply, or that was withheld.",
    "",
    ...parts.flatMap((part) => [part, ""]),
  ].join("\n");
}
