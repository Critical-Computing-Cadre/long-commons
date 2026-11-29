import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** For tests: the example line that ships with the repository. */
export const EXAMPLE = join(import.meta.dirname, "../../../examples/agent-share");
export const EXAMPLE_PLAN = join(EXAMPLE, "plan.yaml");

/** A copy of the example line that a test can break. */
export async function copyOfExample(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "commons-plan-"));
  await cp(EXAMPLE, dir, { recursive: true });
  return dir;
}

export async function edit(path: string, change: (text: string) => string): Promise<void> {
  await writeFile(path, change(await readFile(path, "utf8")));
}
