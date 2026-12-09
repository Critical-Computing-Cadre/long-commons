import { mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFolderToSend, SendProblem } from "./folder.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "folder-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

describe("readFolderToSend", () => {
  it("a plan's folder is sent without dot-files or node_modules", async () => {
    await put("plan.yaml", "a: 1\n");
    await put("rules.yaml", "b: 2\n");
    await put(".env", "SECRET=1\n");
    await put(".git/config", "x\n");
    await put("node_modules/x/index.js", "x\n");
    const sent = await readFolderToSend(join(root, "plan.yaml"));
    expect(sent.path).toBe("plan.yaml");
    expect(sent.files.map((f) => f.path).sort()).toEqual(["plan.yaml", "rules.yaml"]);
    expect(sent.files.find((f) => f.path === "rules.yaml")?.text).toBe("b: 2\n");
  });

  it("a folder over the limits is refused, naming its biggest files", async () => {
    await put("plan.yaml", "a: 1\n");
    await put("runs/n1/record.jsonl", "x".repeat(6_000_000));
    const error = await readFolderToSend(join(root, "plan.yaml")).catch((e) => e);
    expect(error).toBeInstanceOf(SendProblem);
    expect(error.message).toBe(
      "This folder is 6.0 MB; at most 5 MB is sent. Biggest: runs/n1/record.jsonl (6.0 MB), plan.yaml (0.0 MB)",
    );
  });

  it("a file over the limits is refused with the line, without reading it", async () => {
    await put("plan.yaml", "a: 1\n");
    const handle = await open(join(root, "big.jsonl"), "w");
    await handle.truncate(600_000_000);
    await handle.close();
    const error = await readFolderToSend(join(root, "plan.yaml")).catch((e) => e);
    expect(error).toBeInstanceOf(SendProblem);
    expect(error.message).toBe(
      "This folder is 600.0 MB; at most 5 MB is sent. Biggest: big.jsonl (600.0 MB), plan.yaml (0.0 MB)",
    );
  });

  it("a plan in the current folder is sent under the folder's own name", async () => {
    await put("plan.yaml", "a: 1\n");
    const before = process.cwd();
    process.chdir(root);
    try {
      const sent = await readFolderToSend("plan.yaml");
      expect(sent.name).toBe(basename(await realpath(root)));
    } finally {
      process.chdir(before);
    }
  });

  it("a plan in a subfolder is sent with its path", async () => {
    await put("studies/norms/plan.yaml", "a: 1\n");
    await put("studies/other.yaml", "b: 1\n");
    const sent = await readFolderToSend(join(root, "studies/norms/plan.yaml"));
    expect(sent.name).toBe("norms");
    expect(sent.path).toBe("plan.yaml");
    expect(sent.files.map((f) => f.path)).toEqual(["plan.yaml"]);
  });
});
