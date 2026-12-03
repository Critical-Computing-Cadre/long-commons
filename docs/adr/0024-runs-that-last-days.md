# 24. Runs that last days

## Context

Phase 4 is done when three worlds with real people run for three days. Until now a run in real
time (`live`) lasted minutes, held everything in one process, and wrote its folder only at the end.
If the process stopped, the run was lost, and residents in worlds full of people went silent with
nobody told. Batches were read from the plan and never used. The design names Postgres for a run's
data. Phase 5 brings hosting, where a database belongs.

## Decision

- **Human worlds come in batches.** `batches` splits each arm's human copies as evenly as the copies
  allow: copy c goes to batch ⌈c · batches / copies⌉. Batch 1 opens at the plan's `start`, a real
  date, and each batch after it `batchEveryHours` later. Each batch has its own join link with the
  plan's `fill`. Simulated and live worlds are in no batch. Plans that ask for what only runs
  simulated (a clause menu, delegates, owners, norms stand-ins, removal, amendments) are refused
  for human copies.
- **`commons launch`** prints the human worlds' table, and runs them only with `--yes`. It refuses
  a plan whose first batch was due to open already. A batch's worlds are made at most an hour
  before it opens, so a batch weeks away doesn't sit on the platform.
- **One runner** drives live and human worlds. A resident's turn comes every `turnEveryMinutes` in
  a live world, and every `everyHours` of the world's clock in a human one, as in a simulated world
  of the same arm.
- **The run folder is saved after every turn and every reading of the record.** Each file is
  written to a temporary name and renamed into place, so a reader (the admin app, `export`) or a
  crash never meets half a file. A withdrawal reaches the folder at the next save. A crash loses at
  most the turn in hand: the act is on the platform and comes back with the record, but its gate row
  and model call are lost. Postgres waits for hosting.
- **`state.json` holds what the run made:** worlds, seats as the platform returned them, batches
  and their links, and each resident's last turn. It holds no credential: the gate acts for a seat
  with the study's grant. Before each world, seat or link is made, the run notes it there, and
  clears the note once the answer is saved.
- **`commons resume`** picks a stopped run up, making nothing twice, and carries on.
  - **Missed turns:** a turn slot missed while the run was down is skipped, not made up.
  - **Missed batches:** a batch none of whose worlds were made by its opening is skipped and
    reported.
  - **An unanswered make:** if the run stopped between asking the platform to make a world or seat
    and saving the answer, `resume` stops and asks. The platform has no way to list what it made,
    so a guess could leave a silent resident in a world with people. `--made-nothing` says nothing
    was made. `--made <id>` says it was: the run removes that seat, or closes that world, and makes
    it again. A seat made again has a new username, since a removed seat keeps its own. A link
    that may have been made is simply made again: a spare one nobody is given does no harm.
  - **Act ids:** each act's id carries the run's `life`, the number of times it has been started.
    Without it, a resumed run's acts would reuse old ids, and the platform would take them for acts
    it already did. A seat let in again counts the acts it made before toward its rate.
- **One process a run.** `run.lock` holds the process's id and when the machine started. Another
  process is refused while that one is alive. A lock left by a dead process, or by one from before
  the machine restarted, is taken over. `check`, `code` and `sync` refuse a run that's still going.
- **A turn's slot is saved before the turn,** so a crash during it loses the turn rather than
  repeat it.
- **A batch with no link by its opening is skipped,** and any of its worlds made so far are closed:
  nobody can be in them.
- **`resume` carries on as the run was started:** the flags given to `launch` or `live` are kept in
  `state.json`, and different ones are refused. Its minds and content check record into the run's
  own store, so every model call is saved. `--made` refuses an id the run already holds.
- **A run restarts by itself and says when it's stuck.** `launch --service` readies the run and
  prints a systemd unit that runs `resume` with Node by its full path, and stops only Node, once,
  so it finishes the turn in hand. The unit restarts it after a crash or a reboot. It
  doesn't restart a finished run, and doesn't restart one that exits 3, the code for "a person has
  to look first". The run records the machine's time after every pass, its only use of the
  machine's clock beyond waiting and batches. `commons status` reads that and the lock, and says
  whether the run is running, finished, waiting for you, or quiet. With `--alert <url>` it posts
  one line to a Slack-style webhook when the run isn't healthy: the folder's name and what's
  wrong, never anything from a world. It's meant to run from cron. A machine that dies outright is
  covered by its host: on EC2, automatic recovery and a CloudWatch alarm on the instance's status
  check.

## Consequences

- A run with people runs on a server, such as an EC2 instance, with the folder on a disk that
  survives a reboot.
- `live` saves as it goes and can be resumed too.
- The admin app's decisions are kept: a save rewrites `decisions.jsonl` only when the run holds
  something the file doesn't.
- Saving the whole run after every turn costs time that grows with the run. A three-world pilot is
  small. A line of many human worlds may want the database first.
- The admin app reads a run while it's being written, and always reads it whole. Seeing it update
  is Phase 4's part 3.
- Budgets, pause switches, `validate`'s safety warnings and the checker during a world are part 2.
