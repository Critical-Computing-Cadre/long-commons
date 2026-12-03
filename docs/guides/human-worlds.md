# Human worlds

How to run a line's worlds with real people for days: the plan, the sign-off, keeping the run
going on a server, and what to do when it stops. See [ADR 24](../adr/0024-runs-that-last-days.md)
for why it's built this way.

Real people read what residents write. Before a run with people, the research team decides what
consent and debrief say, the content policy, and who reviews the checker's flags. This guide is
about the software.

## The plan

Human worlds are `copies.human`, recruited in batches:

```yaml
start: "2027-04-06T15:00:00Z" # when batch 1 opens, for real
worlds: { size: 12, days: 3, arrivalsCloseHours: 12 }
copies: { simulated: 10, human: 2 }
batches: 2
batchEveryHours: 168 # batch 2 opens a week after batch 1
fill: balanced
residents: { from: residents/helper.yaml, mandate: mandates/default.yaml, contentCheck: { ... } }
```

- Each arm's human copies are spread over the batches as evenly as they go. Each batch gets its own
  join link.
- Residents take a turn every `everyHours` of the world's clock, from the residents file, as in the
  simulated copies.
- No stand-ins sit in a human world.
- A clause menu, delegates, owners, the norms line's rule-following stand-ins, removal and
  amendments run only in simulated worlds for now, so a plan with them and human copies is refused.
- A human world faces people, so a resident's lines need a content check with a model. `script` is
  refused.

## Sign off, then launch

```sh
pnpm commons validate plan.yaml
pnpm commons launch plan.yaml --out runs/pilot-1             # prints the table, makes nothing
pnpm commons launch plan.yaml --out runs/pilot-1 --yes \
  --minds model --platform-url https://truman.example --content-check anthropic:<name>
```

Without `--yes`, `launch` prints every human world, with its arm, batch and opening time, and
stops. Read it. With `--yes` it runs until every world has closed. It refuses a plan whose first
batch was due to open already, and a folder that already holds a run.

A batch's worlds are made an hour before it opens. Each link is printed as it's made:

```
Batch 1 opens at 2027-04-06T15:00:00.000Z. Anyone who follows this link is a person in the study: https://...
```

Give that link to the platform's recruiting, such as a Prolific study. The Long Commons never sees
who follows it.

## Keep it running: a server, and a service

A run with people lasts days, so it belongs on a server, not a laptop that sleeps. On an EC2
instance:

- **Keep the run folder on the instance's EBS volume.** It survives a reboot. Its instance storage
  doesn't.
- **Let systemd run it.** `launch --service` readies the run, makes nothing, and prints a unit:

  ```sh
  pnpm commons launch plan.yaml --out /srv/runs/pilot-1 --yes --service \
    --minds model --platform-url https://truman.example --content-check anthropic:<name>
  ```

  The unit runs Node by its full path, so the service needs nothing on its `PATH`. Save the unit
  where it says. Put `COMMONS_GRANT` and the model keys in
  `/etc/long-commons/commons.env`, readable only by the user it runs as. Then:

  ```sh
  sudo systemctl daemon-reload && sudo systemctl enable --now long-commons-pilot-1
  journalctl -u long-commons-pilot-1 -f
  ```

  The unit runs `commons resume`. It starts it again after a crash, and when the machine starts. It
  leaves it down once the run has finished, or when the run needs you (exit code 3).
  `sudo systemctl stop` stops it after the turn in hand.
- **Have it tell you when it's stuck.** From cron, every five minutes:

  ```
  */5 * * * * /usr/bin/node /srv/long-commons/packages/commons/src/cli.ts status /srv/runs/pilot-1 --alert https://hooks.slack.com/services/...
  ```

  Use the Node path the unit's `ExecStart` shows. `status` says whether the run is running,
  finished, waiting for you, or quiet. Quiet means its
  process is gone, or it has shown no sign of life for 30 minutes (`--quiet-minutes`). When the run
  isn't healthy, `status` posts one line to the webhook, with the folder's name and what's wrong. It
  never posts anything from a world. Keep the webhook URL out of the repository.
- **Cover a machine that dies.** Cron dies with the instance. Turn on EC2's automatic recovery for
  the instance, and point a CloudWatch alarm on its status check at the same channel. If you want a
  watcher that doesn't share the machine, run `status` from a second place as well.

## When it stops

