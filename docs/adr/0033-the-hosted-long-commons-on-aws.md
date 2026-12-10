# 33. The hosted Long Commons on AWS

## Context

Parts 1 to 3c of Phase 5 made the Long Commons a service: runs in Postgres, labs and sign-in,
uploads, workers, lab keys, launched runs, and tokens for programs (ADRs 28 to 32). It ran only
under `docker compose` on one machine. Part 4 puts it on AWS beside hosted Truman, Seahaven's
service, so Drew's lab can sign in at a real address and Drew's model can reach it with a token.

Use will come in bursts for a while: a pilot or a run of sweeps, then quiet weeks. So it has to
cost little when nobody is using it, and it must never stop a run with people in it.

Dominic decided (2026-12-09): share Truman's VPC and its two AWS accounts; a subdomain of
Seahaven's domain, once it's known; secrets in Secrets Manager; one runs-worker container; our own
small database; winding down by hand; a CDK stack of our own in this repository; a deploy waits
while a launched run is going; the Long Commons has its own budget; only production gets the
host's keys; and a small default price list for the $5 starter budget. The design is
`docs/superpowers/specs/2026-12-09-phase-5-part-4-design.md`, and the steps are in
[Deploying the Long Commons](../guides/deploying.md).

## Decision

- **Two stages, `staging` and `production`, in Truman's two accounts** (966038456825 and
  935902555319), in `us-east-1`, with zones `us-east-1a` and `us-east-1b` as Truman's.
  `infra/lib/stages.ts` holds what differs between them. Production `holdsRealData`: its database
  and secrets are kept if the stack is removed, and it has deletion protection.
- **One stack per stage, `commons-<stage>`,** in `infra/`, with its own `package.json`, copying
  Truman's patterns (its ADRs 21, 23, 73, 86 and 88) and their reasons. CloudFront sends every path,
  uncached, to an internal load balancer through a VPC origin. Behind it, on Fargate (ARM), run the
  app, the worker and the runs worker, one of each. Each deploy runs the database update first, as
  Truman's does, and a failed update fails the deploy.
- **Truman's VPC, found by its Name tag** `truman3-<stage>/Network`, with `Vpc.fromLookup`. The
  result is committed in `infra/cdk.context.json`, and synth and deploy run with `--no-lookups`, so
  CI asks AWS nothing at synth. CDK gives Truman's VPC that tag from its place in Truman's stack,
  so Truman needed no change. Truman's VPC has no NAT gateway: the containers sit in its public
  subnets with public addresses, and the database and load balancer in its private ones.
- **Our own database:** RDS for PostgreSQL 18, `micro` on staging and `small` on production, in
  Truman's private subnets, one zone, encrypted, with 7 and 30 days of backups. Truman's production
  database has no connections to spare, and a shared one would tie each side's load, restores and
  backups to the other's. A test keeps each stage's worst case under its limit: 73 of 74 on staging
  (`maxRuns` 6) and 115 of 176 on production (`maxRuns` 20).
- **Sleep by hand.** `pnpm --dir infra sleep <stage>` refuses while a launched run is `waiting` or
  `running`, and asks before stopping simulations or sweeps. That look isn't a lock, so sleep then
  stops the app, the only way to launch a run, and looks again. If the second look finds a
  launched run, or can't tell, sleep starts the app again and stops, with nothing else changed:
  the alarms are only touched after it. Then it turns off production's alarms' actions, sets the
  worker and the runs worker to 0, writes `asleep` to `/commons-<stage>/asleep`, and stops the
  database. `wake` starts the database, then the services, waits until
  `https://<Address>/api/health` answers 200, turns the alarms' actions on, and writes `awake`. A
  stage marked `awake` with a service stopped or its alarms off is woken the rest of the way. RDS
  starts a stopped database after 7 days, so a function on RDS's "started" event stops it again
  while the parameter says `asleep`. Sleep and the deploy check ask `commons hosting busy` in the
  admin task, which exits 0 when nothing is going, 10 for launched runs and 11 for only
  simulations or sweeps. Any other code is a failure and is never taken for idle.
