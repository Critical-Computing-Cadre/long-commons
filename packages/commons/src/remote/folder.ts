import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { UPLOAD_LIMITS, type UploadFile } from "../uploads/uploads.ts";

/** A folder that can't be sent as it is: the person's to fix. The command line prints it. */
export class SendProblem extends Error {}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function hidden(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

async function walk(folder: string, found: string[]): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries) {
    if (hidden(entry.name)) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await walk(path, found);
    else if (entry.isFile()) found.push(path);
  }
}

/**
 * Reads the folder a plan file is in, as the files to send: paths relative to the folder, with
 * `/`. Leaves out dot-files and `node_modules`, and doesn't follow symlinks.
 */
export async function readFolderToSend(
  file: string,
): Promise<{ name: string; files: UploadFile[]; path: string }> {
  const folder = dirname(file);
  const paths: string[] = [];
  await walk(folder, paths);
  paths.sort();
  const files: UploadFile[] = [];
  const sizes: { path: string; bytes: number }[] = [];
  for (const full of paths) {
    const text = await readFile(full, "utf8");
    const path = relative(folder, full).split(sep).join("/");
    files.push({ path, text });
    sizes.push({ path, bytes: Buffer.byteLength(text) });
  }
  const total = sizes.reduce((sum, s) => sum + s.bytes, 0);
  const biggest = Math.max(0, ...sizes.map((s) => s.bytes));
  if (
    files.length > UPLOAD_LIMITS.files ||
    biggest > UPLOAD_LIMITS.fileBytes ||
    total > UPLOAD_LIMITS.totalBytes
  ) {
    const top = [...sizes]
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 5)
      .map((s) => `${s.path} (${megabytes(s.bytes)})`)
      .join(", ");
    const limit =
      total > UPLOAD_LIMITS.totalBytes
        ? `at most ${megabytes(UPLOAD_LIMITS.totalBytes).replace(".0", "")} is sent`
        : files.length > UPLOAD_LIMITS.files
          ? `at most ${UPLOAD_LIMITS.files} files are sent, and this has ${files.length}`
          : `a file may be at most ${megabytes(UPLOAD_LIMITS.fileBytes).replace(".0", "")}`;
    throw new SendProblem(`This folder is ${megabytes(total)}; ${limit}. Biggest: ${top}`);
  }
  return { name: basename(folder), files, path: relative(folder, file).split(sep).join("/") };
}
