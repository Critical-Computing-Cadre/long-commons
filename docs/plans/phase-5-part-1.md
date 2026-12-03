---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, postgres]
created: 2026-12-03
---

# Phase 5, part 1: a run in Postgres, and one container: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every command and the admin app read and save a run through one interface, `RunPlace`,
whose two places are a folder, as today, and Postgres. The Long Commons ships as one container with
Postgres beside it.

**Architecture:**

- **A new package, `packages/db` (`@long-commons/db`),** copies Truman 3's `packages/db`:
  - Drizzle schema and migrations;
  - `runMigrations`;
  - `applyAppRole` for the `commons_app` login;
  - the migration-safety check;
  - `createTestDatabase` for `*.itest.ts` tests.
- **`packages/commons/src/place/`** holds:
  - the `RunPlace` interface;
  - `FolderPlace`, which wraps today's `readRun`, `writeRun`, lock and file code;
  - `DatabasePlace`, which saves only new and changed rows, inside a transaction;
  - `openPlace` and `openShelf`, which pick a place from a run's name and `DATABASE_URL`.
- **Every module that takes `dir: string` for a run takes `place: RunPlace` instead.** Each
  `readFile(join(dir, …))` becomes `place.readText(…)`.

**Tech Stack:**

- As now: Node 24 TypeScript, Hono, Zod, Vitest, Biome.
- New: Postgres 18, `drizzle-orm` 0.45.4, `postgres` 4.1.1 and `drizzle-kit` 0.31.11.

**Spec:** `docs/superpowers/specs/2026-12-03-phase-5-part-1-design.md`, with Dominic's answer and
the calls listed there. It's binding.

## Global Constraints

- No test calls a model or needs Truman 3. `pnpm test` needs no Postgres. Database tests are
  `*.itest.ts`, run by `pnpm test:db` with `TEST_DATABASE_URL` pointing at a Postgres server the
  tests may create databases on.
- Versions are in step with Truman 3: Postgres 18, `drizzle-orm` 0.45.4, `postgres` 4.1.1,
  `drizzle-kit` 0.31.11.
- A migration may only add things (Truman ADR 86).
- The Long Commons runs as `commons_app`, never as the owner or a superuser (Truman ADR 21).
- Every table has a `lab` column, and every query names the lab. Part 1's only lab is `local`.
- Folders behave exactly as today. Every existing test passes unchanged, except where a signature
  moves from `dir` to `place`.
- `simulate`, `sweep`, the examples and the tests work without a database. Sweeps always write a
  folder.
- With `DATABASE_URL` set, a bare name (`who-1`) is a database run, and any name with a `/` is a
  folder. Without it, every name is a folder.
- For a database run, `review.csv` is written only by `export`. Decisions come only from the admin
  app.
- Pseudonyms only. Plain words. An ADR for the decision (ADR 28).
- Sign off commits, and end each with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  Run `pnpm check && pnpm typecheck && pnpm test` before a task is done, and `pnpm test:db` for any
  task with `*.itest.ts` files.

## Review Focus

1. **A run name that isn't safe in the database,** such as `../x`, `a b`, an empty name or one over
   100 characters, is refused by `openPlace` with a message, never stored. (Task 5.)
2. **`DATABASE_URL` set to a database that can't be reached, or isn't migrated,** gives one line
   saying so, and what to run (`commons db migrate`), not a stack trace. (Task 5.)
3. **A save that fails partway,** for example when the connection drops, leaves the run as it was
   before that save. The next save from the same store writes everything still unsaved. (Task 3.)
4. **A store whose rows of a kind went missing** (fewer than were saved, other than record events),
   makes `save` refuse with the kind's name rather than drift from the database. (Task 3.)
5. **A second `resume` of a database run** is refused while the first holds the lock, and succeeds
   once the first process has ended. (Task 3 for the lock, Task 5 for the command.)

---

### Task 1: The `db` package: schema, migrations, the app's login, and database tests

**Files:**

- Create `packages/db/package.json`, `tsconfig.json`, `drizzle.config.ts`,
  `src/{index,schema,client,migrate,migrate-cli,app-role,migration-safety,testing}.ts`,
  `src/migration-safety.test.ts` and `src/roles.itest.ts`.
