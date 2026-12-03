# Phase 5, part 1: a run in Postgres, and one container

## Why

Dominic wants the Long Commons running as a service: a Seahaven service that Drew's team and other
labs sign in to, and that any lab can also run on its own machine or server. This is Truman 3's
model, with two editions of one codebase (Truman ADR 70). The first study it has to carry is Drew's
norms study, which already runs simulated sweeps and is ready for human worlds.

Today a run is a folder on one machine. It's started from a shell, saved whole after every turn,
and read by an admin app reached through an SSH tunnel. That works for one lab on one server. It
doesn't keep labs' data apart, can't be shared by more than one server, and slows down as a run
grows (the roadmap's "a run is saved whole after every turn").

Part 1 gives a run a second home, Postgres, behind one interface, and packages the Long Commons as
one container with a database beside it. Folders stay, so trying it on a laptop still needs nothing
installed but Node.

## Phase 5's hosting, in four parts

Dominic chose this order (2026-12-03):

1. **A run in Postgres, and one container** (this part).
2. **Labs, accounts and operators**, copied from hosted Truman (Truman ADRs 70 and 71): a `HOSTED`
   switch, labs that apply and Dominic approves, an operator page that never shows a study's
   content, each lab's own model key with a starter budget on the host's, and every run belonging
   to a lab. Self-hosted keeps one team, made on the server.
3. **Plans uploaded and runs started from the service.** A lab uploads a plan folder (a zip) in the
   app, or sends the same upload from the command line with a lab token (`commons launch --to
   <service> <plan>`). Then it checks the plan, sees the table, launches, and watches. A worker keeps
   runs going. Dominic chose both ways in (2026-12-03), with the app first.
4. **The AWS deployment** beside hosted Truman, deployed from GitHub with production waiting for a
   person (Truman ADRs 86 and 88).

Later in Phase 5: visiting residents over MCP and HTTP, the ARA design as a plan, and the AgentCore
test.

## Goals

- **One way to save a run, with two places behind it.** Every read and write of a run goes through
  one interface, `RunPlace`. Its two implementations hold the same run:
  - **a folder**, exactly as today, so existing runs, tests and the export keep working;
  - **Postgres**, with a table for each kind of row a run has today (worlds, members, record
    events, gate rows, model calls, mandates, votes, violations, amendments, checks, decisions,
    codes, beliefs, controls), plus the run's frozen plan, its `state.json`, its alerts, and a table
    of files for what a run writes that isn't rows (measure CSVs, the review sample, a sweep's
    points).
- **Postgres adds only what's new.** After each turn, the Postgres place writes the rows added
  since the last save, and rewrites only rows that changed. A withdrawal empties words in earlier
  rows, so those rows are rewritten. Saving no longer grows with the run.
- **Every command works on either place.**
  - With `DATABASE_URL` set, a run is named by its name (`--out who-1`, `status who-1`), in the
    database.
  - Without it, a run is a folder, as now.
  - The admin app reads runs from whichever place it was started with.
- **Moving between them:**
  - `commons import <folder>` copies a run folder into the database.
  - `commons export` writes the same export from either place.
  - A run in the database can be written out whole as a run folder (`commons export --folder`),
    so nothing is locked in.
- **One run, one runner, in Postgres too.** A run's lock is a Postgres advisory lock held by the
  runner's connection. It goes when the process dies, so no stale lock needs setting aside. The
  folder keeps `run.lock`.
- **The database's own rules** (from Truman ADRs 21 and 86):
  - `commons db migrate` runs migrations as the database's owner.
  - The Long Commons runs as a login, `commons_app`, that can read and write rows but can't change
    tables. The migrate step grants its rights again after every migration.
  - It refuses to start, outside tests, as the owner or a superuser.
  - A migration may only add things, and a test fails if one drops, renames or retypes something.
- **Every run belongs to a lab.** Tables carry a `lab` column from the first migration. Part 1 has
  one lab, `local`, and nothing to choose it. Part 2 adds labs without a migration that touches
  every table.
- **One container.**
  - A `Dockerfile` builds the admin app and the command line into one image.
  - Its default command serves the admin app.
  - `compose.yaml` starts it with Postgres, runs `commons db migrate` first, and restarts on
    failure.
  - A run is started inside the container with the command line (`docker compose exec commons
    commons launch ...`). Starting runs from the app is part 3.
- **The guide says how to self-host:** compose on a laptop or a server, the two database logins,
  backups (`pg_dump`), and the tunnel or a private network to reach the app, which has no sign-in
  until part 2.

## Non-goals

- Labs, accounts, sign-in, operators, each lab's model key (part 2).
- Uploading plans, starting runs from the app, a worker (part 3).
- AWS, CDK and deploying from GitHub (part 4).
- Encrypting each lab's data under its own key (Truman ADR 82). It comes with hosting real
  participants for other labs, after part 4.
- Moving a run's working memory out of the runner. The runner still holds a run in memory while it
  goes, and only saving changes.
- Any change to what a run records, measures or exports.

## Anti-goals

