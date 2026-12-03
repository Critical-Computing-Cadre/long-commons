# Phase 4, part 2: safety while it runs

## Why

Part 1 made a run with real people last days and survive a restart. Nothing can yet stop or limit a
resident while that run is going, apart from killing the whole process. The design promises:

- pause switches at three levels;
- a budget for each world and for the line, after which residents go quiet;
- a checker scoring residents' acts against their soft limits, with flags going to a person;
- `validate` warning when a plan puts residents in front of people with no checker, no budget, or
  nobody named to review.

All of this has to work before the pilot (part 3), where people read what residents write for
three days.

## Goals

- **Pausing while it runs.**
  - `commons pause <dir>` and `commons unpause <dir>` take one of:
    - `--line`
    - `--world <key>`
    - `--resident <world key>/<username>`

    with an optional `--why <text>` and `--by <name>`.
  - They work on a running run, from another shell on the same server.
  - A paused resident gets no turns, so no model is called for it. Its acts are refused at the
    gate, and leave a row.
  - Unpausing gives it turns again from its next slot. A slot missed while paused is skipped.
- **Budgets in dollars.**
  - The plan gives each model's price, in dollars per million input and output tokens.
  - It gives a budget for each world and one for the line.
  - Every model call in a world counts toward that world's and the line's spend: its residents,
    its content check, and its checker.
  - When a world's budget is spent, its residents go quiet. When the line's is spent, every
    resident does. They stay quiet until a person raises the budget, by `commons budget <dir>
    --world <key> <dollars>` or `--line <dollars>`.
- **The checker during a world.**
  - The plan names a checker model and how often it runs.
  - The runner checks resident acts it hasn't checked yet, at most that often by the world's clock.
    It writes `checks.jsonl` and `review.csv` as `check` does now.
  - The checker must be another family from the residents, as now.
  - A flag waits in the review queue for a person. The resident keeps going.
- **Telling someone.**
  - `commons status <dir> --alert <url>` also posts, once each, when:
    - new flags are waiting (how many, and in which world);
    - a world's or the line's budget is spent;
    - something is paused or unpaused.
  - A notice carries the folder name, world keys, usernames of residents, counts and dollars. It
    never carries words from a world, or a person's pseudonym.
- **`validate` warns** when residents face people (live or human copies) and the plan has:
  - no checker;
  - no budget;
  - no `reviewers`, the names of the people who review flags.

## Non-goals

- Pause buttons, a live line view, or changing a budget in the admin app (part 3).
- A flag pausing a resident by itself. Dominic chose a queue and an alert.
- Prices built into the code. They go stale, so they live in the plan.
- Budgets for simulated runs. They're allowed, but only warned about where people are.

## Anti-goals

- **A resident that keeps writing after it was paused,** or after its budget ran out, for more
  than the turn in hand.
- **A pause that doesn't outlive a restart.** Pauses and budgets are read from the folder, so
  `resume` keeps them.
- **An alert that carries words from a world,** or a participant's pseudonym.
- **The checker's spend silencing a world.** The checker keeps checking after a budget is spent.
  Its calls still count, so spend can go past the budget, and the report says by how much.
- **Anything a result depends on read from the machine's clock.** A pause takes effect at the next
  turn, by the world's clock. When a pause was made is the machine's time, like a review decision:
  a person's act, not part of a world.

## Constraints

- **Runs and tests:**
  - Everything runs on the folder and `state.json` from part 1.
  - No test calls a model or needs Truman 3.
  - The fake platform, and a test clock, as in the runner's tests.
- **Rules from `CLAUDE.md`:**
  - pseudonyms only;
  - a soft limit is never sent to Cedar;
  - write the test first;
  - an ADR for the decisions.

## Approaches

Dominic chose these, and each was the recommended one:

- **Budgets in dollars**, with each model's price in the plan, counted over every call in a world.
  The other way was tokens. They need no prices, but one model's token costs a different amount
  from another's, and grants are in dollars.
