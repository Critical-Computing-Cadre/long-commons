import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import { PlanProblems } from "../plan/load.ts";
import { Slug } from "../plan/schema.ts";

/** What a coder reads and what it can say. A study's codebook is its research team's. */
export const CodebookFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  /** What it codes: people's posts and replies, or people's replies to scheduled violations. */
  unit: z.enum(["people-writing", "replies-to-violations"]),
  categories: z
    .array(
      z.strictObject({
        id: Slug,
        definition: z.string().min(1),
        examples: z.array(z.string().min(1)).default([]),
      }),
    )
    .min(2),
  /** True for an example's codebook, which no study should code with. */
  placeholder: z.boolean().default(false),
});
export type CodebookFile = z.infer<typeof CodebookFile>;

/** How a codebook is named on every code: `<name>@<version>`. */
export const codebookId = (codebook: CodebookFile) => `${codebook.name}@${codebook.version}`;

/** Reads and checks a codebook file. Throws `PlanProblems` with everything wrong. */
export async function readCodebook(path: string): Promise<CodebookFile> {
  let data: unknown;
  try {
    data = parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new PlanProblems([
      `codebook (${path}): ${error instanceof Error ? error.message : String(error)}`,
    ]);
  }
  const parsed = CodebookFile.safeParse(data);
  if (parsed.success) return parsed.data;
  throw new PlanProblems(
    parsed.error.issues.map(
      (issue) => `codebook (${path}): ${issue.path.join(".")}: ${issue.message}`,
    ),
  );
}
