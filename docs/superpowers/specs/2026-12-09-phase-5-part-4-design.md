# Phase 5, part 4: the hosted Long Commons on AWS

## Why

Parts 1 to 3c made the Long Commons a service. It has runs in Postgres, labs and sign-in, uploads, workers, lab keys, launched runs, and tokens for programs. So far it runs only under `docker compose` on one machine. Part 4 puts it on AWS beside hosted Truman (Seahaven's service), so Drew's lab can sign in at a real address and Drew's model can reach it with a token.

Use will come in bursts for a while: a pilot, or a run of sweeps, then quiet weeks. So it has to cost little when nobody is using it.

## What Dominic decided (2026-12-09)

- **Beside Truman, sharing its VPC** and its two AWS accounts (staging and production).
- **The address is a subdomain of Seahaven's domain.** The domain's name and where its DNS lives are still to come. Until then, staging uses CloudFront's own address, as Truman's staging does.
- **Secrets in Secrets Manager,** as Truman does: `COMMONS_SECRET_KEY` and the host's model keys.
- **One runs-worker container.** It holds up to `COMMONS_MAX_RUNS` runs (ADR 31).
- **The database is our own small RDS in Truman's VPC** (option 1 below), and the stage can be wound down when it isn't in use.
- **Winding down is by hand:** a sleep command and a wake command (option 1 below).
- **A CDK stack of our own, in this repo** (approach A below).
- **A deploy waits while a launched run is going.** It refuses and lists the runs, as sleep does.
- **The Long Commons has its own budget,** counted only for its own resources.
- **Only production gets the host's keys.** Staging has none: a lab on staging uses its own keys, and Dominic uses his.
- **A simple default price list for the $5 starter budget.** It's meant to be enough to try things, and labs are expected to move to their own keys quickly.

## Goals

- **One `cdk deploy` makes a stage:**
  - CloudFront at the stage's address;
  - a load balancer;
  - an ECS cluster running the app, the worker and the runs worker;
  - the database update each deploy runs;
  - an RDS Postgres 18 database;
  - the stage's secrets.
- **A merge to main deploys staging.** Production waits for a person, as in Truman's ADR 88.
- **`sleep` and `wake` wind a stage down and back up.** Sleep refuses while a launched run is going.
- **A cost estimate per stage, asleep and awake,** in the docs.

## Non-goals

- Changing anything in Truman's stack, apart from what our stack needs to find its VPC (see Constraints).
- Waking automatically, or sleeping on a timer. Either can be added on top of sleep and wake later.
- A container per launched run (ADR 31's option C).
- Email from the Long Commons. It sends none today.
- Several app containers, or scaling. One of each service is enough for now.

## Anti-goals

- **A deploy or a sleep that stops a run with people in it,** mid-turn or without the runs worker's own SIGTERM handling.
- **Our deploy touching Truman,** or Truman's touching ours.
- **A secret in the repo, a template, a log or the image.**
- **Every visitor sharing one sign-in rate limit,** because the server took a proxy's address for theirs.
- **A sleeping stage that silently comes back** after RDS restarts the database on its own after 7 days, with nobody noticing until the bill.

## Constraints

- Follow Truman's patterns where they apply: `~/Code/truman3/infra/lib/truman-stack.ts`, `stages.ts`, `run-database-update.cjs`, `docs/cloud.md`, and ADRs 21, 23, 73, 86 and 88. They're tested and in use. Copy their reasons too.
- **Truman's VPC has no NAT gateway.** Containers sit in its public subnets with public addresses, so they can reach Secrets Manager, Truman's public address and model APIs. The database and load balancer go in its private subnets.
- **Finding the VPC.** The VPC is made by Truman's stack. Our stack finds it at synth time with `Vpc.fromLookup` by Truman's tag or name, and keeps the IDs in `cdk.context.json`, so a synth in CI asks AWS nothing.

  If Truman's VPC has no stable tag to find it by, adding one to Truman's stack is the one change to Truman this part allows. It's a note for the Truman session, not a change made from here.
- **CloudFront can't reach a private load balancer in `use1-az3`.** Use the zones Truman's stages name.
- **The database connection budget.** RDS allows 74 connections on `micro` and 176 on `small`, less 5 kept for administrators (Truman's `DATABASE_CONNECTION_LIMITS`).

  Ours at worst, from the code (`jobs/runs.ts`, `cli.ts`):
  - the app's pool of 10, twice while a deploy overlaps old and new;
  - the worker's 10;
  - the runs worker's 5, plus 3 for each run it holds, up to `COMMONS_MAX_RUNS`;
  - the database update's 10, and an admin task's 10.

  The worker and the runs worker never overlap in a deploy (see below). A test checks each stage's worst case fits, as Truman's does. _My call:_ production is `small` with `maxRuns` 20: 2×10 + 10 + 65 + 10 + 10 = 115 of 176. Staging is `micro` with `maxRuns` 6: 2×10 + 10 + 23 + 10 + 10 = 73 of 74.
- **The client's address.** Behind CloudFront and the load balancer, the visitor's address is the second from the end of `X-Forwarded-For`, not the last. Hosted, `signin.ts` must trust two proxies (a `COMMONS_TRUSTED_PROXIES` setting, 2 on AWS and 1 under compose), with a test. Without this, every visitor shares one sign-in limit.
- **The app checks the Host header** (`--allow-host`). Each stage's CloudFront address and domain are passed in.
- Plain words. An ADR (33). Test first. Sign off commits.

## Approaches

### The database (Dominic chose 1)

1. **Our own small RDS in Truman's VPC.** About $12 to $25 a month for each stage that's awake. Truman's connection limits stay as they are, and each side's backups, restores and load are separate.
2. **A `commons` database on Truman's server.** No extra cost, but production has no connections to spare (Truman can use 172 of 176). Its pools would shrink, and either side's load or restore would reach the other.
3. **Move Truman's server up a size and share it.** Room for both, about $25 more a month, but still coupled.

### Winding down (Dominic chose 1)

1. **By hand.** `sleep` sets every service to zero and stops the database. `wake` starts the database, waits for it, then starts the services. A scheduled job stops the database again if RDS restarts it while the stage is meant to be asleep.
2. **Automatically when idle,** with a small always-on piece that answers and wakes on the first visit. The cheapest overall, but it's more to build, and a program would wait out the wake.
3. **On a schedule.** It fights runs that last days and programs that call at any hour.

### Where the infrastructure lives (Dominic chose A)

- **A. A CDK stack of our own in this repo (`infra/`), copying Truman's patterns.** Each project deploys itself, and a Long Commons deploy can't touch Truman. The cost is a copy of patterns to keep in step.
- **B. Another stack in Truman's CDK app.** One place for infrastructure, but merges here wouldn't deploy, Truman's deploy role would need our image, and the releases would be tangled.
- **C. Share Truman's load balancer and a path on its CloudFront.** It saves about $16 a month. But it goes against the subdomain, and ties our routing, cookies and deploys to Truman's.

## The design

### Stages

`infra/lib/stages.ts`, as Truman's: `staging` and `production`, in Truman's two accounts and `us-east-1`. Each stage has:

- its name;
- `holdsRealData`, on for production: deletion protection, and the database and secrets kept when the stack is removed;
- its zones, the same as Truman's;
- how to find Truman's VPC;
- `databaseSize` and storage;
- `backupDays` (7 and 30);
- `maxRuns`;
- container sizes;
- `domains?`: a certificate or a Route 53 zone, as Truman's;
- `trumanUrl`, Truman's public address for that stage, as `COMMONS_TRUMAN_URL`;
- `hostPrices?`, the host's price list, production only;
- `hostKeySecrets?`, the names of the host's key secrets, made by hand, production only;
- `monthlyBudget`, in dollars;
- `deployFrom?` (ADR 88's shape).

### The stack, `commons-<stage>`

```
browser / program ──HTTPS──▶ CloudFront (commons.<Seahaven domain>)
                                  │ every path, never cached, all headers and cookies
                                  ▼ VPC origin
                    load balancer, internal, Truman's private subnets
                                  │ port 5190
                                  ▼
          app (commons admin) ── on Fargate, Truman's public subnets
          worker              ── no inbound
          runs worker         ── no inbound, 2 min to stop
                                  │
                                  ▼
                    RDS Postgres 18, private subnets, ours
```

- **CloudFront** sends every path to the load balancer, uncached. The app serves the admin pages and `/api/*` itself, so there's no bucket. It redirects HTTP to HTTPS, uses price class 100, and adds security headers. Answering 503 when the stage is asleep is described under Sleep and wake.
- **The load balancer** is internal and reached through a VPC origin, as Truman's. Its firewall lets in only CloudFront's prefix list. It checks `/api/health` on the app.
- **The ECS cluster.** One task definition per service, all from the repo's `Dockerfile`, built by the deploy for `linux/arm64`.

  | Service | Command                                                       | Count | Firewall               |
  | ------- | ------------------------------------------------------------- | ----- | ---------------------- |
  | app     | `admin --listen 0.0.0.0 --port 5190 --allow-host <addresses>` | 1     | only the load balancer |
  | worker  | `worker`                                                      | 1     | nothing in             |
  | runs    | `worker --runs`                                               | 1     | nothing in             |
  - **The runs worker:** `stopTimeout` 120 s, the most Fargate allows. It is deployed with minimum 0% and maximum 100%, so the old one has finished its turns and let its locks go before the new one starts.
  - **The worker:** minimum 0% too. It works alone, and a job it held is taken again (ADR 30).
  - **The app:** minimum 100% and maximum 200%, as Truman's API.
  - **Settings:**
    - `HOSTED=true` and `COMMONS_TRUMAN_URL`;
    - `COMMONS_HOST_PRICES`, a file baked into the image from the stage's price list, which holds no secret;
    - `COMMONS_MAX_RUNS` and `COMMONS_TRUSTED_PROXIES=2`;
    - `DATABASE_URL`, put together at start from `DATABASE_HOST`, `DATABASE_PORT` and the app's password, as Truman's entry point does.
- **The database update** is a task definition run by each deploy through a custom resource, before the services change (Truman's ADR 86 and `run-database-update.cjs`). It runs `db migrate` with the owner's login and the app's password. A failed update fails the deploy. Migrations already only add (`migration-safety.ts`).
- **An admin task** runs the command line by hand inside the VPC, for `lab setup` and `account operator`. Its logs are kept one day, since `lab setup` prints a password once.
- **RDS for PostgreSQL 18**, in Truman's private subnets, one zone, gp3 storage, encrypted, with automatic backups. Its firewall lets in only our tasks' firewall. The database is called `commons`. The logins are `commons` (owner, made by RDS) and `commons_app`, as now.
- **Logs:** two weeks for the services, one day for the one-off tasks.

### Secrets

| Secret                                        | Made by                                      | Given to                      |
| --------------------------------------------- | -------------------------------------------- | ----------------------------- |
| `commons-<stage>/database-owner`              | the stack, for RDS                           | the database update           |
| `commons-<stage>/database-app-password`       | the stack                                    | every service, the admin task |
| `commons-<stage>/commons-secret-key`          | the stack: 32 random bytes, base64           | app, runs worker              |
| `ANTHROPIC_API_KEY` (host's), production only | a person, by hand, named in `hostKeySecrets` | app, runs worker              |

**Staging has no host keys and no price list.** The host pays for nothing there, so every lab on staging, Dominic's included, uses its own keys from Your lab (ADR 31).

**Production's default price list,** for the $5 starter budget. _My call_, from Anthropic's published prices on 2026-12-09, in dollars per million tokens:

| Model               | Input | Output |
| ------------------- | ----- | ------ |
| `claude-haiku-5-5`  | 0.50  | 2.50   |
| `claude-sonnet-5-5` | 2     | 10     |

Haiku is priced at its rate for prompts over 100K tokens, so the host never charges less than it pays. Nothing larger than Sonnet is on the list, so a lab that wants Opus or another provider uses its own keys. At these prices $5 is roughly 700 short Sonnet turns, or about 2,800 on Haiku (a turn being about 2,000 tokens in and 300 out): enough to try a plan, not to run a study. Your lab and the guide say so, and point to adding a key. The list lives in `stages.ts` and changes by a deploy.

A key passes through no repo, template or log. Changing one means new containers. A lab's own keys and Truman grants stay in the database, sealed with `COMMONS_SECRET_KEY` (ADR 31). Changing that key makes every lab enter its keys again, and the docs say so.

### Sleep and wake

`pnpm --dir infra sleep <stage>` and `pnpm --dir infra wake <stage>`, run by a person with that stage's AWS login.

- **Sleep** first runs the admin task with a new command, `commons hosting busy`. It answers with the launched runs that are `waiting` or `running`, and exits 1 if there are any. If there are, sleep lists them and stops: they're runs with people in them, to end or wait out first.

  Simulations and sweeps waiting or running are listed too, with a question to go on anyway. They're simply taken again after wake (ADR 30).

  Then sleep:
  - sets each service's count to 0, and waits;
  - stops the database;
  - writes `asleep` to an SSM parameter, `/commons-<stage>/asleep`.
- **Wake** starts the database and waits until it's available. Then it starts the services, sets the parameter to `awake`, and checks `/api/health` through CloudFront.
- **RDS restarts a stopped database after 7 days.** An EventBridge rule on RDS's "started" event runs a small function. If the parameter says `asleep`, it stops the database again and logs that it did.
- **A deploy while asleep is skipped** (_my call_). The database is stopped, so the database update can't run, and CloudFormation can't change a stopped RDS instance. The deploy job reads the parameter first. If it says `asleep`, the job ends as skipped, with "skipped: <stage> is asleep. Wake it, then re-run this deploy." in its summary, and it doesn't count as a failure. A sleeping stage never gets new code against an old database. A deploy by hand refuses the same way.
- **While asleep,** CloudFront answers with a 503 and a short page: "The Long Commons is asleep. Ask the operator to wake it." A program gets the same 503. The guide for programs (3c) gains a line about it. Only a 503 or 502 gets this page. CloudFront's custom error page for those codes is acceptable, since the app itself never answers 503.
- **What still costs money asleep:** the load balancer (about $16 a month), RDS storage and backups, secrets, the VPC origin, and logs. The docs give the estimate both ways.

### Deploying from GitHub

As in Truman's ADR 88:

- `.github/workflows/deploy.yml` runs the checks, builds and deploys staging on a merge to main. Production waits for its environment's reviewers.
- GitHub holds no AWS keys. A `commons-<stage>-deploy` role trusts only this repository (by its numbers) and that stage's environment, from main.
- CI refuses a change that widens permissions or a firewall. A person deploys those.
- After deploying, it asks `/api/health` through CloudFront.
- **Before deploying, the job checks two things,** in this order:
  1. **Asleep:** skipped, as under Sleep and wake.
  2. **Launched runs going** (Dominic's decision): the job runs the admin task with `commons hosting busy`, as sleep does. If any launched run is `waiting` or `running`, the job ends as held, listing the runs, with "held: launched runs are going. Re-run this deploy when they've ended." It doesn't count as a failure either. This holds for staging's automatic deploys and production's approved ones. Simulations and sweeps don't hold a deploy: they're taken again after it (ADR 30).

  The reason: Fargate kills the runs worker 120 s after SIGTERM, and nothing limits how long a turn with many residents calling a model takes. A deploy that never stops a launched run can't cut one short. A deploy by hand checks the same, and a person can pass `--even-with-runs` to go ahead, which the guide warns against.
- **The deploy role can't touch Truman** (_my call_). Our stack uses its own CDK bootstrap, with the qualifier `commons`, made once by hand in each account. Our deploy role may take on only the `cdk-commons-*` roles, so it can't deploy `truman3-<stage>`, and Truman's role can't deploy ours. The role also may run the admin task, for the checks above.
- **One link to Truman stays.** An account can hold only one GitHub sign-in provider for `token.actions.githubusercontent.com`, and Truman's stack made it. Our stack imports it by its ARN and never changes it. If Truman's stack were removed, ours would need its own. The guide and ADR 33 say so.

### Alarms

Production only, to an SNS topic whose email subscribers are added by hand:

- the app's health from outside, every minute;
- the database's free storage and connections;
- the Long Commons' own monthly budget (Dominic's decision), at 80% of forecast and 100% of actual.

The budget counts only resources tagged `project: long-commons`. Every resource in the stack carries that tag. The tag has to be turned on once by hand as a cost allocation tag in billing, and the guide says how. It's separate from Truman's account-wide $150 budget, which still sees everything.

_My call:_ `monthlyBudget` is $75 for production. That covers it awake all month (about $60, with the load balancer, a `small` database and three containers) with some room. Change it in `stages.ts`. Host model spend isn't in it, because that's billed by Anthropic, not AWS. Each lab's budget in the Long Commons limits that.

The health check is muted while the stage is asleep, because it reads the asleep parameter. Staging gets no alarms.

### The first operator

After the first deploy of a stage, a person:

1. runs the admin task with `lab setup` and `account operator`, with the command a deploy prints;
2. signs in and approves labs as now.

The guide walks through it.

### Docs

- **ADR 33.**
- **`docs/guides/deploying.md`** (new):
  - before the first deploy: the accounts, finding Truman's VPC, the host's key secrets;
  - the first deploy, and the first operator;
  - sleep and wake, and what they refuse;
  - the domain, once known;
  - the cost, asleep and awake.
- **`docs/guides/self-hosting.md`** points to it.
- **The roadmap:** part 4 done. "What waits on others" is updated, since Truman's civic and scheduled doors, shared reactions, folding and `read_post` have landed. What's still waiting is in the note "From the Long Commons, what's still open" in the Truman Next notes.

## Left to the builder

- Whether to deploy with `cdk` from `infra/` with its own `package.json`, as Truman does. Probably yes.
- How the stack finds Truman's VPC (tag, name or IDs in `stages.ts`), whichever is stable without changing Truman. If none is, the note to Truman above.
- The container sizes (Truman's are 1 vCPU and 2 GB). A sweep of 2,000 worlds is the biggest job.
- Whether sleep and wake are TypeScript scripts with the AWS SDK or the AWS CLI. TypeScript is preferred, for tests.
- Each stage's `databaseSize` and `maxRuns` within the connection test, if the numbers above don't fit once built.
- The cost estimate's exact figures.
- Exact wording.

## Open until Dominic says

- **Seahaven's domain,** and whether its DNS is a Route 53 zone in Truman's production account. Until then, production has no domain and is reached at its CloudFront address. That's fine for a check, not for Drew's lab.

## Changed in the build

What the build does differently from the design above, which is left as it was written:

- **The alarms are turned off by sleep, not muted by the parameter.** Sleep disables the production
  alarms' actions and wake enables them again, by name. Nothing reads the asleep parameter for them.
- **Sleep looks twice.** After the first `hosting busy`, it stops the app, the only way to launch a
  run, and asks again. If a launched run got in, or the check fails, it starts the app again and
  changes nothing else.
- **The cost estimate is now about $119 a month for production awake,** not about $60. The budget
  stays $75, so its forecast alert goes off in any month production is awake for more than about
  half of it. The guide and ADR 33 say so.
- **A deploy by hand is `pnpm --dir infra checked-deploy <stage>`,** which runs the same check as a
  deploy from GitHub and deploys only on `deploy`. Plain `run deploy` is only for a stage's first
  deploy, before the admin task exists.
- **Wake checks `/api/health`** through CloudFront, at the stack's `Address`, and says the stage is
  awake only after it answers 200. It also finishes a stage marked `awake` that a sleep left part
  way.
- **Deploys from GitHub wait for the repository variable `COMMONS_DEPLOYS` to be `on`,** set by hand
  after the first deploys.
