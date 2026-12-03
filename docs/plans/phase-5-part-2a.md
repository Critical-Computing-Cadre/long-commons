---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, accounts, row-level-security]
created: 2026-12-03
---

# Phase 5, part 2a: labs, accounts and sign-in, with each lab's rows kept apart: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** More than one lab uses one Long Commons. People sign in, each lab sees only its own runs,
and Postgres itself keeps one lab's rows away from another's. Hosted, labs apply and an operator
approves them. Self-hosted, labs are made on the server.

**Architecture:**

- **`packages/db`** gains four tables (`labs`, `accounts`, `lab_members`, `sessions`), a hand-written
  migration that turns on row-level security for every run table, and `lab_counts()`, a
  `security definer` function for the operator's numbers.
- **`place/database.ts`** does every read and save inside a transaction that first sets `app.lab`
  with `set_config(..., true)`, and refuses a save for a pending or suspended lab.
- **`packages/commons/src/accounts/`** (new) holds passwords (copied from Truman 3), accounts, labs,
  members, sessions, and the rate limit. It talks to Postgres with postgres.js, as the database
  place does.
- **The command line** gains `commons lab ...`, `commons account ...` and `--lab`. `open.ts` works
  out the lab.
- **The admin API** splits into the run routes (unchanged inside) and the guard in front of them.
  Run folders mount the run routes at `/api`, with no sign-in. A database mounts them at
  `/api/labs/:lab`, behind sign-in and a membership check. New routes for signing in, applying,
  the lab's members, and the operator.
- **The admin app** asks `/api/me` what it is, and shows sign-in, a lab picker, Your lab, and
  Operator pages. Its run pages are unchanged; their API calls get the lab's prefix.

**Tech Stack:** Node 24 running TypeScript directly, pnpm, Postgres 18, `drizzle-orm` 0.45.4,
`drizzle-kit` 0.31.11, `postgres` 4.1.1, Hono, Zod, React with TanStack Router and Query, Vitest,
Biome.

**Spec:** `docs/superpowers/specs/2026-12-03-phase-5-part-2a-design.md`

## Global Constraints

- Versions stay in step with Truman 3: Postgres 18, `drizzle-orm` 0.45.4, `postgres` 4.1.1,
  `drizzle-kit` 0.31.11.
- Migrations only add, except where a migration says `-- stop-the-api: <why>` (the migration-safety
  test).
- The Long Commons runs as `commons_app`, never the owner or a superuser. `commons_app` never has
  `BYPASSRLS`.
- A lab's slug and a run's name match `^[a-z0-9][a-z0-9._-]{0,99}$`.
- Passwords are hashed in Truman's format: `scrypt$32768$8$1$<salt hex>$<key hex>`. A password
  chosen by a person has at least 12 characters.
- Session cookie: `commons_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, 14 days, `Secure` when
  `HOSTED` is set. The database stores only the SHA-256 of the token.
- Roles are `owner`, `editor`, `viewer`. Lab statuses are `pending`, `approved`, `suspended`.
- Signing in and applying are rate limited (a password is reset only on the server): at most 10 tries per address a minute,
  answered with `429` "Too many attempts. Please wait a minute and try again."
- Exact refusals:
  - pending save: `<lab> is waiting for approval. Nothing was saved.`
  - suspended save: `<lab> is suspended. Nothing was saved.`
  - many labs: `This Long Commons has more than one lab: say which with --lab (<a>, <b>, ...).`
  - before any lab, on the sign-in page: `There are no labs yet. On the server, run commons lab setup.`
- No password, token or hash in any log, error or response, except a new password printed once by
  the command that made it, or shown once to the owner who added the person.
- Run folders work as before: no sign-in, 127.0.0.1, the typed name.
- From `CLAUDE.md`: no test calls a model or needs Truman 3; write the test first and watch it
  fail; an ADR for each decision; plain words; sign off commits (`git commit -s`), ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Database tests are `*.itest.ts`, run with `pnpm test:db` and
  `TEST_DATABASE_URL=postgres://commons:commons@127.0.0.1:5434/commons`.

## Review Focus

1. **An email typed with capitals or spaces** (" Ana@Lab.org ") signs in as, and is refused as a
   duplicate of, `ana@lab.org`. Test in Task 3.
