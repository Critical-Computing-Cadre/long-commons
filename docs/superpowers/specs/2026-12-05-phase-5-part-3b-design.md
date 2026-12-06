# Phase 5, part 3b: lab keys, Truman grants, and human worlds launched from the app

## Why

The norms pilot is three human worlds for three days on Truman 3, which is Phase 4's "done when".
Drew's lab is to run it from the hosted Long Commons, with no command line (Dominic, 2026-12-04).
Part 3a gave the app uploads and a worker for simulations and sweeps on the fake platform, with no
model called. 3b adds what a run with people needs: model keys, a Truman grant, a Launch button, and
a worker that keeps a run going for days.

## How the pilot goes (agreed with Dominic, 2026-12-05)

1. **On Truman.** Drew's lab is its own lab on hosted Truman. It makes the study the plan names
   (`community.study`), with its consent and content policy, and makes the study's commons grant
   there. Dominic doesn't set it up for them.
2. **Keys and grant.** An owner of the lab pastes the lab's Anthropic key, its OpenAI-compatible key,
   and the Truman grant into the Long Commons, on a **Your lab** page.
3. **Launch.** An owner uploads the plan and presses **Launch** on the upload's page. The app shows
   what `commons launch` prints without `--yes`: the human worlds' table, the batches and when each
   opens, budgets, and `validate`'s warnings. The owner confirms. From then the run is the runs
   worker's.
4. **Three days.** Batches open on the plan's schedule. Each batch's join link is on the run's page
   (ADR 27). The research team posts it to Prolific. Pause, budget and the review queue work as
   they do now. If the runs worker restarts, it resumes the run by itself.
5. **When the run needs a person.** If `resume` can't tell whether Truman made something (ADR 24's
   exit 3), the run's page says so and offers the two answers. A lab editor or owner checks Truman
   and answers.
6. **After.** The run finishes. Its measures and zip are on its page, as in 3a.

**Dominic, as operator:** approves the lab, sets its starter budget, and sees counts: how much of
the host's keys each lab has used, and how many runs are going or stuck. Never a run's content.

## Goals

- A lab's owners store the lab's model keys and Truman grants. They're encrypted, and shown only by
  their last four characters.
- An approved lab may use the host's keys up to a **starter budget**, $5 when it's approved, for all
  time, which the operator can change. This follows Truman ADR 71.
- An owner launches a plan's human worlds from the app, after seeing the table and confirming.
- A **runs worker**, `commons worker --runs`, holds every launched run at once and keeps each going
  for days. It resumes runs after a restart and never makes anything twice.
- A run that needs a person says so on its page, and can be answered there.
- Each lab gets its own alert webhook, posted to as `status --alert` posts now.

## Non-goals

- Simulated or live worlds on Truman from the app. 3a's refusal of a Truman plan for Simulate
  stays, with a new reason: Launch runs a Truman plan's human worlds only.
- Human worlds on the fake platform from the app. Launch is refused for a plan whose platform is
  `fake`.
- Checking a key or a grant against its service when it's saved (Truman ADR 71 chose the same).
- Monthly budgets, billing, or invoices.
- A process or container for each run. That's for AWS, part 4, if ever.
- Sending a plan from the command line (3c).
- Anything Truman 3 still has to build for the pilot: shared reactions and folding, and seats
  reading a post's comments. The pilot still waits on those.

## Anti-goals

- **The host's keys never reach an address a plan names.** A plan's OpenAI-compatible model names
  its own `baseUrl`. If the host's OpenAI key followed it, any lab could collect that key.
- **A lab never spends the host's money at prices it wrote.** A plan's `prices` are the lab's own.
  The starter budget is counted at the host's prices.
- **A plan never sees a credential.** Keys and grants go from the database to the model client or
  the contract client, never into a plan, a run's files, `state.json`, a job's log, or an export.
- **Nobody but a lab's owners can read or change its keys and grant.** Editors and viewers see that
  one is set, and its last four characters, and nothing more.
- **The operator never sees a lab's keys,** and never sees a run's content.

## Constraints

- **The project's rules hold** (CLAUDE.md). A resident never holds a platform credential: the gate
  acts with the study's grant, as it does now. Every contract route needs the grant.
- **Labs are kept apart** by row-level security (ADR 29). Any new table with a `lab` column gets
  the policy. The test that checks every such table has it covers the new ones.
- **One codebase, hosted and self-hosted** (ADR 29):
  - Hosted (`HOSTED=true`), keys come from the lab, or else the host's keys within the starter
    budget.
  - Self-hosted, keys come from the server's environment, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`,
    as now, with no starter budget. A self-hosted lab may also store its own keys, and they're used
    first.
