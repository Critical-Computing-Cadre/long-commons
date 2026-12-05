---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, uploads, worker]
created: 2026-12-04
---

# Phase 5, part 3a: plans uploaded, and simulations and sweeps run from the app: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lab uploads a plan folder in the admin app, sees its problems, warnings and table, runs
a simulation or a sweep on the in-memory fake platform through a worker, and reads and downloads
the results, without installing anything.

**Architecture:**

- **`packages/db`** gains four tables under row-level security (`uploads`, `upload_files`, `jobs`,
  `job_files`), `take_job()` (a `security definer` function that takes the oldest job any lab is
  waiting on, and its lock), `lab_activity()` for the operator, and a catalog test that every table
  with a `lab` column is under row-level security.
- **`packages/commons/src/uploads/`** (new) checks a list of files, stores it as an upload, writes
  it to a temporary folder, and loads every plan and sweep in it, refusing any file reference that
  leaves the folder.
- **`packages/commons/src/jobs/`** (new) asks for a job (every refusal happens here), and runs the
  worker. The worker runs a job by calling the command line's own `main()` with the arguments the
  command would get, so a job and a command are the same code. Its output is the job's log.
- **The admin API** gains, under `/api/labs/:lab`: uploads, jobs, a job's files, a run's measures
  and a run's export.
