---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-4, human-worlds, batches, resume]
created: 2026-12-02
---

# Phase 4, part 1: runs that last days: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `commons launch` runs a plan's human worlds for days, in batches with a join link each.
The run folder stays current, withdrawals included, and `commons resume` picks a stopped run up
without making anything twice.

**Architecture:**

- **One runner.** A new module, `worlds/runner.ts`, takes over the real-time loop from `live.ts` and
  drives a list of worlds, each with its own times and turn cadence:
  - live worlds: minutes long, a turn every `turnEveryMinutes`, one batch that opens at launch;
  - human worlds: days long, a turn every `everyHours`, in batches that open on the plan's dates.
- **What the runner remembers.** It keeps what it made in `state.json` (`worlds/state.ts`), notes
  each make before asking the platform, and saves the run folder and the state after every turn and
  every reading of the record.
- **Safe saving.** `writeRun` writes each file to a temporary name and renames it into place, and
  never removes `record/` first.
- **Act ids.** The gate's act ids carry the run's `life`, so a resumed run's acts are never taken
  for old ones.

**Tech Stack:** As now: TypeScript on Node 24, Zod, Vitest, Biome, `node:fs/promises`. No new
dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-phase-4-part-1-design.md`. Every requirement and call
there is binding.

## Global Constraints

- No test calls a model or needs Truman 3. Every runner test uses the fake platform on a clock the
  test moves, as `live.test.ts` does now. No test posts to a real webhook.
- A live or human world's time is the platform's `world.now`. The machine's clock, through the
  runner's injected `now()`, may only decide four things: when to wait, when a batch's worlds are
  made, whether a batch or launch is late, and the run's last sign of life (`state.alive`), which
  only `status` reads.
- An alert carries the run folder's name and what's wrong. It never carries words, usernames or
  pseudonyms from a world.
- A stand-in is never seated in a human or live world.
- Pseudonyms only. `state.json` holds seats as the platform returned them, and no credential.
- `export` never reads `state.json` or the lock file.
- Plain words in docs and comments.
- Sign off every commit with `git commit -s`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run `pnpm check && pnpm typecheck && pnpm test` before calling a task done.

## Review Focus

1. **A restart partway through seating a world.** Some residents are saved and the next one's note
   is open. `resume` must refuse until told, then seat only the missing ones. It must never give the
   world a second set. (Task 5, test `a world half seated is finished, not seated again`.)
2. **A withdrawal reaches the folder within one pass.** After the next reading of the record,
   `readRun(dir)` holds nothing by the withdrawn person. (Task 4, test
   `a withdrawal is wiped on disk at the next save`.)
3. **The admin app or `export` reading while the run saves.** No read ever fails or sees half a file.
   (Task 2, test `a run read while it is being written is always whole`.)
4. **Act ids across lives.** A resumed run's first act gets a new id, and the fake platform carries
   it out rather than answering with an old act. (Task 3, and Task 5's
   `a resumed run's acts happen`.)
5. **A batch late because the run was down** is skipped and reported, never made, and the run
   still ends when every other world has closed. (Task 5, test `a batch missed while down is
   skipped`.)

---

### Task 1: Batches in the plan, the table and the export

**Files:**

- Modify:
  - `packages/commons/src/plan/schema.ts`: `batchEveryHours`, and the comment on `batches`.
  - `packages/commons/src/plan/load.ts`: the checks.
  - `packages/commons/src/plan/table.ts`: `batch` on rows, the opening times of human rows, and a
    `batch` column in `formatTable`.
  - `packages/commons/src/plan/warnings.ts`: drop "human worlds aren't built yet".
  - `packages/commons/src/export/export.ts`: the `batch` column.
- Test:
  - `packages/commons/src/plan/table.test.ts`
  - `packages/commons/src/plan/load.test.ts`
  - `packages/commons/src/export/export.test.ts`

**Interfaces:**

- Produces:
  - `WorldRow.batch?: number`, set only on human rows, counted from 1.
  - The plan field `batchEveryHours: number` (≥ 0, default 0).
  - `table()` gives human rows their own times:
    - `opensAt` = `start` + (batch − 1) · `batchEveryHours` hours;
    - `arrivalsCloseAt` and `closesAt` follow from `opensAt`, as for any row.

