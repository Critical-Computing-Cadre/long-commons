# Deploying the Long Commons

The hosted Long Commons runs on AWS beside hosted Truman, in Truman's two accounts and its network.
Each stage is one CDK stack, `commons-<stage>`, made from `infra/`:

| Stage        | Account      | Database | Host's keys | Alarms and budget |
| ------------ | ------------ | -------- | ----------- | ----------------- |
| `staging`    | 966038456825 | `micro`  | None        | None              |
| `production` | 935902555319 | `small`  | Anthropic   | Yes, $75 a month  |

Both are in `us-east-1`. Why it's built this way is in
[ADR 33](../adr/0033-the-hosted-long-commons-on-aws.md). To run it on your own machine instead, see
[Running the Long Commons yourself](self-hosting.md).

Every command here runs from the repository's root, with that stage's AWS login, such as
`export AWS_PROFILE=commons-staging`. Deploying needs Docker, which builds the image for ARM.

## Before the first deploy, in each account

1. **Bootstrap CDK, apart from Truman.** From `infra/`:

   ```sh
   cd infra
   pnpm exec cdk bootstrap --qualifier commons --toolkit-stack-name CDKToolkit-commons \
     --template bootstrap-template.yaml aws://<account>/us-east-1
   ```

   `bootstrap-template.yaml` is CDK's own template, changed so that its deploy role can change
   only `commons-*` stacks and `CDKToolkit-commons`, never Truman's. The top of the file says
   what changed. Use it every time you bootstrap, also when upgrading CDK. It names its own
   variant, so a `cdk bootstrap` without `--template` refuses to put CDK's wider deploy role back.

   This keeps a deploy to `commons-*` stacks. It doesn't make a deploy safe: CloudFormation still
   works as CDK's execution role, with AdministratorAccess, so a hostile template in a
   `commons-*` stack could do anything in the account. The other guards are that a change widening
   permissions or a firewall stops for a person (`--require-approval broadening`), and that
   production waits for its reviewers.

2. **Find Truman's network,** and commit what was found:

   ```sh
   pnpm --dir infra lookup -c stage=<stage>
   git add infra/cdk.context.json
   ```

   This finds the VPC tagged `truman3-<stage>/Network` and writes its subnets to
   `infra/cdk.context.json`. Every other `cdk` command runs with `--no-lookups` and reads only that
   file, so CI asks AWS nothing. Without it, a synth stops with:

   ```
   Context lookups have been disabled. Make sure all necessary context is already in
   'cdk.context.json' by running 'cdk synth' on a machine with sufficient AWS credentials and
   committing the result. Missing context keys: 'vpc-provider:account=966038456825:...'
   ```

   Run it again if Truman's network changes.

3. **On production, make the host's key.** In Secrets Manager, in production's account and
   `us-east-1`, store a secret as plain text, only the Anthropic key, named
   `commons-production/anthropic-api-key`. The deploy fails without it. To change the key later,
   update the secret, then start new containers, since running ones keep the old key:

   ```sh
   for s in app runs; do
     aws ecs update-service --cluster commons-production --service commons-production-$s --force-new-deployment
   done
   ```

4. **Turn on the cost tag `project`.** In Billing, under Cost allocation tags, find `project` and
   activate it. Until then, production's budget sees nothing and never alerts. The tag shows up a
   day or so after the first tagged resource, and counts from when it's activated.

5. **Set up the two GitHub environments,** in the repository's Settings, under Environments:
   - **`staging`:** under Deployment branches and tags, allow only `main`.
   - **`production`:** allow only `main`, and add required reviewers.

   Each stage's deploy role trusts this repository and that environment, and nothing about the
   branch. The branch rule is what keeps another branch from taking the role. The role trusts the
   subject `repo:Critical-Computing-Cadre@83366217/long-commons@1476220430:environment:<stage>`.
   If a deploy fails at taking on the role, compare it with what
   `gh api repos/Critical-Computing-Cadre/long-commons/actions/oidc/customization/sub` shows.

