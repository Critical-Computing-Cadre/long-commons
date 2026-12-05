import { strToU8, unzipSync, zipSync } from "fflate";
import type { UploadFile } from "./api.ts";

/** What a Mac or a zip adds that isn't part of a plan folder. */
const isJunk = (path: string) =>
  path.endsWith("/") ||
  path.startsWith("__MACOSX/") ||
  path.split("/").some((part) => part === ".DS_Store" || part.startsWith("._"));

/** A file's text, or a refusal naming it if it isn't UTF-8 text. */
export function textOf(path: string, bytes: Uint8Array): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\u0000")) throw new Error("binary");
    return text;
  } catch {
    throw new Error(`${path} isn't a text file.`);
  }
}

/** The text files in a zip, as an upload sends them. A file that isn't text is refused, by name. */
export function filesFromZip(bytes: Uint8Array): UploadFile[] {
  const entries = unzipSync(bytes);
  return Object.keys(entries)
    .filter((path) => !isJunk(path))
    .sort()
    .map((path) => ({ path, text: textOf(path, entries[path] as Uint8Array) }));
}

/** A zip of text files, for a download. */
export function zipFiles(files: { path: string; text: string }[]): Uint8Array {
  return zipSync(Object.fromEntries(files.map((file) => [file.path, strToU8(file.text)])));
}

/** The files of a folder a person picked, with the paths the browser gives them. */
export async function filesFromPicker(list: FileList): Promise<UploadFile[]> {
  const files: UploadFile[] = [];
  for (const file of Array.from(list)) {
    const path = file.webkitRelativePath || file.name;
    if (isJunk(path)) continue;
    files.push({ path, text: textOf(path, new Uint8Array(await file.arrayBuffer())) });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Saves bytes or text as a file in the person's downloads. */
export function saveFile(name: string, data: Uint8Array | string, type = "text/plain"): void {
  const blob = new Blob([typeof data === "string" ? data : new Uint8Array(data)], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
