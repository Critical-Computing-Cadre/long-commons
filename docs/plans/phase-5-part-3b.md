---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, keys, launch, worker]
created: 2026-12-06
---

# Phase 5, part 3b: lab keys, Truman grants, and human worlds launched from the app: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lab's owner stores the lab's model keys and Truman grant, launches a plan's human
worlds from the admin app, and a runs worker keeps them going for days, paying for models with
the lab's keys, or the host's within a starter budget, with Stop, End and a person's answers on
the run's page.

**Architecture:**

- **`packages/db`** gains `lab_secrets` and `host_spending` under row-level security,
  `labs.starter_budget_usd`, new job columns, the `launch` kind and the `stopped` state,
  `take_run()` for the runs worker, `take_job()` replaced so it never takes a launch, and
  `lab_hosting()` for the operator.
- **`packages/commons/src/secrets/`** (new) seals and opens secrets with `COMMONS_SECRET_KEY`
  (AES-256-GCM), and stores, lists and reads a lab's keys, grants and webhook.
- **`packages/commons/src/paying/`** (new) decides whose key pays for each model, refuses what
  nothing can pay for, and wraps a model so each call reads the lab's keys as they are now, checks
  the starter budget, and records what the host paid.
- **The command line** gains `Io.models`, so a caller can say how models are made, and a command
  `end`. Every `modelFor(ref, io.env)` goes through it.
- **`packages/commons/src/jobs/runs.ts`** (new) is the runs worker, `commons worker --runs`. It
  takes launch jobs with `take_run()`, holds many at once, and runs each through the command
  line's own `launch`, `resume` and `end`.
- **The admin API and app** gain secrets on Your lab, Launch with its sign-off on an upload's
  page, Stop, End, Carry on and the two answers on a run's page, and the starter budget on the
  Operator page.
- **`compose.yaml`** gains a `runs` service.

**Tech Stack:** Node 24 running TypeScript directly, pnpm, Postgres 18, `drizzle-orm`,
`drizzle-kit`, `postgres`, Hono, Zod, React with TanStack Router and Query, Vitest, Biome. No new
dependency: encryption is `node:crypto`.

**Spec:** `docs/superpowers/specs/2026-12-05-phase-5-part-3b-design.md`

## Global Constraints

- Every new table has `lab text not null`, row-level security, and the policy
  `lab = current_setting('app.lab', true)` (ADR 29). The catalog test from 3a covers them.
- Migrations only add, by the rules in `packages/db/src/migration-safety.ts`. Widening a check
  constraint (`DROP CONSTRAINT` then `ADD CONSTRAINT`) and `CREATE OR REPLACE FUNCTION` with the
  same signature are allowed.
- Both workers and the app run as `commons_app`, never the owner.
- Job kinds: `simulate`, `sweep`, `launch`. Job states: `waiting`, `running`, `stopped`, `done`,
  `failed`.
- A secret is never written to a plan, a run's files, `state.json`, a job's row or log, an
  export, or a response. A response shows a secret only as set or not, with its last four
  characters, who set it and when.
- Only owners see a secret's last four characters and change it; editors and viewers see only
  which are set. Only owners Launch and End. Editors and owners Stop, Carry on
  and answer.
