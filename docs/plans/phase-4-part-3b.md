---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-4, admin-app, live]
created: 2026-12-03
---

# Phase 4, part 3b: the admin app, live: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The person watching a live or human run sees it as it goes, and pauses, unpauses or sets
a budget from the page, with the same effect as the commands.

**Architecture:**

- **The runner** saves what it last saw of each world in `state.json`.
- **The API** has `liveView(dir)`, a pure function over a run folder, behind `GET /live`. It reuses:
  - `health` and `notices`;
  - `readControls` and `spendOf`;
  - `quietBecause`, plus removal by each world's last-seen clock.
- **`POST /controls`** checks a change with `controlProblem`, which moves out of the CLI's
  `switches`, then writes with `changeControls`.
- **The app** shows a live section above the line view, with confirmed actions, and refreshes every
  15 seconds until the run has finished.

**Tech Stack:** As now: React, TanStack Router and Query, Tailwind, Hono, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-phase-4-part-3b-design.md`, with its answers. It's
binding.

## Global Constraints

- No test calls a model or needs Truman 3.
- The page shows no words and no participant pseudonym.
- The Phase 3 protections cover the new POST: its own host only, JSON only, no other origin.
- `GET /live` reads only the folder. No new reads of the machine's clock, except where `health`
  already reads it.
- Sign off commits, and end each with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run
  `pnpm check && pnpm typecheck && pnpm test`, and build the app, before a task is done.

## Review Focus

1. **A control from the page and one from the commands, in the same run,** both land, and both
   readers see both. (Task 2.)
2. **A change refused by the page as the command refuses it:** an unknown world or resident, a
   budget the run can't count, a finished run. (Task 2.)
3. **A write from another site, or one that isn't JSON,** is refused. (Task 2.)
4. **The live view never shows a participant's pseudonym or words.** (Task 2.)
5. **A stray click never writes.** The action is a second, confirmed step. (Task 3.)

---

### Task 1: The runner saves what it saw; the price check and control check become shared

**Files:**

- Modify:
  - `worlds/runner.ts`
  - `worlds/state.ts`: `seen?: Record<string, { state: string; now: string }>`
  - `cli.ts`
- Create:
  - `worlds/checks.ts`, with:
    - `pricesMissing(frozen, flags, env)`;
    - `controlProblem(frozen, state, change, env): string | null`.
- Test:
  - `worlds/runner.test.ts`
  - `worlds/checks.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - `the runner saves each world's state and clock as it last saw them`.
  - In `checks.test.ts`, `controlProblem refuses an unknown world or resident, a budget the run
    can't count, and a finished run`.
  - The CLI's existing pause and budget tests keep passing.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.** Move the checks out of `cli.ts`, and have `switches` call
      `controlProblem`.

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `The runner keeps what it last saw of each world; the control and price checks are shared`.

### Task 2: The live view and the controls API

**Files:**

- Create:
  - `admin/live.ts`
  - `admin/live.test.ts`
- Modify:
  - `admin/server.ts`
  - `admin/types.ts`
  - `admin/server.test.ts`

**Interfaces:**

- Produces the `LiveView` type in `admin/types.ts`:

```ts
interface LiveView {
  health: { state: string; text: string };
  finished: boolean;
  batches: {
    batch: number;
    opensAt: string;
    closesAt: string;
    status: string;
    joinLink: string | null;
  }[];
  worlds: {
    key: string;
    state: string | null;
    seenAt: string | null;
    spent: number;
    budget: number | null;
    paused: boolean;
    removedFrom: string | null;
  }[];
  residents: { world: string; username: string; quiet: string | null }[];
  notices: { kind: string; text: string }[];
  prices: boolean; // whether budgets can be counted
}
```

- Produces `liveView(dir: string, now: Date): Promise<LiveView>`. Its `now` is only for `health`.
- The routes:
  - `GET /api/runs/:run/live`: 404 for a run with no `state.json`.
  - `POST /api/runs/:run/controls`, with `{ what, level, target, dollars?, why, by }`. It checks
    with zod and `controlProblem`, refusing with 400 and the message. On success it writes, and
    answers with the new `LiveView`.

- [ ] **Step 1: Write the failing tests.**
  - `the live view of a run: health, batches with links, worlds with spend, residents quiet and
    why, notices`.
  - `the live view shows no participant pseudonym and no words`.
  - `a resident is removed once its world's last-seen clock passes the plan's time`.
  - `a control from the page lands in the same log as the commands', and both are read back`.
  - `a control is refused for an unknown target, a budget that can't be counted, or a finished
    run`.
  - `a control from another site, or not as JSON, is refused`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, then `pnpm test`.**

- [ ] **Step 5: Commit**: `The admin API shows a run as it goes, and takes pauses and budgets`.

### Task 3: The app: the live section, confirmed actions, refreshing

**Files:**

- Create: `packages/admin/src/components/Live.tsx`
- Modify:
  - `packages/admin/src/api.ts`
  - `pages/LinePage.tsx`
  - `pages/ReviewPage.tsx`
  - `pages.test.tsx`

**Interfaces:**

- `api.live(run)` and `api.control(run, change)`.
- `LiveRun({ view, onAct })` renders the live view.
- `ControlStep({ change, onConfirm, onCancel })` is the confirmation step. It says what will
  happen ("Pause few-h1/helper-1. Its next turn is skipped, and all after, until unpaused.") and
  has Confirm and Cancel.
- Queries use `refetchInterval: 15_000` while the run isn't finished.

- [ ] **Step 1: Write the failing render tests.**
  - `the live section shows health, each batch with its link, each world's spend, and each quiet
    resident's reason`.
  - `an action shows what it will do and waits for confirmation`.
  - `a finished run shows no actions`.

- [ ] **Step 2: Watch them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Watch them pass, build the app, then `pnpm test`.**

- [ ] **Step 5: Commit**: `The admin app shows a run as it goes, and pauses and budgets it, confirmed`.

### Task 4: ADR 27, the docs, and a check in a real browser

**Files:**

- Create: `docs/adr/0027-the-admin-app-live.md`
- Modify:
  - `docs/guides/the-admin-app.md`
  - `docs/guides/human-worlds.md`: watching a run through an SSH tunnel.
  - `docs/start/roadmap.md`, `what-it-can-do.md`

- [ ] **Step 1: Write ADR 27 and the docs.**

- [ ] **Step 2: Run `pnpm check && pnpm typecheck && pnpm test`, and build the app.**

- [ ] **Step 3: In a real browser:**
  1. Launch a short human run on the fake.
  2. Open the admin app on it.
  3. Pause a resident from the page, confirm, and see it quiet.
  4. Then unpause it.

- [ ] **Step 4: Commit**: `ADR 27 and the docs: the admin app, live`.
