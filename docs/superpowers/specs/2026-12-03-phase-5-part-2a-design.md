# Phase 5, part 2a: labs, accounts and sign-in, with each lab's rows kept apart

## Why

Dominic wants the Long Commons to be a Seahaven service that Drew's lab and other labs sign in to,
and that any lab can also run on its own server (see the part 1 design,
`2026-12-03-phase-5-part-1-design.md`). Part 1 put runs in Postgres and the Long Commons in one
container. Its admin app has no sign-in: it's reached through a tunnel, every run in the database
belongs to one lab, `local`, and a reviewer types their own name beside a decision.

Part 2a lets more than one lab use one Long Commons. People sign in, each lab sees only its own
runs, and Postgres itself keeps one lab's rows away from another's. On a hosted Long Commons, labs
apply and Dominic approves them, as on hosted Truman (Truman ADR 70). A self-hosted Long Commons
has one team, made on the server.

Part 2 was split in two (Dominic, 2026-12-03). **2b** adds each lab's own model keys (Anthropic and
OpenAI) and a starter budget on the host's keys (Truman ADR 71). Until then, every run uses the
server's keys, which is fine while Dominic approves each lab himself.

## Decisions Dominic made (2026-12-03)

- **Accounts are the Long Commons' own, not shared with Truman.** A lab self-hosting the Long
  Commons may not run Truman at all, the Long Commons reaches Truman only through the contract, and
  the two hold different kinds of data. But the door stays open to one Seahaven sign-in later:
  - an account is keyed by its email, stored lower-case;
  - passwords use Truman's format (`scrypt$N$r$p$salt$key`, from `packages/accounts` in Truman 3),
    so a hash can move between them unchanged;
  - labs have a slug, named the way Truman names teams.

  "Sign in with Seahaven" (OpenID Connect on both services, accounts linked by email) is a later
  decision, not built here.
- **The command line names its lab.** Anyone with a shell on the server holds `DATABASE_URL`, so the
  command line is trusted as an operator is. `--lab <slug>` (or `COMMONS_LAB`) says which lab a
  database run belongs to. With one lab, it's chosen without saying. With more than one, a command
  that needs a lab refuses to guess and lists them. Labs from outside start runs from the app or
  with a lab token, which is part 3.
- **Approach A for keeping labs apart:** one app login, and each transaction names its lab (below).
- **Part 2 is split into 2a (this) and 2b (keys and budget).**

## Goals

### Labs, accounts and sessions

