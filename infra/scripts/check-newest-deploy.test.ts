import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// check-newest-deploy.sh decides whether an approved production deploy may go ahead. Here it runs in a made-up repository, where main moves on in different ways after the
// commit being deployed.

const SCRIPT = path.join(import.meta.dirname, "check-newest-deploy.sh");
const folders: string[] = [];

afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A repository with one commit, and a way to add more. */
function repository() {
  const dir = mkdtempSync(path.join(tmpdir(), "commons-newest-"));
  folders.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], {
      cwd: dir,
    })
      .toString()
      .trim();
  /** Writes these files, commits them, and returns the commit. */
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    git("add", "--all");
    git("commit", "--quiet", "--message", "A change");
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--initial-branch", "main");
  const first = commit({
    "packages/commons/src/cli.ts": "export {};\n",
    "README.md": "The Long Commons.\n",
  });
  const check = (deploying: string, newest: string) => {
    const result = spawnSync("bash", [SCRIPT, deploying, newest], { cwd: dir });
    return { status: result.status, output: result.stdout.toString() };
  };
  return { git, commit, first, check };
}

describe("checking a production deploy is still the newest", () => {
  it("goes ahead when nothing has merged since", () => {
    const { first, check } = repository();
    expect(check(first, "main").status).toBe(0);
  });

  it("goes ahead when only docs have merged since", () => {
    const { first, commit, check } = repository();
    commit({ "docs/design/design-plan-v1.md": "A plan.\n" });
    commit({
      "README.md": "The Long Commons, hosted.\n",
      "docs/adr/0001-a-decision.md": "Decided.\n",
    });
    const result = check(first, "main");
    expect(result.status).toBe(0);
    expect(result.output).toContain("only in docs");
  });

  it("stops when code has merged since", () => {
    const { first, commit, check } = repository();
    commit({ "packages/commons/src/cli.ts": "export const a = 1;\n" });
    const result = check(first, "main");
    expect(result.status).toBe(1);
    expect(result.output).toContain("A newer merge is waiting");
  });

  it("stops when code merged and then docs did", () => {
    const { first, commit, check } = repository();
    commit({ Dockerfile: "FROM node\n" });
    commit({ "docs/hosting.md": "How it runs.\n" });
    expect(check(first, "main").status).toBe(1);
  });

  // The workflow ignores *.md at the top only. Markdown elsewhere may be read by what deploys.
  it("stops when a Markdown file outside docs has merged since", () => {
    const { first, commit, check } = repository();
    commit({ "packages/commons/README.md": "A package.\n" });
    expect(check(first, "main").status).toBe(1);
  });

  it("stops when the commit is no longer part of main", () => {
    const { git, first, commit, check } = repository();
    const dropped = commit({ "packages/commons/src/cli.ts": "export const a = 1;\n" });
    git("reset", "--quiet", "--hard", first);
    commit({ "docs/hosting.md": "How it runs.\n" });
    const result = check(dropped, "main");
    expect(result.status).toBe(1);
    expect(result.output).toContain("isn't part of main");
  });
});
