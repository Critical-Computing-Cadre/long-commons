import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import type { Connection } from "@long-commons/db";
import { parse } from "yaml";
import { inLab } from "../place/database.ts";
import { type FrozenPlan, loadPlan, PlanProblems } from "../plan/load.ts";
import { table, type WorldRow } from "../plan/table.ts";
import { warnings } from "../plan/warnings.ts";
import { loadSweep, points } from "../sweep/sweep.ts";

/** One file of a plan folder, as the app sends it: a path relative to the folder, and its text. */
export interface UploadFile {
  path: string;
  text: string;
}

/** An upload that can't be taken: the person's to fix, shown as a 400. */
export class UploadProblem extends Error {}

export const UPLOAD_LIMITS = { files: 200, fileBytes: 1_000_000, totalBytes: 5_000_000 } as const;

/** What loading one plan or sweep in an upload found. */
export interface Checked {
  path: string;
  kind: "plan" | "sweep";
  /** The plan's line: a sweep's plan's. */
  line: string | null;
  version: string | null;
  problems: string[];
  warnings: string[];
  /** The simulated worlds a job would run: every point's, for a sweep. */
  worlds: number;
  platform: string | null;
  /** The plan's table: for a sweep, its plan's. */
  rows: WorldRow[];
}

export interface Upload {
  id: string;
  name: string;
  by: string;
  createdAt: string;
  checked: Checked[];
}

const bytes = (text: string) => Buffer.byteLength(text, "utf8");

/**
 * Checks an upload's files against the limits, and that every path stays in the folder. Takes off
 * a top folder every path shares, as a browser gives a picked folder. Throws `UploadProblem`.
 */