- **The admin app** gains Plans (uploads), an upload's page with Simulate and Sweep, Jobs, a job's
  page (its log, or a sweep's table), and a run's measures and export download. Zips are packed and
  unpacked in the browser with `fflate`.
- **`compose.yaml`** gains a `worker` service from the same image.

**Tech Stack:** Node 24 running TypeScript directly, pnpm, Postgres 18, `drizzle-orm` 0.45.4,
`drizzle-kit` 0.31.11, `postgres` 4.1.1, Hono, Zod, React with TanStack Router and Query, Vitest,
Biome, and `fflate` (new, in `packages/admin` only, pinned exactly like the repo's other versions).

**Spec:** `docs/superpowers/specs/2026-12-04-phase-5-part-3a-design.md`

## Global Constraints

- Every new table has `lab text not null`, row-level security, and the policy
  `lab = current_setting('app.lab', true)` (ADR 29). Everything but `take_job()` and
  `lab_activity()` reads and writes inside `inLab`.
- Migrations only add. No `DROP FUNCTION`: the operator's new counts are a new function,
  `lab_activity()`, beside `lab_counts()`.
- The worker runs as `commons_app`, never the owner.
- Job kinds are `simulate` and `sweep`. Job states are `waiting`, `running`, `done`, `failed`.
- Upload limits: at most 200 files, 1,000,000 bytes a file, 5,000,000 bytes in all. A path is
  relative, uses `/`, and has no empty, `.` or `..` segment.
- Hosted (`HOSTED=true`), a sweep has at most 2,000 simulated worlds. Self-hosted, no limit.
- A job runs scripted minds only, hosted or not, and never calls a model. A plan is never refused
  for naming a model.
- A job's log keeps the last 500 lines. The worker polls every 2,000 ms when idle.
- Exact refusals (each a `JobRefused`, answered with `400` and `{error}`):
  - platform: `Jobs here run on the fake platform. This plan is for <platform>, which starts from the app in part 3b.`
  - problems: `<path> has problems. Fix them and upload again.`
  - name taken: `<lab> already has a run called <name>. Give another name.`
  - sweep too big: `This sweep has <n> worlds. A sweep here may have at most 2,000.`
  - no such file: `This upload has no plan or sweep at <path>.`
  - wrong kind: `<path> is a sweep, not a plan.` / `<path> is a plan, not a sweep.`
- Exact job failures:
  - suspended: `<lab> is suspended.` (and the existing `<lab> is suspended. Nothing was saved.` from a save)
  - anything unexpected: `Something went wrong in the worker.` with the error in the worker's log only
- The job log's first lines, when they apply:
  - `Minds: the script. No model is called.`
  - `Amendments: read by the script translator.`
  - `Content check: the script, which passes every line.`
- From `CLAUDE.md`: no `Math.random` or `Date.now()` in anything a result depends on; no test calls
  a model or needs Truman 3; write the test first and watch it fail; an ADR for each decision; plain
  words; sign off commits (`git commit -s`) ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Database tests are `*.itest.ts`, run with `pnpm test:db` and
  `TEST_DATABASE_URL=postgres://commons:commons@127.0.0.1:5434/commons`.

## Review Focus

1. **A plan in an upload that points outside its folder** (`rules: ../../../etc/passwd`, or an
   absolute path) is a problem with that file, and no text of the outside file appears anywhere.
   Test in Task 2.
2. **Two workers at once** never run the same job, and a job left `running` by a worker that died is
   taken again exactly once. Test in Task 3.
3. **A simulation job taken again after its run was already saved** (the worker died between saving
   and measuring) finishes by measuring, rather than failing on its own run's name. Test in Task 3.
4. **An upload whose folder was picked one level up** (every path starts `norms-tipping/`) loads as
   if the paths started at the plan's folder. Test in Task 2.
5. **Another lab's upload, job, job file or run measures**, asked for by id or name, gets the same
   JSON `404` as one that doesn't exist. Test in Task 4.

---

### Task 1: The tables, taking a job, and the catalog test

**Files:**

- Modify: `packages/db/src/schema.ts`, `packages/db/src/app-role.ts`, `packages/db/src/index.ts`
- Create: `packages/db/migrations/0003_*.sql` (generated), `packages/db/migrations/0004_jobs.sql` (custom)
- Test: `packages/db/src/jobs.itest.ts`, `packages/db/src/labs-apart.itest.ts`

**Interfaces:**

- Produces:
  - Drizzle tables `uploads`, `uploadFiles`, `jobs`, `jobFiles`.
  - `LAB_TABLES: string[]` exported from `@long-commons/db`: `RUN_TABLES` plus the four new tables.
  - `take_job()` returning `(id uuid, lab text, attempts int)`, or no row.
  - `lab_activity()` returning `(lab text, uploads bigint, jobs_waiting bigint, jobs_running bigint, jobs_failed bigint)`.

- [ ] **Step 1: Write the failing tests.**
  - In `labs-apart.itest.ts`: `every table with a lab column is under row-level security, but lab_members`. Query `information_schema.columns` for public tables with a `lab` column, join `pg_class.relrowsecurity` and `pg_policies`; every one but `lab_members` has `relrowsecurity = true` and at least one policy. (`lab_members` is read across labs to find a person's labs; say so in a comment.)
  - In `labs-apart.itest.ts`: the existing "no lab set sees no row" tests loop over `LAB_TABLES` instead of `RUN_TABLES`.
  - In `jobs.itest.ts`, rows made as the owner, taken as the app:
    - `take_job takes the oldest waiting job of any lab, and marks it running`: jobs for labs `a` (asked second) and `b` (asked first). The first call returns `b`'s, with `attempts = 1`; the row is `running` with `started_at` set.
    - `two connections never take the same job`: two waiting jobs; two app connections call `take_job()` at once (`Promise.all`); they get different ids. A third call on a third connection gets no row.
    - `a running job whose taker's connection ended is taken again, once`: connection 1 takes the job, then `end({timeout: 0})`; poll until connection 2's `take_job()` returns it (`vi.waitFor`, 5 s), with `attempts = 2`; connection 3 then gets no row.
    - `a running job whose taker is alive is not taken`: connection 1 holds it; connection 2 gets no row.
    - `lab_activity counts uploads and jobs for each lab, and nothing of a row`: the app's `select * from lab_activity()` gives `a`'s counts; `JSON.stringify` of it has no `SECRET-WORDS` from any upload file.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/db`
Expected: FAIL: the tables and functions don't exist.

- [ ] **Step 3: Add the tables to `schema.ts`.**
  - `uploads`: `id uuid` primary key default `gen_random_uuid()`, `lab`, `name text`, `by text`, `created_at timestamptz default now()`, `checked json` (Task 2's `Checked[]`, stored when made).
  - `upload_files`: `upload uuid` references `uploads.id`, `lab`, `path text`, `text text`, primary key `(upload, path)`.
  - `jobs`: `id uuid` primary key default `gen_random_uuid()`, `lab`, `upload uuid` references `uploads.id`, `kind text` (check in the two kinds), `path text`, `run text` (null for a sweep), `by text`, `asked_at timestamptz default now()`, `state text default 'waiting'` (check in the four states), `attempts int default 0`, `started_at`, `finished_at` (`timestamptz`, null), `reason text`, `log text default ''`. Index `(state, asked_at)`.
  - `job_files`: `job uuid` references `jobs.id`, `lab`, `path`, `text`, primary key `(job, path)`.

  Export `LAB_TABLES`. Run `pnpm --filter @long-commons/db db:generate` for `0003`.

- [ ] **Step 4: Write `0004_jobs.sql`** (`drizzle-kit generate --custom --name jobs`): the row-level security policy of ADR 29 for each of the four tables, then the two functions, both `security definer set search_path = public, pg_temp`, each followed by `revoke all on function ... from public`. `take_job()` is `language plpgsql volatile`:

  ```sql
  -- The oldest job no live worker holds: waiting, or running with its taker gone. The advisory lock
  -- is taken by the calling session and is held until that session ends or unlocks it.
  update jobs set state = 'running', started_at = now(), attempts = attempts + 1
  where id = (
    select id from jobs
    where state in ('waiting', 'running')
      and pg_try_advisory_lock(hashtextextended('job:' || id::text, 0))
    order by asked_at, id
    for update skip locked
    limit 1
  )
  returning id, lab, attempts;
  ```

  The builder checks that a row whose lock was tried but not chosen doesn't keep its lock (unlock the extras, or select the candidate first and lock it in a second statement); the "never the same job" and "taken again, once" tests decide. `lab_activity()` is `language sql stable`.

- [ ] **Step 5: In `applyAppRole`, grant `EXECUTE` on both functions** to the app's role.

- [ ] **Step 6: Run the tests to see them pass**

Run: `pnpm test:db packages/db && pnpm vitest run packages/db/src/migration-safety.test.ts`
Expected: PASS, with no `stop-the-api` line needed.

- [ ] **Step 7: Commit**

```bash
git add packages/db
git commit -s -m "Uploads and jobs tables, each lab's kept apart, taking a job, and a test that every lab table is"
```

### Task 2: Uploads: checked, stored, and loaded inside their folder

**Files:**

- Create: `packages/commons/src/uploads/uploads.ts`, `packages/commons/src/uploads/index.ts`
- Modify: `packages/commons/src/plan/load.ts`, `packages/commons/src/sweep/sweep.ts`
- Test: `packages/commons/src/uploads/uploads.test.ts`, `packages/commons/src/uploads/uploads.itest.ts`, `packages/commons/src/plan/load.test.ts`

**Interfaces:**

- Consumes: Task 1's tables; `inLab(conn, lab, work)` from `place/database.ts`.
- Produces:
  - `type UploadFile = { path: string; text: string }`
  - `class UploadProblem extends Error` (a person's mistake: shown as a `400`)
  - `cleanFiles(files: UploadFile[]): UploadFile[]`: checks the limits and paths, and takes off a top folder every path shares. Throws `UploadProblem`.
  - `type Checked = { path: string; kind: "plan" | "sweep"; version: string | null; problems: string[]; warnings: string[]; worlds: number; platform: string | null; rows: TableRow[] }` (`rows` from `plan/table.ts`, the plan's own for a sweep; `worlds` the simulated worlds the job would run, every point's for a sweep)
  - `checkFolder(dir: string): Promise<Checked[]>`: loads each `.yaml` that is a plan (top-level `line` and `community`) or a sweep (top-level `plan` and `grid`), sorted by path. Problems are shown relative to the folder.
  - `saveUpload(conn, lab, { name, by, files }): Promise<{ id: string; checked: Checked[] }>`
  - `uploadsOf(conn, lab): Promise<{ id; name; by; createdAt; checked: Checked[] }[]>`, newest first
  - `uploadOf(conn, lab, id): Promise<{ id; name; by; createdAt; checked } | null>`
  - `withUpload<T>(conn, lab, id, work: (dir: string) => Promise<T>): Promise<T>`: writes the files to a new temporary folder, runs `work`, and removes the folder after, whatever happened.
  - `loadPlan(path, { within?: string })` and `loadSweep(path, { within?: string })`: with `within`, any file a plan or sweep points to that resolves outside `within` is a problem: `<field>: <file> is outside the plan's folder.`

- [ ] **Step 1: Write the failing tests.**
  - `load.test.ts`: `a plan that points outside its folder has a problem, and the outside file isn't read`: a plan in a temp folder whose `rules` is `../outside.yaml` (a file holding `SECRET-WORDS`), loaded with `within` its folder, throws `PlanProblems` whose problems mention `is outside the plan's folder` and don't contain `SECRET-WORDS`. The same with an absolute path. Without `within`, it loads as before.
  - `uploads.test.ts` (no database):
    - `cleanFiles takes off a top folder every path shares`: `norms-tipping/plan.yaml`, `norms-tipping/rules.yaml` become `plan.yaml`, `rules.yaml`. Two different top folders are left as they are.
    - `cleanFiles refuses a path that leaves the folder`: each of `../x.yaml`, `/x.yaml`, `a//b.yaml`, `a/./b.yaml`, `a\\b.yaml` throws `UploadProblem`.
    - `cleanFiles refuses too many or too big`: 201 files; one file of 1,000,001 bytes; 6 files of 900,000 bytes (over 5,000,000). Each throws, saying the limit.
    - `checkFolder finds the plan and the sweep in the norms example`: copy `examples/norms-tipping` to a temp folder; the result has `plan.yaml` (kind plan, a version, no problems, `platform: "fake"`, `worlds` 4 × arms), `pilot.yaml` (`platform: "truman3"`) and `sweep.yaml` (kind sweep, `worlds` = the sum over its points), and no entry for `rules.yaml`.
    - `checkFolder shows a plan's problems relative to its folder`: a plan naming a missing file has a problem that contains no temp folder path.
  - `uploads.itest.ts`:
    - `an upload is stored and read back in its lab, and not another's`: `saveUpload` for `a`; `uploadsOf(a)` has it; `uploadsOf(b)` is empty; `uploadOf(b, id)` is `null`.
    - `withUpload gives a folder with the files, and removes it after, even when work throws`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run packages/commons/src/uploads packages/commons/src/plan && pnpm test:db packages/commons/src/uploads`
Expected: FAIL: the module and `within` don't exist.

- [ ] **Step 3: Add `within` to `loadPlan` and `loadSweep`,** where `beside(file)` resolves a file: compare the resolved path against `within` with `path.relative` (starts with `..` or is absolute means outside), and add the problem instead of reading.

- [ ] **Step 4: Write `uploads.ts`.** `checkFolder` loads with `within: dir`. `saveUpload` runs `cleanFiles`, writes the files to a temp folder, runs `checkFolder`, and stores the upload, its files and `checked` in one `inLab` transaction.

- [ ] **Step 5: Run the tests to see them pass**

Run: the commands from Step 2.
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/commons/src/uploads packages/commons/src/plan packages/commons/src/sweep
git commit -s -m "Uploads: a plan folder's files checked, stored in its lab, and loaded without leaving the folder"
```

### Task 3: Jobs, and the worker

**Files:**

- Create: `packages/commons/src/jobs/jobs.ts`, `packages/commons/src/jobs/worker.ts`, `packages/commons/src/jobs/index.ts`
- Modify: `packages/commons/src/cli.ts` (export `main`'s `Io` type; add `commons worker`; `USAGE`)
- Test: `packages/commons/src/jobs/jobs.itest.ts`, `packages/commons/src/jobs/worker.itest.ts`

**Interfaces:**

- Consumes: Task 1's `take_job()`; Task 2's `uploadOf`, `withUpload`, `Checked`; `main(argv, io)` and `Io` from `cli.ts`; `inLab`, `LabRefused` and the lab status check (`mustBeReady`'s refusal text) from `place/database.ts`.
- Produces:
  - `class JobRefused extends Error`
  - `type Job = { id; lab; upload; kind: "simulate" | "sweep"; path; run: string | null; by; askedAt; state: "waiting" | "running" | "done" | "failed"; attempts; startedAt; finishedAt; reason: string | null; log: string }`
  - `askJob(conn, lab, { upload, kind, path, run?, by, hosted }): Promise<Job>`: every refusal in Global Constraints, in this order: no such file, wrong kind, problems, platform, sweep too big (hosted only), name taken (simulate; the run name must also match the run-name rule). The lab's status and the person's role are checked by the API (Task 4), and the lab's status again by the worker.
  - `jobsOf(conn, lab): Promise<Job[]>` newest first; `jobOf(conn, lab, id): Promise<Job | null>`
  - `jobFilesOf(conn, lab, id): Promise<{ path: string; text: string }[]>`
  - `jobArgv(job: Job, frozen: FrozenPlan, dir: string): string[]`: for simulate, `["simulate", join(dir, path), "--out", run, "--minds", "script"]`, plus `--translator script` only if the plan has amendments, and `--content-check script` only if it asks for a content check; for sweep, `["sweep", join(dir, path), "--out", <a temp folder>]`.
  - `workOne(conn, env, opts?: { signal?: AbortSignal }): Promise<"worked" | "idle">`: takes a job with `take_job()` on a connection it keeps for the job (its lock), runs it, and records the end.
  - `runWorker({ conn, env, signal, pollMs = 2000, log }): Promise<void>`: `workOne` until `signal` aborts; waits `pollMs` after `idle`.

- [ ] **Step 1: Write the failing tests.** Each makes a test database, an approved lab `a` with an upload of `examples/norms-tipping` (and a copy of `examples/who-steers` where it says), and uses `env = { DATABASE_URL: url, COMMONS_LAB: "a" }`.
  - `jobs.itest.ts`:
    - `asking for a simulation of plan.yaml makes a waiting job`
    - each refusal, with its exact text: `pilot.yaml` (platform truman3); a path not in the upload; `sweep.yaml` asked as a simulation; a plan with problems; a run name `a` already has; a hosted sweep with more than 2,000 worlds (a sweep file whose grid makes it so), which is allowed when not hosted.
    - `a plan that names a model in its residents file is not refused` (`who-steers`).
    - `lab b sees none of a's jobs`: `jobsOf(b)` is empty; `jobOf(b, id)` is `null`.
  - `worker.itest.ts`:
    - `a simulation job ends done, with the run saved and measured in the lab`: `askJob`, then `workOne` returns `"worked"`; the job is `done`; a database place for `a` and the run's name exists and has `measures/participation.csv`; the log starts with `Minds: the script. No model is called.`
    - `a who-steers simulation runs with the script translator, and its log says so`: the log has `Amendments: read by the script translator.`
    - `a sweep job ends done, with points.jsonl, norms.csv and steady.csv as its files`: `steady.csv`'s header matches the one `commons sweep` writes for the same file.
    - `a job whose run was saved before its worker died finishes by measuring`: save the run with `commons simulate` first (as the dead worker would have), set the job `running` with `attempts = 1` and no lock; `workOne` makes it `done`, and the run has its measures.
    - `a job whose run name was taken by another run fails with the name-taken reason`: same, but `attempts = 0` waiting (taken by a command after the job was asked).
    - `a suspended lab's job fails: "a is suspended."`
    - `an unexpected error fails the job with "Something went wrong in the worker."`, and the error is in the worker's log, not the job's: a job whose upload's file was deleted from `upload_files` as the owner.
    - `workOne with nothing waiting returns "idle"`.
    - `two workers take two jobs, never one twice`: two jobs, two `workOne` at once on separate connections; both jobs `done`, each run once (one run each).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/jobs`
Expected: FAIL: the module doesn't exist.

- [ ] **Step 3: Write `jobs.ts`.** `askJob` reads the upload's `checked` (no loading needed) for every check but the name, which it reads with `databaseRuns`.

- [ ] **Step 4: Write `worker.ts`.** For each job:
  1. In `inLab`, refuse a suspended lab (`failed`, `<lab> is suspended.`).
  2. `withUpload`: load the plan (or the sweep's plan) with `within`, write the log's first lines, and build `jobArgv`.
  3. For a simulate job with `attempts > 1` whose run already exists in the lab, run `["measure", run]` instead.
  4. Call `main(argv, io)` with `io.out` and `io.err` both appending to the log (keep the last 500 lines), `io.env = { ...env, COMMONS_LAB: lab }`. Exit code `0` is `done`; otherwise `failed`, with the reason the last line `io.err` printed.
  5. For a sweep, store the three files from its `--out` folder as `job_files`, then remove the folder.
  6. A thrown error that isn't a `Stop`, `PlanProblems`, `LabRefused` or `JobRefused` is `failed` with `Something went wrong in the worker.`, and goes to `log` (the worker's own), never the job's.
  7. Write `state`, `finished_at`, `reason` and `log` in one `inLab` transaction, then unlock and release the job's connection.

  `main()` closes the connection it opens itself; the worker's connection is its own, so they don't share.

- [ ] **Step 5: Add `commons worker`** to `cli.ts`: needs `DATABASE_URL` (else `Stop`: `commons worker needs DATABASE_URL: jobs are kept in the database.`), reads `HOSTED`, prints `Worker started. Waiting for jobs.`, and runs `runWorker` until SIGTERM or SIGINT, then exits `0` without finishing its job. Add it to `USAGE`.

- [ ] **Step 6: Run the tests to see them pass, then the unit suite**

Run: `pnpm test:db packages/commons/src/jobs && pnpm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/commons/src/jobs packages/commons/src/cli.ts
git commit -s -m "Jobs, asked for and refused in one place, and a worker that runs them as the commands do"
```

### Task 4: The admin API: uploads, jobs, measures and exports

**Files:**

- Create: `packages/commons/src/admin/work.ts`
- Modify: `packages/commons/src/admin/server.ts`, `packages/commons/src/admin/types.ts`
- Test: `packages/commons/src/admin/work.itest.ts`

**Interfaces:**

- Consumes: Tasks 2 and 3; the lab guard and `Scope` (`cant`, `by`) from `server.ts`.
- Produces, under `/api/labs/:lab` (over the database only):
  - `GET /uploads` → `UploadSummary[]`; `GET /uploads/:id` → `UploadSummary` (with `checked`)
  - `POST /uploads` `{ name, files: UploadFile[] }` → `UploadSummary`; body limit 6,000,000 bytes (`hono/body-limit`), answered `413` `{error: "An upload may be at most 5 MB."}`
  - `POST /jobs` `{ upload, kind, path, run? }` → `Job` (without `log`)
  - `GET /jobs` → `Job[]` (without `log`); `GET /jobs/:id` → `Job`; `GET /jobs/:id/files` → `{ path, text }[]`
  - `GET /runs/:run/measures` → `{ name: string; csv: string }[]`, each `measures/*.csv`, sorted
  - `GET /runs/:run/export` → `{ path: string; text: string }[]`: the run folder `export --folder` would write, made in a temp folder by the same code and read back
  - Types `UploadSummary`, `Job`, `Checked`, `Measure`, `ExportFile` in `admin/types.ts`.

- [ ] **Step 1: Write the failing tests** in `work.itest.ts`, with a signed-in owner, editor and viewer of approved lab `a`, and an owner of lab `b`:
  - `an editor uploads the norms example and sees its plans checked`
  - `a viewer can read uploads and jobs, and can't upload or ask for a job` (403 with the viewer's `cant` line)
  - `asking for a refused job answers 400 with the refusal` (pilot.yaml's platform line)
  - `an upload over the body limit answers 413`
  - `a job asked for, worked by workOne, shows done with its run's measures and export`: `POST /jobs`, `workOne`, then `GET /jobs/:id` is `done`, `/runs/<run>/measures` has `participation`, and `/runs/<run>/export` has `plan.json` (or whatever `export --folder` writes first; the test names it).
  - `b's owner gets the same 404 JSON for a's upload, job, job files, and a run's measures and export as for ones that don't exist`
  - `with run folders, none of these routes exist` (404)

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/admin/work.itest.ts`
Expected: FAIL: 404s.

- [ ] **Step 3: Write `work.ts`** (`workRoutes(conn, hosted): Hono<AdminEnv>`), mounted beside `memberRoutes` behind the guard. Writes check `scope.cant` as the run routes do; `by` is the signed-in name. `UploadProblem` and `JobRefused` are `400`. Add the measures and export routes to `runRoutes`, reading through the shelf's place.

- [ ] **Step 4: Run the tests to see them pass**

Run: `pnpm test:db packages/commons/src/admin && pnpm vitest run packages/commons/src/admin`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/commons/src/admin
git commit -s -m "The admin API takes uploads, asks for jobs, and gives a run's measures and its export"
```

### Task 5: The admin app: Plans, Jobs, and a run's measures

**Files:**

- Create: `packages/admin/src/pages/UploadsPage.tsx`, `UploadPage.tsx`, `JobsPage.tsx`, `JobPage.tsx`, `packages/admin/src/components/CsvTable.tsx`, `packages/admin/src/zip.ts`
- Modify: `packages/admin/src/api.ts`, `packages/admin/src/main.tsx`, `packages/admin/src/components/Shell.tsx`, `packages/admin/src/pages/LinePage.tsx`, `packages/admin/package.json` (`fflate`)
- Test: `packages/admin/src/pages.test.tsx`, `packages/admin/src/zip.test.ts`

**Interfaces:**

- Consumes: Task 4's routes and types.
- Produces:
  - `api.uploads()`, `api.upload(id)`, `api.sendUpload(name, files)`, `api.askJob(request)`, `api.jobs()`, `api.job(id)`, `api.jobFiles(id)`, `api.measures(run)`, `api.exportRun(run)`
  - `filesFromZip(bytes: Uint8Array): UploadFile[]` (text files only; a file that isn't UTF-8 is refused with `<path> isn't a text file.`) and `zipFiles(files: { path; text }[]): Uint8Array` in `zip.ts`
  - `filesFromPicker(list: FileList): Promise<UploadFile[]>` (uses `webkitRelativePath`)
  - `parseCsv(text: string): string[][]` and `<CsvTable csv>` in `CsvTable.tsx`
  - Routes `/plans` (over the database; folder mode keeps `/plan`), `/plans/$upload`, `/jobs`, `/jobs/$job`.

- [ ] **Step 1: Write the failing tests.**
  - `zip.test.ts`: `a zip made by zipFiles reads back as the same files`; `a binary file in a zip is refused, naming it`.
  - `pages.test.tsx`, rendering with the existing helpers and made-up data:
    - `the uploads list shows each plan's version or "has problems"`
    - `an upload's page shows Simulate beside a plan with no problems, and Sweep beside a sweep, for an editor`, and neither for a viewer.
    - `a plan for another platform shows why it can't run here, without a Simulate button` (the platform refusal line, from `Checked.platform`).
    - `the jobs list shows each job's state and reason`
    - `a sweep job's page shows steady.csv as a table, with three downloads`
    - `a run's page shows its measures as tables, and an export download`
    - `parseCsv reads quoted fields with commas and quotes in them`

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run packages/admin`
Expected: FAIL.

- [ ] **Step 3: Add `fflate`** (`pnpm --filter @long-commons/admin add fflate --save-exact`), then write `zip.ts`, `CsvTable.tsx`, the pages, the routes, and the links in `Shell.tsx` (Plans and Jobs, over the database). Simulate asks for the run's name, suggesting `<line>-<n>` with `n` one more than the lab's runs of that line. The jobs list and a job's page refetch every 2 seconds while any shown job is `waiting` or `running`.

- [ ] **Step 4: Run the tests and build**

Run: `pnpm vitest run packages/admin && pnpm --filter @long-commons/admin build && pnpm --filter @long-commons/admin typecheck`
Expected: PASS, and a build.

- [ ] **Step 5: Commit**

```bash
git add packages/admin pnpm-lock.yaml
git commit -s -m "The admin app uploads plans, starts simulations and sweeps, and shows jobs, sweeps and measures"
```

### Task 6: The worker in compose, the operator's counts, ADR 30, the guides, and a check from a fresh clone

**Files:**

- Modify: `compose.yaml`, `packages/commons/src/admin/signin.ts` (operator counts), `packages/admin/src/pages/OperatorPage.tsx`, `packages/db/src/container.itest.ts`, `docs/guides/self-hosting.md`, `docs/guides/the-admin-app.md`, `docs/start/commands.md`, `docs/start/roadmap.md`, `docs/start/what-it-can-do.md`, `docs/adr/0029-labs-accounts-and-sign-in.md` (the "2b" mentions)
- Create: `docs/adr/0030-plans-uploaded-and-a-worker.md`

- [ ] **Step 1: Write the failing tests.**
  - In `signed-in.itest.ts`: `the operator's labs show uploads and jobs waiting, running and failed` (from `lab_activity()`).
  - In `container.itest.ts`: after the lab is set up, sign in, upload `examples/norms-tipping` over HTTP, ask for a simulation of `plan.yaml`, and poll `GET /jobs/:id` until `done` (60 s), with the compose `worker` service running.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/admin/signed-in.itest.ts packages/db/src/container.itest.ts`
Expected: FAIL.

- [ ] **Step 3: Add the counts** to the operator's route and page, and a `worker` service to `compose.yaml`: the `commons` image, `command: ["node", "packages/commons/src/cli.ts", "worker"]`, the app's `DATABASE_URL`, `HOSTED`, `restart: unless-stopped`, after `migrate` succeeds.

- [ ] **Step 4: Write ADR 30 and the docs.** ADR 30: why uploads are kept in Postgres, the worker and `take_job()`, a job is the command run by the worker, scripted minds only, the platform refusal, the 2,000-world limit, and the split of part 3 (3a, 3b with keys moved from 2b, 3c). The guides: uploading and running in the admin app; the worker service; `commons worker`; the roadmap's part 2b folded into part 3, 3a done, 3b next.

- [ ] **Step 5: Check from a fresh clone** (in the scratchpad): clone the branch, `pnpm install`, build the app, `docker compose up` with a second project name and ports, `lab setup`, sign in in a browser, upload `examples/norms-tipping` as a zip and as a picked folder, simulate `plan.yaml`, sweep `sweep.yaml`, read the measures and the sweep's table, download both, and check a second lab's member sees none of it. Record what happened in the ledger.

- [ ] **Step 6: Run everything**

Run: `pnpm check && pnpm typecheck && pnpm test && pnpm test:db`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A compose.yaml packages docs
git commit -s -m "ADR 30, the worker in compose, the operator's counts of uploads and jobs, and the guides"
```
