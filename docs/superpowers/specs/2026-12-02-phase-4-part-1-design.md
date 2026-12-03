# Phase 4, part 1: runs that last days

## Why

Phase 4 is done when three worlds with real people run for three days. Today a run with real people
(`commons live`) lasts minutes, holds everything in one process, and writes its folder only at the
end. If the process stops, the run is lost, and the residents in worlds full of people go silent
with nobody noticing. A withdrawal is wiped in memory as soon as it's read, but reaches the folder
only when the run ends. This part makes a run that lasts days, survives a restart, opens worlds in
batches with a join link each, and keeps the folder current, withdrawals included.

Part 2 (budgets, pause switches, `validate`'s safety warnings, the checker running during a world)
and part 3 (the admin app live, then the pilot) build on it.

## Goals

- `commons launch <plan> --out <dir>` runs a plan's human worlds (`copies.human`), for as many days
  as the plan says.
  - Without `--yes` it prints the table of the human worlds (arm, values, batch, opening time,
    arrivals close, closing time) and stops. That's the sign-off.
  - With `--yes` it makes the worlds and their join links, and gives residents turns until every
    world has closed.
- **Batches.** `batches: N` splits each arm's human copies over N batches.
  - Every batch has every arm, where the copies allow it.
  - Batch *n* opens `batchEveryHours` after batch *n* − 1.
  - Each batch gets its own join link, with the plan's `fill` rule.
  - The worlds of a batch are made when the batch is near opening, not all at launch, so a batch
    that's weeks away doesn't sit on the platform.
- **Opening times come from the plan.** The first batch opens at the plan's `start`, a real date.
  `launch` refuses a plan whose first batch's opening time has passed.
- **Resident turns** in a human world come every `everyHours` of the world's clock, from the
  residents file, as in simulated worlds. That way an arm's human and simulated copies match. No
  stand-ins, ever.
- **The folder is kept current.**
  - The whole run is saved after every resident turn and every reading of the record. Withdrawals
    are wiped on disk within one turn.
  - Every file is written to a temporary name and then renamed into place, so a crash never leaves
    half a file. That's also what the admin app reads.
- **A restart picks up.** `state.json` holds what the run made: worlds by key, seats (as the
  platform returned them, with their catalog), batches with their join links and opening times, and
  each resident's last turn slot. `commons resume <dir>` reads the folder and `state.json`, makes
  nothing again, and carries on.
  - A missed slot is skipped, not made up.
  - The gate's rate count is rebuilt from `gate.jsonl`.
- **One process per run.** A lock file in the folder holds the process id. `resume` and `launch`
  refuse a folder whose lock belongs to a process that's still alive, and take over a stale one.
- **`commons live` gets the same saving and resume.** Its worlds stay minutes long.

## Non-goals

- Postgres. Hosting in Phase 5 brings the database.
- Budgets, pause switches, the checker during a world, and `validate`'s safety warnings (part 2).
- A live line view or accepting amendments in the admin app (part 3).
- Steering in human worlds. Plans with a clause menu, delegates, owners, norms stand-ins, removal or
  amendments stay refused for human and live copies, as today.
- Recruiting. The platform recruits. The Long Commons hands it a join link per batch.

## Anti-goals

These would make it a failure even if it ran:

- A world or seat made twice after a restart, so a world ends up with two sets of residents.
- A withdrawn person's words left on disk for longer than one turn while the run is going.
- A crash that leaves a run folder that `readRun`, `export` or the admin app can't read.
- Two processes giving the same residents turns.
- Anything the machine's clock decides beyond when to wait and when a batch is made. A world's time
  is the platform's `world.now`.

## Constraints

From `CLAUDE.md`:

- Pseudonyms only.
- No test calls a model or needs Truman 3.
- A live or human world's time is the platform's `world.now`.
- A stand-in only sits in a simulated world.
- Write the test first.
- Each decision gets an ADR.

## Approaches

- **A. Save the whole run after every turn, safely, plus `state.json`.** (Picked.) It builds on the
  run folder, so `readRun`, `export`, `sync`, `check` and the admin app keep working. A crash loses
  at most the turn in hand: the act is on the platform and comes back with the record, but its gate
  row and model call are lost.
- **B. Append every row as it happens, and rebuild on restart.** Nothing is lost, but every part
  that writes a run changes.
- **C. Postgres now.** Turned down: it's hosting's job, in Phase 5, and every command that reads a
  folder would change.

Dominic picked A, and opening times from the plan's start date.

## What Dominic decided

- Part 1 first: runs that last days, before safety and the live admin app.
- Approach A.
- Worlds open at the plan's `start`. Each later batch opens `batchEveryHours` after the one before.

## Left to the builder

- **The names:**
  - the new field: `batchEveryHours`, a number ≥ 0, needed when `batches` > 1;
  - the new commands: `launch` and `resume`;
  - the file: `state.json`.
- **Spreading copies over batches:** copy *c* of an arm goes to batch ⌈c · batches / copies⌉, so
  batches are as even as the copies allow. Every row of the table and of the export carries its
  batch.
- **How far ahead a batch's worlds are made:** at most an hour before it opens. The batch's link is
  printed, and written to `state.json`, as soon as it's made.
- **How the live runner and the launch runner share code:** one runner over a list of worlds, each
  with its own times and turn cadence, is the likely shape.
- **The order of writes:** saving rewrites `record/` file by file, never by removing the folder
  first. A world's record file and the cursor file are each replaced whole.
- **What the folder holds:** `state.json` is in it, and `export` leaves it out. It holds seat ids,
  never a credential: the gate acts for a seat with the study's grant.

## Dominic's answers to the builder check

- **A crash between asking the platform to make something and saving it.** Before each world, seat
  or join link is made, the run notes it in `state.json` (what, for which world key and index), and
  clears the note once the answer is saved. If `resume` finds a note with no answer, it stops and
  names what to look for in the platform's admin. Then the operator says what they found:
  - `resume --made-nothing` means it wasn't made, so the run makes it.
  - `--made <id>` means it was. The run removes that seat (`removeSeat`) or closes that world
    (`closeWorld`) through the contract, then makes it again. The platform returns nothing a seat
    could be rebuilt from, so the run can't adopt it.

  It never guesses. A join link that may have been made is simply made again: a spare link that
  nobody is given does no harm.
- **A batch whose time to be made passed while the run was down** is skipped. `resume` reports it,
  `state.json` marks it skipped, and it never opens. The schedule stays as the plan says. A batch
  counts as missed once its opening time has passed with its worlds not made.

## Calls I made (from the builder check)

- **The gate's act ids after a restart.** Today an act's `clientId` is `<seat>-<count>`, and the
  count starts again at 0 in a new process. The platform would take a resumed run's acts as repeats
  of old ones, and quietly drop them. Rebuilding the count from `gate.jsonl` isn't enough, because
  a crash can lose the row of an act that did reach the platform. So `state.json` counts how many
  times the run has been started (`life`), and an act's id becomes `<seat>-<life>-<count>`. A run
  that's never resumed keeps ids of the same form, all with life 1.
- **`start` keeps one meaning: when the plan's worlds open.** Simulated worlds use it for their
  moved clock, as now. Human batch 1 opens at it for real. A plan with human copies therefore needs
  a `start` in the future to launch. Its simulated copies don't mind, since their clock is their
  own.
- **Batches are only for human copies.** Simulated and live worlds are in no batch. Their `batch`
  is empty in the table and the export.

## Added after approval: restarting by itself, and an alert

Dominic agreed (2026-12-02) that a run with people lives on a server, such as an EC2 instance, and
asked for an automatic restart and an alert by a Slack-style webhook.

- **Restarting.** A systemd unit restarts `commons resume` whenever it stops. `resume` exits with
  code 3 when it needs a person (an unanswered make), and the unit doesn't restart on that code.
- **An alert.** After every pass, the run records the machine's time as its last sign of life.
  `commons status <dir> --alert <webhook-url>`, run from cron, posts the run folder's name and
  what's wrong to the webhook. It posts when the run is waiting for a person, when its process is
  gone, or when there has been no sign of life for too long. Nothing from a world goes in an alert.
- **An instance that dies outright** is covered by AWS, not by code: EC2's automatic recovery, and
  a CloudWatch alarm on the instance's status check sent to the same channel. The guide says how.