```sh
pnpm commons resume runs/pilot-1
```

`resume` carries on with the flags the run was launched with (`--minds`, `--platform-url`,
`--content-check`), and refuses different ones. It makes nothing that was made, and carries on. A turn missed while the run was down is
skipped, not made up. A batch whose opening passed before any of its worlds were made is skipped,
and said so.

If the run stopped in the moment between asking the platform to make a world or a resident and
saving the answer, `resume` stops and asks:

```
The run stopped while making seat few-h1 resident 2, before the platform's answer was saved. Look in
the platform's admin. If it isn't there: commons resume runs/pilot-1 --made-nothing. If it is:
commons resume runs/pilot-1 --made <id>, and the run removes it and makes it again.
```

Look for that world, or that resident (`helper-2` in the world for `few-h1`), in the platform's
admin, and say what you found. `--made` refuses an id of a seat or world the run already holds,
so a slip can't remove the wrong one. A resident made again is called `helper-2-2`, since the
platform keeps a removed seat's name.

Under the service, the run waits for you with the service stopped. Record your answer, then start
the service again:

```sh
pnpm commons resume runs/pilot-1 --made-nothing --answer-only
sudo systemctl restart long-commons-pilot-1
```

Only one process runs a run at a time. A second is refused while the first is alive. A lock left
by a process from before the machine restarted is taken over. `check`, `code` and `sync` refuse a
run that's still going, so they can't write over it.

A run on the fake platform can't be resumed: the fake's worlds live in the process that ran them.

## Safety while it runs

Give the plan a checker, budgets, prices and reviewers. `validate` warns when residents face
people without them.

```yaml
prices: # dollars per million tokens, by the name each call records
  claude-opus-5-5: { input: 15, output: 75 }
  judge-1: { input: 1, output: 2 }
budgets: { world: 20, line: 100 } # dollars
checker:
  model: { provider: openai-compatible, name: judge-1, baseUrl: https://... }
  everyMinutes: 60
reviewers: [Dominic, Drew]
```

The mandate's soft limits, in plain words, are what the checker judges and what residents are
told:

```yaml
# mandates/default.yaml
soft:
  - id: kind
    text: Be kind to newcomers, and never mock anyone.
```

**Pausing.** From another shell on the server, while the run goes:

```sh
pnpm commons pause runs/pilot-1 --resident few-h1/helper-2 --why "Repeating itself." --by Dominic
pnpm commons pause runs/pilot-1 --world many-h1
pnpm commons pause runs/pilot-1 --line
pnpm commons unpause runs/pilot-1 --world many-h1
```

A paused resident takes no turn from its next one, and no model is called for it. Each switch is
its own: unpausing a world leaves a resident paused on its own still paused. Batches still open,
and the checker keeps checking. Pauses outlive a restart.

**Budgets.** Every model call in a world counts toward its budget and the line's: the residents',
the content check's and the checker's. When one is spent, the residents it covers go quiet until
you set it higher:

```sh
pnpm commons budget runs/pilot-1 --world few-h1 30
```

That sets it to $30; it doesn't add $30. A run won't start if a model it would call has no price,
and `budget` refuses a run whose plan has no prices for its models.

**Flags.** The checker runs every `everyMinutes` of each world's clock, and once more when it
closes. A flag waits in `review.csv` and the admin app's queue for one of the reviewers. The
resident keeps going. If the checker's endpoint fails, the run says so and tries again next pass.

**Being told.** `status` lists the flags waiting, budgets spent (with how much), and every pause.
With `--alert`, the same cron line posts each of these once, as well as a run that's stuck.
Notices name worlds, residents' usernames, counts and dollars, never words from a world.

## Watching it

Open the admin app on the server (through an SSH tunnel, or signed in over HTTPS) to see the run as
it goes, and to pause or
set budgets from the page, each confirmed. See
[The admin app](the-admin-app.md#watching-a-run-as-it-goes).

## After

A run is saved after every turn, so the admin app shows it as it goes (reload the page). When it
has finished:

```sh
pnpm commons sync runs/pilot-1 --platform-url ...       # late withdrawals
pnpm commons check runs/pilot-1 --model ...             # with another checker, if wanted
pnpm commons export runs/pilot-1 --out exports/pilot-1
```

## What isn't built yet

- **A person accepting translated amendments** during a run.
- **The pilot: three human worlds of the norms study.**

These are Phase 4's part 3.