2. **The last owner removing themselves or becoming an editor** is refused, so a lab is never left
   with nobody to manage it. Test in Task 5.
3. **An expired session, or one whose account was reset,** gets `401`, not the lab. Test in Task 3.
4. **A lab slug or run name in a path that isn't the person's** (another lab's, one that doesn't
   exist, one with `..`) gets the same `404`, so it can't be told apart. Test in Task 5.
5. **`--lab` naming a lab that doesn't exist** stops with a line naming the labs there are, and
   writes nothing. Test in Task 4.

---

### Task 1: The tables, row-level security, and the operator's counts

**Files:**

- Modify: `packages/db/src/schema.ts`, `packages/db/src/app-role.ts`, `packages/db/src/index.ts`
- Create: `packages/db/migrations/0001_*.sql` (generated), `packages/db/migrations/0002_labs_apart.sql` (custom)
- Test: `packages/db/src/labs-apart.itest.ts`, the existing `migration-safety.test.ts`

**Interfaces:**

- Produces:
  - Drizzle tables `labs`, `accounts`, `labMembers`, `sessions`.
  - The SQL setting `app.lab`, read by every policy.
  - `lab_counts()` returning `(lab text, runs bigint, worlds bigint, model_calls bigint, last_saved timestamptz)`.
  - `RUN_TABLES: string[]`, the names of every table under row-level security, exported from `@long-commons/db`.

- [ ] **Step 1: Write the failing tests** in `labs-apart.itest.ts`. Each uses `createTestDatabase()`. Rows are put in as the owner (`ownerUrl`), and read as the app (`url`):
  - `with no lab set, the app sees no row of any run table`: insert one run with a row in every table under `RUN_TABLES` for lab `a`. As the app, `select count(*)` from each is `0`.
  - `with no lab set, the app can't add a row`: `insert into runs (lab, name) values ('a', 'x')` as the app rejects (new row violates row-level security policy).
  - `with lab a set, the app sees a's rows and none of b's`: in a transaction with `select set_config('app.lab', 'a', true)`, a's run is found and b's run, looked up by its id, isn't.
  - `with lab a set, the app can't write a row for lab b`: inserting `lab = 'b'` rejects.
  - `the setting lasts only to the end of its transaction`: set it in one transaction on a reserved connection, then on the same connection outside a transaction the count is `0`.
  - `lab_counts gives numbers for each lab and nothing of a row`: the app calls `select * from lab_counts()`. The result for `a` has `runs = 1`, `worlds = 1`, `model_calls = 1`. `JSON.stringify(result)` doesn't contain any text from a row's body (put a marker string, `SECRET-WORDS`, in every body and file).
  - `the app's login can't bypass row-level security`: `select rolbypassrls from pg_roles where rolname = 'commons_app'` is `false`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/db/src/labs-apart.itest.ts`
Expected: FAIL. The counts are not 0, and `lab_counts` doesn't exist.

- [ ] **Step 3: Add the four tables to `schema.ts`.** The columns and checks are as the spec lists them:
  - `labs.slug` is the primary key;
  - `accounts.id` is a `uuid` defaulting to `gen_random_uuid()`;
  - `lab_members` has the primary key `(lab, account)`, with `lab` referencing `labs.slug` and `account` referencing `accounts.id` `on delete cascade`;
  - `sessions.account` references `accounts.id` `on delete cascade`, with an index on `account`;
  - `labs.status` and `lab_members.role` each have a check against their lists.

  Add `runs.saved_at` (`timestamptz`, nullable, default `now()`), which each save sets (Task 2). Export `RUN_TABLES`: `runs`, every `ROW_TABLES` table name, `events` and `run_files`. Then run `pnpm --filter @long-commons/db db:generate` to make `0001`.

- [ ] **Step 4: Write `0002_labs_apart.sql`** with `pnpm --filter @long-commons/db exec drizzle-kit generate --custom --name labs_apart`. It starts `-- stop-the-api: a Long Commons from part 1 never sets app.lab, so once this is on it can't see or save its runs.` For each table in `RUN_TABLES` it has:

  ```sql
  alter table "<t>" enable row level security;
  create policy "<t>_lab" on "<t>"
    using (lab = current_setting('app.lab', true))
    with check (lab = current_setting('app.lab', true));
  ```

  Then `lab_counts()`, `language sql stable security definer set search_path = public, pg_temp`. It returns one row per distinct `lab` in `runs`:
  - the lab;
  - `count(*)` of runs;
  - counts of `worlds` and `model_calls` rows;
  - `last_saved`: the `max` of `runs.saved_at`.

  Finish with `revoke all on function lab_counts() from public;`.