Staging's `trumanUrl` in `infra/lib/stages.ts` is still to fill in, from the CloudFront address of
Truman's `truman3-staging` stack. Until it is, a lab on staging gives Truman's address with its
grant.

## The first deploy

The first deploy is by hand, since it makes the role GitHub deploys with:

```sh
pnpm --dir infra run deploy -c stage=<stage>
```

Use `run deploy`: plain `pnpm deploy` is a pnpm command of its own. CDK shows the permissions and
firewall rules it adds and asks before going on. It prints `Address`, where the stage is, and
`DeployRole`. Production also prints `AlertsTopic`. Subscribe to it, and confirm the email AWS
sends:

```sh
aws sns subscribe --topic-arn <AlertsTopic> --protocol email --notification-endpoint <email>
```

Then check it answers: `curl https://<Address>/api/health`.

Once both stages have had their first deploy, and both GitHub environments have their rules (step
5 above), turn on deploys from GitHub: in the repository's Settings, under Secrets and variables,
Actions, Variables, set the repository variable `COMMONS_DEPLOYS` to `on`. Or:

```sh
gh variable set COMMONS_DEPLOYS --body on --repo Critical-Computing-Cadre/long-commons
```

Until it's `on`, a merge to main runs no deploy job, since there's no deploy role yet to take on.

## The first operator

Nobody can sign in yet. Make your lab, and make yourself an operator, with the admin task. It runs
the command line inside the network, as the app's login. This needs `jq` 1.7.1 or later:

```sh
stage=staging
net=$(aws ssm get-parameter --name /commons-$stage/admin-task --query Parameter.Value --output text \
  | jq -c '{awsvpcConfiguration: (. + {assignPublicIp: "ENABLED"})}')
admin() {
  aws ecs run-task --cluster commons-$stage --task-definition commons-$stage-admin \
    --launch-type FARGATE --network-configuration "$net" --propagate-tags TASK_DEFINITION \
    --overrides "$(jq -nc '{containerOverrides: [{name: "task", command: $ARGS.positional}]}' --args -- "$@")" \
    --query 'tasks[0].taskArn' --output text
}

admin lab setup --slug my-lab --name "My lab" --email you@example.org --person "Your name"
admin account operator you@example.org
```

Each prints the task it started. Its output is in the log group `/commons-<stage>/admin`, a minute
or so later:

```sh
aws logs tail /commons-$stage/admin --since 15m
```

**`lab setup` prints your password there.** That log is kept for one day, and anyone who can read
logs in the account can read it. Copy the password, then delete the stream, which is named
`admin/task/<task id>`:

```sh
aws logs delete-log-stream --log-group-name /commons-$stage/admin --log-stream-name admin/task/<task id>
```

Sign in at `https://<Address>/`, and approve labs on the Operator page as they apply. The other
commands in [Running the Long Commons yourself](self-hosting.md), such as `account reset-password`,
run the same way.

## Later deploys

**Most deploys don't need you.** `.github/workflows/deploy.yml` deploys staging on each merge to
main that changes more than docs, then production once a reviewer approves it on the run's page.
Before deploying, each job runs `before-deploy`, which reads the stage:

- **Asleep, or waking:** the deploy is skipped. The summary says "skipped: <stage> is asleep. Wake
  it, then re-run this deploy." or "skipped: <stage> is waking. Re-run this deploy when it's
  awake." Wake it, or let the wake finish, then re-run the newest deploy run. Not an older one:
  that would deploy older code to staging, and stops before production.
- **Launched runs going:** the deploy is held, and the summary lists them, with "held: launched
  runs are going. Re-run this deploy when they've ended." Re-run the newest deploy run
  once they have.
- **Otherwise** it deploys, and checks `/api/health` through CloudFront. Simulations and sweeps
  going don't hold it: the worker takes them again afterwards.

