---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-4, safety, budgets, pauses, checker]
created: 2026-12-02
---

# Phase 4, part 2: safety while it runs: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A researcher can pause a resident, a world or the line while a live or human run is
going. Each world and the line has a budget in dollars, after which residents go quiet. A checker
judges residents' acts against soft limits during the run. `status` alerts on flags, spent
budgets and pauses. `validate` warns when residents face people unguarded.

**Architecture:** Part 1's runner reads two new things from the run folder on every pass and
before every turn:

- the switches, in `controls.json`, written only by the new commands;
- the spend, counted again from `calls.jsonl` and the plan's prices.

A resident is quiet while any switch over it is on. The checker runs inside the runner, by each
world's clock, through `checkRun`. Soft limits for a run without a clause menu come from a new
`soft:` list in the mandate file.

**Tech Stack:** As now. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-phase-4-part-2-design.md`, with its answers to the
builder check. It's binding.

## Global Constraints

- No test calls a model or needs Truman 3. Runner tests use the fake platform and a test clock, as
  in `runner.test.ts`.
- A soft limit is never sent to Cedar.
- Alerts and `status` output carry the folder name, world keys, resident usernames, counts and
  dollars. They never carry words from a world, or a person's pseudonym.
- A pause's time is the machine's clock, as a person's act. Nothing a result depends on reads it.
- Pauses, budgets and the running checker apply to live and human runs only.
- Plans without the new fields keep their version.
- Sign off every commit (`git commit -s`), ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run
  `pnpm check && pnpm typecheck && pnpm test` before a task is done.

## Review Focus

1. **A pause made while a resident is mid-turn** takes effect from its next turn. Nothing is made
   up after an unpause. (Task 4, `a pause stops a resident within a turn, and unpausing gives it
   its next slot`.)
2. **A budget spent partway through a pass** stops the next turn in that pass, not the next pass.
   (Task 4, `a world whose budget is spent goes quiet at its next turn`.)
3. **A model whose calls record a name with no price** must stop the run from starting, never count
   as $0. (Tasks 3 and 6.)
4. **Alerts sent twice, or never.** `status` from cron every five minutes posts each notice once.
   (Task 5, `each notice is posted once`.)
5. **Withdrawal and the checker.** The running checker's reasons follow the same emptying on
   withdrawal as `check`'s, since it writes the same records. (Task 4, by reusing `checkRun`.)

---

### Task 1: The plan's new fields, soft clauses, and validate's warnings

**Files:**

- Modify:
  - `packages/commons/src/plan/schema.ts`
  - `packages/commons/src/plan/load.ts`
  - `packages/commons/src/plan/warnings.ts`
- Test:
  - `packages/commons/src/plan/load.test.ts`
  - `packages/commons/src/plan/warnings.test.ts` (create it if it doesn't exist; otherwise add to
    the existing warnings tests)

**Interfaces:**

- Produces, in the plan schema:

```ts
prices?: Record<string, { input: number; output: number }>;  // dollars per million tokens
budgets?: { world?: number; line?: number };                 // dollars
checker?: { model: ModelRef; everyMinutes: number };         // everyMinutes > 0
reviewers?: string[];
```

On `MandateFile`: `soft?: { id: Slug; text: string }[]`.

- [ ] **Step 1: Write the failing tests.**
  - `a mandate file may carry soft clauses, in plain words`: they load, and the version differs from
    the same file without them.
  - `budgets need a price for every model the plan names`: budgets plus a residents model with no
    price. Problem: `plan: prices: budgets are in dollars, so every model needs a price. <name> has
    none.` Check it for the residents model, the content check's model and the checker's.
  - `a plan without the new fields keeps its version`: the example's version is unchanged.
  - `the checker must be another family than the residents`: an `anthropic` checker with Claude
    residents is a problem, worded as `check`'s refusal.
  - In the warnings tests, `residents facing people are warned about with no checker, no budget, or
    no reviewers`: three warnings for a plan with human copies and none of them, and none for a
    simulated-only plan.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/plan`.

- [ ] **Step 3: Implement.** Use `refuseSameFamily`'s rule, or its family test, for the checker.

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `Plans carry prices, budgets, a checker and reviewers; mandates carry soft clauses`.

### Task 2: Soft clauses reach residents and the checker

**Files:**

- Modify:
  - `packages/commons/src/worlds/manager.ts` (`residentMember`)
  - `packages/commons/src/worlds/runner.ts`: pass `instructions` into `takeTurn`.
  - `packages/commons/src/judge/check.ts` (`actsToCheck`)
- Test:
  - `packages/commons/src/judge/check.test.ts`
  - `packages/commons/src/worlds/runner.test.ts`