- **While asleep, CloudFront answers 503 with a short page:** the Long Commons is asleep, ask the
  operator to wake it. CloudFront shows that page for every 502 and 503, including the app's own.
  The app answers 503 only when `COMMONS_SECRET_KEY` is missing, which the stack always sets, so in
  practice the page means the app isn't there: asleep, or for a moment while it restarts.
- **Our own CDK bootstrap,** with the qualifier `commons` and the toolkit stack
  `CDKToolkit-commons`, made once by hand in each account from `infra/bootstrap-template.yaml`.
  That file is CDK's own template (aws-cdk 2.1149.0) with one change: the deploy role's
  CloudFormation rights, change sets included, name only `stack/commons-*/*` and
  `stack/CDKToolkit-commons/*`. CDK's own template gives them on every stack in the account, and
  our GitHub deploy role may take on `cdk-commons-*`, so without the change a deploy from this
  repository could change `truman3-<stage>`. Its `BootstrapVariant` is our own, so a
  `cdk bootstrap` without `--template` refuses to overwrite it. A test checks both. The narrowed
  role keeps a deploy to `commons-*` stacks; it doesn't guard against a hostile template, since
  CloudFormation still works as CDK's execution role with AdministratorAccess. Against that, a
  change widening permissions or a firewall stops for a person, and production waits for its
  reviewers.
- **Deploys from GitHub,** as in Truman's ADR 88. A merge to main deploys staging, and production
  waits for its environment's reviewers. GitHub holds no AWS keys: the role `commons-<stage>-deploy`
  trusts only this repository, by its numbers, and that stage's GitHub environment. The role
  doesn't know the branch, so each environment allows only `main`, and that rule is what keeps
  another branch from taking the role. The role may take on only
  `arn:aws:iam::<account>:role/cdk-commons-*`, and run the admin task for the checks below. A
  change that widens permissions or a firewall fails in CI (`--require-approval broadening`), and
  a person deploys it.
- **Before each deploy, `pnpm --dir infra before-deploy <stage>` decides,** in this order:
  - **asleep, or waking:** the deploy is skipped. The database is stopped, so the update can't run,
    and CloudFormation can't change a stopped RDS instance. A sleeping stage never gets new code
    against an old database.
  - **launched runs going:** the deploy is held, and the runs are listed. Fargate kills the runs
    worker 120 seconds after asking it to stop, and nothing limits how long a turn with many
    residents calling a model takes. A deploy that never stops a launched run can't cut one short.
    Simulations and sweeps don't hold a deploy: they're taken again after it (ADR 30).

  Skipped and held aren't failures. The job passes and its summary says why nothing was deployed.
  A person can pass `--even-with-runs`, which the guide warns against. A deploy by hand,
  `pnpm --dir infra checked-deploy <stage>`, runs the same check and deploys only on `deploy`.
  Neither deploy job runs until the repository variable `COMMONS_DEPLOYS` is `on`, set by hand
  after the first deploys, so a merge before then doesn't fail for want of a deploy role.
- **The asleep parameter belongs to the stack,** which makes it `awake`. CloudFormation writes it
  only when the template's value changes, which it never does, and no deploy runs while a stage is
  asleep. So a deploy can't put a sleeping stage's parameter back to `awake`.
- **Host keys on production only.** Production's Anthropic key is a secret made by hand,
  `commons-production/anthropic-api-key`, and its price list, in dollars per million tokens, is
  `claude-haiku-5-5` at 0.50 in and 2.50 out, and `claude-sonnet-5-5` at 2 in and 10 out. Haiku is
  priced at its rate for long prompts, so the host never charges less than it pays. Nothing larger
  than Sonnet is on it. At these prices the $5 starter budget is enough to try a plan, not to run a
  study, and labs are meant to move to their own keys quickly. Staging has no host keys and no
  price list: every lab there, Dominic's included, uses its own keys.
