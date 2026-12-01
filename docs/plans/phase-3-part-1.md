---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-3, export, codebook, withdrawal]
created: 2026-12-01
---

# Phase 3, part 1: the export, its codebook, and late withdrawals: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A researcher who wasn't there can take a line's runs and analyse them.

- `commons export` writes one set of tables for a whole line, from one or more run folders. Every table has the line, the plan's version, the world, its arm and its batch on every row. A codebook says what every column means.
- `commons sync` reads a finished run's record from its platform again. A person who withdrew, or anything removed, after the run ended then leaves every copy the run kept.

**Architecture:**

- **Export.** A new `export/` module reads run folders, checks that they're one line, and builds rows. It writes one CSV per table, and a `codebook.md` built from the same column list the tables are written with, so the two can't drift.
- **Words.** People's words go into the export only as the plan says the study's consent allows. Words from anyone who withdrew never do.
- **Sync.** Reads each world's record from the start (the contract allows reading from no cursor), hands it to the store as a run does, and the store's withdrawal logic does the rest. It then writes the folder again. A wiped event is handled the same way as a withdrawal.

**Tech Stack:** As before. Nothing new.

**Spec:** [[Design plan v1]]:

- Section 9, Measures: "The export is one set of files for the line: worlds, members, actions, mandates, votes, checks, measures, and a codebook. Shaped for multilevel analysis, with world and batch on every row."
- Section 10: "A withdrawal on the platform wipes that person's words here too, everywhere they were copied"; "Text is released only as the study's consent allows. The export marks which rows can be shared."
- Section 13: Phase 3's "done when": a second person runs a line without help.

ADR 19 leaves open the gap this closes: a withdrawal after a run was coded or checked.

## Questions for you

**1. What goes in part 1.** Default: the export, its codebook, and `sync`. **Part 2:** the admin app, with the table, the line view and the review queue, where a person accepts translations and decides the checker's flags. **Batches** go with Phase 4, since they're about recruiting people.

**2. Whose words the export carries.** Default: a plan block, `export: { words: "none" | "stand-ins" | "all" }`, defaulting to `stand-ins`.

- Stand-ins' and residents' words are the line's own, and always shareable.
- People's words go in only with `all`, which the research team sets when consent allows.
- With anything less, a person's row keeps its counts, class and times, and its words column is empty and marked `withheld`.
- A `shareable` column on each row with words says which rows may leave the lab.

**3. How a line's runs come together.** Default: `export` takes several run folders (`commons export runs/a runs/b --out export/`). They must share the line's name. Their plan versions may differ, and each row says its own. A world's batch is its row's `batch`, or `1` until batches exist.

**4. What `sync` needs.** Default: the run's platform, as `simulate` and `live` reach it (`--platform-url` and `COMMONS_GRANT`). A run on the in-memory fake has no platform left to read, so `sync` says so and stops. Tests run it against a fake that's still alive.

## Calls I made, for you to check

- **The tables:** `worlds`, `members`, `actions` (the record, one row per event), `gate`, `mandates`, `votes`, `amendments`, `violations`, `codes`, `checks`, `beliefs`, and each measure's CSV as the run wrote it.
- **Model calls aren't exported.** They hold prompts with people's words in them. A lab that wants them has the run folder, under its own rules.
- **`actions` has no payload,** only its words (as above) and the fields measures use: class, action, target, what it replies to, and `watched`. A payload is the platform's own shape, which a codebook can't describe.
- **Pseudonyms only,** as everywhere. A username a person chose isn't exported: it's what a seat sees, not data.
- **The codebook is Markdown:** for each table, what one row is, then each column with its type and meaning. It's generated from the same column definitions the CSVs use, and a test fails if a column has no description.
- **`sync` rewrites `review.csv` and the measure CSVs** from what's left. It can't reach a sample CSV a person saved somewhere else, so it lists the sample files in the run folder it changed, and says that copies made elsewhere are the lab's to delete.
- **A wiped event** (something removed on the platform) is treated as a withdrawal is for codes, checks and judge calls: the category stays, and the words and reasons go.

## Global Constraints

- Branch `phase-3-part-1` off `main`. Small commits, `git commit -s`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in `CLAUDE.md` holds. No test calls a model.
- No email, Prolific ID or real name in any exported file. No username a person chose.
- A withdrawn person's words are in no exported file, whatever `export.words` says.
- A plan without an `export` block keeps its version.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

- **Run folders of two different lines given to one export.** Expected: refused before anything is written, naming both. Test in Task 2.
- **A run folder from before some files existed** (no `amendments.jsonl`, no `codes.jsonl`). Expected: those tables are written empty, with their header. Test in Task 2.
- **Words with commas, quotes and line breaks.** Expected: the CSV round-trips. Test in Task 2.
- **`sync` on a run whose platform has gone** (the fake). Expected: a plain message, nothing changed. Test in Task 4.
- **A person who withdrew after a run was coded, checked and exported.** Expected: `sync` empties their words and reasons in the run, and a fresh export has none of them. The old export is the lab's to delete, and `sync` says so. Test in Task 4.

---

### Task 1: Columns and the codebook

**Interfaces:**

