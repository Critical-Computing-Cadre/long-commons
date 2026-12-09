---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, tokens, api]
created: 2026-12-09
---

# Phase 5, part 3c: lab tokens, and plans sent from a program: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lab's owner makes a token. A program (Drew's model first, or `commons sweep --to`)
uses it to upload a plan folder, ask for a sweep, a simulation or a launch, wait, and read the
results, through routes promised to stay stable. Each lab has at most 10 waiting jobs.

**Architecture:**

- **`packages/db`** gains `lab_tokens` under row-level security, `token_for(hash)` (security
  definer, for the guard, which doesn't know the lab yet), and `labs.job_cap`.
- **`packages/commons/src/accounts/tokens.ts`** (new) makes, lists, revokes and looks up tokens.
- **The admin server's lab guard** takes a cookie or a bearer token, never both. A token acts as
  a stand-in account named "<token> (token, made by <owner>)", so every route that records `by`
  needs no change. A list in `admin/tokens.ts` says which lab routes a token is refused.
- **`askJob`** refuses over the lab's job cap, and `POST /jobs` answers that with a 429.
- **`packages/commons/src/remote/`** (new) is the command line's client: `simulate --to`, `sweep
  --to` and `launch --to`.
- **The app** gains Tokens on Your lab and the job cap on the Operator page.

**Tech Stack:** Node 24 running TypeScript directly, pnpm, Postgres 18, `drizzle-orm`,
`drizzle-kit`, `postgres`, Hono, Zod, React with TanStack Router and Query, Vitest, Biome. No new
dependency.

**Spec:** `docs/superpowers/specs/2026-12-09-phase-5-part-3c-design.md`

## Global Constraints

- `lab_tokens` has `lab text not null`, row-level security, and the policy
  `lab = current_setting('app.lab', true)` (ADR 29). The catalog test in
  `packages/db/src/labs-apart.itest.ts` covers it.
- Migrations only add, by `packages/db/src/migration-safety.ts`. The new one is `0006`.
- The app and the workers run as `commons_app`, never the owner.
- A token is `lct_` and 32 random bytes in base64url. Only its SHA-256 (hex) is stored. Its value
  is in one response only, the one that makes it.
- A token's role is `viewer`, `editor` or `owner`, and it passes the same role checks a member
  does.
- What a token does is recorded as `<name> (token, made by <owner's name when made>)`.
- Lines, exactly:
  - 401 `This token isn't valid.`
  - 400 `Send a cookie or a token, not both.`
  - 403 `A token can't change who's in a lab or its keys.` (members, secrets)
  - 403 `A token can't make or revoke tokens.` (tokens)
  - 403 `A token can't change a run that's going. Do it in the app.` (stop, end, answer,
    controls)
  - 403 `A token can't decide on the review queue.` (`POST /runs/:run/review`)
  - 429 `<lab> has <cap> jobs waiting. Ask again when some have started.`
- The job cap counts `waiting` jobs of every kind. It's 10 unless the operator sets it. Null is
  no limit, which `setUpLab` gives a lab made on the server.
- The command line reads the token only from `COMMONS_TOKEN`. `--to` refuses `http://` except
  for `localhost`, `127.0.0.1` and `[::1]`.
- No test calls a model or needs Truman 3. Write each test first and watch it fail. Sign off
  commits (`git commit -s`) with the `Co-Authored-By` line. Run `pnpm check && pnpm typecheck &&
  pnpm test` before a task is done, and `pnpm test:db` for a task with `.itest.ts`.

## Review Focus

- **A secret in the plan's folder,** such as a `.env` holding `COMMONS_TOKEN`: it is never
  uploaded. Test in Task 6.
- **A run or sweep output left inside the plan's folder,** over the limits: refused before
  sending, naming the biggest files. Test in Task 6.
- **The service restarting while `--wait` polls:** a 5xx or a lost connection is retried, and if
  it stays down the command says the job's id and page so the person can look later, rather than
  saying the job failed. Test in Task 7.
- **A token revoked while a program polls:** the next request is a 401 with `This token isn't
  valid.`, and the command line says that and exits 1. Test in Task 3 (server) and Task 7 (client).
- **`--to` given with a trailing slash or a path** (`https://commons.example.org/`): the client
  joins routes without a double slash. Test in Task 7.

---

### Task 1: `lab_tokens`, `token_for()` and `labs.job_cap`

**Files:**

- Modify: `packages/db/src/schema.ts`
- Create: `packages/db/migrations/0006_tokens.sql` (generated, then the RLS and function added by
  hand, as `0005_hosting.sql` does)
- Test: `packages/db/src/tokens.itest.ts`

**Interfaces:**

- Produces: table `lab_tokens(id uuid pk default gen_random_uuid(), lab text not null, name text
  not null, role text not null check in ('viewer','editor','owner'), hash text not null unique,
  made_by text not null, made_at timestamptz not null default now(), last_used_at timestamptz,
  revoked_by text, revoked_at timestamptz)`, index on `lab`.
- Produces: `labs.job_cap integer default 10` (null is no limit).
- Produces: `token_for(hash text) returns table (id uuid, lab text, name text, role text, made_by
  text, lab_name text, lab_status text)`. It returns a row only when the token isn't revoked, and the lab's
  status. `security definer`, `search_path = public, pg_temp`, `revoke all … from public`, `grant
  execute … to commons_app`.

- [ ] **Step 1: Write the failing tests** in `tokens.itest.ts`:
  - `token_for finds a token by its hash, with its lab's status`: insert a token for lab `a` as
    the owner, then `select * from token_for(<hash>)` as `commons_app` with no `app.lab` gives one
    row with `lab: "a"`, the role and `lab_status: "approved"`.
  - `token_for gives nothing for a revoked or unknown hash`.
  - `commons_app sees only its lab's tokens`: with `app.lab = 'b'`, `select * from lab_tokens` is
    empty.
  - `a lab's job cap is 10 unless set`.
- [ ] **Step 2:** Run `pnpm --filter @long-commons/db test:db -- tokens`. Expected: FAIL, no
      relation `lab_tokens`.
- [ ] **Step 3:** Add `labTokens` and `jobCap` to `schema.ts`, run `pnpm --filter
  @long-commons/db db:generate --name tokens`, then append the RLS policy and `token_for()` by
      hand.
- [ ] **Step 4:** Run the tests and `labs-apart.itest.ts`. Expected: PASS, with the catalog test
      covering `lab_tokens`.
- [ ] **Step 5:** Commit: "lab_tokens, token_for() and a lab's job cap".

### Task 2: Making, listing, revoking and finding tokens

**Files:**

- Create: `packages/commons/src/accounts/tokens.ts`
- Modify: `packages/commons/src/accounts/index.ts` (export it),
  `packages/commons/src/accounts/accounts.ts` (`setUpLab` inserts `job_cap` null)
- Test: `packages/commons/src/accounts/tokens.itest.ts`

**Interfaces:**

- Produces:
  - `type TokenRole = "viewer" | "editor" | "owner"`
  - `interface LabToken { id: string; name: string; role: TokenRole; madeBy: string; madeAt:
    string; lastUsedAt: string | null; revokedBy: string | null; revokedAt: string | null }`
  - `makeToken(conn, lab: string, opts: { name: string; role: TokenRole; by: string }):
    Promise<{ token: LabToken; value: string }>`. The name is trimmed, 1 to 100 characters, and
    unique among the lab's tokens that aren't revoked. Otherwise it throws `AccountProblem`.
  - `tokensOf(conn, lab): Promise<LabToken[]>`, newest first, revoked ones included.
  - `revokeToken(conn, lab, id: string, by: string): Promise<LabToken>`. It throws
    `AccountProblem("There's no such token.")` for a token of another lab or a bad id. Revoking
    twice keeps the first revoke.
  - `interface TokenHolder { id: string; lab: string; labName: string; name: string; role:
    TokenRole; madeBy: string; labStatus: LabStatus }`
  - `tokenFor(conn, value: string, now?: Date): Promise<TokenHolder | null>`. It returns null for
    a value that doesn't start `lct_`, without asking the database. It sets `last_used_at` only
    when it is null or more than 60 seconds old.
  - `tokenBy(holder: TokenHolder): string` returns `` `${name} (token, made by ${madeBy})` ``.

- [ ] **Step 1: Write the failing tests:**
  - `a token's value is shown once and only its hash is kept`: `value` matches
    `/^lct_[A-Za-z0-9_-]{43}$/`, and no column of its row contains `value`.
  - `tokenFor finds an approved lab's token, and not a revoked one`.
  - `tokenFor sets last used at most once a minute`: two calls 30 s apart leave the first time,
    and a call 61 s later moves it.
  - `a name already used by a live token is refused, and a revoked one's is free`.
  - `revoking another lab's token is "There's no such token."`
  - `a lab made with setUpLab has no job cap`.
- [ ] **Step 2:** Run `pnpm --filter @long-commons/commons test:db -- tokens`. Expected: FAIL.
- [ ] **Step 3:** Implement. Hash as `sessions.ts` does. Writes go through `inLab`. `tokenFor`
      reads through `token_for()` and sets last used inside `inLab(conn, holder.lab, …)`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: "Lab tokens: made, listed, revoked and found by their value".

### Task 3: The guard takes a token, and refuses it what a token can't do

**Files:**

- Create: `packages/commons/src/admin/tokens.ts`
- Modify: `packages/commons/src/admin/server.ts` (the lab guard), `packages/commons/src/admin/signin.ts`
  (`AdminEnv` gains `token?: TokenHolder`; `GET /api/token`)
- Test: `packages/commons/src/admin/tokens.itest.ts`, `packages/commons/src/admin/tokens.test.ts`

**Interfaces:**

- Consumes: `tokenFor`, `tokenBy`, `TokenHolder` (Task 2), `rateLimiter`.
- Produces:
  - `bearerOf(c: Context): string | null`, the value after `Bearer ` in `Authorization`.
  - `TOKEN_REFUSED: { method: string; path: string; why: string }[]`, with `path` written as the
    lab app registers it (`/members`, `/members/:account`, `/secrets`, `/secrets/:kind`, `/tokens`,
    `/tokens/:id/revoke`, `/jobs/:id/stop`, `/jobs/:id/end`, `/jobs/:id/answer`,
    `/runs/:run/controls`, and `POST /runs/:run/review`), each with its line from Global
    Constraints. `GET /members` and `GET /secrets` are refused too: a token reads neither.
  - `tokenRefusal(method: string, routePath: string): string | null`.
  - In the guard, a token request gets `c.set("account", { id: "token:" + id, email: "", name:
    tokenBy(holder), operator: false })` and `c.set("membership", { slug, name: <lab's name>, role,
    status })`, so `by(c)` and the role checks work unchanged.
  - `GET /api/token` → `{ lab: { slug, name }, name, role }` for a token, 404 for a cookie or no
    token.

- [ ] **Step 1: Write the failing tests** in `tokens.itest.ts`, with labs `a` and `b` set up as
      in `signed-in.itest.ts` and tokens made with Task 2:
  - `an editor's token uploads and asks for a sweep, recorded as the token and its maker`: `POST
    /api/labs/a/uploads` with `Authorization: Bearer <value>` gives 200, and the upload's `by` is
    `"Drew's model (token, made by Ana)"`.
  - `a viewer's token reads and can't upload`: 403 with the viewer line.
  - `only an owner's token reaches the sign-off and launch`.
  - `a token of another lab is a 404`, and `a revoked or made-up token is a 401 "This token isn't
    valid."`.
  - `a token sent with a cookie is a 400 "Send a cookie or a token, not both."`.
  - `a token is refused every route on the list, with its line`: for each entry of
    `TOKEN_REFUSED`, an owner's token gets 403 and that entry's `why`.
  - `a pending lab's token is refused, and a suspended lab's reads and changes nothing`.
  - `a token never reaches /api/me or the operator's routes`: `/api/me` answers as signed out, and
    `/api/operator/labs` is 401.
  - `ten failed tokens from one address in a minute, then the eleventh is a 429`, and a valid
    token polling 20 times in a minute is never limited.
  - `GET /api/token answers a token with its lab, name and role`.
- [ ] **Step 2: Write the failing test** in `tokens.test.ts`, `every lab route is placed for
  tokens`. Build the lab app with `createAdminApp` over a stub connection, read its `routes`
      under `/api/labs/:lab`, and check that each method and path is either in `TOKEN_REFUSED` or in a
      `TOKEN_ALLOWED` list kept in the test. A new route then fails here until someone places it.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Implement `admin/tokens.ts` and the guard. Use Hono's `routePath(c)` to match
      `TOKEN_REFUSED`, after `next()` has found the route. Put the refusal in a middleware on each
      route group, or check the matched route before `next()`, whichever Hono allows. The failed-token
      limiter is its own `rateLimiter({ max: 10, windowMs: 60_000 })`, keyed by address as sign-in
      keys it, and only a token that isn't found is counted.
- [ ] **Step 5:** Run both, and `signed-in.itest.ts`, unchanged. Expected: PASS.
- [ ] **Step 6:** Commit: "The admin API takes a lab token, and refuses it what a token can't do".

### Task 4: Tokens on Your lab

**Files:**

- Create: `packages/commons/src/admin/token-routes.ts`
- Modify: `packages/commons/src/admin/server.ts` (route it), `packages/admin/src/api.ts`,
  `packages/admin/src/pages/YourLabPage.tsx`
- Test: `packages/commons/src/admin/tokens.itest.ts` (more cases), `packages/admin/src/pages.test.tsx`

**Interfaces:**

- Consumes: `makeToken`, `tokensOf`, `revokeToken` (Task 2). `TOKEN_REFUSED` already lists these
  routes (Task 3).
- Produces (under `/api/labs/:lab`, cookie only):
  - `GET /tokens` → `LabToken[]`, for anyone in the lab.
  - `POST /tokens { name, role }` → `{ token: LabToken, value }`, owners only. A pending lab is
    already refused by the guard, and a suspended one by `cant`.
  - `POST /tokens/:id/revoke` → `LabToken`, owners only.
- Produces (app): `TokensPanel({ tokens, owner, made, busy, error, onMake, onRevoke })`, exported
  from `YourLabPage.tsx`, with `made: { name: string; value: string } | null` holding the value
  shown once.

- [ ] **Step 1: Write the failing tests:**
  - itest: `an owner makes and revokes a token, and an editor can't`. Then `the list never holds
    a value`: no item in `GET /tokens` has a `value` or `hash` key.
  - pages.test: `the tokens panel lists name, role, maker and last used, with Revoke for owners
    only`.
  - pages.test: `a token just made is shown once, with "This won't be shown again."`.
  - pages.test: `a revoked token is shown as revoked, by whom and when, with no Revoke`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement the routes, the API calls and the panel, under the keys, laid out as
      in the spec. The made value goes in component state only, never the query cache, and is cleared
      when the panel closes it.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit: "Your lab lists its tokens, and owners make and revoke them".

### Task 5: At most 10 waiting jobs a lab

**Files:**

- Modify: `packages/commons/src/jobs/jobs.ts` (`askJob`), `packages/commons/src/admin/work.ts`
  (429), `packages/commons/src/accounts/accounts.ts` (`setJobCap`), `packages/commons/src/admin/signin.ts`
  (operator route and listing), `packages/admin/src/api.ts`, `packages/admin/src/pages/OperatorPage.tsx`
- Test: `packages/commons/src/jobs/jobs.itest.ts`, `packages/commons/src/admin/signed-in.itest.ts`,
  `packages/admin/src/pages.test.tsx`

**Interfaces:**

- Produces:
  - `class OverCap extends JobRefused {}`, thrown by `askJob` with the 429 line from Global
    Constraints.
  - `setJobCap(conn, slug: string, cap: number | null): Promise<void>`. The cap is a whole number
    from 1 to 1000, or null. It throws `AccountProblem` for an unknown lab.
  - `POST /api/operator/labs/:lab/job-cap { cap: number | null }`. The operator's lab listing
    gains `jobCap: number | null`.

- [ ] **Step 1: Write the failing tests:**
  - jobs.itest: `an eleventh waiting job is refused, and a running one doesn't count`. Ask for 10
    simulations, then the eleventh throws `OverCap` with `a has 10 jobs waiting. Ask again when
    some have started.`. Mark one `running`, and the next is taken.
  - jobs.itest: `two asks at once can't both pass the cap`. With 9 waiting, two `askJob` calls in
    `Promise.all` give one job and one `OverCap`.
  - jobs.itest: `a lab with no cap takes more than 10`.
  - signed-in.itest: `POST /jobs over the cap is a 429`, and `the operator sets a lab's cap`.
  - pages.test: `the Operator page shows and sets each lab's job cap`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. In `askJob`'s insert transaction, first `select job_cap from labs
  where slug = $lab for update` through a `security definer` function if `commons_app` can't lock
      `labs` (check `roles.itest.ts` for its grants; if it needs one, add `lock_lab_cap(lab)` to
      migration `0006`, a new migration if `0006` has merged). Then count `waiting` jobs and throw
      `OverCap` at or over the cap. `work.ts` answers `OverCap` with 429 before the general
      `JobRefused` 400.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit: "At most 10 waiting jobs a lab, and the operator can change it".

### Task 6: Reading a plan's folder to send

**Files:**

- Create: `packages/commons/src/remote/folder.ts`
- Test: `packages/commons/src/remote/folder.test.ts`

**Interfaces:**

- Consumes: `UPLOAD_LIMITS` from `uploads/uploads.ts`.
- Produces: `readFolderToSend(file: string): Promise<{ name: string; files: UploadFile[]; path:
  string }>`.
  - The folder is `dirname(file)`, and `name` is its base name.
  - `path` is `file` relative to that folder, with `/`.
  - Every file under the folder is read as UTF-8, except a path with any part starting with `.`
    or equal to `node_modules`. Symlinks aren't followed.
  - Over `UPLOAD_LIMITS` it throws `SendProblem` (a new `Error` subclass, exported, that `cli.ts`
    catches as it catches `Stop`) with one line: the limit, and the
    five biggest files with their sizes, such as `This folder is 7.2 MB; at most 5 MB is sent.
    Biggest: runs/n1/record.jsonl (6.1 MB), …`.

- [ ] **Step 1: Write the failing tests:**
  - `a plan's folder is sent without dot-files or node_modules`: a folder with `plan.yaml`,
    `rules.yaml`, `.env`, `.git/config` and `node_modules/x/index.js` sends only the two yaml
    files.
  - `a folder over the limits is refused, naming its biggest files`: a 6 MB `runs/n1/record.jsonl`
    gives the line above.
  - `a plan in a subfolder is sent with its path`: `studies/norms/plan.yaml` sends the folder
    `norms` with `path` `plan.yaml`.
- [ ] **Step 2:** Run `pnpm --filter @long-commons/commons test -- remote/folder`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: "The command line reads a plan's folder to send, leaving out hidden files".

### Task 7: `simulate --to`, `sweep --to` and `launch --to`

**Files:**

- Create: `packages/commons/src/remote/client.ts`, `packages/commons/src/remote/commands.ts`
- Modify: `packages/commons/src/cli.ts` (flags `to`, `wait`, `json`; route the three commands
  when `--to` is given; USAGE lines)
- Test: `packages/commons/src/remote/client.test.ts`, `packages/commons/src/remote/remote.itest.ts`

**Interfaces:**

- Consumes: `readFolderToSend` (Task 6), `Io.fetch`, `Io.env.COMMONS_TOKEN`.
- Produces:
  - `serviceClient(to: string, io: Io): ServiceClient`.
    - It refuses `http://` except for local hosts: `--to must be https, except for localhost.`
    - It refuses no `COMMONS_TOKEN`: `Set COMMONS_TOKEN to a token from Your lab.`
    - It joins paths without a double slash.
    - It retries a GET 3 times on a 5xx or a lost connection, at 1 s, 2 s and 4 s, waiting with a
      `sleep` the test can replace. It never retries a POST.
    - A 4xx throws `RemoteRefused` with the service's `error` line.
  - `ServiceClient` has these methods:
    - `whoAmI(): Promise<{ lab: { slug; name }; name; role }>`
    - `upload({ name, files })`
    - `signoff(upload, path)`
    - `ask({ upload, kind, path, run? })`
    - `job(id)`
    - `files(id)`
    - `measures(run)`
  - `remote(command: "simulate" | "sweep" | "launch", target: string, flags, io: Io):
    Promise<number>`.
    - It prints `Uploaded <name> as <id>.`, then any plan problems from `checked` (and exits 1),
      then `Asked for <kind>: job <id>.` and the page `<to>/jobs/<id>`.
    - `--wait` polls every 5 s, printing new log lines to `io.err`. On `done` it prints what the
      spec says for each command. Otherwise it exits 1 with the reason.
    - If polling loses the service after its retries, it prints `Lost the service while waiting.
      The job is <id>: <page>` and exits 1.
    - `sweep --out <dir>` refuses an existing `<dir>` before uploading, and writes the job's files
      there.
    - `launch` without `--yes` prints the sign-off (the same lines as the app's), its refusals
      first, and exits 1 if there are any. With `--yes` it asks for the launch and doesn't wait.
    - `--json` prints one object `{ upload, job, state, reason, page, files? }` to `io.out`, and
      everything else to `io.err`. A refusal is `{ "error": … }`.

- [ ] **Step 1: Write the failing tests** in `client.test.ts`, with `io.fetch` a stub:
  - `--to refuses plain http except localhost`.
  - `no COMMONS_TOKEN says where to get one`.
  - `a trailing slash on --to makes no double slash`.
  - `a GET is retried on a 503 and a lost connection, a POST never`.
  - `a revoked token mid-wait says "This token isn't valid." and exits 1`.
  - `losing the service mid-wait gives the job's id and page, not a failure`.
  - `--json prints one object and nothing else on stdout`.
- [ ] **Step 2: Write the failing tests** in `remote.itest.ts`, with `io.fetch` set to
      `createAdminApp(...).fetch` over a test database, a worker started in the test as `jobs.itest.ts`
      does, and the norms example plan:
  - `sweep --to --wait --out writes steady.csv from the service`.
  - `simulate --to --wait names the run's measures`.
  - `launch --to without --yes prints the sign-off and its refusals` (a fake-platform plan is
    refused: the line from `fakePlatform()`).
  - `a viewer's token is refused the upload with the service's line`.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Implement. In `cli.ts`, `simulate`, `sweep` and `launch` with `values.to` call
      `remote(...)` before anything local. A local flag that means nothing remotely (`--minds`,
      `--platform-url`, `--service`) with `--to` is refused: `--<flag> isn't used with --to.`
- [ ] **Step 5:** Run both, then the whole suite. Expected: PASS.
- [ ] **Step 6:** Commit: "simulate, sweep and launch --to send a plan to a hosted Long Commons".

### Task 8: The promised routes, ADR 32, the guide and the roadmap

**Files:**

- Create: `docs/adr/0032-lab-tokens-and-promised-routes.md`, `docs/guides/from-a-program.md`
- Modify: `docs/start/roadmap.md`, `docs/start/commands.md`, `docs/guides/human-worlds.md` (line
  about `launch --to`), `docs/README.md` (link the guide)
- Test: `packages/commons/src/admin/promised.itest.ts`

**Interfaces:**

- Consumes: the routes and fields in the spec's table.

- [ ] **Step 1: Write the failing test** `the promised routes keep their shape`. It walks the loop
      with an editor's token against `createAdminApp`: upload, sweep, wait (run the worker once), job
      files, measures of a simulation, and an owner's sign-off. For each answer it checks the fields
      the spec names and their types (`id`, `checked[].path|kind|problems|warnings`, `refusals`,
      `state`, `reason`, `run`, `log`, `[{ path, text }]`, `[{ name, csv }]`), and that every error is
      `{ error: string }`.
- [ ] **Step 2:** Run it. Expected: it fails only if a field is missing. Fix the route, not the
      test, if one is.
- [ ] **Step 3:** Write ADR 32. It covers the context (programs, Drew's model's loop),
      approaches A, B and C, the decision as the spec and Dominic's answers give it, and what's
      known and left: no expiry; a token outlives its maker; uploads are kept for ever.
- [ ] **Step 4:** Write `from-a-program.md`:
  - making a token;
  - each promised route with `curl`, and its least role;
  - the loop as a short shell script with `curl` and `jq`, polling every 5 seconds;
  - the 429 and what to do about it;
  - what a token can't do;
  - `commons sweep --to` as the ready-made client.
- [ ] **Step 5:** Update the roadmap (3c done, part 4 next), `commands.md` (the three `--to`
      forms, `--wait`, `--json`, `COMMONS_TOKEN`), and the human-worlds line.
- [ ] **Step 6: The by-hand check.** In a scratch clone under `docker compose`:
  1. Hosted, approve a lab and make an editor's token in the app.
  2. Run `COMMONS_TOKEN=… commons sweep --to http://localhost:<port> examples/norms-tipping/sweep.yaml --wait --out /tmp/x`
     and see `steady.csv`.
  3. Revoke the token in the app, and see the next call refused.
  4. Ask for 11 jobs, and see the 429.

  Record what you saw in the PR description.
- [ ] **Step 7:** Run `pnpm check && pnpm typecheck && pnpm test` and `pnpm test:db`. Expected:
      PASS.
- [ ] **Step 8:** Commit: "ADR 32, the guide for programs, and the roadmap".