- **A budget by tag.** Everything in the stack is tagged `project: long-commons`, and the services
  and one-off tasks pass the tag on to each container they start. Production has a budget of $75 a
  month that counts only costs with that tag, so Truman's costs in the same account don't count.
  It alerts at 80% of the forecast and 100% of the actual, to a topic whose email subscribers are
  added by hand, with the alarms on the app's health from outside and the database's storage and
  connections. The connections alarm is 26 under what the database's size allows: 150 of 176 on a
  `small` one. The tag has to be turned on once as a cost allocation tag in billing, or the budget
  sees nothing. Truman's account-wide budget still sees everything. Staging has no budget and no
  alarms.
- **$75 is less than a month awake,** which the guide estimates at about $119. So the forecast alert
  ($60) goes off in any month production is awake for more than about half of it. That's on
  purpose for now. If it's unwanted, raising `monthlyBudget` in `infra/lib/stages.ts` is a one-line
  change.

## Alternatives

- **A `commons` database on Truman's server.** No extra cost, but Truman's production database
  could use 172 of its 176 connections, and either side's load or restore would reach the other.
- **A bigger Truman database, shared.** Room for both, at about $25 more a month, but still tied
  together.
- **Sleeping when idle, waking on the first visit.** The cheapest, but more to build, and a program
  would wait out a wake. **Sleeping on a schedule** fights runs that last days and programs that
  call at any hour. Either can be built on top of sleep and wake later.
- **Another stack in Truman's CDK app.** One place for infrastructure, but merges here wouldn't
  deploy, Truman's deploy role would need our image, and the two releases would be tangled.
- **A path on Truman's CloudFront and load balancer.** About $16 a month less, but it goes against
  the subdomain, and ties our routing, cookies and deploys to Truman's.
- **CDK's default bootstrap with our own qualifier.** Our GitHub role could still have changed
  Truman's stacks through it, as above.
- **Deploying while launched runs go,** trusting the runs worker's 120 seconds. Most turns finish
  in that time, but not all, and a cut turn is lost.

## What's known and left

- **One link to Truman stays: the GitHub sign-in provider.** An account holds only one provider for
  `token.actions.githubusercontent.com`, and Truman's stack made it. Our stack uses it by its ARN
  and never changes it.
- **Removing Truman's stack** would take away the network ours runs in and the GitHub sign-in
  provider. Remove ours first, or give ours a network and a provider of its own, which is a new ADR.
- **Truman's own bootstrap is CDK's default,** whose deploy role has CloudFormation rights on every
  stack. So Truman's deploys could change `commons-<stage>`, though nothing in Truman's stack tries
  to. Narrowing it is Truman's to decide.
- **A launched run can start between `hosting busy` and the deploy that follows it.** The deploy
  replaces the runs worker several minutes after the check, once the image is built and pushed and
  the database update has run, and a lab can press Launch in that time. A runs worker stopped then
  lets each run finish its turn, and the next one resumes it. A turn longer than 120 seconds is cut
  short. Sleep closes this gap by stopping the app and looking again.
- **While sleep looks again, production's alarms are still on,** so the health alarm can go off if
  the app is down for more than about three and a half minutes before the alarms are turned off.
- **Production deploys after its approval even if staging's deploy was skipped or held.** Each job
  checks its own stage. Whoever approves should read staging's summary first.
- **A stack's very first deploy can't be checked:** the admin task isn't there yet. It's
  `pnpm --dir infra run deploy`, which doesn't check. Every later deploy by hand is
  `checked-deploy`.
- **Changing `COMMONS_SECRET_KEY`** makes every lab enter its keys and grants again (ADR 31). The
  stack makes it once. Removing staging's stack removes it.
- **Seahaven's domain is still to come.** Until then each stage is reached at its CloudFront
  address. That's fine for checking, not for Drew's lab.
- **What a month costs** is in the guide, as an estimate.
- **The containers' public IPv4 addresses aren't in the budget.** AWS bills them untagged, about
  $11 a month while awake. Nor are the images CDK keeps in its bootstrap repository.