- **The command line works as now.** `launch`, `resume`, `status` and `COMMONS_GRANT` are
  unchanged for a person at a terminal. The app and the worker call the same commands, as 3a's
  worker does.
- No test calls a model or needs Truman 3 running.

## Approaches to the runs worker (Dominic chose B, 2026-12-05)

- **A. One worker that holds several jobs at once,** with a slot kept for runs. It's one service,
  but a sweep that runs the worker out of memory takes the live runs down with it. They'd resume,
  but each would lose the turn in hand, in a world with people in it.
- **B. A second worker for runs (chosen).** The same image, started as `commons worker --runs`. It
  holds every launched run at once and takes over a run whose worker stopped. The 3a worker keeps
  running simulations and sweeps one at a time. It costs one more service in `docker compose` and
  on AWS. Worlds with people never share a process with a sweep.
- **C. A process for each run,** as `launch --service` does with systemd. It's the best isolated,
  but the app would have to start and watch containers. That's too much before AWS.

## The design

### Secrets

- **Stored encrypted** with a server key, `COMMONS_SECRET_KEY`, as Truman stores keys with
  `TRUMAN_SECRET_KEY`. The app and both workers need it. Without it, the app refuses to save a
  secret, and says the server needs `COMMONS_SECRET_KEY`.