Skipped and held jobs pass, so a green run can mean nothing was deployed. Read the summary.
**Production deploys after approval even if staging was skipped or held,** since each job checks
only its own stage. Look at staging's summary before approving production. Only the newest merge
deploys production: an older run waiting for approval stops when it's approved.

A change that adds permissions or opens a firewall fails in CI, since nobody is there to say yes.
Deploy it by hand.

**By hand,** use `checked-deploy`, which checks as a deploy from GitHub does, then deploys:

```sh
pnpm --dir infra checked-deploy <stage>
pnpm --dir infra checked-deploy <stage> -- --require-approval never
```

cdk's own arguments go after `--`. It runs `before-deploy`'s check, and only on `deploy` runs
`cdk deploy --no-lookups -c stage=<stage>`:

- **deploy:** it prints the check's lines, ending "deploy: no launched runs are going.", and
  deploys. With `--even-with-runs` and runs going, it starts with "Deploying with launched runs
  going, as asked."
- **skipped** or **held:** it prints the line starting `skipped:` or `held:`, then "Nothing was
  deployed.", and exits 1.
- **It can't tell:** it says why, deploys nothing, and exits 1.

Plain `pnpm --dir infra run deploy` doesn't check. Use it only for a stage's first deploy, before
the admin task the check runs exists.

### `--even-with-runs`

`pnpm --dir infra checked-deploy <stage> --even-with-runs` deploys even with launched runs going.
**Don't, unless you must.** A deploy stops the runs worker. ECS gives it 120 seconds, and in that
time each run finishes its turn and is saved, and the next runs worker picks it up. A turn that
takes longer, such as many residents each calling a model, is cut short and lost. People in those
worlds may notice.

The check isn't a lock, either way. Between `before-deploy` and the moment the deploy replaces the
runs worker are several minutes: the image is built and pushed, and the database update runs. A lab
can launch a run in that time, and that run is treated as above.

## Sleep and wake

A stage costs much less asleep (see below). Sleeping stops its services and database; waking starts
them again. Both take a few minutes.

```sh
pnpm --dir infra sleep <stage>
pnpm --dir infra wake <stage>
```

**Sleep refuses** while a launched run is waiting or running: it lists them and changes nothing.
End them, or wait for them, then sleep. It also lists a launched run stopped for a person, which
doesn't hold it. If simulations or sweeps are going, it lists them and asks whether to go on;
they're taken again after a wake. `--yes` answers yes. If it can't ask the stage what's going, it
changes nothing.

That first look isn't a lock: a lab could launch a run just after it, or while the question
waits. So sleep then stops the app, which is the only way to launch a run, waits until it has
stopped, and runs `hosting busy` again. If that second look finds a launched run, or fails, or
exits with anything but 0 or 11, sleep starts the app again, waits until it's running, says why,
and stops with nothing else changed. The alarms aren't touched before the second look, so on
production the health alarm can go off if the app is down for more than about three and a half
minutes of it.

Then it turns off production's alarms, stops the worker and the runs worker, marks the stage
`asleep` in `/commons-<stage>/asleep`, and stops the database. RDS starts a stopped database by
itself after 7 days. While the stage is asleep, a function stops it again and logs that it did, in
`/commons-<stage>/restop-database`. Running sleep on a sleeping stage also stops its database if
it's running.

**Wake** starts the database, waits for it, starts the services, and waits until they're running.
Then it reads the stack's `Address` and asks `https://<Address>/api/health` every 10 seconds, for
up to 20 minutes. Only once that answers 200 does it turn production's alarms back on, mark the
stage `awake`, and say "<stage> is awake." A stage marked `awake` whose services aren't all
running, or whose alarms' actions are off, as a sleep that stopped part way can leave it, is woken
the rest of the way rather than called awake already.