- [ ] **Step 1: Write the failing tests.**
  - In `table.test.ts`, `human copies are spread over batches, each opening batchEveryHours after
    the last`: two arms, `copies: { simulated: 0, human: 3 }`, `batches: 2`,
    `batchEveryHours: 48`, `start: 2027-03-01T12:00:00Z`.
    - Each arm's copies 1 and 2 are batch 1, and copy 3 is batch 2. That's ⌈c · batches / copies⌉.
    - Batch 2's `opensAt` is `2027-03-03T12:00:00.000Z`.
    - Simulated and live rows have no `batch`.
  - In `table.test.ts`, `the table shows each human world's batch`: `formatTable` has a `batch`
    column. It's blank for simulated rows.
  - In `load.test.ts`:
    - `more than one batch needs batchEveryHours`: problem
      `plan: batchEveryHours: a plan with more than one batch needs the hours between them.`
    - `more batches than human copies is refused`: problem
      `plan: batches: there are more batches than human copies of an arm, so some batch would be empty.`
  - In `load.test.ts`, `human copies are refused for what only runs simulated`. One case each for a
    clause menu, delegates, and an arm its owners steer. Norms, removal and amendments already have
    checks. Each names what it refuses and says human worlds run without
    it.
  - In `export.test.ts`, `the export's batch is the world's, blank for a world in none`.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/plan packages/commons/src/export`
      Expected: the new tests fail (no `batch`, no such problems).

- [ ] **Step 3: Implement.**
  - The schema field and the load checks.
  - `batch` and the times in `table()`.
  - The `formatTable` column.
  - In the export, `batch: world.batch ?? ""`. Change the codebook text to "Which batch of
    recruitment this human world was in, from 1. Blank for a simulated or live world."
  - Remove the "aren't built yet" warning.

- [ ] **Step 4: Run them and watch them pass, then the whole suite.**
      Run: `pnpm vitest run packages/commons/src/plan packages/commons/src/export && pnpm test`
      Expected: PASS.

- [ ] **Step 5: Commit**: `Human worlds come in batches, each opening on the plan's schedule`.

### Task 2: Saving a run safely

**Files:**

- Modify: `packages/commons/src/store.ts` (`writeRun`).
- Test: `packages/commons/src/store.test.ts`.

**Interfaces:**

- Produces:
  - `export async function writeSafely(path: string, text: string): Promise<void>` in `store.ts`.
    It writes `<path>.<pid>.tmp`, then renames it onto `path`.
  - `writeRun` uses `writeSafely` for every file. It writes `record/<world>.jsonl` file by file and
    removes only `record/` files whose world isn't in the store, after the rest is written. It never
    touches `state.json` or the lock file.

- [ ] **Step 1: Write the failing tests.**
  - `a run read while it is being written is always whole`: write a run with records, then start 20
    `writeRun` calls on the same folder. Alongside, call `readRun` in a loop until they finish. Every
    read resolves, with the same number of events.
  - `writing a run leaves no temporary files, and keeps state.json`: put a `state.json` in the
    folder, `writeRun`, and expect it unchanged and no `*.tmp` under the folder.
  - `a failed write leaves the old file whole`: make `writeSafely`'s rename fail (the target's
    folder is read-only, or the test passes a path whose parent is a file). Expect the old content
    and a rejected promise.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/store.test.ts`
      Expected: the concurrent-read test fails (ENOENT while `record/` is removed), and the others fail
      because `writeSafely` doesn't exist.

- [ ] **Step 3: Implement `writeSafely`, and use it in `writeRun`.**

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**
      Expected: PASS.

- [ ] **Step 5: Commit**: `A run is saved a file at a time, so a reader or a crash never sees half of it`.

### Task 3: Act ids that carry the run's life

**Files:**

- Modify: `packages/commons/src/gate/gate.ts`.
- Test: `packages/commons/src/gate/gate.test.ts`.

**Interfaces:**

- Produces:
  - `createGate` takes `life?: number`, default 1.
  - An act's `clientId` is `` `${seat.id}-${life}-${String(calls).padStart(6, "0")}` ``.
  - `admit(seat, mandate)` seeds the seat's rate count from `store.gate`: the `at` of every row with
    `seatId === seat.id`, `kind === "act"` and `allowed`. A resumed gate then counts acts from before
    the restart.

- [ ] **Step 1: Write the failing tests.**
  - `a second life's acts get new ids, and the platform carries them out`. One fake platform. Gate A
    (life 1) admits a seat and makes one post. Gate B (life 2), over the same store and seat, makes
    another post. The record holds two posts.
  - `a gate let in again counts the acts it made before`. Use a mandate that allows one act an hour.
    Gate A makes one act. Gate B, same store, admits the same seat, and its next act within the hour
    is refused by the mandate's rate.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/gate`
      Expected: one post in the record (the same client id), and the second act allowed.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**
      Expected: PASS.