```ts
// export/columns.ts
export interface Column<Row> {
  name: string;
  type: "text" | "integer" | "number" | "boolean" | "time";
  about: string;
  get: (row: Row) => unknown;
}
export interface Table<Row> {
  name: string;
  one: string;
  columns: Column<Row>[];
}
export function codebook(tables: Table<unknown>[]): string; // Markdown
export function tableCsv<Row>(table: Table<Row>, rows: Row[]): string;
```

- [ ] Tests:
  - `codebook` lists each table's `one` and every column with its type and meaning, in order.
  - `tableCsv` writes the header from the columns.
  - Every table the export defines (Task 2) has a non-empty `about` for every column.
- [ ] Run, fail, implement, pass. Commit: `Columns that write both a table and its codebook`.

### Task 2: The export

**Interfaces:**

```ts
// export/export.ts
export interface ExportOptions {
  runs: RunStore[];
  out: string;
}
export function exportLine(
  opts: ExportOptions,
): Promise<{ tables: { name: string; rows: number }[]; withheld: number }>;
// plan/schema.ts: Plan gains export: { words: "none" | "stand-ins" | "all" } (optional, default stand-ins)
```

- Every row of every table starts with `line`, `planVersion`, `worldId`, `worldKey`, `arm`, `copy`, `batch`, `mode`.
- `actions` rows: `eventId`, `at`, `actor` (pseudonym), `actorKind`, `action`, `class`, `targetType`, `targetId`, `inReplyTo`, `watched`, `wiped`, `words`, `wordsStatus` (`shown`, `withheld`, `withdrawn` or `none`), `shareable`.
- `members` rows: `pseudonym`, `kind`, `index`, `persona` (stand-ins and residents only), `mandate`, `owner`, `pausedAt`, `traits` (as JSON), and no username.
- The other tables are the run's own records with the leading columns added. `codes`, `checks` and `amendments` carry their words and reasons under the same `export.words` rule. Model reasons count as words: they can quote.
- The measure CSVs are copied as the run wrote them, under `measures/<run>/`.
- CLI: `commons export <run>... --out <dir>`.
- [ ] Tests:
  - Two runs of one line give one set of tables, with rows from both and each row's own `planVersion`.
  - Two lines are refused, naming both.
  - A folder missing newer files writes those tables with headers only.
  - `export.words: none` withholds every person's words and marks them. `stand-ins` shows stand-ins' and residents' words and withholds participants'. `all` shows all.
  - A withdrawn person's words never appear.
  - No `username` column anywhere, and no exported cell holds a member's username.
  - Words with commas, quotes and line breaks round-trip through the CSV.
  - A plan without `export` keeps its version.
- [ ] Run, fail, implement, pass. Commit: `An export for a whole line, with a codebook`.

### Task 3: Wiped events reach codes, checks and calls

- `store.addEvents`: an event that arrives `wiped` where the store had it unwiped empties `why` in codes and checks that quote it, and empties judge calls that quote it, as a withdrawal does.
- [ ] Test: code a run; the same event arrives again wiped; its code keeps the category and loses `why`; the judge call is emptied. Commit: `A wiped event empties what quoted it`.

### Task 4: `commons sync`

**Interfaces:**

```ts
// worlds/sync.ts
export function syncRun(opts: {
  store: RunStore;
  client: CommonsClient;
  dir: string;
}): Promise<{ worlds: number; withdrawn: string[]; wiped: number; samples: string[] }>;
```

- For each world in the run: read its whole record from the start, page by page, and add it to the store. Then write the folder, `review.csv` and the measures again.
- `samples` lists CSV files in the run folder that look like samples (an `eventId` and a `coderA` column) and hold words of someone who withdrew. The command prints them, with a line saying that copies elsewhere are the lab's to delete.
- CLI: `commons sync <run> [--platform-url <url>]`. On a fake run: "This run was on the in-memory fake platform, which is gone, so there's nothing to read again."
- [ ] Tests (against a fake platform kept alive in the test):
  - A participant who withdraws after the run was coded and checked: after `syncRun`, their events are gone from the record copy, their codes and the codes and checks that quoted them have no `why`, and the calls that quoted them are emptied.
  - A new export has none of their words.
  - A sample file in the folder with their words is listed.
  - `sync` on a fake run says it can't, and changes nothing.
- [ ] Run, fail, implement, pass. Commit: `Sync: a finished run reads its record again, and late withdrawals reach every copy`.

### Task 5: ADR, guide, and the second-person check

- ADR 22: the export (tables, words and consent, the codebook from columns, no model calls) and sync.
- `docs/guides/exporting-a-line.md`: running a line, exporting it, reading the codebook, `export.words`, and syncing before export.
- The second-person check: follow only the README and the guides to run, measure and export the who-steers line from a fresh checkout, and fix whatever step is missing or wrong. That's this phase's "done when", for the command line.
- [ ] `pnpm check && pnpm typecheck && pnpm test`. Commit: `The export and sync: ADR 22 and a guide`.

## After this

- **Part 2:** the admin app: the table, the line view, a mandate's history, and the review queue.
- **Phase 4:** batches and Prolific links, budgets, a person accepting translations live, and the three-world pilot.