- Create `packages/db/migrations/` with the first generated migration.
- Create `vitest.db.config.ts`, which includes `packages/*/src/**/*.itest.ts`.
- Modify the root `package.json` (`"test:db": "vitest run --config vitest.db.config.ts"`) and
  `vitest.config.ts`, which excludes `*.itest.ts`.
- Modify `.github/workflows/ci.yml`: add a `db` job with a `postgres:18` service that runs
  `pnpm test:db`.
- Add `compose.yaml`'s `postgres` service now (port `127.0.0.1:5433:5432`, user and password
  `commons`), for development.

**Interfaces:**

- Produces:
  - `createDb(url: string): { db: Database; sql: postgres.Sql; close(): Promise<void> }`.
  - `runMigrations(db: Database): Promise<void>`.
  - `applyAppRole(db, { role = "commons_app", password? }): Promise<boolean>`.
  - `assertAppLogin(sql): Promise<void>`. It throws `"The Long Commons connects as the owner or a
    superuser. Connect as commons_app (see the self-hosting guide)."` when `rolsuper` is set, or when
    the current user owns the `runs` table.
  - `unsafeWhileRunning(sqlText: string): string[]`.
  - `createTestDatabase(): Promise<{ url: string; ownerUrl: string; destroy(): Promise<void> }>`,
    from `@long-commons/db/testing`.
  - The schema:
    - `runs`: `id` bigserial pk, `lab` text not null, `name` text not null, `plan` jsonb not null,
      `created_at` timestamptz default now(), unique (`lab`, `name`).
    - One row table for each kind, made by one factory `rowTable(name)` with the same columns:
      `id` bigserial pk, `lab` text not null, `run_id` bigint not null references `runs`,
      `world_id` text (nullable), `body` jsonb not null, index (`run_id`, `id`). The kinds are
      `worlds`, `members`, `gate_rows`, `model_calls`, `mandates`, `votes`, `violations`,
      `amendments`, `checks`, `decisions`, `codes` and `beliefs`.
    - `events`: the same, plus `event_id` text not null, unique (`run_id`, `world_id`, `event_id`).
    - `run_files`: `lab`, `run_id`, `path` text, `text` text not null, primary key (`run_id`,
      `path`).

- [ ] **Step 1: Write `migration-safety.test.ts`**, adapted from Truman 3's
      `packages/db/src/migration-safety.test.ts`, with the same cases: drops a table, drops a column,
      renames something, retypes a column, sets not null, adds a required column with no default, and
      the `-- stop-the-api:` way out. It also has a test that every file in `packages/db/migrations`
      after the first is safe.
- [ ] **Step 2: Run** `pnpm vitest run packages/db`. Expected: FAIL, because `migration-safety.ts`
      doesn't exist.
- [ ] **Step 3: Implement the package.** Copy `migration-safety.ts`, `client.ts`, `migrate.ts` and
      `testing.ts` from Truman 3, renamed. `testing.ts` reads `TEST_DATABASE_URL` and uses role
      `commons_app`. Write `schema.ts`, then run `pnpm --filter @long-commons/db db:generate`.
      `applyAppRole` grants `SELECT, INSERT, UPDATE, DELETE` on all tables, the sequences, and
      `MAINTAIN` on all tables, so the app can vacuum after a withdrawal. It has no append-only part.
- [ ] **Step 4: Write `roles.itest.ts`**, with these tests:
  - `the app's login reads and writes rows`;
  - `the app's login can't create, alter or drop a table`: each one rejects;
  - `the app's login can vacuum a table`;
  - `assertAppLogin refuses the owner and accepts commons_app`.
- [ ] **Step 5: Run** `pnpm test:db` with a local Postgres up (`docker compose up -d postgres`,
      `TEST_DATABASE_URL=postgres://commons:commons@127.0.0.1:5433/commons`). Expected: PASS. Also run
      `pnpm test`, and expect PASS with no `.itest.ts` run.
- [ ] **Step 6: Commit** "The db package: runs in Postgres tables, migrations that only add, and an
      app login that can't change tables".

### Task 2: `RunPlace`, and the folder place

**Files:**

- Create `packages/commons/src/place/place.ts` (the interface),
  `place/folder.ts`, `place/contract.ts` (shared tests as a function) and `place/folder.test.ts`.