- **Pausing by commands now.** They write a controls file in the run folder, which the runner reads
  every pass. Part 3's admin app writes the same file. The other way was waiting for the admin app,
  which would leave the pilot's first test runs with no switch.
- **A flag is queued, and an alert sent.** The resident keeps going. The other ways were a queue
  only, where nobody is told, and pausing the resident until a person decides, where a false flag
  silences a study world.

## Calls I made

- **The plan's fields:**

  ```yaml
  prices:                       # dollars per million tokens, by the model's name in calls
    claude-opus-5-5: { input: 15, output: 75 }
  budgets: { world: 20, line: 100 }   # dollars
  checker: { model: openai-compatible:<name>, everyMinutes: 60 }
  reviewers: [Dominic, Drew]
  ```

  - **Prices:** `validate` refuses a plan with budgets that leaves out the price of a model it uses.
    That's the residents' model, the content check's and the checker's. A call made under a
    different name (`answeredBy`, after a fallback) is priced by that name if it's listed, and by
    the asked model's price otherwise.
  - **The checker's address:** `checker` takes `--base-url` from the run's flags, as `check` does.
- **The controls file is the state of the switches.**
  - `controls.json` holds what's paused and the budgets raised by hand.
  - `controls.jsonl` adds one line per change, with what, who, why, and when by the machine's
    clock.
  - Only the commands write them, each file replaced whole. The runner only reads them.
  - The export gets a `controls` table in part 3, not now.
- **When the runner sees a change:** at the start of every pass, and before each turn. So a pause
  takes effect within one turn.
- **A pause at the gate,** not on the platform. The resident never holds a credential, so the gate
  is the switch. It's the same `gate.pause` that recalls use.
- **What counts as spent:** the sum over a world's calls of input and output tokens times their
  prices. Spend is counted again from `calls.jsonl` on every pass, not kept as a running total, so a
  restart can't get it wrong.
- **When the checker runs:** after a pass's reading of the record, once `everyMinutes` of a world's
  clock have passed since that world was last checked, and once more when the world closes.
- **How `status` remembers what it posted:** `alerts.json` in the run folder. `status` alone writes
  it.

## Left to the builder

- **How the runner reads the controls:** a small `controls.ts` with read, write and apply, beside
  `state.ts`.
- **The order of notices** in one alert, and their wording, within the rule against words and
  pseudonyms.
- **How the checker's run-time loop shares code with `checkRun`:** `toCheck` already finds acts not
  yet checked.

## Answers to the builder check

- **Soft limits come from the mandate file** (Dominic, 2026-12-02). A hand-written mandate gains an
  optional `soft:` list of clauses, each an `id` and a `text` in plain words. Residents are told
  them as instructions, as a menu's soft choices are now. The checker judges acts against them.
  Cedar never sees them. A mandate's version covers its soft clauses, so changing them is a new
  version. Without this, nothing in a real-time run has soft limits, since clause menus stay
  refused there.
- **Prices match the model's name as each call records it:** the bare name, such as
  `claude-opus-5-5`, whether the call was asked of it or answered by it. With budgets in the
  plan, `launch`, `live` and `resume` refuse to start if a model in use has no price. That includes
  a model named by a flag, since `validate` can't see flags. Spend is never silently $0.
- **Pauses, budgets and the running checker are for live and human runs.** `simulate` ignores
  them, and `validate` warns only where residents face people.
- **`commons budget --world <key> 30` sets that world's budget to $30.** It doesn't add $30.
  `status` reports spend against each budget, with any amount over, and so does the alert when a
  budget is spent.
- **What a pause stops:** only residents' turns. Batches are still made and opened, since people
  may arrive, and the checker keeps checking. The levels are separate switches. A resident is quiet
  while any one is on: the line, its world, itself, or a spent budget for its world or the line.
  Unpausing one level never overrides another.
