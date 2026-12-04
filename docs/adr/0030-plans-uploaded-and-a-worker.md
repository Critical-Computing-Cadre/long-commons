# 30. Plans uploaded, and simulations and sweeps run by a worker

## Context

Drew's lab is the first to use the hosted Long Commons. Until Drew's model gives the norms study
its real rules, the lab will mostly try plans: change the rules or the thresholds, run, compare,
and run again. The norms line's simulated worlds and its sweeps call no model, so they need no
model keys, no Truman grant, and nothing that runs for days. Until now all of that needed the
command line on a machine with the repository.

Dominic split part 3 of Phase 5 (2026-12-04):

- **3a (this):** upload a plan folder in the admin app, check it, run a simulation or a sweep on
  the in-memory fake platform, and read the results there.
- **3b:** what the norms pilot needs: each lab's model keys and a starter budget on the host's
  keys (moved here from part 2b, modelled on Truman ADR 71), each lab's Truman grant, human worlds
  started from the app, and the worker keeping them going for days.
- **3c:** `commons launch --to <service> <plan>`, sending a plan from the command line with a lab
  token.

He chose a worker of its own over running jobs in the app's process.

## Decision

- **Uploads are kept in Postgres,** not on disk: a container loses its disk on every deploy, and a
  result has to keep pointing at the files that made it. `uploads` holds a name, who uploaded it,
  when, and what loading each plan and sweep found. `upload_files` holds each file's path and
  text. An upload is never changed or deleted.
- **An upload is checked when it's made.** Paths are relative, with `/`, and no empty, `.` or `..`
  part. At most 200 files, 1 MB a file, 5 MB in all. A top folder every path shares is taken off,
  as a browser gives a picked folder. Every `.yaml` with a top-level `line` and `community` is a
  plan, and one with `plan` and `grid` is a sweep; each is loaded as `validate` loads it, with the
  upload's folder as its edge: a file it points to outside the folder is a problem, and is never
  read. A sweep's path can't go through `__proto__`, `prototype` or `constructor`. The check runs
  in the app's own process, so it counts before it builds: a plan of more than 10,000 worlds, or a
  sweep of more than 1,000 points, is a problem, and its table is never made. The browser unpacks a
  zip, so the server reads no zip format.
- **A job is a row in `jobs`:** a simulation or a sweep of a file in an upload, `waiting`,
  `running`, `done` or `failed`. Everything that could refuse it is checked when it's asked for:
  the file is there and is the right kind, it has no problems, its platform is `fake`, a run name
  is free (no run has it, and no job that hasn't failed is making it: a unique index holds this
  even when two people press Simulate at once), and hosted, a sweep has at most 2,000 simulated
  worlds. A plan for Truman is refused
  with a line saying it starts from the app in part 3b. Running it on the fake platform anyway
  would make the run's frozen plan say one platform and its rows another.
- **A worker runs jobs: `commons worker`,** a second service from the same image, as the app's own
  login. It takes the oldest job no live worker holds with `take_job()`, a `security definer`
  function that returns only the job's id, lab and attempts. Everything after that is inside the
  job's lab. While it works a job it holds the job's advisory lock on a connection of its own. A
  job left `running` by a worker that stopped has no lock, and the next worker takes it again,
  from the start. A job left `running` three times stopped its worker each time, perhaps by
  running it out of memory: `take_job()` ends it as failed, with that reason, so the jobs behind
  it aren't held up for ever. SIGTERM stops the worker at once: Postgres lets the lock go with the
  connection, so a long sweep never outlasts a container's stop timeout.
- **A job runs the command, not a copy of it.** The worker calls the command line's own code with
  the arguments a person would type: `simulate <plan> --out <run> --minds script`, then its
  measures, or `sweep <file> --out <folder>`. What the command prints is the job's log, its last
  500 lines. A sweep's three files are kept as the job's own. A simulation taken again after a
  worker saved its run, and stopped before measuring it, is measured.
- **Nothing a job does calls a model, hosted or self-hosted.** Minds are the script. A plan with
  amendments gets the script translator, and one with a content check gets the scripted check,
  which passes every line. The log's first lines say so. A plan isn't refused for naming a model:
  its residents' model is simply not used.
- **A failure says why.** A refusal a command gives, such as a suspended lab's save, is the job's
  reason. Anything else is "Something went wrong in the worker.", and the error goes to the
  worker's own log, never the job's page.
- **The app:** Plans lists a lab's uploads and lets an editor or owner upload a folder or a zip.
  An upload's page shows each plan's and sweep's problems, warnings and table, with Simulate and
  Sweep. Jobs lists the lab's jobs and refreshes while one is going. A sweep's page shows
  `steady.csv` as a table, with its three files to download. A run's page shows its measures and
  downloads the run as a zip of what `export --folder` writes.
- **Each lab's uploads and jobs are kept apart** by row-level security, as its runs are (ADR 29).
  A test checks that every table with a `lab` column has it. The operator sees counts only: a
  lab's uploads, and its jobs waiting, running, and failed in the last day, from
  `lab_activity()`.

## Alternatives

- **The same queue, worked in the app's own process.** Nothing new to run, but a sweep competes
  with the pages, and restarting the app stops the job. 3b needs a worker for days-long runs
  anyway.
- **No queue: the button runs it in the app.** Simplest, but a restart loses the job without a
  trace.
- **Uploads on disk under `plans/<lab>/`.** Lost on every deploy of a container, and a changed
  file would change what a result seems to have come from.
- **A job finishes what it had before stopping.** Neither a simulation nor a sweep saves partway,
  so starting over loses only time, and nothing half-made is ever kept.