- Modify `store.ts`, adding `forgotten` to `RunStore`.

**Interfaces:**

- Produces, in `place/place.ts`:

```ts
export interface RunPlace {
  /** How a person names this run: a folder's path, or a database run's name. */
  readonly name: string;
  readonly kind: "folder" | "database";
  /** Whether a run is here: a plan.json, or a row in runs. */
  exists(): Promise<boolean>;
  read(): Promise<RunStore>;
  /** Saves what this store holds. Never removes rows another process added (decisions, checks, codes). */
  save(store: RunStore): Promise<void>;
  /** A file of the run that isn't rows, by its path in a folder: "state.json", "controls.json",
   *  "controls.jsonl", "alerts.json", "review.csv", "measures/norms.csv". null when there's none. */
  readText(path: string): Promise<string | null>;
  /** Replaces a file whole; a reader sees the old text or the new. */
  writeText(path: string, text: string): Promise<void>;
  /** Adds a line to a file, safely beside other writers. */
  appendText(path: string, text: string): Promise<void>;
  /** Paths under a prefix, such as "measures/", sorted. */
  listFiles(prefix: string): Promise<string[]>;
  /** The decisions made so far, including ones another process added since this store was read. */
  readDecisions(): Promise<DecisionRecord[]>;
  appendDecision(record: DecisionRecord): Promise<void>;
  /** Takes the run's lock, or throws "Another process (<who>) is running this run. Stop it first." */
  lock(): Promise<() => Promise<void>>;
  /** Who holds the lock, in words ("process 4121"), or null. */
  holder(): Promise<string | null>;
  /** Whether people's typed decisions in review.csv count. True for a folder, false for the database. */
  readonly handEdits: boolean;
}
```

- `RunStore.forgotten: number` goes up by one each time `addEvents` removes or wipes anything. The
  database place uses it to know a withdrawal happened.
- `folderPlace(dir: string): RunPlace`, in `place/folder.ts`.
- `describePlace(label: string, make: () => Promise<{ place: RunPlace; another: () => RunPlace; done: () => Promise<void> }>)`,
  in `place/contract.ts`. `another()` opens the same run as a second process would.

- [ ] **Step 1: Write `place/contract.ts`** with these tests:
  - `a saved run reads back the same`: build a store from `examples/agent-share` by `simulate`'s
    code on the fake platform, save it, read it, and compare every kind and `events(worldId)` with
    `toEqual`.
  - `a second save after more turns reads back the same`.
  - `a decision another process appended survives this store's save`.
  - `a check added by another process's save survives this store's save`: `another()` reads,
    pushes a check and saves, then the first store pushes a gate row and saves. Both are there.
  - `a withdrawal empties words on the next save`: add a participant's post, save, add their
    `withdraw` event, save, read. The post is gone, and a model call that quoted them reads
    "Emptied: …".
  - `files: missing is null, written reads back, appended lines keep their order, listFiles is sorted by prefix`.
  - `the lock: a second lock is refused while the first holds it, and taken once it's let go`.
  - `exists is false before the first save, and true after`.
- [ ] **Step 2: Write `place/folder.test.ts`,** which calls `describePlace("a folder", …)` over a
      temp directory. Run `pnpm vitest run packages/commons/src/place`. Expected: FAIL, because
      `place/folder.ts` doesn't exist.
- [ ] **Step 3: Implement `folderPlace`:**
  - `read` and `save` call `readRun` and `writeRun`;
  - `lock` and `holder` call `takeLock` and `lockHolder` (holder words: `process <pid>`);
  - the files use `writeSafely` and `appendFile`, with `mkdir` for `measures/`;
  - `readDecisions` reads `decisions.jsonl`;
  - `appendDecision` appends a line.

  Add `forgotten` to `addEvents`.
- [ ] **Step 4: Run** `pnpm vitest run packages/commons/src/place` and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** "A run's place: one interface, and the folder behind it".

### Task 3: The database place

**Files:**

- Create `packages/commons/src/place/database.ts` and `place/database.itest.ts`.
- Modify `packages/commons/package.json` to depend on `@long-commons/db`.

**Interfaces:**

- Consumes `createDb`, the schema and `assertAppLogin` (Task 1), and `RunPlace` and `describePlace`
  (Task 2).