export function cleanFiles(files: UploadFile[]): UploadFile[] {
  if (files.length === 0) throw new UploadProblem("An upload needs at least one file.");
  if (files.length > UPLOAD_LIMITS.files) {
    throw new UploadProblem(
      `An upload may have at most 200 files, and this one has ${files.length}.`,
    );
  }
  let total = 0;
  for (const file of files) {
    if (typeof file.path !== "string" || typeof file.text !== "string") {
      throw new UploadProblem("Each file needs a path and its text.");
    }
    const segments = file.path.split("/");
    if (
      file.path === "" ||
      file.path.includes("\\") ||
      [...file.path].some((char) => char.charCodeAt(0) < 32) ||
      segments.some((segment) => segment === "" || segment === "." || segment === "..")
    ) {
      throw new UploadProblem(
        `${JSON.stringify(file.path)} isn't a path inside the plan's folder.`,
      );
    }
    const size = bytes(file.text);
    if (size > UPLOAD_LIMITS.fileBytes) {
      throw new UploadProblem(`A file may be at most 1 MB, and ${file.path} is ${size} bytes.`);
    }
    total += size;
  }
  if (total > UPLOAD_LIMITS.totalBytes) {
    throw new UploadProblem(
      `An upload may be at most 5 MB in all, and this one is ${total} bytes.`,
    );
  }
  const tops = new Set(files.map((file) => file.path.split("/")[0]));
  const shared = tops.size === 1 && files.every((file) => file.path.includes("/"));
  const cleaned = files.map((file) => ({
    path: shared ? file.path.slice(file.path.indexOf("/") + 1) : file.path,
    text: file.text,
  }));
  const seen = new Set<string>();
  for (const file of cleaned) {
    if (seen.has(file.path)) throw new UploadProblem(`${file.path} is in the upload twice.`);
    seen.add(file.path);
  }
  return cleaned.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** What a YAML file is: a plan (`line` and `community`), a sweep (`plan` and `grid`), or neither. */
function kindOf(data: unknown): "plan" | "sweep" | null {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  if ("line" in data && "community" in data) return "plan";
  if ("plan" in data && "grid" in data) return "sweep";
  return null;
}

/**
 * The most an upload's check builds in the app's own process: a plan's worlds, and a sweep's
 * points. Each is counted before anything is made (ADR 30).
 */
export const CHECK_LIMITS = { worlds: 10_000, points: 1_000 } as const;

/** A plan's worlds, counted without making them: each arm has every copy. */
function worldsOf(frozen: FrozenPlan, only?: "simulated"): number {
  const arms = Object.keys(frozen.plan.arms).length;
  const { simulated, live, human } = frozen.plan.copies;
  return arms * (only ? simulated : simulated + live + human);
}

/** Refuses a plan too big to check here, before its table is made. */
function mustFit(frozen: FrozenPlan): void {
  const worlds = worldsOf(frozen);
  if (worlds > CHECK_LIMITS.worlds) {
    throw new PlanProblems([
      `This plan has ${worlds} worlds. An upload's plan may have at most 10,000.`,
    ]);
  }
}

/** Loads one plan or sweep, as `validate` does, inside `dir`. */
async function checkOne(dir: string, path: string, kind: "plan" | "sweep", data: unknown) {
  const at = join(dir, path);
  const community = (data as { community?: { platform?: unknown } }).community;
  const platform = typeof community?.platform === "string" ? community.platform : null;
  const named = (data as { line?: unknown }).line;
  const line = typeof named === "string" ? named : null;
  const empty = { path, kind, line, version: null, warnings: [], worlds: 0, platform, rows: [] };
  try {
    if (kind === "plan") {
      const frozen = await loadPlan(at, { within: dir });
      mustFit(frozen);
      return {
        ...empty,
        line: frozen.plan.line,
        version: frozen.version,
        problems: [],
        warnings: warnings(frozen),
        worlds: worldsOf(frozen, "simulated"),
        platform: frozen.plan.community.platform,
        rows: table(frozen),
      };
    }
    const { sweep, frozen } = await loadSweep(at, { within: dir });
    if (!frozen.lines) {
      throw new PlanProblems([
        "sweep: a sweep needs a norms line: its tables are the norm measures.",
      ]);
    }
    mustFit(frozen);
    // Counted before any is made: a few lines of grid can name millions of points.
    const count = Object.values(sweep.grid).reduce((product, values) => product * values.length, 1);
    if (count > CHECK_LIMITS.points) {
      throw new PlanProblems([
        `This sweep has ${count} points. An upload's sweep may have at most 1,000.`,
      ]);
    }
    const all = points(sweep, frozen);
    return {
      ...empty,
      line: frozen.plan.line,
      version: frozen.version,
      problems: [],
      warnings: warnings(frozen),
      worlds: all.reduce((sum, point) => sum + worldsOf(point.frozen, "simulated"), 0),
      platform: frozen.plan.community.platform,
      rows: table(frozen),
    };
  } catch (error) {
    const problems =
      error instanceof PlanProblems
        ? error.problems
        : [error instanceof Error ? error.message : String(error)];
    return { ...empty, problems };
  }
}

/**
 * Loads every plan and sweep in a folder, sorted by path. A problem names files as the plan does,
 * never by where the folder is on the server.
 */
export async function checkFolder(dir: string): Promise<Checked[]> {
  const names = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
  const checked: Checked[] = [];
  for (const path of names) {
    let data: unknown;
    try {
      data = parse(await readFile(join(dir, path), "utf8"));
    } catch (error) {
      // A file at the top that isn't YAML may be a plan; one further down is something it points to.
      if (!path.includes("/")) {
        checked.push({
          path,
          kind: "plan",
          line: null,
          version: null,
          problems: [`${path}: not YAML (${error instanceof Error ? error.message : error}).`],
          warnings: [],
          worlds: 0,
          platform: null,
          rows: [],
        });
      }
      continue;
    }
    const kind = kindOf(data);
    if (kind) checked.push(await checkOne(dir, path, kind, data));
  }
  const hide = (text: string) => text.split(`${dir}/`).join("").split(dir).join(".");
  return checked.map((each) => ({
    ...each,
    problems: each.problems.map(hide),
    warnings: each.warnings.map(hide),
  }));
}

/** Writes files into a new temporary folder and returns it. */
async function writeFolder(files: UploadFile[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "commons-upload-"));
  for (const file of files) {
    const at = join(dir, file.path);
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, file.text);
  }
  return dir;
}