- `COMMONS_SECRET_KEY` is 32 bytes, base64 (44 characters). The app and both workers read it.
- The host's keys are `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` in the runs worker's environment.
  Hosted, the host's OpenAI key is used only when a model's `baseUrl`, with trailing `/` removed,
  is exactly `https://api.openai.com/v1`. Hosted, the host pays only for models in the file
  `COMMONS_HOST_PRICES` names (the shape of a plan's `prices`).
- A starter budget is $5 when a hosted lab is approved, for all time. `null` means no limit (a lab
  made on the server). Self-hosted, there is no starter budget and no address rule: the server's
  keys are the operator's own, as now.
- A key is read again at most 30 seconds after it changes: the paying wrapper keeps what it read
  for 30,000 ms.
- `COMMONS_TRUMAN_URL` is the address a new grant gets when an owner leaves it out.
- The runs worker looks for new runs every 2,000 ms, reads each held job's row every 5,000 ms, and
  runs `status <run> --alert <webhook>` for each held run every 300,000 ms when the lab has a
  webhook.
- No test calls a model or needs Truman 3 running. Model tests use a stub `fetch` or a stub
  `Model`; platform tests use `@long-commons/fake-platform`.
- Exact copy:
  - fake platform: `Launch is for a plan on Truman. This plan's platform is fake: use Simulate.`
  - no grant: `This plan's study is <study>. Add your lab's Truman grant for <study> on Your lab.`
  - a lab key needed: `<Role>, <name> at <baseUrl>, needs your lab's OpenAI-compatible key.` or
    `<Role>, <name>, needs your lab's Anthropic key.` Roles: `The residents' model`,
    `The content check`, `The checker`, `The coder`.
  - not on the host's list: `<Role>, <name>, isn't on the host's price list, so it needs your lab's <Anthropic|OpenAI-compatible> key.`
  - budget spent: `Your lab's starter budget of $<n> is used up. Add your lab's own keys.`
  - no model for the content check: `This plan checks residents' lines and names no model for it. Name one in the plan's residents.contentCheck.`
  - no secret key: `The server needs COMMONS_SECRET_KEY to keep keys. Ask whoever runs it.`
  - Anthropic key: `An Anthropic key starts with sk-ant-.`
  - End's name: `Type the run's name, <run>, to end it.`
  - three takes: `This run was started 3 times in an hour without saving, so it waits for you. Carry on when the cause is fixed.`
  - stopped by a person: `Stopped by <name>: <why>` and ended: `Ended by <name>: <why>`.
  - `$<n>` is the number with no more than two decimals: `$5`, `$4.5`, `$0.25`.

## Review Focus

1. **A key changed while a run goes.** Saved, replaced or removed, it's used (or not) from the next
   call after 30 seconds, with no restart, and a call already refused by the budget is paid by a
   newly added lab key. Pinned in Task 3.
2. **The host's key and a look-alike address.** `https://api.openai.com/v1/` is OpenAI;
   `https://api.openai.com.example.org/v1`, `http://api.openai.com/v1` and
   `https://api.openai.com/v1/../x` are not, and get no host key. Pinned in Task 3.
3. **A secret leaking.** Another lab can't read a lab's secrets; no secret appears in a job's log,
   `state.json`, the run's files, the job's row, or any API response. Pinned in Tasks 2 and 5.
4. **A deploy in the middle of a run.** SIGTERM lets each held run finish its turn, leaves its job
   `running` with no lock, and another runs worker resumes it, making nothing twice. Pinned in
   Task 5.
5. **Two runs workers.** They never hold one run, and a runs worker never takes a simulation, nor
   the 3a worker a launch. Pinned in Tasks 1 and 5.

---

### Task 1: The tables, the functions, and the job states

**Files:**

- Create: `packages/db/migrations/0005_*.sql` (drizzle-kit generates the tables; the functions,
  policies and constraints are hand-written below its output, as in `0004_jobs.sql`)
- Modify: `packages/db/src/schema.ts`
- Test: `packages/db/src/hosting.itest.ts`

**Interfaces:**

- Produces (schema):
  - `lab_secrets (lab, kind, sealed text, last4 text, url text null, set_by text, set_at
    timestamptz)`, primary key `(lab, kind)`. `kind` is `anthropic`, `openai`, `webhook`, or
    `truman:<study>`.
  - `host_spending (id uuid, lab, run text, at timestamptz, model text, cost_usd numeric(12,6))`.
    The spec puts a host-paid call's cost beside the call; it's here instead, one row a call,
    so the budget is one sum and the operator's function reads numbers only. Who paid is still
    on the call (`ModelCall.paidBy`, Task 3).
  - `labs.starter_budget_usd numeric(10,2) null`.
  - `jobs`: `ask text null` (`stop` or `end`), `asked_by text null`, `asked_why text null`,
    `question text null`, `next_flags jsonb not null default '[]'`, `takes timestamptz[] not
    null default '{}'`, `note text null`. Kinds and states widened as in Global Constraints.
  - `take_job()`: replaced, same signature, skips `kind = 'launch'`.
  - `take_run() returns table (id uuid, lab text)`: `security definer`; the oldest `launch` job,
    `waiting` or `running`, whose advisory lock `hashtextextended('job:' || id, 0)` is free. It
    takes the lock for the calling session, sets `state = 'running'`, `started_at = now()` if
    null, appends `now()` to `takes`, and never fails a job for its takes.
  - `lab_hosting() returns table (lab text, starter_budget_usd numeric, host_used_usd numeric,
    runs_going bigint, runs_stopped bigint)`: `security definer`, numbers only. `runs_going`
    counts launch jobs `waiting` or `running`; `runs_stopped`, `stopped`.

- [ ] **Step 1: Write the failing tests** in `hosting.itest.ts`:
  - `lab_secrets and host_spending keep each lab's rows apart` (a row inserted in lab `a` is not
    seen inside lab `b`);
  - `take_job never takes a launch, and take_run takes nothing else`;
  - `two sessions calling take_run never take one job`;
  - `take_run takes a running launch job whose lock is free, and appends to its takes`;
  - `lab_hosting gives each lab's starter budget, host spend, and runs going and stopped`;
  - `a job may be stopped, and a launch job holds its run name while stopped`.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=… pnpm test:db packages/db/src/hosting.itest.ts`.
      Expected: FAIL, the tables and functions don't exist.
- [ ] **Step 3: Write the schema and migration.** Run `pnpm --filter @long-commons/db generate`,
      then add the policies, the constraints, `take_job()`, `take_run()`, `lab_hosting()` and the
      `REVOKE ALL … FROM PUBLIC` lines by hand.
- [ ] **Step 4: Run** the new test file, `migration-safety.test.ts`, and the 3a jobs tests.
      Expected: PASS, the migration reported safe.
- [ ] **Step 5: Commit** `Tables for lab secrets and the host's spending, and launch jobs`.

### Task 2: Secrets, sealed, and Your lab's keys, grants and webhook

**Files:**

- Create: `packages/commons/src/secrets/seal.ts`, `secrets.ts`, `index.ts`, and tests
  `seal.test.ts`, `secrets.itest.ts`
- Modify: `packages/commons/src/admin/members.ts` (or a new `admin/secrets.ts` mounted beside
  it), `packages/admin/src/api.ts`, `packages/admin/src/pages/YourLabPage.tsx`,
  `packages/admin/src/pages.test.tsx`, `packages/commons/src/admin/signed-in.itest.ts`

**Interfaces:**

- Produces:
  - `sealer(env): Sealer | null`, where `Sealer = { seal(text, context): string; open(sealed,
    context): string }`. `context` is `<lab>/<kind>`, bound as AES-GCM's additional data, so a
    sealed value moved to another lab or kind won't open. Format `v1.` + base64url(iv ‖ tag ‖
    body). `null` without a valid `COMMONS_SECRET_KEY`.
  - `type SecretKind = "anthropic" | "openai" | "webhook" | \`truman:${string}\``
  - `setSecret(conn, lab, kind, { value, url?, by }, sealer): Promise<void>`;
    `clearSecret(conn, lab, kind): Promise<void>`;
    `shownSecrets(conn, lab): Promise<ShownSecret[]>` where `ShownSecret = { kind, last4, url,
    setBy, setAt }`;
    `openSecret(conn, lab, kind, sealer): Promise<{ value: string; url: string | null } | null>`.
  - API under `/api/labs/:lab`: `GET /secrets` (members; owners get `last4`, others only kinds),
    `PUT /secrets/:kind` `{ value, url? }` and `DELETE /secrets/:kind` (owners). The webhook is a
    secret like the keys.