- [ ] **Step 5: Commit**: `The gate's act ids carry the run's life, and a seat let in again keeps its count`.

### Task 4: The runner, its state, and launch

**Files:**

- Create:
  - `packages/commons/src/worlds/state.ts`
  - `packages/commons/src/worlds/runner.ts`
  - `packages/commons/src/worlds/runner.test.ts`
  - `packages/commons/src/worlds/state.test.ts`
- Modify:
  - `packages/commons/src/worlds/live.ts`: it becomes a thin call to the runner.
  - `packages/commons/src/worlds/manager.ts`: export `seatResident`, taken out of `seatMembers`, which
    keeps calling it.

**Interfaces:**

- Consumes:
  - Task 1's `WorldRow.batch` and human times;
  - Task 2's `writeSafely` and `writeRun`;
  - Task 3's `createGate({ life })`.
- Produces, in `state.ts`:

```ts
export interface RunState {
  /** How many times this run has been started: 1 at launch, plus one per resume. */
  life: number;
  mode: "live" | "human";
  batches: {
    batch: number;
    opensAt: string;
    arrivalsCloseAt: string;
    closesAt: string;
    status: "waiting" | "made" | "skipped";
    joinLink: string | null;
  }[];
  /** Every world made, by its row key. */
  worlds: Record<string, { worldId: string }>;
  /** Every seat made, by world key, then by its resident index. */
  seats: Record<string, Record<number, Seat>>;
  /** By world key, the last turn slot each resident took. */
  taken: Record<string, number[]>;
  /** What was being made when the run last stopped, if its answer wasn't saved. */
  making: { what: "world" | "seat" | "link"; key: string; index?: number } | null;
  /** The machine's time at the end of the last pass. Only `status` reads it. */
  alive: string | null;
  /** Set when every world has closed or been skipped: the run is over. */
  finished: boolean;
}
export async function readState(dir: string): Promise<RunState>;
export async function saveState(dir: string, state: RunState): Promise<void>; // writeSafely
export async function takeLock(dir: string, pid?: number): Promise<() => Promise<void>>;
```

- `takeLock` writes `run.lock` holding the process id. It refuses with
  `Another process (<pid>) is running this run. Stop it first.` when that pid is alive
  (`process.kill(pid, 0)`), and takes over a stale lock. It returns the release function.
- Produces, in `runner.ts`:

```ts
export async function runWorlds(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  store: RunStore;
  minds: { resident: Mind };
  dir: string;
  state: RunState;
  policy?: PolicyEngine;
  content?: ContentCheck;
  now?: () => Date;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** Called once a batch's link is made. */
  onLink?: (batch: { batch: number; joinLink: string; opensAt: string; closesAt: string }) => void;
}): Promise<{ stillOpen: string[]; lost: string[]; skipped: number[] }>;
export function newState(frozen: FrozenPlan, mode: "live" | "human", now: Date): RunState;
```

- `newState` for `live` is one batch, opening `leadSeconds` after `now`, with the live times.
- `newState` for `human` is one batch per batch number, with the table's times.
- The runner's behaviour:
  - **Making a batch.** A batch is made when the machine's `now()` is within an hour of its
    `opensAt`, or at once for live. For each world, then each resident index not yet in
    `state.seats`:
    1. set `state.making` and `saveState`;
    2. call `makeWorld` or `seatResident`;
    3. record the answer, clear `making`, and `saveState`.

    Then the same for the link. The run log and `onLink` get the link.
  - **A late batch.** One whose `opensAt` has passed while it's still `waiting` is marked `skipped`
    and logged as `Batch <n> was due to open at <time> and wasn't made, so it's skipped.`
  - **Turns.** A resident's slot is counted from its world's `opensAt` by the world's clock. The
    cadence is `live.turnEveryMinutes` for live and `residents.everyHours` for human. The spread over
    residents and "a missed slot is skipped" are as in `live.ts` today.
  - **Saving.** After every turn and every `readRecord`, the runner does `writeRun(store, dir)`, then
    `saveState`.
  - **The end.** The run ends when every batch is skipped, or made with all its worlds closed or
    lost, and sets `finished`. It also ends when stopped, without setting it.
  - **A sign of life.** Each pass ends by setting `alive` to `now()` and saving.
  - **Waiting.** It sleeps until the next due turn, the next batch to make, or a world's close,
    whichever comes first, capped at `LONGEST_WAIT_MS` as now.
  - **Unchanged from `live.ts`:** the retries (`steady`, `patient`) and the platform check.