- **New tables:**
  - `labs`: `slug` (the key, and the value in every run table's `lab` column), `name`, `status`
    (`pending`, `approved` or `suspended`), `application` (JSON: institution, an optional web page,
    what they want to study), `created_at`.
  - `accounts`: `id`, `email` (unique, lower-case), `name`, `password_hash`, `operator` (boolean),
    `created_at`.
  - `lab_members`: `lab`, `account`, `role` (`owner`, `editor` or `viewer`, as Truman's teams).
  - `sessions`: `token_hash` (SHA-256 of the cookie's token), `account`, `created_at`,
    `expires_at`. Deleting an account deletes its sessions.
- **A lab's slug** matches the run name pattern, `^[a-z0-9][a-z0-9._-]{0,99}$`. `local` is a
  lab's slug like any other.
- **Roles:**
  - a **viewer** reads the lab's runs, plans and review queue;
  - an **editor** also records review decisions and changes a run's switches (pause, unpause,
    budget);
  - an **owner** also adds and removes the lab's members, in the app.
- **Sessions** last 14 days, in an `HttpOnly`, `SameSite=Lax` cookie named `commons_session`. The
  cookie is `Secure` on a hosted Long Commons, which is always behind HTTPS. Signing out deletes
  the session. Resetting a password deletes all of that account's sessions.
- **Signing in, applying and resetting are rate limited** by the client's address, as Truman's are:
  a few tries a minute, then `429` "Too many attempts. Please wait a minute and try again." The
  limit is kept in memory, since there's one server process.
- **No email in 2a.** A password made on the server is printed once by the command that made it,
  for the operator to pass on. A person who forgets theirs asks the operator, who resets it from the
  command line.

### Postgres keeps each lab's rows apart (row-level security)

- **Every run table** (`runs`, every row table, `events`, `run_files`) gets row-level security, with
  one policy for the app's login:

  ```sql
  using (lab = current_setting('app.lab', true))
  with check (lab = current_setting('app.lab', true))
  ```

  With `app.lab` unset, `current_setting` returns null and no row matches, so a query run without
  a lab sees nothing and writes nothing. It fails closed.
- **The database place sets the lab for each transaction.** Every read and every save of a database
  run happens inside a transaction that starts with `select set_config('app.lab', <lab>, true)`.
  The `true` makes it last only to the end of that transaction, so a pooled connection never
  carries one lab's setting into another lab's request. Reads that today run as separate queries
  outside a transaction (`read`, `exists`, `readText`, `readDecisions`, `databaseRuns`) move into
  one. The `where lab = ...` in every query stays, as a second guard.
- **The run's lock** stays a session advisory lock on its reserved connection. `pg_locks` isn't
  under row-level security, so `holder()` and `stillHeld()` work unchanged.
- **The owner bypasses row-level security**, as Postgres owners do. Only `commons db migrate`, and
  the setup command that adopts `local` runs (below), connect as the owner.
- **The lab and account tables are not under row-level security.** An account belongs to more than
  one lab, so the server checks a person's membership in code before it opens anything for a lab,
  and then opens it with that lab's setting.
- **The operator's counts** come from a `security definer` function owned by the database's owner,
  `lab_counts()`, granted to `commons_app`. It returns, for each lab: its runs, its worlds (rows of
  `worlds`), its model calls (rows of `model_calls`), and when one of its runs was last saved
  (the newest row's `created_at` across the run tables, or the run's). Counts of rows and one
  time, never a row's body or a file's text. (My call: the Long Commons doesn't store people's
  seats, so "people seated" isn't counted; that comes with the platform's numbers, later.)
- **Turning on row-level security stops a running part 1 runner**, since its code never sets
  `app.lab`. The migration carries the `-- stop-the-api:` line, and the guide's update steps say
  to let runs stop (updating the container already stops them), migrate, then continue them.
- **What row-level security protects against** is the app's own mistakes: a query that forgets its
  lab, or a route that opens the wrong one. It doesn't stop someone who holds the database's login,
  since they can set any lab. Only the operator and the server should hold it. ADR 29 says so.

### The admin app, signed in

- **With `DATABASE_URL` set, the admin app needs sign-in.** Every `/api` route needs a session,
  except `/api/health`, signing in, applying (when hosted), and the sign-in state itself.
  Without a session, a route answers `401`, and the app shows the sign-in page.
- **A lab is in the path:** `/api/labs/:lab/runs/...`, with the same routes as today below it, and
  `/api/labs/:lab/plans`. A route first checks the person is a member of `:lab` with a role that
  allows it, and answers `404` if they aren't a member, so a lab's existence isn't confirmed to
  others. Then it opens that lab's shelf.
- **Before any lab exists** (a part 1 database just migrated), the app's sign-in page says "There
  are no labs yet. On the server, run commons lab setup." There's no unsigned path for database
  runs; the command line keeps working through the `--lab` rule's case 3. (My call.)
- **A lab's plans** are read from its own folder, `plans/<slug>/` under the admin app's root, and
  never from anywhere else, so one lab can't read another's plan files. Without `DATABASE_URL`,
  plans are read from the root as now. Uploading plans is part 3. (My call.)
- **A person in one lab goes straight to it.** A person in several picks one from a list.
- **A decision or a change to a run's switches is recorded by the signed-in person's name.** The
  "your name" box goes when signed in. `by` is the account's name, and the request may not send
  its own.
- **An owner manages the lab's members** on a Your lab page: add someone by email, name and role,
  change a role, remove someone. Adding an email with no account makes the account and shows its
  password once. A lab always keeps at least one owner.
- **Run folders are unchanged.** Without `DATABASE_URL`, the admin app reads run folders as now,
  with no sign-in, on 127.0.0.1 only, and with the typed name.
- **The existing guards stay:** the Host check, JSON-only writes, and the Origin check. A hosted
  Long Commons lists its public address with `--allow-host`, and the Origin check accepts
  `https://<host>` when `HOSTED` is set, since it's behind HTTPS.

### Hosted and self-hosted

- **`HOSTED=true` turns on applying.** Without it, nobody can apply, and labs are made on the
  server.
- **A lab applies from the sign-in page** with its name, slug, institution, an optional web page,
  what it wants to study, and the applicant's name, email and chosen password (at least 12
  characters). That makes a `pending` lab with the applicant as its owner, and signs them in. An
  email that already has an account is refused, and they're told to sign in instead. A slug
  already taken is refused.
- **A pending lab** can sign in, and see that it's waiting. It has no runs, and the command line
  refuses to start or continue a run for it ("<lab> is waiting for approval").
- **A suspended lab's runs stop.** A runner checks its lab's status when it starts and before each
  turn's save, and stops with "<lab> is suspended" if it's suspended. Its members can still sign
  in, read their runs and export them. They can't record decisions or change switches. Reinstating
  brings it back, and a stopped run is continued as any stopped run is.
- **Operators** (`accounts.operator`) see an **Operator** page listing every lab, pending first,
  with its application, its owners' names and emails, and `lab_counts()`. They approve, suspend and
  reinstate labs there. An operator isn't made a member of any lab by being an operator, and the
  page never opens a run. Being an operator is set on the server with `commons account operator
  <email>`, never in the app.
- **Limits** on what a lab may use (Truman ADR 70's limits) are not in 2a. They come with starting
  runs from the app in part 3, where they'd bite.
- **Self-hosted:** labs are made on the server, approved from the start. The first is usually the
  only one.

### Commands

All of these use `DATABASE_URL` (the app's login), except `lab setup --adopt-local`.

- `commons lab setup --slug <slug> --name <name> --email <email> --person <name>` makes an
  approved lab and its first owner, and prints the owner's password once if the account is new.
  - `--adopt-local` also moves every run in lab `local` into the new lab. It changes the `lab`
    column across the run tables in one transaction, and needs `DATABASE_OWNER_URL`, since moving
    a row between labs is what row-level security refuses the app's login. It refuses if the new
    lab already has a run with the same name as one being moved.
  - Without `--adopt-local`, setup refuses while lab `local` has runs, and says to add
    `--adopt-local` or `--leave-local`. With `--leave-local`, those runs stay reachable with
    `--lab local`. (My call: so no run is stranded without a word.)
- `commons lab add <lab> --email <email> --person <name> --role <role>` adds someone, making their
  account if needed and printing its password once.
- `commons lab list` lists labs with their status.
- `commons lab approve|suspend|reinstate <lab>`.
- `commons account reset-password <email>` prints a new password once and signs them out
  everywhere.
- `commons account operator <email> [--off]`.
- **`--lab <slug>` and `COMMONS_LAB`** on every command that names a database run (`launch`,
  `simulate`, `status`, `check`, `export`, `import`, `review`, and the rest). The rule:
  1. `--lab`, else `COMMONS_LAB`;
  2. else the only lab, if there's exactly one;
  3. else, with no labs at all, `local`, so a database made in part 1 keeps working until a lab is
     set up;
  4. else it refuses: "This Long Commons has more than one lab: say which with --lab (a, b, c)."

  A lab named this way must exist, except `local`, which is always accepted while it has runs.
  A lab with no row in `labs` (only ever `local`) counts as approved. Run folders ignore `--lab`.

### Docs and the decision record

- **ADR 29**, "Labs, accounts and sign-in", with the decisions above, the approaches, and what
  row-level security does and doesn't protect against.
- **The self-hosting guide** gains: making your lab (`lab setup --adopt-local` for a part 1
  install), adding people, resetting a password, and that the tunnel is no longer the only safe
  way in, but HTTPS in front is needed before the app is reached over the internet.
- **The admin app guide** gains sign-in, roles, and the Your lab page. **The commands page** gains
  the new commands and `--lab`. **The roadmap** marks 2a done and 2b next.

## Non-goals

- Each lab's own model keys and a starter budget (2b).
- Lab tokens, uploading plans, starting runs from the app, limits (part 3).
- Email of any kind: invitations, password reset links, approval notices (Truman ADR 72 has the
  model for later).
- One sign-in shared with Truman (the door is kept open, above).
- Two-factor sign-in.
- Encrypting each lab's data under its own key (Truman ADR 82; after part 4).
- A Postgres role for each lab, or a database for each lab (approaches B and C).
- Sign-in for run folders.

## Anti-goals

These would make it a failure even if it ran:

- **A lab's rows reachable with `app.lab` unset**, or with another lab's. A query without a lab must
  see nothing.
- **The operator page showing anything of a run**: words, names, plans, decisions.
- **One request's lab setting leaking to another** through a pooled connection.
- **A password, a session token or its hash in a log, an error, or a response** after the one time
  a new password is printed.
- **A reviewer able to put someone else's name on a decision** when signed in.
- **Run folders made harder to use.** A laptop trial still needs nothing but Node, and no account.
- **A part 1 database that stops working** before its owner sets up a lab.

## Constraints

- From `CLAUDE.md`: pseudonyms only in worlds and the record (accounts hold researchers' real names
  and emails, which never enter a run); no test calls a model or needs Truman 3; write the test
  first; an ADR for each decision; plain words.
- Versions in step with Truman 3: Postgres 18 (row-level security, `security definer`, `MAINTAIN`
  all present), `drizzle-orm` 0.45.4, `postgres` 4.1.1, `drizzle-kit` 0.31.11, Hono.
- Migrations only add (the migration-safety test). Turning on row-level security and adding
  policies and a function are additions.
- `applyAppRole` must grant `EXECUTE` on `lab_counts()` to `commons_app` after every migration, and
  must not grant `BYPASSRLS`.

## Approaches

- **A. One app login, and each transaction names its lab.** (Picked.) Policies compare `lab` with
  `current_setting('app.lab')`, set with `set_config(..., true)` at the start of every transaction.
  The operator's counts come through one `security definer` function. Small change: the database
  place already takes `{ lab, name }`.
- **B. A Postgres role for each lab,** switched to with `SET ROLE` per request. Grants back the
  policies, but approving a lab creates a database role, every migration grants to every role, and
  self-hosting gets harder. Little gain over A.
- **C. A database or schema for each lab.** The strongest separation, but every migration runs once
  per lab, the operator's counts need a query per lab, and it undoes part 1's one set of tables.
  Worth it only with each lab's own encryption key, after part 4.

## What's left to the builder

- The admin app's sign-in, apply, lab picker, Your lab and Operator pages: plain, in the style of
  the existing pages.
- The rate limit's numbers, copying Truman's (`apps/api/src/rate-limit.ts` in Truman 3).
- How the server finds the client's address for the rate limit behind a proxy: trust
  `X-Forwarded-For` only when `HOSTED` is set.
- Tests, as the plan sets them. Database tests are `*.itest.ts` under `pnpm test:db`. These at
  least:
  - with `app.lab` unset, `commons_app` sees no row of any run table, and can insert none;
  - with lab A set, a query for lab B's run by its id finds nothing;
  - two requests for different labs at once, on one pool, each see only their own;
  - the operator page's response holds no word of any run;
  - a person not in a lab gets `404` for its runs, a viewer gets `403` for a decision;
  - a decision's `by` is the signed-in name, whatever the request sends;
  - a suspended lab's runner stops at its next save;
  - `--lab` resolution, all four cases;
  - `lab setup --adopt-local` moves every row of a `local` run, and the run reads the same after.
