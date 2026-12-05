# Phase 5, part 3a: plans uploaded, and simulations and sweeps run from the app

## Why

Drew's lab is the first lab to use the hosted Long Commons (Dominic, 2026-12-04). Until Drew's model
gives the norms study its real rules, his lab will mostly try plans: change the rules or the
thresholds, run, compare, and run again. The norms line's simulated worlds and its sweeps call no
model (stand-ins follow rules, and 204 five-day worlds take about four seconds), so they need no
model keys, no Truman grant, and nothing that runs for days. 3a lets a lab do that in the browser,
with nothing installed.

## Part 3, split (Dominic, 2026-12-04)

- **3a (this):** upload a plan folder, check it, see its table, run a simulation or a sweep on the
  in-memory fake platform, and read the results, all in the app. A worker does the running.
- **3b:** what the norms pilot needs: each lab's model keys and a starter budget on the host's keys
  (moved here from part 2b, Dominic 2026-12-04, modelled on Truman ADR 71), each lab's Truman grant
  kept the same way, human worlds started from the app, and the worker keeping them going for days.
- **3c:** `commons launch --to <service> <plan>`, sending a plan from the command line with a lab
  token.

The roadmap and ADR 29's mention of "2b" change to say this.

## Goals

- A lab's editor or owner uploads a plan folder and sees, at once, its problems, warnings and table,
  as `validate` and `table` give them.
- From an upload with no problems, they press **Simulate** (a plan) or **Sweep** (a sweep file in the
  upload). The run or sweep happens on the server, by a worker, and they watch its state.
- They read the results in the app: a simulated run is in Runs, as now, with its measures; a sweep's
  `steady.csv` is shown as a table. Both can be downloaded.
- Every result names the upload it came from, and an upload is never changed after it's made.

## Non-goals

- Any model call from the hosted service. Model minds, translators, content checks by a model, and
  the coder come with each lab's keys in 3b.
- Live or human worlds, or any platform but the in-memory fake.
- Starting runs from the command line against the service (3c).
- Editing a plan in the browser. A lab edits files on its own computer and uploads again.
- Comparing two sweeps side by side. Each can be downloaded and compared elsewhere.

## Anti-goals

- **A result that can't be traced to the exact files that made it.** An upload is stored whole and
  never changed; each job names it.
- **One lab's uploads, jobs or results reachable by another lab**, through any route, or shown on
  the operator's page beyond counts.
- **The web app slowed or stopped by a sweep.** Work happens in the worker, not the web process.
- **A job lost silently.** If the worker stops partway, the job goes back to waiting, or ends as
  failed with a reason. It never stays "running" forever.
- **A plan running something the hosted service doesn't allow** (a model, another platform), found
  only partway through. It's refused when the job is asked for, with a plain reason.
- **Changing how the command line works.** Every command does what it did.

## Approaches (Dominic chose A, 2026-12-04)

- **A. A worker of its own.** Pressing Simulate adds a row to a `jobs` table. A new `commons worker`
  command takes the next job, runs it, and saves the result under the lab. Compose runs it as a
  second service from the same image. If the worker stops, the job goes back in the queue. One more
  service to run, but it's the shape 3b needs for days-long runs, and the web app is never slowed.
- **B. The same queue, worked inside the app's own process.** Nothing new to run, but a sweep
  competes with the pages, and restarting the app stops the job.
- **C. No queue: the button runs it in the app's process.** Simplest, but a restart loses the job
  without a trace, and 3b would build the queue anyway.

Uploads are kept in Postgres, not on disk under `plans/<lab>/`: part 4's containers lose their disk
on every deploy, and a result has to keep pointing at the files that made it.

## The design

### Uploads

- **What's sent.** The app sends a plan folder's files, by a folder picker or a zip the browser
  unpacks (so the server reads no zip format). The server takes a list of `{path, text}`: relative
  paths with `/`, no `..`, no absolute path, no empty segment; UTF-8 text only. Limits: 200 files,
  1 MB a file, 5 MB in all. A folder picked with one folder above the plan (as a browser gives it)
  has that top folder taken off, so paths are as the plan names them.
- **Stored.** Two tables, both with `lab` and row-level security, like the run tables:
  - `uploads`: id, lab, a name (the top folder's, or the zip's), who uploaded it (the account's
    name), when, and the plan's version if it loaded;
  - `upload_files`: upload id, lab, path, text.
    An upload is never updated or deleted in 3a.
- **Checked when it's made.** The files are written to a temporary folder and every `.yaml` file
  that is a plan or a sweep is loaded, as `validate` loads one. The answer lists, for each, its
  problems (paths shown relative to the upload), warnings, version and table. The same check is
  what the plan page shows later, read from the stored files, so the plans page no longer reads
  `plans/<lab>/` over the database. Run folders keep reading plans from disk, as now.
- **Which files are plans.** A `.yaml` with a top-level `line` is a plan, one with `plan` and `grid`
  is a sweep; others are files plans point to. This is the builder's to refine against
  `plan/load.ts` and `sweep/sweep.ts`, with tests.

### Jobs

- **A table, `jobs`,** with `lab` and row-level security: id, lab, upload id, kind (`simulate` or
  `sweep`), the plan or sweep file's path in the upload, the run's name (for simulate), who asked,
  when asked, state (`waiting`, `running`, `done`, `failed`), when started and finished, and a
  reason when failed. Asking for a job adds a row and returns at once.
