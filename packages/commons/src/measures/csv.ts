/** Rows as CSV, with the columns in the order given. */
export function csv<Row extends object>(
  columns: readonly (keyof Row & string)[],
  rows: Row[],
): string {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => cell(row[column])).join(",")),
  ]
    .map((line) => `${line}\n`)
    .join("");
}

/**
 * Rows from CSV text, keyed by the header's names. Cells may be quoted, with commas, quotes and
 * line breaks inside. A byte-order mark (as Excel saves) and spaces around header names are
 * dropped.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const source = text.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      record.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  const [head, ...body] = records.filter((each) => each.some((value) => value !== ""));
  const names = (head ?? []).map((name) => name.trim());
  return body.map((values) =>
    Object.fromEntries(names.map((name, at) => [name, values[at] ?? ""])),
  );
}