- Produces:
  - `databasePlace(db: Database, opts: { lab: string; name: string }): RunPlace`, with `kind`
    `"database"` and `handEdits` false;
  - `databaseRuns(db, lab): Promise<string[]>`, sorted.

- [ ] **Step 1: Write `database.itest.ts`.** Call `describePlace("Postgres", …)` with
      `createTestDatabase`, a new lab name for each test, and `another()` opening a second connection.
      Add these tests:
  - `a save writes only new rows, and rewrites only changed ones`. Save, then push one gate row and
    save again. Every row's `id` from the first save is unchanged, and `max(id)` grew by one.
  - `a withdrawal vacuums the tables it touched`. Spy on the place's `vacuum(tables)` hook and
    expect it to name `events` and `model_calls` after the save that follows a withdrawal, and
    nothing after a save without one.
  - `a save that fails partway leaves the run as it was` (Review Focus 3). Make the second save's
    insert fail by giving one row a `body` Postgres rejects (a string with `\u0000`). The run reads
    back as after the first save. After the row is fixed, the next save writes the rest.
  - `a kind with fewer rows than were saved is refused` (Review Focus 4). Splice a gate row out,
    and expect the save to throw `rows of gate went missing`.
  - `a run in one lab can't be read by its name from another`.
  - `the lock goes when its connection ends` (Review Focus 5). End the first connection, and a
    second `lock()` succeeds.
- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL, because `database.ts` doesn't exist.
- [ ] **Step 3: Implement `databasePlace`.**
  - It keeps a `WeakMap<RunStore, Known>`. For each kind, `Known` holds the ids and the JSON text
    of the rows this store read or saved, in order. For events, it's a `Map` from `world/eventId`
    to JSON.
  - `save` runs in one transaction:
    - upsert the `runs` row with the plan;
    - for each kind, update rows whose JSON changed and insert rows past the known ones (`returning
      id`);
    - for events, upsert the changed ones and delete the removed ones;
    - write `cursors.json` to `run_files`.

    `Known` is updated only after the commit. After the commit, if `store.forgotten` grew since the
    last save, it runs `VACUUM` on the tables it updated or deleted from, outside the transaction.
  - `read` orders each kind by `id`.
  - `lock` holds `pg_try_advisory_lock(hashtextextended(lab || '/' || name, 0))` on its own
    connection.
  - `holder` asks `pg_locks`, and answers `a runner connected to the database (backend <pid>)`.
  - `appendText` is `insert … on conflict do update set text = run_files.text || excluded.text`.
- [ ] **Step 4: Run** `pnpm test:db` and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** "The database place: only new and changed rows, one transaction a save, and
      a lock that goes with its process".

### Task 4: Everything that reads or writes a run goes through its place

**Files:**

- Modify:
  - `worlds/state.ts`, `worlds/controls.ts`, `worlds/status.ts`, `worlds/sync.ts` and
    `worlds/runner.ts`;
  - `admin/review.ts`, `admin/live.ts` and `admin/server.ts`;
  - `export/export.ts` and `cli.ts`;
  - each of their tests, where a `dir` becomes `folderPlace(dir)`.
- Create `place/shelf.ts`.

**Interfaces:**