- **Refused when asked, not partway:**
  - the lab must be approved (ADR 29's `mustBeReady`), and the person an editor or owner;
  - the file must load with no problems;
  - the plan's platform must be `fake`, since jobs run on the in-memory fake. Every simulated
    example plan is; a plan for Truman (such as the pilot) is refused: "Jobs here run on the fake
    platform. This plan is for truman3, which starts from the app in part 3b." (My call: running it
    on the fake anyway would make the run's frozen plan say one platform and its rows another.);
  - a run's name must not be taken in the lab, and is checked again when the job runs;
  - hosted, a sweep may have at most 2,000 simulated worlds (my call; the norms example's sweep has
    64). Self-hosted has no limit.
- **The worker,** `commons worker`, runs as the app's login (`commons_app`), never the owner.
  - It takes the oldest waiting job across labs through a security definer function,
    `take_job()`, which marks it running and returns its id and lab only. Everything after runs
    inside `inLab` for that lab.
  - While it works a job it holds an advisory lock on the job's id, on its own connection, as a run
    holds its lock (ADR 28). A job that's `running` with nobody holding its lock was left by a
    worker that stopped: `take_job()` takes it again, from the start. A simulation's half-saved run
    of the same name is cleared first (the builder chooses how, inside the lab's transaction).
  - A job ends `done`, or `failed` with the reason a person would see from the command line
    (a `Stop` or `PlanProblems` message). An unexpected error ends it `failed` with "Something went
    wrong in the worker", and the error goes to the worker's log, not the page.
  - A suspended lab's waiting jobs stay waiting; when the worker takes one it ends `failed`: "<lab>
    is suspended." A job already running finishes; its save is refused, as runs' saves are now, and
    it ends `failed` with that reason. A simulation saves once, at the end, and a sweep writes its
    files at the end, so nothing half-made is kept.
  - One job at a time per worker. More workers can run side by side; `take_job()` uses `for update
    skip locked`.
  - It polls every 2 seconds when idle (my call). On SIGTERM it stops at once and lets its lock go,
    without finishing the job: the job is left `running` with no lock, so the next worker takes it
    again from the start (my call, from the builder check: jobs start over anyway, and a long sweep
    would outlast a container's stop timeout). Neither `runLine` nor `runSweep` needs a way to be
    cancelled partway.
- **Nothing calls a model, and nothing is refused for naming one** (my call, from the builder
  check). A job does what `simulate --minds script` does: the models a residents or stand-ins file
  names are not used, and the coder and checker are never used by a simulation or a sweep. Where a
  plan needs something a model would do, the scripted one stands in, as the command line allows:
  `--translator script` for amendments, and the scripted content check. The job's log says so in
  its first lines ("amendments read by the script translator; content checked by the script,
  which passes every line"), so a result is never mistaken for one with models. This keeps
  `examples/who-steers`, `steering` and `agent-share`, and a norms plan that names a coder for its
  human copies, runnable.
- **What a job runs.** The same code as the commands, not a copy:
  - **simulate:** `simulate` with `--minds script` into a database run named by the job, on the
    in-memory fake platform, then `measure`, so the run has its `measures/*.csv`.
  - **sweep:** `runSweep` on the in-memory fake platform, writing `points.jsonl`, `norms.csv` and
    `steady.csv`. They are stored as the job's results in `job_files` (job id, lab, path, text),
    with row-level security.
    The builder may need to pull the body of `simulate` and `measure` out of `cli.ts` into functions
    both the command and the worker call. That's expected.
- **Its log.** What the command would print is kept as the job's log (the last 500 lines), shown
  on the job's page.

### The app

- **Plans** lists the lab's uploads, newest first: name, who, when, and for each plan or sweep in
  it, its version or "has problems". **Upload a plan folder** is there for editors and owners.
- **An upload's page** shows each plan's and sweep's problems, warnings and table (the plan page
  as it is now), with **Simulate** beside a plan with no problems and **Sweep** beside a sweep.
  Simulate asks for the run's name, suggesting `<line>-<n>`.
- **Jobs** lists the lab's jobs, newest first, with their state, refreshing while any is waiting or
  running. A job's page shows its log, its reason if it failed, and links to its run or its sweep.
- **A sweep's page** shows `steady.csv` as a table, with downloads for all three files.
- **A run's page** gains its measures, each `measures/*.csv` as a table, and a download of the run
  as an export folder (zip, made by the browser or the server: the builder's call).
- Viewers see all of this and can't upload or start a job. A pending lab sees nothing, as now.

### Operator and self-hosting

- The operator's counts add uploads and jobs (waiting, running, failed today).
- `compose.yaml` gains a `worker` service from the same image, running `commons worker`, with the
  app's database login and the same restart policy as `commons`.
- Self-hosted works the same. Jobs run scripted minds only, hosted or not, so 3a never spends on
  models; the refusal of a plan that would call one applies self-hosted too (my call; 3b decides
  keys for both). Self-hosted labs can still run anything from the command line, as now.
- The self-hosting guide, the admin app guide, commands, the roadmap, and an ADR (30) say all this.

## Constraints

- Project rules in CLAUDE.md hold: no `Math.random` or `Date.now()` in anything a result depends
  on; no test calls a model or needs Truman 3; plain words.
- Row-level security on every new table with a `lab` column, and a catalog test that every public
  table with a `lab` column has it (the deferred minor from 2a's review).
- Migrations are added, never edited. A migration the running app can't work under says
  `-- stop-the-api:`; this one shouldn't need to.
- No new server dependency for zip. The browser may use one small one (`fflate`) if a zip upload
  needs it.

## Left to the builder

- How plans and sweeps are told apart in an upload, with tests.
- How `simulate`, `measure` and the sweep are shared between the command line and the worker.
- How a half-saved run is cleared when its job is taken again.
- The export download's format and where it's built.
- Page layout, within the app's existing style.

## Open questions

None for Dominic at the time of writing.