- Also produces `export async function launchHuman(opts): Promise<…>`. It refuses with
  `The first batch was due to open at <time>, which has passed. Give the plan a later start.` when
  batch 1's `opensAt` ≤ `now()`. It takes the lock, writes `plan.json` and a `newState(…, "human")`,
  then calls `runWorlds`. `runLive` becomes `newState(…, "live")` plus `runWorlds`, with the same
  options and results as today plus `dir`.

- [ ] **Step 1: Write the failing tests.** All in `runner.test.ts`, on a human copy of the example
      plan (`copies: { simulated: 0, human: 2 }`, `batches: 2`, `batchEveryHours: 24`, `days: 2`,
      `start` 2 hours after the test clock). Use the `setUp` pattern from `live.test.ts`, with a temp
      `dir`.
  - `launch makes each batch within an hour of its opening, with a link each`. Batch 2's worlds
    don't exist on the platform until its hour. `onLink` fires twice, with different links.
  - `residents take turns every everyHours of the world's clock, and only residents are seated`.
  - `the folder is current after every turn`. Inside the mind's `takeTurn`, `readRun(dir)` already
    holds the turns before.
  - `a withdrawal is wiped on disk at the next save`. A person joins through the fake, posts, then
    withdraws. After the next pass, `readRun(dir)` has no event by them.
  - `every make is noted before it's asked for`. Wrap the client so `makeSeat` reads `state.json`
    and sees `making` set to that seat. After it returns, `making` is null.
  - `launch refuses a plan whose first batch has passed, and makes nothing`.
  - `the run ends when every world of every batch has closed, and releases the lock`.
  - `two runs can't hold one folder`: in `state.test.ts`, `takeLock` twice with a live pid is
    refused. A lock with a dead pid is taken over.
  - Keep every test in `live.test.ts` passing. They pass a temp `dir` now.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/worlds`
      Expected: the new tests fail (no `runner.ts`). The live tests still pass.

- [ ] **Step 3: Implement `state.ts`, then `runner.ts`.** Move the loop out of `live.ts`, and point
      `runLive` at it.

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**
      Expected: PASS, the live tests included.

- [ ] **Step 5: Commit**: `One runner for real-time worlds: batches, saving as it goes, and a note before each make`.

### Task 5: Resume

**Files:**

- Modify: `packages/commons/src/worlds/runner.ts`.
- Test: `packages/commons/src/worlds/runner.test.ts`.

**Interfaces:**

- Produces:

```ts
export async function resumeRun(
  opts: Omit<Parameters<typeof runWorlds>[0], "store" | "state" | "frozen"> & {
    /** What the operator found for an unanswered make: nothing made, or the id it got. */
    making?: { madeNothing: true } | { made: string };
  },
): Promise<Awaited<ReturnType<typeof runWorlds>>>;
export class Unsure extends Error {} // an unanswered make, with no word from the operator
```

- What `resumeRun` does:
  1. Takes the lock.
  2. Reads `readRun(dir)` and `readState(dir)`.
  3. If `state.making` is set and `opts.making` isn't, throws `Unsure`:

     > The run stopped while making `<what>` `<key>`[ resident `<index+1>`]. Look in the platform's
     > admin. If it isn't there: `commons resume <dir> --made-nothing`. If it is: `commons resume
     > <dir> --made <id>`, and the run removes it and makes it again.

  4. With `made: id`: `removeSeat(id)` for a seat, or `closeWorld(id)` for a world. Then it clears
     `making`.
  5. Sets `life += 1` and saves.
  6. Builds the gate with that life, and `admit`s every saved seat with the plan's mandate.
  7. Rebuilds each `Member` from `store.members` and `state.seats`.
  8. Calls `runWorlds`, which carries on making whatever is missing.

- [ ] **Step 1: Write the failing tests.** These are on the Task 4 setup. Stop the run with the
      abort signal, or by throwing from a wrapped client, then `resumeRun` on the same `dir` and
      platform.
  - `a resumed run makes nothing again and carries on`: stop after batch 1 is made. Resume. Batch 1
    keeps its worlds and seats (same ids), and batch 2 is made in its hour.
  - `a resumed run's acts happen`: the first post after resuming is in the record.
  - `a world half seated is finished, not seated again`. Wrap the client so the second
    `makeSeat` of a world throws a network error after the fake has made it. Resume with no
    `making`: `Unsure` names that world and resident 2. Resume with `{ made: <its seat id> }`: that
    seat is removed on the fake, and the world ends with exactly the plan's number of resident
    seats not removed.
  - `--made-nothing seats the missing resident`: same setup, but the throw comes before the fake
    makes the seat. Resume with `{ madeNothing: true }`. The world gets exactly the plan's number.
  - `a batch missed while down is skipped`: stop before batch 2's hour, move the clock past its
    `opensAt`, and resume. Batch 2 is `skipped` in `state.json`, never made, and in `skipped`. The
    run ends when batch 1's worlds close.
  - `a missed turn slot is skipped, not made up`: resume after three slots have gone by. Each
    resident takes one turn, not three.
  - `a live run resumes too`: one live world, stopped and resumed.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/worlds/runner.test.ts`
      Expected: the new tests fail (no `resumeRun`).

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**
      Expected: PASS.

- [ ] **Step 5: Commit**: `A stopped run picks up where it was, and asks rather than guesses about an unanswered make`.

### Task 6: Restarting by itself, and telling someone when it's stuck

**Files:**

- Create:
  - `packages/commons/src/worlds/status.ts`
  - `packages/commons/src/worlds/status.test.ts`
  - `packages/commons/src/worlds/service.ts`, which writes a systemd unit
- Modify: `packages/commons/src/worlds/runner.ts`, so `Unsure` carries an exit code.

**Interfaces:**

- Consumes Task 4's `RunState` (`alive`, `finished`, `making`) and the lock file.
- Produces:

```ts
export type Health =
  | { state: "running"; alive: string }
  | { state: "finished" }
  | { state: "waiting-for-you"; why: string } // an unanswered make, or a stop with no lock held
  | { state: "quiet"; alive: string | null; minutes: number }; // no sign of life for too long