/** Checks, stores and returns an upload, in one transaction for its lab. Throws `UploadProblem`. */
export async function saveUpload(
  conn: Connection,
  lab: string,
  { name, by, files }: { name: string; by: string; files: UploadFile[] },
): Promise<{ id: string; checked: Checked[] }> {
  const cleaned = cleanFiles(files);
  const dir = await writeFolder(cleaned);
  let checked: Checked[];
  try {
    checked = await checkFolder(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const id = await inLab(conn, lab, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into uploads (lab, name, by, checked)
      values (${lab}, ${name.trim() || "upload"}, ${by}, ${JSON.stringify(checked)}::json)
      returning id`;
    const uploadId = row?.id ?? "";
    for (const file of cleaned) {
      await tx`insert into upload_files (upload, lab, path, text)
        values (${uploadId}, ${lab}, ${file.path}, ${file.text})`;
    }
    return uploadId;
  });
  return { id, checked };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Whether `id` could be a row's id: anything else is answered as not there. */
export const isId = (id: string) => UUID.test(id);

/** As the pool gives them: Drizzle leaves times and JSON as Postgres's text. */
interface UploadRow {
  id: string;
  name: string;
  by: string;
  created_at: string;
  checked: string;
}

/** Reads a time as JSON gives it, as an ISO string. */
export const isoTime = (text: string | null): string | null =>
  text === null ? null : new Date(text).toISOString();

const toUpload = (row: UploadRow): Upload => ({
  id: row.id,
  name: row.name,
  by: row.by,
  createdAt: isoTime(row.created_at) ?? "",
  checked: JSON.parse(row.checked) as Checked[],
});

const UPLOAD_COLUMNS = "id, name, by, to_json(created_at) #>> '{}' as created_at, checked::text";

/** A lab's uploads, newest first. */
export async function uploadsOf(conn: Connection, lab: string): Promise<Upload[]> {
  const rows = await inLab(
    conn,
    lab,
    (tx) => tx<UploadRow[]>`
      select ${tx.unsafe(UPLOAD_COLUMNS)} from uploads
      where lab = ${lab} order by uploads.created_at desc, id`,
  );
  return rows.map(toUpload);
}

/** One of a lab's uploads, or null: another lab's is answered as not there. */
export async function uploadOf(conn: Connection, lab: string, id: string): Promise<Upload | null> {
  if (!isId(id)) return null;
  const [row] = await inLab(
    conn,
    lab,
    (tx) => tx<UploadRow[]>`
      select ${tx.unsafe(UPLOAD_COLUMNS)} from uploads where lab = ${lab} and id = ${id}`,
  );
  return row ? toUpload(row) : null;
}

/** An upload's files, or null if the lab has no such upload. */
export async function uploadFilesOf(
  conn: Connection,
  lab: string,
  id: string,
): Promise<UploadFile[] | null> {
  if (!(await uploadOf(conn, lab, id))) return null;
  return inLab(
    conn,
    lab,
    (tx) => tx<UploadFile[]>`
      select path, text from upload_files where lab = ${lab} and upload = ${id} order by path`,
  );
}

/**
 * Writes an upload's files to a new temporary folder, runs `work` on it, and removes the folder
 * after, whatever happened.
 */
export async function withUpload<T>(
  conn: Connection,
  lab: string,
  id: string,
  work: (dir: string) => Promise<T>,
): Promise<T> {
  const files = await uploadFilesOf(conn, lab, id);
  if (!files) throw new Error(`${lab} has no upload ${id}.`);
  const dir = await writeFolder(files);
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