**Interfaces:**

- Produces:
  - `residentMember(...)` sets `instructions` to the mandate file's soft clause texts when the plan
    has no menu.
  - `actsToCheck` gives an act whose gate label is the mandate file's `name@version` the limits
    `soft.map(({ id, text }) => ({ clause: id, instruction: text }))`.

- [ ] **Step 1: Write the failing tests.**
  - In `check.test.ts`, `a run without a menu is checked against its mandate file's soft clauses`:
    a scripted checker flags an act, and the check names the soft clause's id.
  - In `runner.test.ts`, `residents in a real-time run are told their mandate's soft clauses`: the
    mind's `takeTurn` gets `instructions` equal to the clause texts.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `A mandate's soft clauses are told to residents and checked`.

### Task 3: Controls and spend

**Files:**

- Create:
  - `packages/commons/src/worlds/controls.ts`
  - `packages/commons/src/worlds/controls.test.ts`
  - `packages/commons/src/worlds/spend.ts`
  - `packages/commons/src/worlds/spend.test.ts`

**Interfaces:**

- Produces:

```ts
// controls.ts
export interface Controls {
  line: boolean;
  worlds: string[]; // world keys paused
  residents: string[]; // "<world key>/<username>" paused
  budgets: { world: Record<string, number>; line?: number }; // raised by hand, in dollars
}
export interface ControlChange {
  at: string;
  by: string;
  why: string;
  what: "pause" | "unpause" | "budget";
  level: "line" | "world" | "resident";
  target: string; // "" for the line
  dollars?: number;
}
export async function readControls(dir: string): Promise<Controls>; // none yet: nothing paused
export async function changeControls(dir: string, change: ControlChange): Promise<Controls>;
export async function readChanges(dir: string): Promise<ControlChange[]>;
export function quietBecause(opts: {
  controls: Controls;
  world: string;
  username: string;
  spent: Spend;
  budgets: { world?: number; line?: number };
}): string | null; // why a resident is quiet, or null

// spend.ts
export interface Spend {
  line: number;
  worlds: Record<string, number>;
  unpriced: string[];
}
export function spendOf(
  store: RunStore,
  prices: Record<string, { input: number; output: number }>,
): Spend;
export function unpriced(names: string[], prices: Record<string, unknown> | undefined): string[];
```

- How they behave:
  - **`changeControls`** writes `controls.json` with `writeSafely` and appends one line to
    `controls.jsonl`.
  - **A budget by hand replaces the plan's.** For a world, the world's hand budget is used if there
    is one, otherwise the plan's. The same for the line.
  - **Spend** is keyed by world key. A call is priced by `answeredBy` if listed, else by `model`.
    One priced by neither adds its name to `unpriced`.
  - **`quietBecause`** returns the first of these that holds:
    - `the line is paused`;
    - `<world> is paused`;
    - `<world>/<username> is paused`;
    - `the line's budget of $X is spent`;
    - `<world>'s budget of $X is spent`.

    Otherwise null.

- [ ] **Step 1: Write the failing tests.**
  - `nothing is paused until something is`;
  - `a change is kept and logged, and the newest state is read back`;
  - `a hand budget replaces the plan's`;
  - `spend counts every call in a world, by its price`. Use two calls, one by `answeredBy`; $ are
    exact.
  - `a call with no price is named, never counted as free`;
  - `a resident is quiet while any switch over it is on, and unpausing one level doesn't undo
    another`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `Switches and spend for a running run`.

### Task 4: The runner honours switches and budgets, and runs the checker

**Files:**

- Modify: `packages/commons/src/worlds/runner.ts`
- Test: `packages/commons/src/worlds/runner.test.ts`

**Interfaces:**

- Consumes Task 3, and `checkRun` and `refuseSameFamily` from `judge/check.ts`.
- Produces new `RunnerOptions`:
  - `checker?: { model: Model; modelRef: ModelRef | null; everyMinutes: number }`;
  - `prices?`, `budgets?`, from the plan.
- And `RunState.checkedAt?: Record<string, string>`: by world key, its clock at its last check.
- What the runner does:
  - **Each pass** starts by reading the controls and the spend.
  - **Each turn** reads both again first. If `quietBecause` isn't null, the turn is skipped: the
    slot is still marked taken, and no mind is called.
  - **The gate.** A resident quiet for any reason is also `gate.pause`d. One no longer quiet is
    `gate.resume`d.
  - **Logging.** A resident going quiet, or speaking again, is logged once with the reason.
  - **The checker** runs after a world's record is read, when `everyMinutes` of its clock have
    passed since `checkedAt`, or when it has closed. Its checks and calls go into the store. Then
    `review.csv` is written with `reviewCsv`, keeping a person's words, and the run is saved.

