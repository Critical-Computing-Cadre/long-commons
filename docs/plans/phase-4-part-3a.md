---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-4, norms, pilot, human-worlds]
created: 2026-12-02
---

# Phase 4, part 3a: the norms study, ready for people: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The norms tipping line runs human worlds:

- the study's codebook codes people's words as the run goes;
- the scripted objectors answer what's coded `offense`;
- the plan's removal pauses objectors on time;
- the norms and persistence measures count people who joined.

**Architecture:**

- **The plan.** The norms block gains a codebook and a coder, read and versioned with the plan.
- **The runner.**
  - Before a world's resident turns, it codes that world's new participant words with `codeRun`,
    keeping the codes in `codes.jsonl`.
  - The objector mind gets an `isOffense` built from those codes, falling back to the known lines
    for what wasn't coded, which is `normRows`' own rule.
  - Removal is a quiet reason the runner applies at `pauseResidentsAt` by the world's clock.
- **The measures** count a human world's people by day from its `join` and `withdraw` events.

**Tech Stack:** As now.

**Spec:** `docs/superpowers/specs/2026-12-02-phase-4-part-3a-design.md`, with its answers. It's
binding.

## Global Constraints

- No test calls a model or needs Truman 3. The fake's `addParticipant` and `participantActs` play
  people, and a scripted model plays the coder.
- Pseudonyms only. The coder never sees who wrote an item.
- A world's time is the platform's.
- Rule-following stand-ins never sit in a human world.
- Old plans keep their version. The new norms fields are left out of the hash when absent.
- Sign off commits, and end each with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run
  `pnpm check && pnpm typecheck && pnpm test` before a task is done.

## Review Focus

1. **An objector answering something not coded `offense`,** or answering one offense twice, or
   answering while the coder is down. (Task 3.)
2. **Codes the objectors acted on that differ from what `measure` counts.** (Task 3 checks this
   with `normRows` on the same run.)
3. **Removal at the planned world time, held after a restart, and not undone by `unpause`.**
   (Task 4.)
4. **People counted by day:** someone who joins on day 2 counts from day 2, and a withdrawal stops
   the count. (Task 2.)
5. **A withdrawn person's coded words.** Codes are emptied or dropped as `code`'s already are.
   (Task 3, with a withdrawal in the run test.)

---

### Task 1: The plan: norms with human copies, a codebook and coder, removal in human worlds

**Files:**

- Modify:
  - `plan/schema.ts`
  - `plan/load.ts`
  - `plan/table.ts`
  - `cli.ts`: `pricesMissing` includes the coder.
- Test:
  - `plan/load.test.ts`
  - `plan/table.test.ts`

**Interfaces:**

- Produces:
  - `norms: { rules, lines, codebook?: string, coder?: ModelRef }`;
  - `FrozenPlan.codebook?: CodebookFile`, read from the plan's folder;
  - human rows get `pauseResidentsAt` under `removal`, as simulated rows do.
- The norms refusal now applies to live copies only. The removal refusal applies to live copies
  only.

- [ ] **Step 1: Write the failing tests.**
  - `a norms plan may have human copies, with a codebook and a coder`.
  - `a norms plan with human copies needs a codebook and a coder`. One problem each.
  - `the codebook must code people's writing, with offense and objection`.
  - `removal pauses human worlds too, by their own opening`. Batch 2's time follows batch 2's
    opening.
  - `a norms plan without the new fields keeps its version`. Pin the norms example's version.
  - `live copies of a norms line are still refused`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.** Read the codebook with `readCodebook`'s schema, collecting problems as
      `loadPlan` does.

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `A norms plan may run human worlds, with a codebook and a coder`.

### Task 2: People counted by day in a human world

**Files:**

- Modify:
  - `measures/norms.ts`
  - `cli.ts` (where `normRows` is called)
  - `export/export.ts`, if it calls `normRows`
- Test: `measures/norms.test.ts`

**Interfaces:**

- Produces: `peopleOn(world: WorldRecord, members: MemberRecord[], events: RecordEvent[]): (day: number) => number`.
  - A simulated world counts its stand-ins every day.
  - Any other world counts participants who joined by the end of that day and hadn't withdrawn by
    its start.
- `normRows(world, events, lines, people: number | ((day: number) => number), codes?)`.

- [ ] **Step 1: Write the failing tests.**
  - `a human world counts people from the day they joined until they withdrew`. Three joins on days
    1, 1 and 2, and one withdrawal on day 3, give [2, 3, 2].
  - `the norms rows of a human world have rates`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `A human world's people are counted by day, from their joins`.