- [ ] **Step 5: In `applyAppRole`, grant `EXECUTE ON FUNCTION lab_counts()`** to the role after the table grants, and run `ALTER ROLE %I NOBYPASSRLS`.

- [ ] **Step 6: Run the tests to see them pass, then the migration-safety test**

Run: `pnpm test:db packages/db/src/labs-apart.itest.ts && pnpm vitest run packages/db/src/migration-safety.test.ts && pnpm test:db packages/db`
Expected: PASS. Migration safety passes because `0002` carries the `stop-the-api` line.

- [ ] **Step 7: Commit**

```bash
git add packages/db
git commit -s -m "Labs, accounts and sessions tables, each lab's rows kept apart by Postgres, and the operator's counts"
```

### Task 2: The database place works inside its lab

**Files:**

- Modify: `packages/commons/src/place/database.ts`
- Test: `packages/commons/src/place/database.itest.ts`

**Interfaces:**

- Consumes: `app.lab` and the `labs` table (Task 1).
- Produces:
  - `inLab<T>(conn: Connection, lab: string, work: (tx: TransactionSql) => Promise<T>): Promise<T>`, exported from `database.ts`;
  - `databaseRuns(conn, lab)`, unchanged in signature, now inside `inLab`.

- [ ] **Step 1: Write the failing tests** in `database.itest.ts`:
  - `two labs read and save at once on one pool, and each sees only its own`: on one connection, save `who-1` for labs `a` and `b` with different stores. Then `Promise.all` twenty reads alternating between them. Each read's `worlds` equals its own lab's.
  - `a pending lab's save is refused, and nothing is written`: as the owner, insert a `labs` row with `status 'pending'`. `place.save(store)` rejects with `"<lab> is waiting for approval. Nothing was saved."`, and `exists()` is `false`.
  - `a suspended lab's save is refused`: same, with `'suspended'` and `"<lab> is suspended. Nothing was saved."`.
  - `a lab with no row in labs saves as before`: covered by the contract tests, which use random labs with no row.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/place/database.itest.ts`
Expected: FAIL. Every contract test fails too, since the app now sees nothing (Task 1).

- [ ] **Step 3: Add `inLab`, and use it everywhere.** It runs `sql.begin`, first doing `select set_config('app.lab', ${lab}, true)`.
  - `exists`, `read`, `readText`, `writeText`, `appendText`, `listFiles`, `readDecisions`, `appendDecision` and `databaseRuns` each run inside one `inLab`.
  - `read` passes its transaction to a private `readTextIn(tx, path)` in place of `this.readText`.
  - `save`'s `sql.begin` becomes `inLab`, and its first statement is `select status from labs where slug = ${lab}`. It throws the pending or suspended refusal, and a missing row is allowed. Its last statement sets `runs.saved_at = now()`.
  - `lock`, `holder`, `stillHeld` and the vacuum stay outside, as they are.
  - Every `where lab = ...` stays.

- [ ] **Step 4: Run them to see them pass, and the commands' database tests**

Run: `pnpm test:db packages/commons`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/commons/src/place
git commit -s -m "The database place reads and saves inside its lab, and refuses a lab that's waiting or suspended"
```

### Task 3: Accounts, labs, members and sessions

**Files:**

- Create: `packages/commons/src/accounts/passwords.ts`, `accounts.ts`, `sessions.ts`, `rate-limit.ts`, `index.ts`
- Test: `packages/commons/src/accounts/passwords.test.ts`, `rate-limit.test.ts`, `accounts.itest.ts`

**Interfaces:**