- Consumes `RunPlace` and `folderPlace` (Task 2).
- Produces:
  - Every function below now takes `place: RunPlace` where it took a run's `dir: string`:
    - `readState`, `hasState`, `saveState`;
    - `readControls`, `readChanges`, `changeControls`;
    - `health`, `notices`, `unposted`, `markPosted`;
    - `syncRun`, `decide`, `liveView`;
    - `startRun`, `prepareRun`, `resumeRun` and `runWorlds`;
    - `exportLine`'s runs.

    The names don't change. `takeLock` and `lockHolder` stay folder-only, behind `folderPlace`.
  - `writeReviewCsv(place: RunPlace, store: RunStore): Promise<void>`, in `admin/review.ts`, writes
    `review.csv` only when `place.handEdits`. The runner, `check`, `sync` and `decide` call it in
    place of their own writes.
  - `interface RunShelf { list(): Promise<string[]>; open(name: string): RunPlace | null }` and
    `folderShelf(root: string): RunShelf`. `open` refuses a name with `/`, `\` or `..`, as the
    admin's `runDir` does today. `createAdminApp` takes `shelf: RunShelf` in place of `root`.
  - The measures are written with `place.writeText("measures/<file>.csv", …)`. `exportLine` copies
    them from `place.listFiles("measures/")`. `sync`'s check for lost samples reads
    `place.listFiles("")` for `.csv` files other than `review.csv`.

- [ ] **Step 1:** Change the signatures, and the tests' calls to them, first. Run `pnpm typecheck`.
      Expected: FAIL at every caller not yet moved.
- [ ] **Step 2:** Move each module's file reads and writes to its place, until `pnpm typecheck`
      passes. Nothing under `worlds/`, `admin/` or `export/` imports `node:fs` for a run any more:
      `rg "node:fs" packages/commons/src/{worlds,admin,export}` shows only `serve.ts` (the app's
      files) and `export.ts`'s writes to `--out`.
- [ ] **Step 3: Add `review.csv is written only where people's typed decisions count`** to
      `admin/review.test.ts`, with a stub place whose `handEdits` is false: `writeReviewCsv` writes
      nothing. Run it, and expect FAIL until `writeReviewCsv` checks `handEdits`. Then expect PASS.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expected: PASS, with the same
      number of tests passing as before, plus the new ones.
- [ ] **Step 5: Commit** "Every reader and writer of a run goes through its place".

### Task 5: The commands on a database: names, import, export, migrate, and the admin app

**Files:**

- Create `place/open.ts`, `place/open.test.ts` and `place/commands.itest.ts`.
- Modify `cli.ts` (usage, `import`, `export --folder`, `db migrate`, every `<dir>` argument) and
  `admin/serve.ts` (`--listen`).

**Interfaces:**

- Consumes `databasePlace`, `databaseRuns` (Task 3), `RunShelf` and `folderShelf` (Task 4).
- Produces:
  - `openPlace(name: string, env: Record<string, string | undefined>): Promise<RunPlace>`. With
    `DATABASE_URL` and no `/` in the name, it's a database run in lab `local`. A database name must
    match `^[a-z0-9][a-z0-9._-]{0,99}$`, or it throws `"<name> isn't a run name: use lower-case
    letters, digits, '.', '_' and '-', up to 100 characters."` Otherwise it's `folderPlace(name)`.
  - `openShelf(runsFlag: string | undefined, env): Promise<RunShelf>`. With `DATABASE_URL`, it's the
    database's runs in lab `local`, and `--runs` is refused with a message. Otherwise it's
    `folderShelf(runsFlag ?? "runs")`.
  - `closePlaces(): Promise<void>`, which ends the shared connection. `main` calls it on the way out.
  - The commands:
    - `commons import <folder> [--as <name>]`: the name defaults to the folder's base name. It
      refuses a name that's already there.
    - `commons export <run>... --out <dir>`, as now, from either place.
    - `commons export <run> --folder <dir>` writes the run as a run folder: `writeRun` plus every
      `run_files` entry.
    - `commons db migrate` reads `DATABASE_OWNER_URL` and `COMMONS_APP_PASSWORD`, and runs
      `runMigrations` then `applyAppRole`.
    - `commons admin [--listen 127.0.0.1] [--port 5190]`.
  - A failed connection or a missing `runs` table is one line: `"The database at DATABASE_URL can't
    be reached: <reason>."` or `"The database has no tables yet. Run commons db migrate."` Exit code
    is 1.

- [ ] **Step 1: Write `open.test.ts`.** It needs no database:
  - `a name with a slash is a folder, even with DATABASE_URL`;
  - `without DATABASE_URL every name is a folder`;
  - `a database name that isn't safe is refused`, for `../x`, `a b`, `""`, `A`, and 101 characters
    (Review Focus 1).
- [ ] **Step 2: Write `commands.itest.ts`,** which drives `main` with `io.env.DATABASE_URL` from
      `createTestDatabase`:
  - `simulate into the database, then export matches the folder's export byte for byte`. Simulate
    `examples/who-steers` to a folder and to the name `who-1`, export both, and compare every file.
  - `import a folder, then export matches the folder's export byte for byte`, with a `review.csv`
    whose typed decision is kept.
  - `export --folder writes a run folder that reads back the same`.
  - `launch and resume a human run on the fake platform in the database`, using the minutes-long
    plan from Phase 4's tests. `status` reports it, and `pause` changes it.
  - `a second resume is refused while the first runs` (Review Focus 5).
  - `an unreachable database is one line` (port 1), and `an unmigrated database says to run commons
    db migrate` (Review Focus 2).
  - `the admin API lists and reads database runs`.
