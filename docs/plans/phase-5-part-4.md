---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-5, hosting, aws]
created: 2026-12-09
---

# Phase 5, part 4: the hosted Long Commons on AWS: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `cdk deploy` makes a stage of the hosted Long Commons in Truman's VPC and AWS
account. A merge to main deploys staging, and production waits for a person. `sleep` and `wake`
wind a stage down and back up. A deploy is skipped while a stage is asleep, and held while a
launched run is going.

**Architecture:**

- **The app side** (`packages/`): a `busy_jobs()` function and `commons hosting busy`, which
  sleep and the deploy job ask before stopping anything. The client's address comes from
  `COMMONS_TRUSTED_PROXIES`, and `/api/health` answers on any Host, for the load balancer.
- **`infra/`** (new workspace package), a copy of Truman's patterns:
  - `lib/stages.ts`: the two stages, and the connection count.
  - `lib/commons-stack.ts`: the stack `commons-<stage>`. It finds Truman's VPC, and makes:
    - RDS and the secrets;
    - ECS with three services, the database update, and an admin task;
    - the load balancer, and CloudFront with an "asleep" page;
    - the re-stop function, the alarms and budget, and the deploy role.
  - `scripts/`: `sleep`, `wake` and `before-deploy`. They're TypeScript on the AWS SDK, with
    clients passed in so tests use fakes.
- **`.github/workflows/deploy.yml`**: staging on a merge, production after approval. Each job asks
  `before-deploy` first.

**Tech Stack:** Node 24 running TypeScript directly, pnpm, Postgres 18, Hono, Vitest, Biome.
New, in `infra/` only, at Truman's versions:

- `aws-cdk-lib` 2.278.0;
- `constructs` 10.8.1;
- `aws-cdk` 2.1149.0;
- the AWS SDK v3 clients `@aws-sdk/client-ecs`, `-rds`, `-ssm`, `-cloudwatch-logs` and
  `-cloudwatch`, one 3.x version for all, pinned exactly.

**Spec:** `docs/superpowers/specs/2026-12-09-phase-5-part-4-design.md`

## Global Constraints

- **Names**, which the stack sets and the scripts use:
  - the stack: `commons-<stage>`;
  - the cluster: `commons-<stage>`;
  - the services: `commons-<stage>-app`, `-worker` and `-runs`;
  - the task families: `commons-<stage>-admin` and `-database-update`;
  - the database instance: `commons-<stage>`;
  - the parameters: `/commons-<stage>/asleep` (`asleep`, `waking` or `awake`) and
    `/commons-<stage>/admin-task` (JSON `{ "subnets": string[], "securityGroups": string[] }`);
  - the deploy role: `commons-<stage>-deploy`;
  - production's alarms: `commons-production-health`, `commons-production-database-storage` and
    `commons-production-database-connections`. Staging has none, so sleep and wake skip them there.
- Every resource is tagged `project: long-commons`.
- **The CDK bootstrap qualifier is `commons`.** The deploy role may take on only
  `arn:aws:iam::<account>:role/cdk-commons-*`.
- **Accounts:** staging `966038456825`, production `935902555319`, both in `us-east-1`, with zones
  `us-east-1a` and `us-east-1b`.
- **This repository:** owner `Critical-Computing-Cadre` (`ownerId` 83366217), name
  `long-commons` (`repositoryId` 1476220430).
- **Truman's VPC is found by its Name tag, `truman3-<stage>/Network`,** with `Vpc.fromLookup`. The
  result is committed in `infra/cdk.context.json`. Synth and deploy run with `--no-lookups`, as
  Truman's do, so CI asks AWS nothing at synth.
- **Connection limits:** micro 74, small 176. A stage's worst case is
  `2×10 + 10 + (5 + 3×maxRuns) + 10 + 10`.
  - production: `small`, `maxRuns` 20, which comes to 115;
  - staging: `micro`, `maxRuns` 6, which comes to 73.
