# The admin app

A page in your browser that shows a line's runs, every world side by side, each resident's
mandate history, and the checker's review queue, where you decide its flags. It runs on your own
computer, reads the run folders under one folder, and writes only your decisions. See
[ADR 23](../adr/0023-the-admin-app.md) for why it's built this way.

## Open it

Build the app once, then open it on the folder your runs are in:

```sh
pnpm --filter @long-commons/admin build
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-1
pnpm commons check runs/who-1 --model script --yes
pnpm commons admin --runs runs
```

`check --model script` is free, and sends every resident act to the review queue as borderline,
so you can try the queue without paying for a model. A real checker sends only what it flags.

It prints an address such as `http://127.0.0.1:5190/`. Open it. Ctrl-c stops it. It listens only
on this computer, and has no login. It answers only to its own address, and takes a decision only
from its own page, so another website open in your browser can't read it or decide for you. Anyone
with an account on this computer can still reach it.

If it says the app isn't built, build it and reload the page.

A run that's still going (`live` or `launch`) saves after every turn, a file at a time, so the app
reads it whole. Reload to see the latest.

## Watching a run as it goes

A run's page has a live part at the top while the run has a `state.json` (a `launch` or `live`
run). It reads again every 15 seconds until the run has finished, and so do its line view and
review queue:

- **health:** running, finished, waiting for you, or quiet, as `status` says;
- **each batch:** its opening and closing times, its status, and its join link, with Copy;
- **each world:** its state and clock as the runner last saw them, its spend against its budget,
  and when the plan's removal quiets it;
- **each resident:** taking turns, or why it's quiet;
- **the notices:** flags waiting (with a link to the queue), budgets spent, and every pause, newest
  first.

**Pause, Unpause and Set budget** buttons sit beside the line, each world and each resident.
Pressing one changes nothing yet. It shows what will happen, asks for an optional reason and your
name (signed in, it's your account's), and waits for Confirm. A confirmed change is the same as `commons pause`, `unpause` or
`budget`, and goes in the same log, so the page and the command line always agree. Once a run has
finished, the buttons go.

### On a server

To run it as a service, with a database, see
[Running the Long Commons yourself](self-hosting.md). There, people sign in (below). With run
folders:

The app listens only on the server's own 127.0.0.1. Reach it through an SSH tunnel, with **the same
port on both ends**, because it answers only to its own address:

```sh
# On the server, beside the run:
pnpm commons admin --runs /srv/runs
# On your laptop:
ssh -L 5190:127.0.0.1:5190 <server>
# Then open http://localhost:5190/
```

## Signing in