- Consumes: the Task 1 tables, and `Connection` from `@long-commons/db`.
- Produces (all from `accounts/index.ts`):
  - `hashPassword(p): Promise<string>`, `verifyPassword(p, hash): Promise<boolean>`, `generatePassword(): string` (as Truman 3's `packages/accounts/src/passwords.ts`).
  - `type Role = "owner" | "editor" | "viewer"`, `type LabStatus = "pending" | "approved" | "suspended"`.
  - `normalizeEmail(email): string` (trim, lower-case).
  - `setUpLab(conn, { slug, name, email, person }): Promise<{ password: string | null }>`: approved lab and owner. Refuses a slug that's taken or doesn't match the pattern.
  - `applyForLab(conn, { slug, name, institution, web?, study, email, person, password }): Promise<{ accountId: string }>`: pending lab. Refuses an email with an account (`"There's already an account for <email>: sign in instead."`), a slug that's taken, or a password under 12 characters.
  - `addMember(conn, { lab, email, person, role }): Promise<{ password: string | null }>`: makes the account if new, and sets the role if already a member.
  - `setRole(conn, lab, accountId, role)`, `removeMember(conn, lab, accountId)`: each refuses to leave a lab with no owner (`"A lab needs at least one owner."`).
  - `members(conn, lab): Promise<{ accountId; email; name; role }[]>`.
  - `labsOf(conn, accountId): Promise<{ slug; name; role; status }[]>`.
  - `listLabs(conn): Promise<{ slug; name; status; application; owners: { name; email }[] }[]>`.
  - `setLabStatus(conn, slug, status)`, `resetPassword(conn, email): Promise<string | null>` (also deletes the account's sessions), `setOperator(conn, email, on: boolean): Promise<boolean>`.
  - `signIn(conn, email, password): Promise<{ token: string; expiresAt: Date } | null>`, `accountFor(conn, token): Promise<{ id; email; name; operator } | null>`, `signOut(conn, token)`. The token is 32 random bytes, base64url, and the database holds its SHA-256. Sessions last 14 days.
  - `rateLimiter({ max: 10, windowMs: 60_000 }): (key: string, now?: Date) => boolean`, in memory.

- [ ] **Step 1: Write the failing tests.** Copy `passwords.test.ts` from Truman 3. `rate-limit.test.ts`: the 11th try in a minute is refused, and the first of the next minute is allowed. `accounts.itest.ts`:
  - `setting up a lab makes an approved lab and an owner who can sign in with the printed password`;
  - `an email with capitals and spaces is the same account` (Review Focus 1): sign in with `" Ana@Lab.org "` works, and `applyForLab` with it is refused;
  - `applying makes a pending lab, and refuses a taken slug and a short password`;
  - `adding a member twice changes their role, and makes one account`;
  - `the last owner can't be removed or made an editor` (the function-level half of Review Focus 2);
  - `a wrong password and an unknown email both give null`;
  - `an expired session, and every session after a reset, give no account` (Review Focus 3): set `expires_at` in the past as the owner;
  - `signing out ends that session only`;
  - `the database never holds a session's token or a password`: after `signIn`, no column of `sessions` equals the token, and `password_hash` starts `scrypt$`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run packages/commons/src/accounts && pnpm test:db packages/commons/src/accounts`
Expected: FAIL, with the modules not found.

- [ ] **Step 3: Implement the five files.** Queries use `conn.sql` tagged templates. The functions that make more than one row (`setUpLab`, `applyForLab`, `addMember`, `setRole`, `removeMember`) run in `conn.sql.begin`. These tables are not under row-level security, so no lab setting is needed.

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm vitest run packages/commons/src/accounts && pnpm test:db packages/commons/src/accounts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/commons/src/accounts
git commit -s -m "Accounts, labs, members and sessions, with Truman's password format"
```

### Task 4: The command line: `lab`, `account`, and `--lab`

**Files:**

- Modify: `packages/commons/src/place/open.ts`, `packages/commons/src/cli.ts` (options, `USAGE`, `command`, `placeFor`, new `labCommand`, `accountCommand`)
- Test: `packages/commons/src/place/open.test.ts`, `packages/commons/src/place/commands.itest.ts`

**Interfaces:**

- Consumes: Task 3's functions, and `inLab` (Task 2).
- Produces:
  - `openConnection(env): Promise<Connection>`, the shared, checked connection, exported from `open.ts`.
  - `resolveLab(conn, asked: string | undefined): Promise<string>`.
  - `adoptLocal(ownerUrl: string, lab: string): Promise<number>`: the number of runs moved.
  - `openPlace(name, env)` reads `env.COMMONS_LAB` and calls `resolveLab`.

- [ ] **Step 1: Write the failing tests** in `commands.itest.ts`, through `main([...], io)` as the existing ones do:
  - `with no labs, a database run is in lab local` (case 3);
  - `with one lab, it's chosen without --lab` (case 2);
  - `with two labs and no --lab, a command refuses and names them`: exact text from Global Constraints;
  - `--lab beats COMMONS_LAB, which beats the only lab` (case 1);
  - `--lab naming a lab that doesn't exist stops, names the labs, and writes nothing` (Review Focus 5);
  - `lab setup prints a password once, and lab list shows the lab approved`;
  - `lab setup refuses while local has runs, unless --adopt-local or --leave-local`: the refusal names both flags;
  - `lab setup --adopt-local moves every row of a local run, and it reads the same after`: compare `JSON.stringify` of `read()` before and after, and `--lab local` then finds no run;
  - `--adopt-local refuses when the new lab already has a run of the same name`, and moves nothing;
  - `--leave-local keeps local's runs reachable with --lab local`;
  - `lab add, lab approve|suspend|reinstate, account reset-password, account operator do what they say`: check through Task 3's functions;
  - `launch for a suspended lab stops with "<lab> is suspended. Nothing was saved."` (from Task 2's refusal, said as a `Stop`).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/place/commands.itest.ts`
Expected: FAIL, since `lab` is an unknown command.

- [ ] **Step 3: Implement.**
  - In `open.ts`:
    - split `connection(url)` into `openConnection(env)`;
    - add `resolveLab`, with the four cases from the spec. `local` is always accepted while it has runs; it's counted with `inLab(conn, "local", ...)`;
    - add `adoptLocal`. As the owner, in one transaction, it runs `update <t> set lab = $lab where lab = 'local'` for every table in `RUN_TABLES`, after checking no run name clashes.
  - In `cli.ts`, add the options `lab`, `slug`, `name`, `email`, `person`, `role`, `adopt-local`, `leave-local` and `off`. `placeFor` merges `--lab` into the env as `COMMONS_LAB`. Add these commands:
    - `lab setup|add|list|approve|suspend|reinstate`
    - `account reset-password|operator`

    and their `USAGE` lines. `--adopt-local` reads `DATABASE_OWNER_URL` and stops without it.
  - A `PlaceProblem` or a refusal from a save becomes a `Stop`.

- [ ] **Step 4: Run them to see them pass, and the unit tests**

Run: `pnpm test:db packages/commons && pnpm vitest run packages/commons/src/place packages/commons/src/cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/commons/src
git commit -s -m "commons lab and commons account on the server, and --lab for a database run"
```

### Task 5: The admin API: sign-in, a lab in the path, roles, and the operator

**Files:**

- Modify: `packages/commons/src/admin/server.ts`, `serve.ts`, `types.ts`, `cli.ts` (`admin`)
- Create: `packages/commons/src/admin/signin.ts` (routes for signing in and out, applying, `me`, members and the operator)
- Test: `packages/commons/src/admin/server.test.ts` (folders, unchanged), `packages/commons/src/admin/signed-in.itest.ts`

**Interfaces:**

- Consumes: Tasks 2 to 4.
- Produces:
  - `runRoutes(): Hono`: the run and plan routes, relative (`/runs`, `/runs/:run/...`, `/plans`). They read `c.get("scope")`.
  - `type Scope = { shelf: RunShelf; plansRoot: string; can: "read" | "write"; by: string | null }`. `by` is the signed-in name, or null for a typed one.
  - `createAdminApp(opts)` gains `database?: { conn: Connection; hosted: boolean }`.
  - `GET /api/me` returns `{ mode: "folders" } | { mode: "signed-out"; hosted: boolean; labsExist: boolean } | { mode: "signed-in"; name: string; email: string; operator: boolean; labs: { slug; name; role; status }[] }`.
  - `POST /api/sign-in` `{ email, password }`, `POST /api/sign-out`, `POST /api/apply` (hosted only).
  - `GET|POST /api/labs/:lab/members`, `PATCH|DELETE /api/labs/:lab/members/:account`.
  - `GET /api/operator/labs`, `POST /api/operator/labs/:lab` `{ status }`.

- [ ] **Step 1: Write the failing tests** in `signed-in.itest.ts`. Use `createAdminApp` with a test database, `app.request()`, and a cookie jar helper:
  - `without a session, every lab route is 401, and health and me answer`;
  - `signing in sets an HttpOnly, SameSite=Lax cookie, and Secure only when hosted`;
  - `a wrong password is 401 with one message for both a wrong email and a wrong password`;
  - `the 11th sign-in try in a minute is 429`;
  - `a member sees their lab's runs; another lab's slug, an unknown slug, and a run of another lab are all 404 with the same body` (Review Focus 4);
  - `a viewer's decision or control is 403; an editor's is recorded with the signed-in name, whatever by the request sends`: read `decisions` back and `by` is the account's name;
  - `a suspended lab's members can read but not decide (403)`;
  - `an owner adds a member and sees the new password once; the members list never shows it`;
  - `the last owner can't remove themselves or become an editor (400)` (Review Focus 2);
  - `the operator page lists labs, pending first, with owners and counts, and its body holds no run's words`: put `SECRET-WORDS` in a run, and check `JSON.stringify(body)` doesn't contain it;
  - `a non-operator gets 404 on the operator routes`;
  - `applying works only when hosted, makes a pending lab, and signs the applicant in`;
  - `before any lab exists, me says signed-out with labsExist false`;
  - `a lab's plans are read only from plans/<slug>/`: a plan at `plans/other/p.yaml` asked as `../other/p.yaml` or `p.yaml` from lab `a` is 404;
  - `when hosted, a write with Origin https://<host> is accepted, and http://evil is 403`.

  The existing `server.test.ts` and `serve.test.ts` stay green unchanged. That shows the folder routes are the same.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm test:db packages/commons/src/admin/signed-in.itest.ts`
Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **`server.ts`:**
    - Move today's run and plan routes into `runRoutes()`.
    - The decision and control routes refuse with `403` when `scope.can` is `"read"`, and use `scope.by ?? parsed.by`.
    - The `by` field in their schemas becomes optional, and is required only when `scope.by` is null.
    - `createAdminApp` keeps the Host, JSON and Origin guard. Origin also accepts `https://${host}` when hosted.
    - Without `database`, a middleware sets a folder scope (`can: "write"`, `by: null`) and mounts `runRoutes()` at `/api`.
    - With `database`, `/api/labs/:lab/*` checks the session and the membership (else `404 { error: "Not found." }`, the same for every case). It sets a scope on `labShelf(conn, lab)` with plans root `join(root, "plans", lab)`. `can` is `"write"` for an editor or owner of an approved lab, otherwise `"read"`.
  - **`signin.ts`:** the session cookie, sign-in, applying, `me`, members and operator routes.
    - The rate limit key is the client's address: `X-Forwarded-For`'s first entry when hosted, else the socket's address, from `@hono/node-server`'s `getConnInfo`.
  - **`open.ts`:** `openShelf` gives way to `labShelf(conn, lab): RunShelf`.
  - **`serve.ts` and `cli.ts`:** pass `database` and `hosted: env.HOSTED === "true"` through from `admin`.

- [ ] **Step 4: Run them to see them pass, and every admin test**

Run: `pnpm test:db packages/commons && pnpm vitest run packages/commons/src/admin`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/commons/src
git commit -s -m "The admin API signs people in, serves each lab under its own path, and has an operator's page"
```

### Task 6: The admin app: sign-in, applying, a lab picker, Your lab, and Operator

**Files:**

- Modify: `packages/admin/src/api.ts`, `main.tsx`, `components/Shell.tsx`, `pages/ReviewPage.tsx`, `components/Live.tsx` (drop the name box when signed in)
- Create: `packages/admin/src/pages/SignInPage.tsx`, `ApplyPage.tsx`, `LabsPage.tsx`, `YourLabPage.tsx`, `OperatorPage.tsx`, `components/Session.tsx`
- Test: `packages/admin/src/pages.test.tsx`

**Interfaces:**

- Consumes: the Task 5 routes and the `me` shape (re-exported from `admin-types`).
- Produces:
  - `setLab(slug: string | null)` in `api.ts`. Every run call's prefix becomes `/api/labs/<slug>` when set, else `/api`.
  - `Session` context with `me`, for the Shell and the pages.

- [ ] **Step 1: Write the failing render tests** in `pages.test.tsx`. Render the exported parts, as the existing tests do:
  - `the sign-in form has email and password, and an Apply link only when hosted`;
  - `with no labs, the sign-in page says "There are no labs yet. On the server, run commons lab setup."`;
  - `the lab picker lists each lab with its role, and a pending lab says it's waiting for approval`;
  - `the review form has no name box when signed in, and has one for run folders`;
  - `Your lab lists members with roles, and shows a new password once, in the add form's result`;
  - `the operator table lists pending labs first, with owners and counts`;
  - `the Shell shows the signed-in name, the lab, Sign out, and Operator only for an operator; for run folders it says "On this computer only"`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run packages/admin`
Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `main.tsx` loads `me` first:
    - `folders`: today's app;
    - `signed-out`: the sign-in page, with `/apply` when hosted;
    - `signed-in`: with one lab, `setLab` it; with several, `/labs` picks one and keeps it in `localStorage`.
  - New routes: `/labs`, `/lab` (Your lab, for owners), `/operator`.
  - A `401` from any call reloads `me`.
  - Pages are plain, in the style of the existing ones (`Title`, `Notice`, Tailwind classes already used).

- [ ] **Step 4: Run them to see them pass, and build**

Run: `pnpm vitest run packages/admin && pnpm --filter @long-commons/admin build`
Expected: PASS, and the build succeeds.

- [ ] **Step 5: Commit**

```bash
git add packages/admin
git commit -s -m "The admin app signs in, picks a lab, manages its members, and has an operator's page"
```

### Task 7: ADR 29, the guides, compose, and a check from a fresh clone

**Files:**

- Create: `docs/adr/0029-labs-accounts-and-sign-in.md`
- Modify:
  - docs: `docs/guides/self-hosting.md`, `docs/guides/the-admin-app.md`, `docs/start/commands.md` (or wherever commands are listed; follow part 1), the roadmap's Phase 5 section, `README.md` if it mentions the tunnel as the only way in;
  - config: `compose.yaml` (pass `HOSTED`, default unset), `.env.example`.
- Test: `packages/db/src/container.itest.ts` (extend)

- [ ] **Step 1: Extend the container test (failing first).** After compose is up, `docker compose exec commons node packages/commons/src/cli.ts lab setup --slug test-lab --name "Test lab" --email t@example.org --person Tess` prints a password. A `POST /api/sign-in` to the published port with it returns `200` and a `commons_session` cookie, and `GET /api/me` with the cookie lists `test-lab`.

Run: `pnpm test:db packages/db/src/container.itest.ts`
Expected: FAIL before compose and the guide's steps match (for example, if `HOSTED` or the plans folder isn't wired). Then PASS.

- [ ] **Step 2: Write ADR 29** with these sections:
  - Context: the part 1 limits and Dominic's choices;
  - Decision: separate accounts with the door left open, approach A, `--lab`, hosted and self-hosted, roles, sessions, operator;
  - What row-level security does and doesn't protect against;
  - Alternatives: B, C, and shared accounts.

  Then update the guides:
  - the self-hosting guide: making your lab, `--adopt-local` for a part 1 install, adding people, resetting a password, the update steps (let runs stop, migrate, continue), and that HTTPS in front is needed before the app is reached over the internet;
  - the admin app guide: sign-in, roles, Your lab, Operator;
  - the commands page: the new commands and `--lab`;
  - the roadmap: 2a done, 2b next.

- [ ] **Step 3: Check it from a fresh clone, as a second person would.** In the scratchpad:
  1. `git clone` the branch, `pnpm install`, `pnpm --filter @long-commons/admin build`;
  2. follow the self-hosting guide's steps with compose: `lab setup`, sign in over HTTP, `simulate` a run with `--lab`, and see it in the app;
  3. make a second lab, and see that its member can't see the first lab's run.

  Record what happened in the ledger.

- [ ] **Step 4: Full checks**

Run: `pnpm check && pnpm typecheck && pnpm test && pnpm test:db`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add docs compose.yaml .env.example packages/db/src/container.itest.ts README.md
git commit -s -m "ADR 29, the guides for labs and sign-in, and the container test signs in"
```