export async function health(
  dir: string,
  opts: { now: Date; quietMinutes: number },
): Promise<Health>;
export async function alert(
  url: string,
  text: string,
  fetch?: typeof globalThis.fetch,
): Promise<void>;
export function systemdUnit(opts: { dir: string; command: string; user: string }): string;
export const NEEDS_A_PERSON = 3; // resume's exit code when it stops with Unsure
```

- How they behave:
  - **`health`**
    - The run is `waiting-for-you` when `making` is set and no live process holds the lock.
    - It's `quiet` when the lock's process is dead and the run isn't finished. It's also `quiet`
      when `alive` is older than `quietMinutes`, which catches a run that hangs.
  - **`alert`** POSTs `{"text": "<run folder name>: <state and why>"}` as JSON. It's the shape a
    Slack incoming webhook takes. A failed post throws, so `status` exits non-zero and cron mails
    its owner.
  - **`systemdUnit`** gives a unit with:
    - `ExecStart` running `resume`;
    - `Restart=always` and `RestartSec=30`;
    - `RestartPreventExitStatus=3`, so a run waiting for a person isn't restarted in a loop;
    - `WorkingDirectory` set to the repository.

- [ ] **Step 1: Write the failing tests** in `status.test.ts`:
  - `a run with a fresh sign of life and a live lock is running`;
  - `a finished run is finished`;
  - `an unanswered make with no process is waiting for you, and says what to look for`;
  - `a dead process, or no sign of life for longer than quietMinutes, is quiet`;
  - `an alert posts the folder name and the trouble, and nothing from a world`. Use an injected
    `fetch`. The body has no pseudonym or username from the run.
  - `the systemd unit restarts the run, except when it needs a person`.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/worlds/status.test.ts`
      Expected: fail (no module).

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them and watch them pass, then `pnpm test`.**
      Expected: PASS.

- [ ] **Step 5: Commit**: `A run says whether it's healthy, alerts a webhook when it isn't, and comes with a service that restarts it`.

### Task 7: The commands, an ADR and the docs

