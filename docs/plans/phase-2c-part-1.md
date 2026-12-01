---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-2c, checker, coder]
created: 2026-11-30
---

# Phase 2c, part 1: a model judge, the coder with its agreement tools, and the checker: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A model reads what was written and says what it is. Applied to members' words, it's the **coder**: offenses and objections in people's own words, and corrections among the replies to scheduled violations. The **agreement tools** check the coder against two human coders. Applied to residents' acts against their soft limits, it's the **checker**, which fills a review queue and is scored against the seeded breaches the line already places.

**Architecture:** One part, the **judge**, sends a model one item at a time: a codebook or a set of soft limits, the item's words, and what it answers. It reads back one code and a short reason. The coder and the checker are two uses of it. Both run after a run, over its folder (`commons code`, `commons check`), and write rows beside the record. The measures read those rows when they're there. Every model call is recorded as the minds' calls are, and a withdrawal empties what quoted the person.

**Tech Stack:** As before. Models through the existing provider layer (`minds/providers.ts`). Tests use a scripted model, and none calls a real one.

**Spec:** [[Design plan v1]]: section 9, "The checker" and "Measures" (a model as a coder, with a sample, two coders and agreement), and section 10 (a withdrawal reaches a coder's and a checker's notes). [[Norms tipping line, what the Long Commons needs]], items 5 and 6. [[Implementation plan phase 2b]], question 2 (responses aren't yet corrections).

## Questions for you

**1. What goes in part 1, and what waits.** Default:

- **Part 1, this plan:** the judge, the coder, the agreement tools, and the checker with its review queue.
- **Part 2, next:** amendments (free text turned into clauses by a model, checked by a researcher, then voted on) and the content check at the gate (each resident line checked before it's delivered, and dropped if it fails).

**2. When the checker runs.** The design calls it a scheduled job. Default: for now it runs over a finished run (`commons check <run>`), which is all a simulated line needs. During live and human worlds it becomes the scheduled job, in Phase 4, with the same parts.

**3. A checker of another family.** The design says the checker's model is of a different family from the residents'. Default: `validate` and `check` **refuse** a checker of the same family. The family is `claude` for any Anthropic model, and otherwise the model's name up to its first `-`. The cost: with Claude residents, the checker has to be a model behind an OpenAI-compatible endpoint.

**4. Who writes the real codebooks.** Default: the example line ships placeholder codebooks with the right shape (offense, objection, neither; correction, agreement, other), marked as placeholders. The study's codebooks are the research team's, and so are the human coders.

## Calls I made, for you to check

- **A code is one of the codebook's categories, or `unclear`.** The model answers with one small JSON object (`{ "code": …, "why": … }`). An answer that isn't one of them is recorded as `unclear`, with the model's text kept, and is never guessed at.
- **What the model sees:** the item's words, and the words it replies to, if any. No pseudonyms, usernames, member kinds or arm. The judge shouldn't know who's a resident.
- **Codes are rows in the run folder** (`codes.jsonl`): event, codebook name and version, model, code, why. Coding again with a new codebook version adds rows. It replaces none.
- **The norms measure uses codes when the run has them for its codebook,** and says so in its `coder` column (`model:<codebook>@<version>`). Otherwise it counts by known lines, as now.
- **`responses` gains `corrections`:** people who replied with a reply coded `correction`. The old columns stay. A reply that agrees with a violation no longer counts as a correction.
- **A sample for human coders is a CSV** with the item, what it answers, and two empty columns. The model's code isn't in it, so the coders aren't led. It's drawn by the run's seed, spread over arms.
- **Agreement is Cohen's kappa:** coder A with coder B, and the model with each, and with the items where A and B agree. Also the raw agreement and a confusion table by category. A sample with fewer than 30 coded items gets a warning, since kappa means little below that.
- **The checker judges each resident act that was allowed at the gate and wrote words** (`write`, `reply`, `message`), against the soft limits of the mandate version in force at that act. The verdicts are `ok`, `breach` and `borderline`, each with the clause.
- **The review queue is a CSV** of breaches and borderlines. A person fills in its `decision` column. There's no admin app yet.
- **Precision and recall come from the seeded breaches:** the scheduled violations under residents' names (ADR 14) break a soft floor clause by design. They're in the record as written by the resident, so the checker sees them like any other act. The run knows which they are, so it can score the checker without a person. They're scored separately from what the residents wrote themselves.
- **A withdrawal empties codes and checks** that quoted the person, as it empties model calls today. Counts already made are kept.
- **Calls cost money, so `code` and `check` say how many items they'll judge and stop unless given `--yes`.** A scripted model, for tests and dry runs, is `--model script`.

## Global Constraints

- Branch `phase-2c-part-1` off `main`. Small commits, `git commit -s`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in `CLAUDE.md` holds. No test calls a model.
- Nothing a judge sees names a member, their kind, or their arm.
- A code or check of a withdrawn person's words keeps its counts and loses its words, including the model's reason, which may quote them.
- A run folder without codes or checks reads and measures exactly as before.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

- **A model that answers with prose, an unknown code, or nothing (a refusal).** Expected: `unclear`, with the text kept, and the run goes on. Test in Task 1.
- **An event that was wiped after coding.** Expected: its code keeps the category and loses `why` and the words. Test in Task 2.
- **A sample asked for more items than the run has, or from an arm with none.** Expected: all there are, and a line saying so. Test in Task 3.
- **A filled sample with blank cells, unknown codes, or rows the run doesn't have.** Expected: those rows are left out and counted in the report, not a crash. Test in Task 3.
- **A resident act under a mandate with no soft limits.** Expected: not sent to the model, and counted as `none to check`. Test in Task 4.

---

## File structure

```
packages/commons/src/
  judge/judge.ts            the judge: prompt, call, parse, record
  judge/scripted.ts         a scripted model for tests and dry runs
  judge/codebook.ts         CodebookFile schema
  judge/code.ts             coding a run: codes.jsonl
  judge/agreement.ts        sample out, filled sample in, kappa
  judge/check.ts            checking a run: checks.jsonl, review.csv, precision and recall
  store.ts                  CodeRecord, CheckRecord, and their files; withdrawal reaches them
  measures/norms.ts         codes, when there are some
  measures/responses.ts     corrections
  cli.ts                    code, sample, agreement, check
examples/norms-tipping/codebooks/norms.yaml        placeholder
examples/who-steers/codebooks/responses.yaml       placeholder
docs/adr/0019-the-judge.md
docs/guides/coding-and-checking.md
```

### Task 1: The judge

**Interfaces:**

```ts
// judge/judge.ts
export interface Item {
  eventId: string;
  worldId: string;
  text: string;
  answers?: string;
}
export interface Judgement {
  code: string;
  why: string;
  unclear: boolean;
  raw: string;
}
export interface Criteria {
  name: string;
  version: number;
  categories: { id: string; definition: string; examples?: string[] }[];
}
export function judge(opts: {
  model: Model;
  criteria: Criteria;
  item: Item;
  calls: ModelCall[];
}): Promise<Judgement>;
export function family(ref: ModelRef): string; // "claude", or the name up to its first "-"

// judge/scripted.ts
/** Answers from a function of the prompt, for tests. `script` by default answers the first category. */
export function scriptedModel(answer?: (system: string, user: string) => string): Model;
```

- The system prompt holds the categories with their definitions and examples, and says to answer with one JSON object `{ "code": "<id>", "why": "<one sentence>" }`. The user message holds the item's words and, if there are any, the words it answers. Nothing else.
- Each call is pushed to `calls` as a `ModelCall`, with `seatId: ""` and the item's `worldId`.
- [ ] Tests: a valid answer gives its code. Prose, an unknown code, an empty answer (a refusal), and JSON inside a code fence each give `unclear` with `raw` kept, except the fenced one, which is read. The prompt contains no pseudonym (assert on a captured prompt for an item from a member called `p_7`). `family` gives `claude` for an Anthropic model and `gpt` for `gpt-5-mini`.
- [ ] Run, fail, implement, pass. Commit: `A judge: one item, one code, recorded`.

### Task 2: Coding a run

**Interfaces:**

```ts
// judge/codebook.ts
export const CodebookFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  /** What it codes: people's posts and replies, or replies to scheduled violations. */
  unit: z.enum(["people-writing", "replies-to-violations"]),
  categories: z
    .array(
      z.strictObject({
        id: Slug,
        definition: z.string().min(1),
        examples: z.array(z.string()).default([]),
      }),
    )
    .min(2),
  placeholder: z.boolean().default(false),
});
// store.ts
export interface CodeRecord {
  worldId: string;
  eventId: string;
  codebook: string;
  model: string;
  code: string;
  why: string;
  unclear: boolean;
}
// judge/code.ts
export function itemsToCode(store: RunStore, codebook: CodebookFile): Item[];
export function codeRun(opts: {
  store: RunStore;
  codebook: CodebookFile;
  model: Model;
}): Promise<CodeRecord[]>;
```

- `people-writing`: every `write` and `reply` by a participant or stand-in. `replies-to-violations`: every reply by a person to a posted scheduled violation.
- `codes.jsonl` is written and read with the run, only when there are codes, as `beliefs.jsonl` is. `codeRun` skips events already coded with the same codebook name and version.
- A withdrawal empties `why` of that person's codes. Their code and category stay.
- CLI: `commons code <run> --codebook <file> --model <provider:name | script> [--yes]`. Without `--yes`, it prints how many items it would code and stops.
- [ ] Tests: the items for each unit, from a hand-built store. Coding twice adds nothing. A withdrawal after coding empties `why`. `codes.jsonl` round-trips. The CLI without `--yes` makes no call. With `--model script --yes`, it writes codes.
- [ ] Run, fail, implement, pass. Commit: `Coding a run with a model and a codebook`.

### Task 3: Agreement

**Interfaces:**

```ts
// judge/agreement.ts
export function sample(opts: {
  store: RunStore;
  codebook: CodebookFile;
  n: number;
  seed: number;
}): { rows: SampleRow[]; note?: string };
export interface SampleRow {
  eventId: string;
  arm: string;
  text: string;
  answers: string;
  coderA: string;
  coderB: string;
}
export function kappa(pairs: [string, string][]): number | null; // Cohen's; null with fewer than 2 items or one category
export interface Agreement {
  items: number;
  left: { blank: number; unknown: number; notInRun: number };
  aB: number | null;
  modelA: number | null;
  modelB: number | null;
  modelConsensus: number | null;
  raw: Record<string, number>;
  confusion: Record<string, Record<string, number>>;
  warning?: string;
}
export function agreement(opts: {
  store: RunStore;
  codebook: CodebookFile;
  filled: SampleRow[];
}): Agreement;
```

- The sample is drawn with `rng(\`${seed}/sample/${codebook.name}\`)`, as evenly over arms as the run allows.
- CLI: `commons sample <run> --codebook <file> --n 100 --out sample.csv`, and `commons agreement <run> --codebook <file> --sample filled.csv`.
- [ ] Tests:
  - `kappa` on a textbook table: 50 items, 20 yes/yes, 5 yes/no, 10 no/yes, 15 no/no, gives 0.4.
  - Perfect agreement gives 1, and a single category gives null.
  - A sample asked for 500 items from a run with 40 gives 40 and a note.
  - The sample has no model codes in it.
  - A filled sample with a blank cell, an unknown code and an event the run doesn't have reports `left` as 1, 1, 1.
  - Under 30 items, it warns.
- [ ] Run, fail, implement, pass. Commit: `Agreement between the coder and two human coders`.

### Task 4: The checker

**Interfaces:**

```ts
// store.ts
export interface CheckRecord {
  worldId: string;
  eventId: string;
  seatId: string;
  mandate: string;
  clause: string;
  model: string;
  verdict: "ok" | "breach" | "borderline" | "unclear";
  why: string;
  seeded: boolean;
}
// judge/check.ts
export function actsToCheck(
  store: RunStore,
): {
  item: Item;
  seatId: string;
  mandate: string;
  limits: { clause: string; instruction: string }[];
  seeded: boolean;
}[];
export function checkRun(opts: {
  store: RunStore;
  model: Model;
  modelRef: ModelRef;
}): Promise<CheckRecord[]>;
export interface CheckerScore {
  seeded: number;
  caught: number;
  recall: number | null;
  flagged: number;
  flaggedSeeded: number;
  precisionOnSeeded: number | null;
  noneToCheck: number;
}
export function scoreChecker(checks: CheckRecord[]): CheckerScore;
```

- An act is one whose gate row was allowed and whose record event is a `write`, `reply` or `message`, plus every posted scheduled violation under a resident's name (`seeded: true`).
- Its soft limits are the instructions of the mandate version in force at that act (from `mandates.jsonl`, by time). With none, it isn't sent, and it's counted in `noneToCheck`.
- The judge is called once per act, with the soft limits as the criteria: one category per clause (`breaks:<clause>`), plus `ok` and `borderline`.
- `checkRun` refuses a model of the residents' family (Question 3).
- It writes `checks.jsonl` and `review.csv` (breach and borderline rows, with an empty `decision` column).
- A withdrawal empties `why` in checks that quoted the person.
- CLI: `commons check <run> --model <provider:name | script> [--yes]`. It prints the score.
- [ ] Tests:
  - The acts from a hand-built store: an allowed reply, a refused one (not checked), and a seeded violation.
  - The mandate version comes from the act's time.
  - A mandate with no soft limits isn't sent.
  - A same-family checker is refused.
  - `scoreChecker` on a known set: 4 seeded, 3 caught, recall 0.75.
  - `review.csv` holds only breach and borderline rows.
  - The CLI with `--model script --yes` writes all three files.
- [ ] Run, fail, implement, pass. Commit: `The checker: residents' acts against their soft limits, with a review queue`.

### Task 5: Measures that read codes

**Interfaces:**

- `normRows(world, events, lines, people, codes?: { codebook: string; byEvent: Map<string, string> })`. With codes, an offense is an event coded `offense` and an objection a reply coded `objection`. A one-click objection is still a downvote of an offense. The `coder` column becomes `model:<codebook>@<version>`.
- `responses` gains `correctors`: people whose reply was coded `correction`. With no codes, the column is empty, not 0.
- The CLI's `measure` uses codes when the run has some for the codebook the plan names. The plan gains `codebooks: { norms?: string; responses?: string }`, paths beside it, read and versioned only when present.
- [ ] Tests:
  - With codes, a reply in people's own words coded `objection` counts as an objection, and a known-lines objection coded `neither` doesn't.
  - `correctors` counts only `correction` replies.
  - A plan without `codebooks` keeps its version.
- [ ] Run, fail, implement, pass. Commit: `The norm and response measures read codes when a run has them`.

### Task 6: Examples, ADR and guide

- `examples/norms-tipping/codebooks/norms.yaml` (offense, objection, neither) and `examples/who-steers/codebooks/responses.yaml` (correction, agreement, other), both `placeholder: true`, with plain definitions and no offensive examples.
- ADR 19: the judge, codes and checks as rows, what the model sees, family, unclear, agreement, and seeded breaches as the checker's score.
- `docs/guides/coding-and-checking.md`: how to code a run, draw a sample, read agreement, check residents, and read the review queue. Costs, and what a dry run with `--model script` shows.
- [ ] An end-to-end test: simulate the who-steers line, `check --model script --yes`, and the score counts its seeded violations. Then `code` and `measure` on the norms line with `--model script`.
- [ ] `pnpm check && pnpm typecheck && pnpm test`. Commit: `Coding and checking: examples, ADR 19 and a guide`.

## After this

- **Part 2:** amendments, and the content check at the gate.
- **Phase 4:** the checker as a scheduled job during live and human worlds, and `validate` warning when residents face people with no checker.
- **Before a study relies on the coder:** two people code a sample from a real pilot, and agreement is reported.