If either stops part way, it says so. Run it again to finish. A wake whose app never answers
leaves the stage `waking`, and deploys skip a waking stage. If the fix is a deploy, set
`/commons-<stage>/asleep` to `awake` by hand first, then deploy.

**While asleep,** every address answers 503 with a short page: "The Long Commons is asleep or
restarting. If it isn't back in a few minutes, ask the operator to wake it." A program gets the
same 503. CloudFront shows that page for any 502 or 503. The app answers 503 itself only when
`COMMONS_SECRET_KEY` is missing, which the stack always sets, so the page means the app isn't
running.

**Don't change the asleep parameter's value in the stack.** The stack made it `awake`, and
CloudFormation writes it again only if that value changes. Since no deploy runs while a stage is
asleep, a deploy can't reset a sleeping stage to `awake`.

## `COMMONS_SECRET_KEY`

The stack makes it once, as `commons-<stage>/commons-secret-key`. It seals each lab's model keys
and Truman grants in the database (ADR 31). **Changing it makes every lab enter its keys and grants
again,** since the ones kept can't be opened. Don't change it unless it has leaked. Removing
staging's stack removes it; production's is kept.

## The domain, once Seahaven's is known

Until then each stage is reached at its CloudFront address, printed as `Address`. That's fine for
checking, not for Drew's lab. When the domain is known, add `domains` to the stage in
`infra/lib/stages.ts`, in one of two shapes:

- **`{ names, hostedZone: { id, name } }`** when the domain's DNS is a Route 53 zone in the stage's
  account. The stack makes the certificate, checked through the zone, and the address records.
- **`{ names, certificateArn }`** otherwise, with a certificate for the names in `us-east-1`.
  After the deploy, point each name at the CloudFront address where the DNS is kept.

Deploy. The app then answers on the new names as well, `Address` becomes the first name, and
production's health check looks there.

## What it costs

**An estimate,** from AWS's list prices for `us-east-1` on 2026-12-10, in dollars a month, before
tax and free tiers. The model calls the host pays for on production are billed by Anthropic, not
AWS, and each lab's starter budget limits them.

| What                                                   | Staging awake | Staging asleep | Production awake | Production asleep |
| ------------------------------------------------------ | ------------: | -------------: | ---------------: | ----------------: |
| The three containers (Fargate on ARM, 2 vCPU and 4 GB) |            58 |              0 |               58 |                 0 |
| Their three public IPv4 addresses                      |            11 |              0 |               11 |                 0 |
| The load balancer                                      |            17 |             17 |               17 |                17 |
| The database (`micro`, `small`)                        |            12 |              0 |               23 |                 0 |
| Its 20 GB of storage, and backups                      |             3 |              3 |                4 |                 4 |
| Secrets                                                |             1 |              1 |                2 |                 2 |
| The health check and alarms                            |             0 |              0 |                2 |                 2 |
| Logs, stored images and CloudFront                     |             2 |              1 |                2 |                 1 |
| **About**                                              |       **104** |         **22** |          **119** |            **26** |

Asleep, what still costs is the load balancer, the database's storage and backups, the secrets,
production's health check, the logs and the stored images. CloudFront's VPC origin costs nothing
of its own, and with little traffic CloudFront itself costs cents.

Production's budget is $75 a month, less than a month awake (about $119). So the alert at 80% of
the forecast ($60) goes off in any month production is awake for more than about half of it. If
that's unwanted, raise `monthlyBudget` for production in `infra/lib/stages.ts`: a one-line change,
then a deploy. It counts only costs tagged
`project: long-commons`, from when the tag was activated. Every resource in the stack has that
tag, and the services and one-off tasks pass it on to each container they start, so the budget
sees the containers, the load balancer, the database with its storage and backups, the secrets,
CloudFront, the health check, alarms and logs. It doesn't see the containers' public IPv4
addresses, which AWS bills untagged (about $11 a month awake), or the images CDK keeps in its
bootstrap repository.