**Files:**

- Modify:
  - `packages/commons/src/cli.ts`
  - `packages/commons/src/cli.test.ts`
- Create:
  - `docs/adr/0024-runs-that-last-days.md`
  - `docs/guides/human-worlds.md`
- Modify:
  - `docs/start/roadmap.md`, `commands.md`, `files.md`, `what-it-can-do.md`
  - `README.md`
  - `docs/guides/the-admin-app.md`: one line, that a run being written is read whole.

**Interfaces:**

- Consumes `launchHuman`, `resumeRun`, `Unsure` and `runLive`.
- Produces the commands:
  - `launch <plan> --out <dir> [--yes] [--minds script|model] [--platform-url <url>]
    [--content-check <model>] [--base-url <url>]`
  - `resume <dir> [--made-nothing | --made <id>] [same flags]`
  - `status <dir> [--alert <webhook-url>] [--quiet-minutes N]` (default 30)
  - `launch … --service` prints the systemd unit for the run, and how to install it.
- How they behave:
  - **`launch` without `--yes`** prints the warnings and the human rows of `formatTable`. It ends
    with `Read the table. To launch it, run this again with --yes.` and exits 0, making nothing.
  - **`launch` and `resume` together:**
    - They use the same content-check rule as `live`: never `script`.
    - They print each batch's link as it's made: `Batch <n> opens at <opensAt>. Anyone who follows
      this link is a person in the study: <url>`.
    - On ctrl-c they stop after the turn in hand, as `live` does.
    - When stopped early, they say `To carry on: commons resume <dir>`.
  - **`Unsure`** becomes a `Stop`, with its message, and exit code `NEEDS_A_PERSON` (3).
  - **`status`** prints the health in one line.
    - It exits 0 when the run is running or finished, and 1 otherwise.
    - With `--alert`, it posts only when the run isn't healthy.
    - It's meant to be run from cron every five minutes.
  - **`live`** now writes as it goes, and can be resumed.
  - **`--made-nothing` with `--made`** is refused.

- [ ] **Step 1: Write the failing tests** in `cli.test.ts`, on the fake platform:
  - `launch without --yes prints the human table and makes nothing`.
  - `launch refuses a script content check`.
  - `launch with --yes runs a short human line to its end, printing a link a batch`. Use a plan with
    `days: 0.05` and `start` a minute ahead, with an injected clock if `Io` allows. Otherwise use
    the runner's tests and check only the messages here.
  - `resume with both --made and --made-nothing is refused`.
  - `resume that needs a person exits 3`.
  - `status of a finished run exits 0 and alerts nobody; of a quiet one, exits 1 and alerts`.
    Inject `fetch` through `Io`.
  - `resume of a folder with no state.json says it isn't a run made by launch or live`.

- [ ] **Step 2: Run them and watch them fail.**
      Run: `pnpm vitest run packages/commons/src/cli.test.ts`
      Expected: the new tests fail (unknown command).

- [ ] **Step 3: Implement the commands and the USAGE lines.**

- [ ] **Step 4: Run them and watch them pass.**

- [ ] **Step 5: Write ADR 24 and the docs.**
  - ADR 24 covers the decisions:
    - save after each turn;
    - `state.json` and the note before each make;
    - `life` in act ids;
    - batches made an hour ahead;
    - missed batches skipped;
    - start dates from the plan;
    - Postgres waits for hosting.
  - The guide walks through:
    - `validate`, `launch` without `--yes`, then `launch --yes`;
    - leaving it running (a terminal multiplexer or a service);
    - `resume` after a crash, and how to answer an `Unsure`;
    - `sync` before `export`.
  - The guide also covers running it on an EC2 instance:
    - the run folder on the EBS volume, not instance storage;
    - installing the unit from `launch --service`;
    - cron for `commons status --alert`;
    - EC2's automatic recovery, and a CloudWatch alarm on the instance's status check sent to the
      same Slack channel, for an instance that dies outright;
    - optionally, running `status` from a second place.
  - ADR 24 also covers the restart and the alert.
  - The roadmap marks Phase 4 part 1 done and lists parts 2 and 3.

- [ ] **Step 6: Run the full check.**
      Run: `pnpm check && pnpm typecheck && pnpm test`
      Expected: all pass.

- [ ] **Step 7: Commit**: `launch and resume: human worlds for days, in batches, from the command line`.