- **What a lab stores:**
  - an **Anthropic key**, which must start with `sk-ant-`;
  - an **OpenAI-compatible key**, used for every OpenAI-compatible model in the lab's plans,
    whatever address they name (the lab's choice);
  - its **Truman grants**: each one a study name, Truman's address, and the grant. The address is
    the host's Truman by default (a server setting, `COMMONS_TRUMAN_URL`), and the owner may change
    it. A lab may have one grant for each study.
- **Only owners** add, replace or remove them. Each change is recorded with who made it and when.
  The rows are the lab's, under row-level security.

### Whose key pays

Every model call in a launched run is under these rules: residents, the content check, the checker,
the coder during the run, and `measure`'s coder after it. The key is chosen from the lab's secrets
as they are at the start of each turn, so a key added starts paying from the next turn, and a key
removed stops at the next turn, with no restart. How a held run sees the change is the builder's.

1. **The lab's own key** for that provider, if it has one.
2. **Otherwise, hosted, the host's key,** only if:
   - the model is Anthropic, or OpenAI-compatible at `https://api.openai.com/v1` exactly;
   - the model has a price in the **host's price list**, a file the server reads
     (`COMMONS_HOST_PRICES`, the same shape as a plan's `prices`); and
   - the lab is approved, and has some of its starter budget left.
3. **Otherwise the launch is refused before anything is made,** with the reason. For example:
   "The coder, coder-x at https://models.example.edu/v1, needs your lab's OpenAI-compatible key."
   Or: "Your lab's starter budget of $5 is used up. Add your lab's own keys."

- **Every call records who paid**, the lab or the host, beside the call in `model_calls`. A call
  the host paid for also records its cost at the host's prices as they were then, so changing the
  price list changes only later calls.
- **The starter budget is checked before each call that the host pays for.** When it's spent, the
  host's key stops; the run's calls on the host's key are refused like a failed call. A resident
  whose turn can't call its model is quiet that turn, as a budget-paused one is, and the run's page
  and alert say why. Several calls at once can overshoot the budget by a few cents, as in Truman.
- **What the host has paid for a lab** is counted from its calls at the host's prices, across all
  its runs, from those stored costs, by a `security definer` function that returns numbers only, as `lab_counts()` does.
- **The plan's own budgets still apply,** at the plan's prices, as now. The two are separate: the
  plan's budget is the lab's limit on itself, the starter budget is the host's limit on the lab.

### Launch from the app

- **Launch is on an upload's page,** beside Simulate, for a plan with human copies and no problems,
  on a platform other than `fake`. **Owners only.**
- **Pressing it shows the sign-off:** the same table, batches and warnings `launch` prints without
  `--yes`, plus whose key pays for each model (residents, content check, checker, coder) and the
  Truman grant it will use. Anything that would
  refuse the launch is shown here, before the confirm:
  - no grant for the plan's study;
  - a model no key can pay for;
  - a first batch that is already due;
  - a run name that's taken;
  - a lab that isn't approved;
  - a content check with no model named in the plan (the command line takes one with
    `--content-check`; the app has no such field, so the plan must name it).
- **Confirming makes a job of kind `launch`,** with the run name, which the runs worker takes. The
  job's checks are those of `askJob` in 3a, plus the ones above, run again when the job is asked
  for.

### The runs worker

- **`commons worker --runs`** takes jobs of kind `launch` only. The 3a worker never takes them.
- **It holds every launched run it can take at once,** each through the command line's own code:
  `launch <plan> --out <run> --yes --minds model`, with the content check, translator and platform
  address the plan and the grant give. A run taken again is carried on with `resume <run>`.
- **Keys and the grant are given to the run in its environment,** read by the worker from the
  lab's secrets as the run starts. They never pass through a file or the job's row.
- **Holding a run is the run's own lock** (ADR 28: an advisory lock on a connection of its own). A
  run whose worker stopped has no lock, and any runs worker takes it and resumes it.
- **A job of kind `launch` stays `running` while its run goes,** and ends `done` when the run
  finishes and is measured, or `failed` with the reason the command gives. The runs worker runs
  the measures when the run finishes, under the same keys.
- **A run that needs a person** (exit 3) puts the job in a new state, `stopped` (below).
- **Restarts aren't failures.** 3a's rule (failed after a third take) doesn't apply to runs, since
  a deploy restarts every run. Instead, a run taken three times in an hour without saving once is
  stopped, as waiting for a person, with that reason. A run waiting for its first batch still
  saves on every pass, so waiting counts as progress.
- **Stopping:** on SIGTERM the runs worker lets each run finish the turn in hand, as ADR 24's unit
  does, then exits. `docker compose` gives it a stop timeout long enough for a turn (a builder's
  call, about two minutes). A run killed mid-turn loses that turn, as ADR 24 already accepts.
- **Alerts:** the runs worker checks each run's health as `status` does, every few minutes, and
  posts what's new to the lab's alert webhook, if it has one. The operator's counts gain the runs
  each lab has going, and those waiting for a person or quiet.

### A run that needs a person

- **The job's new state is `stopped`,** with the question `resume` asked: which world or seat it
  can't account for.
- **The run's page shows it** and offers the two answers `resume` takes: "Nothing was made"
  (`--made-nothing`) and "It was made: <id>" (`--made <id>`). Editors and owners may answer. The
  answer is recorded with who gave it and when, and the job goes back to `waiting` with that
  answer as its flags. The runs worker takes it as a `resume`.
- **A run stopped for another reason** (three takes in an hour) shows that reason and one answer,
  "Carry on", which puts it back to `waiting` as a plain `resume`.

### Stopping and ending a launched run (Dominic chose both, 2026-12-06)

- **Stop** (editors and owners): no new batch opens and residents go quiet. Worlds already open
  stay open on Truman, and the people in them carry on without residents, as after Ctrl-c on
  `launch` today. The job becomes `stopped`, with who stopped it and why, and "Carry on" resumes
  it.
- **End** (owners only, behind typing the run's name): the same, and then every world the run
  opened is closed on Truman with `closeWorld`, and the run is marked finished and measured. It
  can't be undone. The confirm says that people in open worlds lose them, and that closing worlds
  with people in them may be the research team's and the IRB's decision.
- Both are recorded with who did them and when, as the switches are (ADR 25).
- The runs worker sees either at the next turn, and lets the run go cleanly: it finishes the turn
  in hand, saves, and releases the lock.

### The app's new pages and parts

- **Your lab:** the keys and grants (owners change, others see they're set), the alert webhook,
  which is kept as a secret like the keys, since a webhook's address lets anyone post to it
  (owners only), and what the lab has used of its starter budget.
- **Operator:** each lab's starter budget, which the operator can change, and what it has used,
  plus the run counts above.
- **An upload's page:** Launch and its sign-off.
- **A run's page:** Stop, End, the stopped question and its answers. The rest is ADR 27's page.
- **Jobs:** launch jobs, listed with the rest.

## What's decided, and what's the builder's

**Decided with Dominic:** the pilot's flow above; the lab sets up Truman and pastes its own grant;
owners only launch; a webhook for each lab; the operator sees counts only; a second worker for runs
(B); a $5 starter budget for all time, which the operator can change (Truman ADR 71); Stop and End
for a launched run, both.

**My calls, which Dominic can change:**

- One OpenAI-compatible key for every address a lab's plans name.
- The host's key only at Anthropic's and OpenAI's own addresses, and only for models on the host's
  price list.
- Self-hosted labs may also store keys, used before the server's.
- `stopped` as a new job state for a run that needs a person; editors may answer it.
- Three takes in an hour without a save stops a run for a person, answered with "Carry on".
- Keys are read at each turn, so a change needs no restart.
- The host's cost is stored with each call, at the prices of the day.
- Every model in a run, `measure`'s coder included, is paid by the same rules; Launch refuses a
  content check with no model in the plan.
- The alert webhook is a secret, owners only.
- Editors may Stop a run, as they may pause; only owners may End one.

**The builder's:** the encryption scheme (Truman's is the model), table and column names, the stop
timeout, how often health is checked, and how the runs worker holds several runs in one process.
That last needs care: the command line's code was written for one run a process, so the builder
checks it shares nothing between runs that it shouldn't, such as the places' connections.