- [ ] **Step 3: Run** `pnpm vitest run packages/commons/src/place/open.test.ts` and
      `pnpm test:db`. Expected: FAIL.
- [ ] **Step 4: Implement** `open.ts`, the commands, `--listen` (`startAdmin({ host })`, whose
      allowed hosts stay `127.0.0.1:<port>` and `localhost:<port>`), and the usage lines.
- [ ] **Step 5: Run** `pnpm check && pnpm typecheck && pnpm test && pnpm test:db`. Expected: PASS.
- [ ] **Step 6: Commit** "The commands and the admin app work on a database run; import, export
      --folder and db migrate".

### Task 6: One container, the self-hosting guide, and ADR 28

**Files:**

- Create `Dockerfile`, `.dockerignore`, `docs/adr/0028-a-run-in-postgres.md` and
  `docs/guides/self-hosting.md`.
- Modify `compose.yaml`, which adds `migrate` and `commons` services.
- Modify the docs: `docs/start/roadmap.md` (the Phase 5 row and a "Phase 5, hosting" section),
  `docs/start/what-it-can-do.md`, `docs/start/commands.md`, and `docs/guides/the-admin-app.md`
  ("on a server" points to the self-hosting guide).
- Modify `.github/workflows/ci.yml`: the `checks` job also runs `docker build .`.

**Interfaces:**

- Consumes the commands from Task 5.
- The image is based on `node:24-slim`:
  - `pnpm install --frozen-lockfile`;
  - `pnpm --filter @long-commons/admin build`;
  - `ENTRYPOINT ["node", "packages/commons/src/cli.ts"]`;
  - `CMD ["admin", "--listen", "0.0.0.0", "--port", "5190"]`.
- The compose services:
  - `postgres`;
  - `migrate`, which runs `db migrate` once, with `DATABASE_OWNER_URL` and `COMMONS_APP_PASSWORD`;
  - `commons`, which depends on `migrate` completing, uses `DATABASE_URL` as `commons_app`, maps
    ports `127.0.0.1:5190:5190`, and has `restart: unless-stopped`.

  The passwords come from `.env`. `.env.example` lists them, with values for this machine only.

- [ ] **Step 1: Write `container.itest.ts`** in `packages/db/src`. It runs only when `docker` is on
      the path, and skips otherwise. It runs `docker compose up -d --wait`, then
      `docker compose exec commons commons simulate examples/agent-share/plan.yaml --out demo-1`. Then
      `GET http://127.0.0.1:5190/api/runs` lists `demo-1`. Afterwards it runs `docker compose down -v`.
- [ ] **Step 2: Run** it. Expected: FAIL, because there's no `Dockerfile`.
- [ ] **Step 3: Write** the `Dockerfile`, `.dockerignore` and the compose services.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Write ADR 28 and the guide.** ADR 28 covers:
  - one interface, two places;
  - why it wasn't Postgres only, or folders on a shared disk;
  - only new and changed rows;
  - another writer's rows are kept;
  - the lock;
  - the `lab` column;
  - names;
  - `review.csv` for database runs.

  The guide covers:
  - compose on a laptop or a server;
  - the two logins;
  - `commons db migrate` after each update;
  - `import` and `export --folder`;
  - backups with `pg_dump`, kept 30 days, which a lab may change;
  - withdrawal: the live data at the next save, its tables vacuumed, backups once their 30 days
    pass, and the change log recycled by Postgres;
  - reaching the app by a tunnel or a private network, since it has no sign-in until part 2.

  Update the roadmap, `what-it-can-do`, `commands` and `the-admin-app`.
- [ ] **Step 6: Run** `pnpm check && pnpm typecheck && pnpm test && pnpm test:db`. Expected: PASS.
- [ ] **Step 7: Commit** "One container with Postgres beside it, the self-hosting guide, and ADR 28".
