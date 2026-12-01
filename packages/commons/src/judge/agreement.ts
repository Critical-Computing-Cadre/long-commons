import { csv } from "../measures/csv.ts";
import { rng } from "../minds/mind.ts";
import type { RunStore } from "../store.ts";
import { itemsToCode } from "./code.ts";
import { type CodebookFile, codebookId } from "./codebook.ts";

/** One item for two people to code. The model's code isn't in it, so they aren't led. */
export interface SampleRow {
  eventId: string;
  arm: string;
  text: string;
  answers: string;
  coderA: string;
  coderB: string;
}

const COLUMNS = ["eventId", "arm", "text", "answers", "coderA", "coderB"] as const;
const FEW = 30;

/**
 * Items for two people to code, drawn by the seed and spread over arms as evenly as the run
 * allows. Asking for more than there is gives all there is, and a note.
 */
export function sample(opts: {
  store: RunStore;
  codebook: CodebookFile;
  n: number;
  seed: number;
}): { rows: SampleRow[]; note?: string } {
  const { store, codebook, n } = opts;
  const arms = new Map(store.worlds.map((world) => [world.worldId, world.arm]));
  const next = rng(`${opts.seed}/sample/${codebook.name}`);
  const byArm = new Map<string, SampleRow[]>();
  for (const item of itemsToCode(store, codebook)) {
    const arm = arms.get(item.worldId) ?? "";
    const rows = byArm.get(arm) ?? [];
    rows.push({
      eventId: item.eventId,
      arm,
      text: item.text,
      answers: item.answers ?? "",
      coderA: "",
      coderB: "",
    });
    byArm.set(arm, rows);
  }
  // Shuffle each arm's items, then take one from each arm in turn.
  const queues = [...byArm.keys()].sort().map((arm) => {
    const rows = byArm.get(arm) ?? [];
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [rows[i], rows[j]] = [rows[j] as SampleRow, rows[i] as SampleRow];
    }
    return rows;
  });
  const total = queues.reduce((sum, queue) => sum + queue.length, 0);
  const rows: SampleRow[] = [];
  while (rows.length < Math.min(n, total)) {
    for (const queue of queues) {
      const row = queue.shift();
      if (row && rows.length < n) rows.push(row);
    }
  }
  return total < n ? { rows, note: `Asked for ${n} items, and the run has ${total}.` } : { rows };
}

export const sampleCsv = (rows: SampleRow[]): string => csv(COLUMNS, rows);

/** Reads a filled sample back. Cells may be quoted, with commas, quotes and line breaks inside. */
export function parseSample(text: string): SampleRow[] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      record.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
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
  const at = (name: string) => head?.indexOf(name) ?? -1;
  return body.map((values) => {
    const get = (name: (typeof COLUMNS)[number]) => (values[at(name)] ?? "").trim();
    return {
      eventId: get("eventId"),
      arm: get("arm"),
      text: values[at("text")] ?? "",
      answers: values[at("answers")] ?? "",
      coderA: get("coderA"),
      coderB: get("coderB"),
    };
  });
}

/** Cohen's kappa between two coders' codes. Null with fewer than two items, or one category. */
export function kappa(pairs: [string, string][]): number | null {
  const n = pairs.length;
  if (n < 2) return null;
  const codes = new Set(pairs.flat());
  if (codes.size < 2) return null;
  const observed = pairs.filter(([a, b]) => a === b).length / n;
  let expected = 0;
  for (const code of codes) {
    const a = pairs.filter(([first]) => first === code).length / n;
    const b = pairs.filter(([, second]) => second === code).length / n;
    expected += a * b;
  }
  return expected === 1 ? null : (observed - expected) / (1 - expected);
}

export interface Agreement {
  /** Items both people coded with one of the codebook's categories. */
  items: number;
  /** Rows left out, and why. */
  left: { blank: number; unknown: number; notInRun: number };
  aB: number | null;
  modelA: number | null;
  modelB: number | null;
  /** The model against the items where both people agreed. */
  modelConsensus: number | null;
  /** The share of items each pair gave the same code. */
  raw: { aB: number | null; modelA: number | null; modelB: number | null };
  /** Coder A's code, then coder B's, and how many items had that pair. */
  confusion: Record<string, Record<string, number>>;
  warning?: string;
}

/** How well the model's codes agree with two people's, on a filled sample. */
export function agreement(opts: {
  store: RunStore;
  codebook: CodebookFile;
  filled: SampleRow[];
}): Agreement {
  const { store, codebook, filled } = opts;
  const ids = new Set(codebook.categories.map((category) => category.id));
  const inRun = new Set(itemsToCode(store, codebook).map((item) => item.eventId));
  const id = codebookId(codebook);
  const model = new Map(
    store.codes.filter((code) => code.codebook === id).map((code) => [code.eventId, code.code]),
  );
  const left = { blank: 0, unknown: 0, notInRun: 0 };
  const coded: { a: string; b: string; m: string | undefined }[] = [];
  for (const row of filled) {
    if (!inRun.has(row.eventId)) left.notInRun += 1;
    else if (row.coderA === "" || row.coderB === "") left.blank += 1;
    else if (!ids.has(row.coderA) || !ids.has(row.coderB)) left.unknown += 1;
    else coded.push({ a: row.coderA, b: row.coderB, m: model.get(row.eventId) });
  }
  const withModel = coded.filter(
    (each): each is { a: string; b: string; m: string } => each.m !== undefined,
  );
  const share = (pairs: [string, string][]) =>
    pairs.length === 0 ? null : pairs.filter(([x, y]) => x === y).length / pairs.length;
  const aB = coded.map((each) => [each.a, each.b] as [string, string]);
  const mA = withModel.map((each) => [each.m, each.a] as [string, string]);
  const mB = withModel.map((each) => [each.m, each.b] as [string, string]);
  const agreed = withModel
    .filter((each) => each.a === each.b)
    .map((each) => [each.m, each.a] as [string, string]);
  const confusion: Record<string, Record<string, number>> = {};
  for (const { a, b } of coded) {
    const row = confusion[a] ?? {};
    row[b] = (row[b] ?? 0) + 1;
    confusion[a] = row;
  }
  return {
    items: coded.length,
    left,
    aB: kappa(aB),
    modelA: kappa(mA),
    modelB: kappa(mB),
    modelConsensus: kappa(agreed),
    raw: { aB: share(aB), modelA: share(mA), modelB: share(mB) },
    confusion,
    ...(coded.length < FEW
      ? {
          warning: `Only ${coded.length} items were coded by both people. Kappa means little below ${FEW}.`,
        }
      : {}),
  };
}