- [ ] **Step 1: Write the failing tests:**
  - `seal.test.ts`: `a sealed value opens with its context`, `it won't open with another lab's
    or kind's context`, `a wrong or missing COMMONS_SECRET_KEY gives no sealer`, `two seals of
    one value differ`.
  - `secrets.itest.ts`: `an owner sets, replaces and clears a key, and only its last four
    characters are shown`, `an Anthropic key must start with sk-ant-` (copy exact), `a grant
    left without an address gets COMMONS_TRUMAN_URL`, `lab b can't open lab a's secret`, `the
    table holds no plain value` (select `sealed` and check it doesn't contain the value).
  - `signed-in.itest.ts`: `an editor sees which secrets are set, and no last four`, `an editor
    can't set one (403)`, `without COMMONS_SECRET_KEY setting a secret is refused` (copy exact),
    `no response of the API carries a secret's value`.
  - `pages.test.tsx`: Your lab shows each key and grant as set or not, and the form only to an
    owner.
- [ ] **Step 2: Run** them. Expected: FAIL, the modules don't exist.
- [ ] **Step 3: Implement** with `node:crypto` `aes-256-gcm`, a 12-byte random iv. Each change
      records `set_by` and `set_at`.
- [ ] **Step 4: Run** them and `pnpm check && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `A lab's keys, grants and webhook, sealed, and kept by its owners`.

### Task 3: Whose key pays

**Files:**

- Create: `packages/commons/src/paying/paying.ts`, `host-prices.ts`, `index.ts`, tests
  `paying.test.ts`, `paying.itest.ts`
- Modify: `packages/commons/src/minds/model.ts` (the `Model` result gains `paidBy?`),
  `packages/commons/src/store.ts` (`ModelCall.paidBy?: "lab" | "host"`), the four places that
  push a call (`minds/model.ts`, `judge/judge.ts`, `judge/translate.ts`, `place/contract.ts`)
  copy `paidBy` when the result has it.

**Interfaces:**

- Consumes: `openSecret`, `sealer` (Task 2).
- Produces:
  - `type Role = "residents" | "content" | "checker" | "coder"`.
  - `modelsOf(frozen): { role: Role; ref: ModelRef }[]`: every model a launched run of the plan
    calls, including `measure`'s coder.
  - `hostAddress(ref): boolean`: Anthropic, or OpenAI-compatible at exactly
    `https://api.openai.com/v1` after trailing `/` are removed.
  - `loadHostPrices(env): Promise<Prices>`: `{}` when `COMMONS_HOST_PRICES` isn't set.
  - `interface Payer { keyFor(ref): Promise<{ key: string; paidBy: "lab" | "host" } |
    { refused: string }>; spent(ref, model: string, tokens: { input; output }): Promise<void> }`
  - `labPayer(conn, { lab, run, env, sealer, hosted, hostPrices, now? }): Payer`: reads the lab's
    keys and what's left of its starter budget, keeping each for 30,000 ms. Order: the lab's key;
    else, hosted, the host's key if `hostAddress(ref)`, the model has a host price, and the budget
    has something left (or is `null`); self-hosted, the server's key; else `refused` with the
    exact copy. `spent` inserts into `host_spending` at the host's price when the host paid.
  - `payingModel(ref, payer, role): Model`: each `complete` asks `keyFor`, builds the model with
    `anthropic`/`openAiCompatible` and that key, calls it, calls `spent`, and returns `paidBy`.
    A refusal throws `NotPaid` with the copy, which the runner treats as a lost turn (it already
    does for any throw).
  - `payingRefusals(frozen, payer): Promise<string[]>`: one line for each model nothing pays for,
    for Launch's sign-off and the job's checks.

- [ ] **Step 1: Write the failing tests** (`paying.test.ts`, stub `fetch`, stub secrets source;
      `paying.itest.ts` for the budget in Postgres):
  - `the lab's own key pays when it has one`;
  - `hosted, the host's key pays for an Anthropic model on the host's list`;
  - `hosted, the host's OpenAI key goes only to https://api.openai.com/v1` with the four
    addresses of Review Focus 2;
  - `a model not on the host's list needs the lab's key` (copy exact);
  - `when the starter budget is used up, calls are refused with the copy, and a lab key added
    after pays within 30 seconds` (a stub clock);
  - `a removed lab key stops being used within 30 seconds`;
  - `the host's cost is recorded at the host's prices, not the plan's`;
  - `a null starter budget doesn't limit the host's key`;
  - `self-hosted, the server's keys pay for any address`;
  - `a call records who paid`;
  - `modelsOf lists the residents' model, the content check, the checker and the coder`;
  - `$<n> is written with no more than two decimals`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** The budget check reads `starter_budget_usd` and
      `sum(host_spending.cost_usd)` inside `inLab` before a host-paid call. Several calls at once may
      overshoot by a call or two; that's accepted (spec).
- [ ] **Step 4: Run** them and the minds and judge tests. Expected: PASS.
- [ ] **Step 5: Commit** `Whose key pays for each model: the lab's, or the host's within a starter budget`.

### Task 4: The command line takes its models from its caller, and `end`

**Files:**

- Modify: `packages/commons/src/cli.ts`, `packages/commons/src/judge/models.ts`
- Test: `packages/commons/src/cli.test.ts`

**Interfaces:**

- Produces:
  - `Io.models?: (ref: ModelRef, role: Role) => Model`. A helper `modelOf(ref, role, io)` is
    `io.models?.(ref, role) ?? modelFor(ref, io.env)`. Every `modelFor(…, io.env)` in `cli.ts`
    and `judgeModel` uses it.
  - `playedByScript(frozen): boolean`: the test `residentMind` already makes for objector
    residents, exported, so the runs worker leaves `--minds` out for them.
  - `commons end <run> [--yes] [--platform-url <url>]`: without `--yes`, lists the worlds it
    would close. With it, refuses a run that's still held (`notRunning`), closes each world the
    run opened and hasn't closed with `closeWorld`, records that in its state, marks it finished,
    and measures it. Exit 0. A world the platform says is closed already counts as closed.

- [ ] **Step 1: Write the failing tests:**
  - `a run given io.models calls no model through the environment` (a stub `models` records
    each role asked for; `ANTHROPIC_API_KEY` unset);
  - `end without --yes lists the open worlds and closes none`;
  - `end --yes closes every open world on the fake platform, and the run is finished and
    measured`;
  - `end refuses a run that's still running`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** `end` reaches the platform through `connect`, so it needs
      `COMMONS_GRANT` like `resume`. Add `end` to `USAGE`.
- [ ] **Step 4: Run** `pnpm test packages/commons`. Expected: PASS.
- [ ] **Step 5: Commit** `The command line takes its models from its caller, and end closes a run's worlds`.

### Task 5: The runs worker

**Files:**

- Create: `packages/commons/src/jobs/runs.ts`, `runs.test.ts`, `runs.itest.ts`
- Modify: `packages/commons/src/jobs/jobs.ts` (kind `launch`, state `stopped`, the new columns
  on `Job`), `packages/commons/src/cli.ts` (`worker --runs`), `compose.yaml`

**Interfaces:**

- Consumes: `take_run()` (Task 1), `openSecret` (Task 2), `labPayer`, `payingModel` (Task 3),
  `Io.models`, `playedByScript`, `end` (Task 4), `RunCommand` (3a).
- Produces:
  - `runArgv(job, frozen, dir, { first: boolean; platformUrl: string }): string[]`:
    first take: `launch <dir>/<path> --out <run> --yes --platform-url <url>`, with
    `--minds model` unless `playedByScript(frozen)`; later: `resume <run>` and the job's
    `next_flags`. When the job's `ask` is `end`: `end <run> --yes`.
  - `tooManyTakes(takes: string[], lastSavedAt: string | null, now: Date): boolean`: three takes
    within an hour, and no save after the first of them.
  - `runRuns({ conn, env, command, signal, log }): Promise<void>`: takes runs every 2,000 ms and
    holds each until it ends. For each it reads the lab's grant for the plan's study and gives the
    command `io.env = { ...env, COMMONS_GRANT, COMMONS_LAB }` and `io.models` from `labPayer`, and
    its own `AbortController` as `io.signal`. Every 5,000 ms it reads each held job's `ask`.
  - How a held run ends: exit 0 → `done`; exit 3 → `stopped` with `question`, the command's
    last error line; aborted for `ask = 'stop'` → `stopped`, reason `Stopped by …`, `ask`
    cleared; aborted for `ask = 'end'` → run `end <run> --yes`, then `done`, reason
    `Ended by …`; aborted by SIGTERM → left `running`, lock let go; any other exit → `failed`
    with the command's last error line. A `NotPaid` refusal the run logs is kept as the job's
    `note`, and posted once to the lab's webhook.
  - `compose.yaml`: a `runs` service, `command: ["worker", "--runs"]`, the 3a worker's
    environment plus `COMMONS_SECRET_KEY`, `COMMONS_HOST_PRICES`, `ANTHROPIC_API_KEY`,
    `OPENAI_API_KEY`, `COMMONS_TRUMAN_URL`, and `stop_grace_period: 2m`. The app gets
    `COMMONS_SECRET_KEY` and `COMMONS_TRUMAN_URL`.

- [ ] **Step 1: Write the failing tests.** `runs.test.ts` (pure): `runArgv` for a first take, a
      later one with `--made-nothing`, an objector plan, and `end`; `tooManyTakes` at 2 and 3 takes,
      over and within an hour, with and without a save. `runs.itest.ts`, with a stub `command` that
      records its argv and `io`, and resolves when told:
  - `a launch job is taken, run with the lab's grant in its environment, and ends done`;
  - `the 3a worker never takes it`;
  - `two runs workers hold two runs, never one twice`;
  - `exit 3 stops the job with the question`;
  - `Stop ends the command's signal, and the job is stopped with who and why`;
  - `End stops the run, then runs end, and the job is done`;
  - `SIGTERM leaves the job running and unlocked, and another worker resumes it with resume`;
  - `three takes in an hour without a save stop the job` (copy exact);
  - `no key or grant appears in the job's log or row`;
  - `commons worker --runs, as a process, starts, and on SIGTERM stops with 0`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Each held run gets its own reserved connection holding its job's
      advisory lock, as `workOne` does. The run's own lock (ADR 28) is taken by `launch`/`resume`, as
      now. Check that nothing the command line keeps at module level (the places' connection pool,
      `closePlaces`) is shared between runs in a way that one run's end closes another's: if it is,
      give each run its own, and add a test with two runs where one ends.
- [ ] **Step 4: Run** them, the 3a worker tests, and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `commons worker --runs: launched runs kept going for days`.

### Task 6: Launch from the app

**Files:**

- Create: `packages/commons/src/jobs/launch.ts`, `launch.itest.ts`
- Modify: `packages/commons/src/jobs/jobs.ts` (`askJob` takes `kind: "launch"`),
  `packages/commons/src/admin/work.ts`, `packages/admin/src/api.ts`,
  `packages/admin/src/pages/UploadPage.tsx`, `packages/admin/src/pages.test.tsx`

**Interfaces:**

- Consumes: `payingRefusals`, `modelsOf`, `labPayer` (Task 3), `openSecret` (Task 2).
- Produces:
  - `launchSignoff(conn, lab, frozen, { env, hosted, now }): Promise<Signoff>`, where
    `Signoff = { rows: TableRow[]; batches: { batch: number; opensAt: string }[]; warnings:
    string[]; models: { role: Role; name: string; paidBy: "lab" | "host" | null }[]; grant: {
    study: string; url: string; last4: string } | null; refusals: string[] }`.
    Refusals, in order: fake platform; no human worlds (`launch`'s copy); a first batch already
    due (`launch`'s copy, from the same function); no grant; a content check with no model; each
    of `payingRefusals`; the lab not approved.
  - `GET /api/labs/:lab/uploads/:id/launch?path=` → `Signoff` (owners).
  - `POST /api/labs/:lab/jobs` with `kind: "launch"`: owners only (403 otherwise); refused with
    the first of `Signoff.refusals`, or a taken run name, as a 400.
  - Upload page: Launch beside Simulate for a plan with human copies, owners only. It shows the
    sign-off and a confirm. With refusals, the confirm is disabled and they're listed.
  - Simulate's refusal of a plan not on the fake platform becomes: `Simulate runs on the fake
    platform. This plan is for <platform>: Launch runs its human worlds.`

- [ ] **Step 1: Write the failing tests:**
  - `launch.itest.ts`: `a Truman plan with a grant and keys gets a sign-off with no refusals`,
    each refusal with its copy, `an editor can't launch (403)`, `confirming makes a launch job
    holding the run name`, `the sign-off names each model and who pays, and the grant's last
    four only`.
  - `pages.test.tsx`: `Launch shows the table and the models, and an owner confirms`, `a
    sign-off with refusals lists them and can't be confirmed`, `an editor sees no Launch`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Pull `launch`'s own refusals (no human worlds, a first batch due)
      into one exported function both use, so the copy is shared.
- [ ] **Step 4: Run** them and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Launch a plan's human worlds from the app, after its sign-off`.

### Task 7: Stop, End, Carry on and answers on a run's page

**Files:**

- Modify: `packages/commons/src/jobs/jobs.ts`, `packages/commons/src/admin/work.ts`,
  `packages/commons/src/admin/types.ts` (a run's view gains `launch`),
  `packages/admin/src/api.ts`, `packages/admin/src/pages/LinePage.tsx` (a run's page),
  `packages/admin/src/pages.test.tsx`
- Test: `packages/commons/src/jobs/controls.itest.ts`

**Interfaces:**

- Produces:
  - `askStop(conn, lab, jobId, { by, why })`: a `running` launch job gets `ask = 'stop'`.
  - `askEnd(conn, lab, jobId, { by, why, name })`: `name` must be the run's (copy exact). A
    `running` job gets `ask = 'end'`; a `stopped` or `waiting` one goes to `waiting` with
    `ask = 'end'`, for the runs worker to run `end`.
  - `answer(conn, lab, jobId, { by, made } | { by, madeNothing: true } | { by, carryOn: true })`:
    a `stopped` job goes to `waiting`, `question` cleared, `next_flags` `["--made", id]`,
    `["--made-nothing"]` or `[]`. Recorded in the job's log with who and when.
  - Routes `POST /api/labs/:lab/jobs/:id/{stop,end,answer}`. Stop and answer: editors and
    owners. End: owners.
  - A run's view: `launch: { job: string; state: JobState; question: string | null; reason:
    string | null; note: string | null } | null`.
  - The run's page shows the state, the question with its two answers, or the reason with Carry
    on; Stop (with a reason box); End behind typing the run's name, with the spec's warning that
    people in open worlds lose them and that it may be the research team's and IRB's decision.

- [ ] **Step 1: Write the failing tests:** each function's state change, who may call it (403s),
      the End name check, `an answer to a job that isn't stopped is refused`, and in
      `pages.test.tsx`: `a stopped run shows its question and both answers`, `End needs the run's
  name typed`, `a viewer sees no buttons`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Stop, End, Carry on and answers for a launched run, on its page`.

### Task 8: The starter budget, for the operator and the lab

**Files:**

- Modify: `packages/commons/src/accounts/accounts.ts` (`setLabStatus` gives a hosted lab $5 the
  first time it's approved), `packages/commons/src/admin/signin.ts` (operator routes),
  `packages/admin/src/pages/OperatorPage.tsx`, `YourLabPage.tsx`, `api.ts`, `pages.test.tsx`
- Test: `packages/commons/src/admin/signed-in.itest.ts`

**Interfaces:**

- Produces:
  - `POST /api/operator/labs/:lab/starter-budget` `{ usd: number | null }`, `usd >= 0`.
  - `GET /api/operator/labs` gains `starterBudgetUsd`, `hostUsedUsd`, `runsGoing`,
    `runsStopped`, from `lab_hosting()`.
  - Your lab shows `Starter budget: $<used> of $<budget> used`, or nothing when `null`.

- [ ] **Step 1: Write the failing tests:** `approving a hosted lab gives it $5, once` (approving
      again after a suspension keeps what the operator set), `self-hosted labs get no starter budget`,
      `the operator sets a lab's starter budget`, `a non-operator can't (404, as the operator's other
  routes)`, `the operator's labs list has the hosting counts and no run's content`, and the two
      pages.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `The starter budget, set by the operator and shown to the lab`.

### Task 9: ADR 31, the guides, and the roadmap

**Files:**

- Create: `docs/adr/0031-lab-keys-and-launched-runs.md`
- Modify: `docs/start/roadmap.md` (3b done; the pilot waits on Truman), `docs/guides/self-hosting.md`
  (`COMMONS_SECRET_KEY` and how to make one, `COMMONS_HOST_PRICES`, `COMMONS_TRUMAN_URL`, the
  `runs` service, the host's keys), `docs/guides/human-worlds.md` (launching from the app, Stop,
  End, answers), the admin app's guide, `USAGE` for `end` and `worker --runs` (Task 4 and 5 add
  them; check them here).

- [ ] **Step 1:** Write ADR 31 from the spec: context, the decisions as built, alternatives (A and
      C for the worker; a monthly budget; checking a key when saved), and any ledger rulings.
- [ ] **Step 2:** Update the guides and roadmap. Plain words.
- [ ] **Step 3: Run** `pnpm check && pnpm typecheck && pnpm test` and
      `TEST_DATABASE_URL=… pnpm test:db`. Expected: PASS.
- [ ] **Step 4: End to end, by hand** (scratchpad, fresh clone): `docker compose up` with
      `HOSTED=true`, a `COMMONS_SECRET_KEY`, a host price list and no model keys; serve the fake
      platform over HTTP as the "Truman" address; make and approve a lab; store a grant; upload the
      human example with a start a few minutes ahead and `platform: truman3`; see the sign-off refuse
      the residents' model (no key); switch the plan to the objector example that calls no model;
      Launch; watch the job go `running` and a batch link appear; `docker compose restart runs` and
      see it resume; Stop, Carry on, End. Record the result in the ledger.
- [ ] **Step 5: Commit** `ADR 31, and the guides: lab keys, Launch, and the runs worker`.