- **Host keys and prices on production only.** The host's secret is named
  `commons-production/anthropic-api-key` and is made by hand. Production's price list, in dollars
  per million tokens:
  - `claude-haiku-5-5`: input 0.50, output 2.50;
  - `claude-sonnet-5-5`: input 2, output 10.
- **`monthlyBudget`:** 75 for production. Staging has no budget and no alarms.
- **`commons hosting busy` exit codes:**
  - 0: nothing going;
  - 10: a launched run is `waiting` or `running`;
  - 11: only simulations or sweeps are `waiting` or `running`.

  Any other code is a failure and is never read as idle.
- **No test calls AWS, a model, or Truman.** The scripts take their clients as arguments.
- Plain words. Write the test first and watch it fail. `git commit -s`, with the
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line. Run
  `pnpm check && pnpm typecheck && pnpm test` before calling a task done. Task 1 also runs
  `pnpm test:db`.

## Review Focus

1. **An `X-Forwarded-For` with fewer addresses than trusted proxies,** or with none: this gives the
   first address there is, or the socket's, and never throws. Pinned in Task 2.
2. **A launched run that's `stopped`, waiting for a person:**
   - it doesn't hold a deploy or a sleep;
   - `hosting busy` lists it apart, as "stopped, waiting for a person";
   - sleep prints that list before going on.

   Pinned in Tasks 1 and 6.
