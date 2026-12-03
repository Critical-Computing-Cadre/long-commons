# 28. A run in Postgres

## Context

The Long Commons is to be a Seahaven service that other labs use, and that a lab can also run on
its own machines. Until now a run was a folder: `writeRun` wrote it whole after every turn, a lock
file kept a second process out, and every command, the admin app and the export read the folder.
A service needs runs that live through a machine being replaced, more than one process reading
them, and backups. It also needs labs kept apart, which comes in part 2.

## Decision

- **One interface, two places.** Every reader and writer of a run goes through `RunPlace`:
  `exists`, `read`, `save`, a run's other files (`readText`, `writeText`, `appendText`,
  `listFiles`), decisions, `lock` and `holder`. A folder is one place and Postgres is the other.
  The runner, the commands, sync, the export and the admin app don't know which they have.
- **Not Postgres only, and not folders on a shared disk.** A lab running the Long Commons on a
  laptop keeps folders and needs nothing else. Folders on a shared disk would keep the whole-run
  save, which slows as a run grows, and file locks over a network disk can't be trusted.
- **A run's tables.** `runs` holds a run's name, its lab and its plan. Each kind of row (worlds,
  members, events, gate rows, model calls, mandates, votes, violations, amendments, checks,
  decisions, codes, beliefs) has a table with the run's id, the world's id and the row as `json`.
  It's `json`, not `jsonb`, so a row comes back with its keys in the order they went in, and an
  export from the database matches one from a folder byte for byte. A run's other files are in
  `run_files`.
- **Only new and changed rows are written,** in one transaction a save. The place remembers what
  it last read or wrote for each run. A save that fails leaves the run as it was. A save that would
  lose rows the place last saw is refused, as a bug, not written.
- **Another writer's rows are kept.** A decision made in the admin app, or a check written by
  another process, while the runner holds the run, isn't overwritten by the runner's next save.
- **The lock** is a Postgres advisory lock on a connection of its own. It goes when its process
  goes, so a crash never leaves a run locked. `holder` reads `pg_locks` to say who holds it. If
  that connection closes while the run goes, as when the database restarts, the lock goes with it,
  so the next save is refused and the run stops, to be resumed.
- **Postgres 17 or later,** for the `MAINTAIN` grant that lets the app's login vacuum. Compose
  uses 18.
- **Two logins.** The database's owner makes and changes tables, and only `commons db migrate`
  uses it. The app logs in as `commons_app`, which reads and writes rows but can't change tables.
  The Long Commons refuses to run as the owner. Migrations only add things, and a check in the
  tests says so.
- **A `lab` column** on every table, `local` until labs and accounts come in part 2. Every query
  names it. Row-level security comes in part 2, when labs and sign-in arrive and other labs'
  participant data first goes into the same tables.
- **Names.** With `DATABASE_URL` set, a run named without a slash (`who-1`) is in the database, and
  one with a slash (`./who-1`, `runs/who-1`) is a folder. Without it, every run is a folder. A
  database name is lower-case letters, digits, `.`, `_` and `-`, up to 100 characters, so it's
  safe in a URL, a path and a shell.
- **`review.csv` for a database run** is written only by an export. Its decisions come from the
  admin app. In a folder, a decision typed into `review.csv` still counts, as before.
- **Withdrawal.** The live data loses a person's rows at the next save, and the tables they were
  in are vacuumed, which marks the space for reuse; the bytes may stay until written over. A
  decision another process added on a flag of their words, as in the admin app while the run
  goes, loses its note in the same save. Backups keep them until the backups' stated period passes: 30 days unless a lab
  says otherwise.
- **`import` and `export --folder`** move a run between the two places, so nothing is locked in.
- **One container,** with the command line and the admin app, beside Postgres, by
  `docker compose`. It's the same on a laptop and a server.

## Consequences

- A lab can start with folders and move a run to a database later, or back.
- Each save still turns every row into text to see what changed. It writes little, but its time
  grows with the run.
- The admin app has no sign-in until part 2. On a server it's reached through a tunnel or a
  private network.
- Withdrawal now has a stated period: a withdrawn person is in the backups for up to 30 days. The
  study's consent form needs to say so.
