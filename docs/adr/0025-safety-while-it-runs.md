# 25. Safety while it runs

## Context

Part 1 of Phase 4 made a run with people last days (ADR 24). Nothing could stop or limit a
resident while it went, short of killing the process. The design promises:

- pause switches for a resident, a world and the line;
- budgets for each world and the line;
- a checker that scores residents' acts against their soft limits, with flags going to a person;
- warnings when residents face people unguarded.

Soft limits came only from a clause menu, and menus stay refused in live and human runs. So a
checker in the pilot would have had nothing to check.

## Decision

- **Soft limits in a mandate file.** A hand-written mandate may have a `soft:` list of clauses,
  each an `id` and its `text` in plain words. Residents are told them as instructions, and the
  checker judges against them. Cedar never sees them. They're part of the mandate's version.
- **Switches, kept in the run folder.**
  - `commons pause` and `commons unpause` take `--line`, `--world <key>` or
    `--resident <key>/<username>`, with a reason and a name. `commons budget` sets a world's or
    the line's budget in dollars, in place of the plan's.
  - They write `controls.json` and add a line to `controls.jsonl`. The runner only reads them.
  - Each switch is its own. A resident is quiet while any one over it is on: the line, its world,
    itself, or a spent budget. Unpausing one never undoes another.
  - A quiet resident takes no turn, so no model is called for it, and the gate refuses its acts.
  - The runner reads the switches before every turn, so a pause holds from the next turn. Being in
    the folder, the switches outlive a restart.
  - A pause stops only residents. Batches still open, and the checker keeps checking.
  - When a pause was made is the machine's time: a person's act, like a review decision.
- **Budgets in dollars, with prices in the plan.**
  - The plan gives each model's price per million tokens, by the name its calls record.
  - Spend is counted again from every call on every turn, so a restart can't get it wrong.
  - With budgets, `validate` refuses a plan that leaves out the price of a model it names. `launch`,
    `live` and `resume` refuse to start if any model in use has no price, flags included. So spend
    is never silently $0.
  - The checker keeps checking after a budget is spent. Its calls still count, so spend can go
    over the budget, and `status` shows by how much.
- **The checker runs during the run.**
  - The plan's `checker` names a model of another family than the residents', and how many minutes
    of a world's clock between checks.
  - The runner checks what's new by then, and once more when a world closes, through the same
    `checkRun` as `check`. Reasons are emptied on withdrawal as they are now.
  - A flag waits in `review.csv` and the admin app's queue for a person. The resident keeps going.
- **`status` says what's new, once.**
  - It lists flags waiting (by world), budgets spent (with dollars), and every change to the
    switches.
  - With `--alert`, it posts the ones not posted before, and remembers them in `alerts.json`.
  - A notice names worlds, resident usernames, counts and dollars, never words or a participant's
    pseudonym.
- **`validate` warns** when residents face people and the plan has no checker, no budget, or no
  `reviewers`.

## Consequences

- **What's for live and human runs only:** pauses, budgets and the running checker. `simulate`
  ignores them.
- **What the admin app gets in part 3:** pause buttons, and a budget field that writes the same
  files.
- **Prices are the researcher's to keep current.** None are built in.
- **Spend is only as complete as the calls recorded.** A model called outside the Long Commons
  (a visiting agent's own) isn't counted.