3. **The asleep parameter is missing** (a stage's first deploy): read as awake. Pinned in Task 7.
4. **The admin task fails to start, or exits with a code other than 0, 10 or 11:**
   `before-deploy` and `sleep` stop with an error. They never go on as if idle. Pinned in Tasks 6
   and 7.
5. **Running `wake` on an awake stage, or `sleep` on an asleep one,** does nothing and says so.
   Wake sets the parameter to `waking` before it starts the database, so the re-stop function
   doesn't stop it again. Pinned in Task 6.

---

### Task 1: `busy_jobs()` and `commons hosting busy`

**Files:**

- Create: `packages/db/migrations/0007_busy_jobs.sql` (and its `meta` entry, made the way 0006's
  was)
- Modify: `packages/db/src/app-role.ts` (grant, beside `lab_activity`)
- Test: `packages/db/src/labs-apart.itest.ts`
- Create: `packages/commons/src/hosting/busy.ts`, `packages/commons/src/hosting/busy.test.ts`
- Modify: `packages/commons/src/cli.ts` (dispatch `hosting busy` beside `lab` and `account`, and
  `USAGE`)

**Interfaces:**

- Produces: the SQL function `busy_jobs()` returns
  `TABLE (lab text, id uuid, kind text, state text, run text)`. It gives every lab's jobs in
  `waiting`, `running` or `stopped`. It's security definer, and execute is granted to the app login
  only.
- Produces: `busyReport(rows: BusyRow[]): { code: 0 | 10 | 11; lines: string[] }` in
  `hosting/busy.ts`, where `BusyRow = { lab: string; id: string; kind: JobKind; state: JobState; run: string | null }`.
- Produces: `commons hosting busy [--json]` prints `lines` (or, with `--json`, one line
  `{"launched":[…],"stopped":[…],"other":[…]}`) and exits with `code`.

- [ ] **Step 1: Write the failing database test.** In `labs-apart.itest.ts`, add
      `test("busy_jobs gives every lab's waiting, running and stopped jobs, and nothing else")`. Make
      jobs in two labs: one in each of `waiting`, `running`, `stopped`, `done` and `failed`. Call
      `select * from busy_jobs()` as the app login with no `app.lab` set. Expect exactly the
      `waiting`, `running` and `stopped` ones, from both labs. Add a second test: a login that isn't
      the app login can't execute it.
- [ ] **Step 2: Run** `pnpm test:db -- labs-apart`. Expect FAIL: the function doesn't exist.
- [ ] **Step 3: Write `0007_busy_jobs.sql`** in the shape of `lab_activity()` in `0004_jobs.sql`:
      `SECURITY DEFINER SET search_path = public, pg_temp`, and `REVOKE ALL … FROM PUBLIC`. Add the
      grant in `app-role.ts`. `migration-safety.ts` must still pass.
- [ ] **Step 4: Run** `pnpm test:db -- labs-apart`. Expect PASS.
- [ ] **Step 5: Write the failing unit tests** in `busy.test.ts`:
  - no rows gives code 0 and the line `Nothing is going.`
  - a `launch` in `waiting` or `running` gives code 10. Its line is
    `Launched run <run> (<lab>) is <state>.`
  - only `simulate` or `sweep` jobs gives code 11, with one line each:
    `A <kind> (<lab>, <id>) is <state>. It's taken again after a wake or a deploy.`
  - a `launch` in `stopped` gives code 0, or 11 if there are other jobs. Its line is
    `Launched run <run> (<lab>) is stopped, waiting for a person.`
  - a launched run going and a simulation together give code 10, and list both.
- [ ] **Step 6: Run** `pnpm vitest run packages/commons/src/hosting`. Expect FAIL.
- [ ] **Step 7: Implement `busyReport`,** and the `hosting busy` command in `cli.ts`. It reads
      `busy_jobs()` with the app login from `DATABASE_URL`, prints, and returns the code. Add to
      `cli.test.ts` a test that an unknown `hosting` subcommand stops with the usage.
- [ ] **Step 8: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 9: Commit:** "A hosted Long Commons can say what's going, for sleep and deploys".

### Task 2: The client's address behind two proxies, health on any Host, and the starter line

**Files:**

- Modify: `packages/commons/src/admin/signin.ts` (`clientAddress`) and its callers
- Modify: `packages/commons/src/admin/server.ts` (the Host check)
- Modify: `packages/commons/src/cli.ts` (`admin` reads `COMMONS_TRUSTED_PROXIES`)
- Modify: `packages/admin/src/pages/YourLabPage.tsx` (`StarterBudget`)
- Test: `signin.test.ts`, `server.test.ts`, `YourLabPage.test.tsx` (or the file that tests
  `StarterBudget` now)

**Interfaces:**

- Produces: `clientAddress(c: Context, proxies: number): string`. `proxies` is 0 when the server
  isn't hosted.
- Produces: `trustedProxiesFrom(env): number | null`. It's `COMMONS_TRUSTED_PROXIES` as a whole
  number from 1, else 1 when unset, else null. The `admin` command stops on null with
  `COMMONS_TRUSTED_PROXIES is a whole number of proxies, from 1.`

- [ ] **Step 1: Write the failing tests.**
  - With `proxies` 2:
    - `"spoof, 203.0.113.5, 130.176.1.1"` gives `203.0.113.5`;
    - `"203.0.113.5, 130.176.1.1"` gives `203.0.113.5`;
    - `"203.0.113.5"` gives `203.0.113.5` (Review Focus 1);
    - no header falls back to the socket's address, else `"unknown"`, and doesn't throw.
  - With `proxies` 1, the last address, as now. With 0, the header is ignored.
  - `trustedProxiesFrom`:
    - `{}` gives 1;
    - `"2"` gives 2;
    - `"0"`, `"x"` and `"1.5"` give null.
  - In `server.test.ts`: `GET /api/health` with `Host: 10.0.1.7:5190` answers 200 on a server with
    `hosts` set, and `GET /api/me` with that Host still gets 403.
  - `StarterBudget` shows `The starter budget is for trying a plan. For a study, add your own key below.`
    whenever it shows the budget.
- [ ] **Step 2: Run** the three test files. Expect FAIL.
- [ ] **Step 3: Implement.** The proxies' count comes from the `admin` command, through
      `createAdminApp`'s options, to `signInRoutes`. The Host check skips only `GET /api/health`.
      Change the comment on `clientAddress` to say the proxies are counted from the end.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "Behind CloudFront and a load balancer, a visitor's address is counted from the end".

### Task 3: `infra/` and its stages

**Files:**

- Create: `infra/package.json` (`@long-commons/infra`, `"type": "module"`, scripts below), and
  `infra/tsconfig.json` (as Truman's)
- Create: `infra/cdk.json` (as Truman's, with `"app": "node bin/commons.ts"`), and
  `infra/cdk.context.json` (`{}` until a person looks the VPCs up)
- Create: `infra/lib/stages.ts`, `infra/lib/stages.test.ts`
- Modify: `pnpm-workspace.yaml` (add `infra`), `vitest.config.ts` (add `"infra"` to `projects`), and
  `biome.json` if it has to see `infra/cdk.out` as ignored

**Interfaces:**

- Produces: `interface Stage`, with these fields:
  - `name: "staging" | "production"`, `account`, `region`;
  - `holdsRealData: boolean`;
  - `availabilityZones: string[]`;
  - `databaseSize: "micro" | "small"`, `databaseStorageGb`, `backupDays`;
  - `maxRuns`;
  - the container sizes `appCpu`, `appMemoryMb`, `workerCpu`, `workerMemoryMb`, `runsCpu` and
    `runsMemoryMb`;
  - `trumanUrl?: string`;
  - `hostPrices?: Record<string, { input: number; output: number }>`;
  - `hostKeySecrets?: { anthropic: string }`;
  - `monthlyBudget?: number`;
  - `domains?` (Truman's shape);
  - `deployFrom?` (Truman's shape).
- Produces: `STAGES: Record<"staging" | "production", Stage>`,
  `DATABASE_CONNECTION_LIMITS = { micro: 74, small: 176 }` and
  `mostDatabaseConnections(stage: Stage): number`.
- Scripts in `package.json`:
  - `typecheck`, `synth`, `diff` and `deploy`, as Truman's;
  - `lookup` (`cdk synth --quiet` with lookups on, to fill `cdk.context.json`);
  - `sleep` (`node scripts/sleep.ts`) and `wake` (`node scripts/wake.ts`);
  - `before-deploy` (`node scripts/before-deploy.ts`).

- [ ] **Step 1: Write the failing tests** in `stages.test.ts`:
  - each stage's `mostDatabaseConnections` is at most its size's limit;
  - production gives 115 and staging gives 73;
  - staging has no `hostPrices`, `hostKeySecrets` or `monthlyBudget`;
  - production's `hostPrices` is exactly the list in Global Constraints;
  - production holds real data and staging doesn't;
  - both stages have `deployFrom` set to this repository.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Write `stages.ts`.**
  - Starting container sizes: app 512/1024, worker 1024/2048, runs 512/1024.
  - Production's `trumanUrl` is `https://app.truman-research.org`.
  - Staging's `trumanUrl` is unset, with a comment to fill it from `truman3-staging`'s CloudFront
    output.
  - `domains` is unset on both, with a comment that Seahaven's domain is still to come.
- [ ] **Step 4: Run** `pnpm install && pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "infra: the two stages, and what each may open of its database".

### Task 4: The stack, part 1: database, secrets and the containers

**Files:**

- Create: `infra/lib/commons-stack.ts`, `infra/lib/commons-stack.test.ts`
- Create: `infra/lib/run-database-update.cjs` and its test, copied from Truman's with our names
- Create: `infra/bin/commons.ts`, as Truman's `bin/truman.ts`, with no dist folders.
  - It refuses a stage it doesn't know.
  - Its stack uses `new DefaultStackSynthesizer({ qualifier: "commons" })`.

**Interfaces:**

- Produces: `class CommonsStack extends Stack`, with props `{ stage: Stage; imageDirectory: string }`.
  Tests build it as Truman's tests do, with `env` set and a Dockerfile in a temporary folder.
- Produces: `withDatabaseAddress(login, passwordVariable)`, as Truman's. On top of Truman's, the
  entry point does this:
  - When `COMMONS_HOST_PRICES_JSON` is set, it writes it to `/tmp/host-prices.json`.
  - It then exports `COMMONS_HOST_PRICES=/tmp/host-prices.json`.

- [ ] **Step 1: Write the failing template tests**, with staging and with production:
  - **The network:** the stack uses `Vpc.fromLookup` with `tags: { Name: "truman3-<stage>/Network" }`.
    Its RDS subnet group and its load balancer use the private subnets, and its services use the
    public ones with public addresses.
  - **The database:**
    - one `AWS::RDS::DBInstance` named `commons-<stage>`, Postgres 18, `db.t4g.micro` on staging
      and `db.t4g.small` on production;
    - encrypted, in one zone, with `BackupRetentionPeriod` 7 or 30;
    - `DeletionProtection` only on production;
    - `DeletionPolicy` `Snapshot` on staging and `Retain` on production, as Truman's.
  - **The secrets:** `commons-<stage>/database-app-password` and `commons-<stage>/commons-secret-key`
    exist.
    - On production, the containers also read the host's key from a secret that's imported, not
      made: `commons-production/anthropic-api-key`.
    - On staging, no container has `ANTHROPIC_API_KEY` or `COMMONS_HOST_PRICES_JSON`.
  - **The cluster:** a cluster `commons-<stage>` with three services, each `DesiredCount` 1, on
    ARM64 Fargate.
    - `runs`: `StopTimeout` 120. Its deployment has minimum 0 and maximum 100, and so has
      `worker`'s. `app`'s has 100 and 200.
    - **Commands:**
      - `admin --listen 0.0.0.0 --port 5190` (Task 5 adds the `--allow-host` names);
      - `worker`;
      - `worker --runs`.
    - **Settings:**
      - `HOSTED=true`, `COMMONS_MAX_RUNS` from the stage, `COMMONS_TRUSTED_PROXIES=2`;
      - `COMMONS_TRUMAN_URL` only when the stage has one;
      - production's `COMMONS_HOST_PRICES_JSON`, equal to its `hostPrices`.
    - **Secret settings:** the app's password on all three, and `COMMONS_SECRET_KEY` on `app` and
      `runs`.
  - **The task definitions:** `commons-<stage>-database-update` runs `db migrate` with the owner's
    login, and `commons-<stage>-admin` has a one-day log group. Service logs are kept 14 days.
  - **The database update:** a custom resource runs it before the services. Every service depends
    on it, as Truman's do.
  - **The parameter:** `/commons-<stage>/admin-task` holds the public subnets and the tasks'
    security group.
  - **Firewalls:** the database's security group lets in 5432 only from the tasks' security group.
  - **Tags:** every taggable resource carries `project: long-commons`.
  - **The connection count:** a test that `mostDatabaseConnections` agrees with the pool sizes the
    template's settings imply.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Implement,** following `truman-stack.ts`: the database at lines 470 to 520, the
      containers at 560 to 790, and the database update with its custom resource.
  - Build the image from the repository's `Dockerfile` with `Platform.LINUX_ARM64`.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "infra: the database, its secrets, and the three services".

### Task 5: The stack, part 2: the load balancer, CloudFront and the asleep page

**Files:**

- Modify: `infra/lib/commons-stack.ts` and `commons-stack.test.ts`
- Create: `infra/lib/asleep.html`

**Interfaces:**

- Consumes: Task 4's app service and its security group.
- Produces: the output `Address`, CloudFront's domain name, or the first of `domains.names`.

- [ ] **Step 1: Write the failing template tests.**
  - **The load balancer:**
    - internal, in the private subnets;
    - its security group lets in only CloudFront's origin-facing prefix list, as Truman's;
    - its target group checks `/api/health` on port 5190.
  - **CloudFront:** one distribution whose default behaviour reaches the load balancer through a
    VPC origin.
    - The behaviour has caching off, all viewer headers, cookies and query strings, and every
      method. It redirects HTTP to HTTPS.
    - It uses `PriceClass_100` and a response headers policy with HSTS.
  - **The asleep page:**
    - a private bucket, reached only through origin access control;
    - a behaviour for `/asleep.html` on that bucket;
    - error responses for 502 and 503 that answer 503 with `/asleep.html`, with no caching.
  - `asleep.html` says:

    ```text
    The Long Commons is asleep or restarting.
    If it isn't back in a few minutes, ask the operator to wake it.
    ```

    It loads nothing else.
  - **The app's `--allow-host`** names the distribution's domain, and each name in `domains` when
    there are any.
  - **With `domains`:** a certificate and an alias record, as Truman's `domains`. That's tested
    with a made-up stage, since no real stage has one yet.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Implement,** following `truman-stack.ts` at about lines 280 to 330.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "infra: CloudFront in front, and a page for when it's asleep".

### Task 6: Sleep, wake, and stopping the database again after 7 days

**Files:**

- Create: `infra/scripts/aws.ts`, which is the clients and `runAdminTask`
- Create: `infra/scripts/sleep.ts`, `infra/scripts/wake.ts`, and `infra/scripts/sleep-wake.test.ts`
- Create: `infra/lib/restop.cjs` and `infra/lib/restop.test.ts`
- Modify: `infra/lib/commons-stack.ts` and its test

**Interfaces:**

- Produces, in `aws.ts`:
  - `type Clients = { ecs; rds; ssm; logs; cloudwatch }`, the v3 clients;
  - `clientsFor(stage: Stage): Clients`;
  - `runAdminTask(c: Clients, stage: Stage, command: string[]): Promise<{ exitCode: number; lines: string[] }>`.

    It reads `/commons-<stage>/admin-task`, runs `commons-<stage>-admin` with
    `command` as its container command, and waits until the task stops. It reads the exit code
    and the task's log lines.

    It throws `The admin task didn't start: <reason>.` when the task can't be placed, or stops
    with no exit code.
- Produces: `sleep(c, stage, opts: { yes: boolean; ask: (q: string) => Promise<boolean>; out: (line: string) => void }): Promise<number>`.
- Produces: `wake(c, stage, out): Promise<number>`.
- Produces: `asleepState(c, stage): Promise<"asleep" | "waking" | "awake">`. A missing parameter
  reads as `awake`.

- [ ] **Step 1: Write the failing tests,** with fake clients that record calls in order.
  - **Sleep, with `busy` exiting 10:**
    - It prints the runs, then
      `<stage> has launched runs going. End them or wait for them, then sleep.`
    - It returns 1 and changes nothing.
  - **Sleep, with `busy` exiting 11:** it asks
    `Simulations or sweeps are going. They're taken again after a wake. Sleep anyway?`. If not
    asked to go on, it stops with nothing changed. With `yes`, it goes on.
  - **Sleep, with `busy` exiting 0,** goes in this order:
    1. update the three services to `desiredCount` 0;
    2. wait until each has `runningCount` 0;
    3. disable the production alarms' actions;
    4. set the parameter to `asleep`;
    5. stop the database.

    Before going on, it prints any lines for stopped launched runs (Review Focus 2).
  - **Sleep, with `busy` exiting 3 or failing to start,** returns 1 with that error. Nothing
    changes (Review Focus 4).
  - **Sleep on an asleep stage** prints `<stage> is asleep already.` and returns 0 (Review Focus 5).
  - **Wake** goes in this order:
    1. set `waking`;
    2. start the database, and wait until it's available;
    3. set each service to 1, and wait until stable;
    4. enable the alarm actions;
    5. set `awake`;
    6. print `<stage> is awake.`
  - **Wake on an awake stage** prints `<stage> is awake already.` and returns 0.
  - **The re-stop handler**, `restop.cjs`, given a database-started event:
    - It stops `commons-<stage>` only when the parameter is `asleep`.
    - It logs `Stopped commons-<stage> again: it's asleep.`
    - Given `waking` or `awake`, it does nothing.
  - **The template:**
    - the parameter `/commons-<stage>/asleep` starts as `awake`;
    - an EventBridge rule on RDS event `RDS-EVENT-0088` for `commons-<stage>` targets a function
      running `restop.cjs`;
    - that function may only read that parameter and `rds:StopDBInstance` that instance.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Implement.** The command lines are `pnpm --dir infra sleep <stage> [--yes]` and
      `pnpm --dir infra wake <stage>`, using the person's own AWS login. Polls wait 10 seconds between
      asks, with a 20-minute limit that stops with a line naming what it waited for.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "infra: sleep and wake, and a sleeping database stays stopped".

### Task 7: Deploying from GitHub: skipped while asleep, held while launched runs go

**Files:**

- Create: `infra/scripts/before-deploy.ts`, `infra/scripts/before-deploy.test.ts`
- Create: `.github/workflows/deploy.yml`
- Modify: `infra/lib/commons-stack.ts` and its test (the deploy role)

**Interfaces:**

- Consumes: `asleepState` and `runAdminTask` from Task 6.
- Produces: `beforeDeploy(c, stage, opts: { evenWithRuns: boolean }): Promise<{ verdict: "deploy" | "skipped" | "held"; lines: string[] }>`.
  The command `pnpm --dir infra before-deploy <stage> [--even-with-runs]` maps it like this:
  - It prints the lines.
  - In GitHub Actions, it writes `verdict=<verdict>` to `$GITHUB_OUTPUT` and the lines to
    `$GITHUB_STEP_SUMMARY`.
  - It exits 0 for all three verdicts. A failure exits 1.

- [ ] **Step 1: Write the failing tests:**
  - **Asleep:** `skipped`, with
    `skipped: <stage> is asleep. Wake it, then re-run this deploy.` The admin task isn't run.
  - **A missing parameter:** read as awake (Review Focus 3).
  - **`busy` exits 10:** `held`, with the run lines and
    `held: launched runs are going. Re-run this deploy when they've ended.`
  - **With `evenWithRuns`:** `deploy`, with
    `Deploying with launched runs going, as asked.` first.
  - **`busy` exits 0 or 11:** `deploy`.
  - **`busy` exits anything else, or doesn't start:** it throws, so the job fails (Review Focus 4).
  - **The deploy role**, in the template:
    - It's named `commons-<stage>-deploy`.
    - It's trusted by the provider imported as
      `arn:aws:iam::<account>:oidc-provider/token.actions.githubusercontent.com`.
    - Its subject is
      `repo:Critical-Computing-Cadre@83366217/long-commons@1476220430:environment:<stage>`.
    - It may `sts:AssumeRole` only `cdk-commons-*`.
    - It may run the admin task and read its logs and both parameters, with `iam:PassRole` for that
      task's roles only.
    - The stack makes no `AWS::IAM::OIDCProvider`.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Implement `before-deploy.ts`** and the role, following `truman-stack.ts` at about
      lines 1280 to 1340.
- [ ] **Step 4: Write `deploy.yml`** on Truman's `deploy.yml`, with the same pinned actions and
      `.nvmrc`:
  - **Triggers:** pushes to main, ignoring `docs/**` and `*.md`.
  - **Jobs:**
    - `staging`;
    - `production`, which `needs: staging` and uses `environment: production`.
  - **Each job:**
    1. check, typecheck and test;
    2. take `commons-<stage>-deploy`;
    3. run `pnpm --dir infra before-deploy <stage>`;
    4. only when `verdict` is `deploy`, run
       `pnpm --dir infra deploy -c stage=<stage> --require-approval broadening`, which fails
       rather than widen permissions without a person;
    5. ask `/api/health` at the stack's `Address` output.
  - **Production** also gets Truman's newest-merge check. Copy `scripts/check-newest-deploy.sh` and
    its test.
- [ ] **Step 5: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 6: Commit:** "Deploys from GitHub: skipped while asleep, held while launched runs go".

### Task 8: Alarms and the Long Commons' own budget

**Files:**

- Modify: `infra/lib/commons-stack.ts` and its test

**Interfaces:**

- Produces: the three alarms, by the names in Global Constraints, which Task 6's sleep and wake
  already disable and enable.

- [ ] **Step 1: Write the failing template tests.**
  - **Production:**
    - an SNS topic `commons-production-alerts`, with its email subscribers added by hand. Its ARN
      is an output.
    - a Route 53 health check on `https://<Address>/api/health` every 30 seconds, and its alarm;
    - alarms on the database's free storage (under 2 GB) and its connections (over 150);
    - an `AWS::Budgets::Budget` of 75 USD a month. Its cost filter is
      `TagKeyValue: ["user:project$long-commons"]`, and it notifies at 80% forecast and 100%
      actual.
  - **Staging:** none of these.
- [ ] **Step 2: Run** `pnpm vitest run infra`. Expect FAIL.
- [ ] **Step 3: Implement,** following Truman's alerts.
- [ ] **Step 4: Run** `pnpm check && pnpm typecheck && pnpm test`. Expect PASS.
- [ ] **Step 5: Commit:** "infra: production's alarms, and a budget for the Long Commons alone".

### Task 9: ADR 33, the deploying guide, and the roadmap

**Files:**

- Create: `docs/adr/0033-the-hosted-long-commons-on-aws.md`
- Create: `docs/guides/deploying.md`
- Modify: `docs/guides/self-hosting.md`, `docs/guides/from-a-program.md`, `docs/start/roadmap.md`,
  and the guides index if there is one

- [ ] **Step 1: Write ADR 33.** It covers the spec's decisions and their reasons:
  - Truman's VPC, found by tag;
  - our own database;
  - sleep by hand;
  - our own stack and bootstrap;
  - deploys skipped while asleep and held while launched runs go;
  - host keys on production only, and the price list;
  - the budget by tag.

  It also covers the one link left to Truman, the GitHub sign-in provider, and what removing
  Truman's stack would mean.
- [ ] **Step 2: Write `deploying.md`:**
  - **Before the first deploy, in each account:**
    1. `cdk bootstrap --qualifier commons --toolkit-stack-name CDKToolkit-commons aws://<account>/us-east-1`;
    2. `pnpm --dir infra lookup -c stage=<stage>`, then commit `cdk.context.json`;
    3. on production, make `commons-production/anthropic-api-key`;
    4. turn on the cost tag `project`;
    5. set up the two GitHub environments, with production's reviewers.
  - The first deploy.
  - **The first operator:** the `aws ecs run-task` command for `lab setup` and
    `account operator`.
  - Sleep and wake: what they refuse, and what still costs money asleep.
  - The `--even-with-runs` warning.
  - That changing `COMMONS_SECRET_KEY` makes every lab enter its keys again.
  - The domain, for when Seahaven's is known.
  - A cost table, awake and asleep, marked as an estimate with its date.
- [ ] **Step 3: Update the other docs:**
  - `self-hosting.md` points to `deploying.md`.
  - `from-a-program.md` gains: "A 503 with the asleep page means the service is asleep. Ask its
    operator. Trying again won't wake it."
  - **The roadmap:**
    - part 4 is done;
    - "What waits on others" no longer lists Truman's civic and scheduled doors, shared
      reactions, folding or `read_post`;
    - it points to the note "From the Long Commons, what's still open" for the three asks left.
- [ ] **Step 4: Run** `pnpm check`. Expect PASS.
- [ ] **Step 5: The check by hand,** which can't be a test, recorded in the PR:
  - `pnpm --dir infra synth -c stage=staging` fails only for want of `cdk.context.json` lookups,
    with CDK's missing-context message.
  - With a made-up context file in a scratch copy, it synthesizes both stages.
  - `pnpm --dir infra before-deploy staging` without AWS credentials fails with an error. It
    doesn't print a verdict.
- [ ] **Step 6: Commit:** "ADR 33 and the deploying guide: the hosted Long Commons on AWS".