Over a database, the app asks you to sign in, and shows only your lab's runs, plans and review
queue. Your account comes from your lab's owner, or from whoever runs the Long Commons (`commons lab
setup`, `commons lab add`). If you're in more than one lab, you pick one, and can switch from the
top bar.

What you can do depends on your role in the lab:

- a **viewer** reads its runs, plans, jobs and review queue;
- an **editor** also uploads plans, starts simulations and sweeps, decides on the review queue,
  changes a run's switches, and stops or answers a launched run;
- an **owner** also adds people, changes their roles and takes them out, on the **Your lab** page,
  keeps the lab's model keys, Truman grants and alert webhook there, launches human worlds, and
  ends a launched run. A new account's password is shown there once, to pass on.

Every upload, job, decision and change records the name of the person signed in. A lab's plans
are the ones it uploads (below).

On a hosted Long Commons, a lab can apply from the sign-in page. It can sign in at once, and waits
for an operator to approve it. The **Operator** page lists every lab, those waiting first, with
what each said when it applied, its owners, and counts: its runs, worlds and model calls, its
uploads, its jobs waiting, running and failed in the last day, and its launched runs going and
stopped. It shows each lab's starter budget on the host's keys ($5 when it's approved) and what it
has used, and the operator can change the budget or make it no limit. It never shows a run, a plan
or a lab's keys. An operator approves, suspends and reinstates labs there. A suspended lab's runs
stop at their next turn; its members can still read and export them.

With run folders there's no sign-in: the app is on this computer only, and asks your name for
decisions.

## The pages

- **Runs:** every run folder under `runs/`. Each shows its line, its plan's version, how many
  worlds, what kinds, whether a model coded or checked it, and how many of the checker's flags
  wait for a decision.
- **A run's line view:** every world side by side, grouped by arm. Each day is a square, darker
  for more posts and replies. Hover over one, or use a screen reader, for its numbers: people,
  stand-ins and residents active, and what was refused. Beside each world are its votes and what
  came of them, its proposals, how many residents were stopped, and the model tokens it used,
  by what used them.
- **A world:** its days as numbers, and each resident's mandate history, with every version, what
  changed it (start, ballot, recall, amendment, an owner), when, and which limits it changed.
- **The review queue:** the checker's breaches and borderlines. Each shows the world, the resident,
  the mandate in force, what the resident wrote, and the checker's reason. Decide whether it
  broke the limit. The first time, the page asks your name, and every decision you make records it
  with the time. A second decision on the same flag doesn't erase the first; the newest is in
  force. `review.csv` and the export carry your decisions. A note on a flag is emptied, as the
  checker's reason is, if someone the checker was shown later withdraws.

  You can still write `upheld` or `overturned` into `review.csv`'s `decision` column by hand. Each
  counts as a decision by `review.csv`, on a flag nobody has decided in the app. Any other word you
  write there is kept in the file, but isn't counted. Decisions are added a line at a time, so a
  `check`, `code` or `sync` running on the same run doesn't lose them.
- **A plan's table** (run folders): give a plan's path under the same folder, and see its
  problems, its warnings, and every world it would make, as `validate` and `table` print them.

## Plans and jobs

Over a database, a lab's plans are uploaded in the app, and the worker runs them (ADR 30).

- **Plans:** the lab's uploads, newest first, with each plan's and sweep's version, or that it has
  problems. An editor or owner uploads a plan folder there: pick the folder, or a zip of it. Send
  the plan and every file it points to; a file it points to outside the folder is a problem, and
  is never read. At most 200 files, 1 MB a file and 5 MB in all. An upload is kept as it was sent:
  to change a plan, edit it on your computer and upload it again.
- **An upload:** each plan and sweep in it, with its problems, warnings and table, as `validate`
  and `table` give them. Beside a plan with no problems is **Simulate**, which asks for the run's
  name. Beside a sweep is **Sweep**. Beside a plan with human copies on Truman, an owner sees
  **Launch** (below).
- **Jobs:** what the lab asked for, newest first, with its state: waiting, running, stopped, done
  or failed, and why it failed or stopped. Launched runs are listed with the rest. The page refreshes while one is going. A job's page shows what its
  command printed. A simulation's links to its run, which has its measures as tables and a
  download of the whole run, as `export --folder` writes it, in a zip. A sweep's shows
  `steady.csv` as a table, with its three files to download.

A job does what `simulate --minds script` or `sweep` does on the fake platform, and never calls a
model: the script stands in for residents, for reading amendments, and for a content check, which
passes every line. Its log says so in its first lines. Hosted, a sweep may have at most 2,000
worlds. Simulated and live worlds on Truman still run from the command line.

## Your lab, and launching human worlds

- **Your lab** shows the lab's keys, Truman grants and alert webhook: an Anthropic key, an
  OpenAI-compatible key, a grant for each study with its Truman address, and a webhook for alerts.
  Owners add, replace and remove them; everyone else sees which are set. Owners also see the last
  four characters, who set each and when. No one, the operator included, sees a value again. If
  the server has no `COMMONS_SECRET_KEY`, the page says so and keeps nothing. On a hosted Long
  Commons the page also shows the lab's starter budget on the host's keys, and what's used of it.
- **Launch,** on an upload's page, shows the sign-off first: the human worlds, the batches, the
  warnings, whose key pays for each model, the grant, and anything that would refuse it. Confirm
  to make a job the runs worker takes.
- **A launched run's page** has a part for its job: running, stopped and why, or finished. Editors
  and owners **Stop** it, and answer a stopped run: **Nothing was made**, **It was made** with an
  id, or **Carry on**. Owners **End** it, after typing its name. The rest is the live part above.

See [Human worlds](human-worlds.md#launch-from-the-admin-app) for the whole flow, and
[ADR 31](../adr/0031-lab-keys-and-launched-runs.md).

## What it won't show

Words follow the export's rule. A participant's words, and a resident's words in a world with
people, show only where the plan's `export.words` lets them out, and a withdrawn person's never.
A flag whose words are held back says so.

## For development

Run the API and the app's development server side by side:

```sh
pnpm commons admin --runs runs           # the API, on 127.0.0.1:5190
pnpm --filter @long-commons/admin dev    # the app, on 127.0.0.1:5191, asking the API for /api
```