### Task 3: Coding during the run, and objectors that answer by the codes

**Files:**

- Modify:
  - `judge/code.ts` (`codeRun` takes `only?: (item) => boolean`)
  - `minds/threshold.ts` (`offensesInSight` takes `isOffense?`)
  - `minds/objector.ts`
  - `worlds/runner.ts`
- Test: `worlds/runner.test.ts`, with a norms human plan in its own setup

**Interfaces:**

- Produces:
  - `RunnerOptions.coder?: { model: Model; codebook: CodebookFile }`;
  - `objectorMind({ ..., isOffense?: (shown: { id: string; text: string }) => boolean })`;
  - `offenseTest(store, lines, codebookId): (shown) => boolean`, which is true when the post's
    code is `offense`, or when it has no code and its text is a known offense line.
- What the runner does:
  - **Before a world's resident turns in a pass,** it calls `codeRun` with
    `only: item.worldId === world && the item's writer is a participant`.
  - **If coding throws,** the world's residents skip their turns this pass, it's logged, and the
    world goes on.
  - **The codes are saved** with the run.

- [ ] **Step 1: Write the failing tests** on the norms human plan.
  - `objectors answer what the coder codes offense, once each, and nothing else`. Participants post
    three things. A scripted coder codes one `offense`. The objector replies to that one only, once,
    with a known objection line or a disapproval.
  - `the codes the objectors acted on are the codes measure counts`. `normRows` with the run's codes
    counts that offense, and counts the resident's objection.
  - `a coder that fails makes objectors wait, and the world goes on`.
  - `a withdrawn person's post is never answered once they've withdrawn`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `People's words are coded as the run goes, and objectors answer by the codes`.

### Task 4: Removal in human worlds

**Files:**

- Modify: `worlds/runner.ts`
- Test: `worlds/runner.test.ts`

**Interfaces:**

- Behaviour:
  - Before each turn, if the world's `pauseResidentsAt` has passed by its clock, the resident is
    quiet with `removed by the plan from day <n>`.
  - Its member record gets `pausedAt`, set once, at the world's time.
  - `unpause` can't undo it: it's checked apart from the switches.

- [ ] **Step 1: Write the failing tests.**
  - `the plan's removal quiets a human world's residents at its time, by the world's clock`.
  - `removal holds after a restart, and unpause doesn't undo it`.
  - `the persistence measure works on a human world with removal`. Its rows have people and the
    day of removal.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `The plan's removal reaches human worlds`.

### Task 5: Commands, the pilot plan, ADR 26 and the docs

**Files:**

- Modify:
  - `cli.ts`
  - `cli.test.ts`
- Create:
  - `examples/norms-tipping/pilot.yaml`
  - `docs/adr/0026-the-norms-study-with-people.md`
- Modify:
  - `docs/guides/norms-tipping.md`
  - `docs/guides/human-worlds.md`
  - `docs/start/roadmap.md`, `what-it-can-do.md`, `files.md`, `commands.md`
- Also: a Truman note in the vault.

**Interfaces:**

- **`launch` and `resume` for objector residents:**
  - they use `objectorMind` with the run store's `offenseTest`;
  - they refuse `--minds model` for objector residents;
  - they pass the plan's coder to the runner.
- **`code`:** with `--model` left out, it uses `plan.norms.coder` for the plan's codebook, and
  refuses a different model for that codebook.
- **The roadmap** moves amendments out of Phase 4.

- [ ] **Step 1: Write the failing tests.**
  - `launch refuses --minds model for objector residents`;
  - `code uses the plan's coder, and refuses another for its codebook`;
  - `the pilot plan validates, and its table shows three human worlds with removal`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.** Write the pilot plan, marked as a placeholder.

- [ ] **Step 4: Watch them pass.**

- [ ] **Step 5: Write ADR 26 and the docs.**
  - ADR 26 covers:
    - codes during the run;
    - objectors by the codes, with the rule shared with `normRows`;
    - people by joins;
    - removal in human worlds;
    - amendments moved out of Phase 4.
  - The norms guide gets "With people".

- [ ] **Step 6: Run `pnpm check && pnpm typecheck && pnpm test`, then do a short end-to-end run of
  the pilot plan on the fake through `launch --yes`.**

- [ ] **Step 7: Commit**: `The norms pilot from the command line; ADR 26 and the docs`.