These would make it a failure even if it ran:

- **The same run giving different results in a folder and in Postgres.** The export of a run
  imported into the database must match the export of its folder, byte for byte.
- **A withdrawn person's words left in a database row** after the save that follows the
  withdrawal: in the record, a prompt, a proposal, a checker's or coder's reason.
- **Two runners on one run** through the database.
- **Needing a database to try it.** `simulate`, `sweep`, the tests and the examples work with
  nothing but Node, as now.
- **A test that needs Postgres running to pass `pnpm test`.** Postgres tests are a separate suite.
- **One lab's rows reachable through another's run name**, once part 2 adds labs. Part 1 keys every
  query by lab, so part 2 only has to supply the lab.

## Constraints

- From `CLAUDE.md`: pseudonyms only; no test calls a model or needs Truman 3; a world's time is the
  platform's; write the test first; an ADR for each decision; plain words.
- Keep versions in step with Truman 3: Postgres 18, `drizzle-orm` 0.45.4, `postgres` (postgres.js)
  4.1.1, `drizzle-kit` 0.31.11.
- Runs from before part 1 must still read, and must import.

## Approaches

- **A. One way to save a run, with two places behind it.** (Picked.) Every read and write goes
  through `RunPlace`: a folder or Postgres. Postgres keeps today's kinds of rows, keyed by lab and
  run, and adds only new rows. Folders stay for the command line, tests and quick sweeps. It costs
  reworking about 20 files that touch a run folder, and a test suite that runs against both places.
- **B. Postgres only.** Folders become just an export. It's the simplest code, but everyone, even
  someone trying a free sweep, would need a database, and so would every test. That's against
  "labs can just run it locally".
- **C. Keep folders on a shared disk,** with Postgres only for labs and a list of runs. It's the
  least work, but saving stays whole-run, keeping labs apart rests on paths, and two servers can't
  safely share a run.

Dominic picked A (2026-12-03).

## What Dominic decided

- Phase 5 starts with hosting, so the Long Commons runs as a service and is ready for Drew's
  project.
- It's a Seahaven service for other labs, and labs can also run it themselves.
- Plans come in by upload in the app and from the command line with a lab token.
- Approach A, and the four parts in the order above.

## Left to the builder

- **The interface's shape.** `RunPlace` covers what the code does to a folder today:
  - reading and saving a `RunStore`;
  - reading and writing `state.json`, the switches, the alerts and the cursors;
  - appending decisions, checks, codes and beliefs;
  - the lock;
  - reading and writing the run's files.

  A folder place wraps today's code. The names of the methods are the builder's.
- **How the Postgres place knows what changed.** One likely shape: the store keeps, for each kind,
  how many rows were saved, and marks a row changed when a withdrawal edits it.
- **Table layout.** One table for each kind of row, holding the row as `jsonb` with `lab`, `run` and
  a position, is the likely shape. It keeps the rows the same as the `.jsonl` lines they replace.
  Columns that queries need (a world id, an event's time) may be pulled out.
- **The test suite for both places.** One set of tests runs against the folder place always, and
  against Postgres when `TEST_DATABASE_URL` is set. That's `pnpm test:db`, run in CI with a
  Postgres service.
- **Which existing tests move** to run against both places, beyond the place's own tests.

## Dominic's answer to the builder check

- **How far a withdrawal reaches in the database: the live data, plus a stated backup period.**
  - A withdrawal empties the person's words in every row that holds them, at the save that
    follows it.
  - The tables it touched are vacuumed right after, so old row versions don't wait for the
    database's own clean-up.
  - The self-hosting guide says plainly that backups are kept for 30 days, and that a withdrawal
    leaves the backups once that time has passed. It also says the change log is recycled by
    Postgres, and doesn't keep old words for long.
  - Past backups aren't rewritten.

## Calls I made (from the builder check)

- **The backup period is 30 days.** Dominic chose to state a period without naming one. A lab
  running its own can change it, and the guide says so.
- **Another process can write while the runner goes.** `check`, `code`, `sync` and the admin app
  add rows to a run that's going. In Postgres:
  - every row has its own id, not a position;
  - a save adds only its own new rows and rewrites only the rows it changed;
  - a save never deletes or overwrites rows another process added.

  Folders keep today's behaviour.
- **Hand-edited files, for a database run.**
  - Decisions are taken in the admin app. `review.csv` is written only by the export.
  - `sample --out` writes the coding sample onto the machine, and `agreement` reads a filled one
    from there.
  - `sync`'s check for samples whose words are gone looks at the samples stored in the run's files.
  - `import` folds the decisions typed into a folder's `review.csv` into the run, as `readRun`
    does. The export of an imported run then matches the folder's.
- **Sweeps write a folder in part 1,** even with `DATABASE_URL` set. Hosted sweeps come with part 3,
  which is where Drew's team would run theirs.
- **Names.** With `DATABASE_URL` set, a bare name (`who-1`) is a database run. Anything with a
  slash (`./try`, `runs/who-1`) is a folder. Without the variable, every name is a folder, as now.