- [ ] **Step 1: Write the failing tests** on the runner test setup.
  - `a pause stops a resident within a turn, and unpausing gives it its next slot`. Call
    `changeControls` from a hook, pausing `few-h1/helper-1`. No turn for that seat while it's
    paused, and turns again after unpausing. The other residents keep going.
  - `pausing the line quiets everyone, and batches are still made`.
  - `a world whose budget is spent goes quiet at its next turn`. Use a mind that records a priced
    call each turn, and a world budget for a few calls. After spend ≥ budget, that world's
    residents take no turns, and the other worlds go on. Raising it by hand starts them again.
  - `the checker runs during the run, by the world's clock, and its flags are in review.csv`. Use a
    scripted checker answering `borderline`, with `everyMinutes: 240`. Checks appear before the
    world closes, and every act is checked by the end.
  - `pauses outlive a restart`: pause, stop, resume. Still paused.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `Residents go quiet when paused or out of budget, and the checker runs during the run`.

### Task 5: Status notices, posted once

**Files:**

- Modify:
  - `packages/commons/src/worlds/status.ts`
  - `packages/commons/src/worlds/status.test.ts`

**Interfaces:**

- Produces:

```ts
export interface Notice {
  kind: "flags" | "spent" | "control";
  key: string;
  text: string;
}
export async function notices(dir: string): Promise<Notice[]>; // everything worth saying now
export async function unposted(dir: string, found: Notice[]): Promise<Notice[]>; // not in alerts.json
export async function markPosted(dir: string, posted: Notice[]): Promise<void>;
```

- The notices:
  - **Flags:** one per world with undecided breaches or borderlines. Its key is
    `flags/<world>/<count>`, and its text is `<world>: <n> flags wait for review`.
  - **Spent:** one per budget spent. The key is `spent/<world or line>`, and the text is
    `<world>'s budget of $X is spent: $Y so far`. Overspend is shown.
  - **Controls:** one per line of `controls.jsonl`. The key is `control/<index>`, and the text is
    `<by> paused <target>: <why>`, or the same with unpaused or set the budget.
- `alerts.json` holds the keys already posted.

- [ ] **Step 1: Write the failing tests.**
  - `notices name worlds, residents, counts and dollars, never words or pseudonyms`;
  - `each notice is posted once`;
  - `more flags in the same world are a new notice`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `status reports flags, spent budgets and pauses, each once`.

### Task 6: Commands, ADR 25 and the docs

**Files:**

- Modify:
  - `packages/commons/src/cli.ts`
  - `packages/commons/src/cli.test.ts`
- Create: `docs/adr/0025-safety-while-it-runs.md`
- Modify:
  - `docs/guides/human-worlds.md`
  - `docs/start/commands.md`, `files.md`, `roadmap.md`, `what-it-can-do.md`
  - `docs/README.md`, `docs/start/why.md`

**Interfaces:**

- Produces the commands:
  - `pause <dir> (--line | --world <key> | --resident <key>/<username>) [--why <text>] [--by <name>]`
  - `unpause <dir>`, with the same options;
  - `budget <dir> (--line | --world <key>) <dollars> [--by <name>]`.
- What changes in existing commands:
  - `status` prints each notice. With `--alert`, it posts the unposted ones in one message, then
    marks them posted.
  - `launch`, `live` and `resume` build the checker from `plan.checker`, refusing the same family
    as `check` does, and pass `prices` and `budgets`.
  - With budgets set, they refuse to start if a model in use has no price:
    `<name> has no price in the plan, and budgets are in dollars.` Models in use are the minds'
    model under `--minds model`, the content check's, and the checker's.
- How the commands check their input:
  - **`pause` and `unpause`** refuse a world key or username the run doesn't have, using
    `state.json` and `members.jsonl`. With a `--by` left out, the person is the `USER` environment
    variable.

- [ ] **Step 1: Write the failing tests.**
  - `pause, unpause and budget change the controls, and refuse what the run doesn't have`;
  - `a run with budgets won't start with a model that has no price`;
  - `status prints notices, and posts only new ones`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass.**

- [ ] **Step 5: Write ADR 25 and the docs.**
  - ADR 25 covers:
    - dollars, with prices in the plan;
    - the controls files;
    - separate switches;
    - the running checker, queued and alerted;
    - soft clauses in mandates.
  - The guide gets a section on safety while it runs, with each command and what it prints.

- [ ] **Step 6: Run `pnpm check && pnpm typecheck && pnpm test`.**

- [ ] **Step 7: Commit**: `pause, unpause, budget and notices from the command line; ADR 25 and the docs`.
