/** Reads CSV as the Long Commons writes it: quoted fields may hold commas, quotes and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        field += '"';
        at++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The most rows a table shows: the rest are in the download. */
const SHOWN = 1000;

/** A CSV file as a table: its first row is the header. */
export function CsvTable({ csv }: { csv: string }) {
  const [head = [], ...rows] = parseCsv(csv);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-600">
            {head.map((name, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a header may repeat a name.
              <th key={at} className="py-2 pr-3 font-medium">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, SHOWN).map((row, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own.
            <tr key={at} className="border-b border-slate-200">
              {row.map((cell, column) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: cells are in their column's place.
                <td key={column} className="py-1 pr-3 font-mono text-xs">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > SHOWN && (
        <p className="mt-2 text-xs text-slate-600">
          The first {SHOWN} of {rows.length} rows. The download has them all.
        </p>
      )}
    </div>
  );
}
