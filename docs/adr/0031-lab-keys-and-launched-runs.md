# 31. Lab keys, a starter budget, and human worlds launched from the app

## Context

The norms pilot is three human worlds for three days on Truman 3, Phase 4's "done when". Drew's
lab is to run it from the hosted Long Commons, with no command line (Dominic, 2026-12-04). Part 3a
(ADR 30) gave the app uploads, and a worker that runs simulations and sweeps on the fake platform
without calling a model. A run with people needs more: model keys, a Truman grant, a way to start
it, and something that keeps it going for days and picks it up after a restart.

Dominic agreed the pilot's flow (2026-12-05). The lab sets its study up on Truman itself and makes
the grant there. An owner pastes the lab's keys and the grant into the Long Commons, uploads the
plan, reads the sign-off, and presses Launch. From then the run is the runs worker's. The operator
approves the lab, sets its starter budget, and sees counts, never a run's content or a lab's keys.
He also chose a second worker for runs (B below), a $5 starter budget for all time that the
operator can change (as in Truman's ADR 71), and both Stop and End for a launched run (2026-12-06).

## Decision

- **A lab's secrets are sealed** with the server's key, `COMMONS_SECRET_KEY` (32 bytes, base64):
  AES-256-GCM, with `<lab>/<kind>` bound to each value, so a sealed value copied to another lab or
  kind doesn't open. Without the key the app refuses to keep a secret and says the server needs
  it. A lab keeps an Anthropic key (it must start with `sk-ant-`), one OpenAI-compatible key used
  for every address its plans name, one Truman grant for each study, with Truman's address
  (`COMMONS_TRUMAN_URL` unless the owner gives one), and its alert webhook. The webhook is sealed
  whole, since anyone with its address can post to it. Only owners add, replace or remove them.
  Everyone in the lab sees which are set; owners also see the last four characters, who set each
  and when. A value is never in an answer, a plan, a run's files, `state.json`, a job's log or an
  export. The rows are the lab's, under row-level security (ADR 29). A key isn't checked against
  its service when it's saved, as in Truman.
- **Whose key pays,** for every model a launched run calls (residents, the content check, the
  checker, the coder during the run and `measure`'s coder after it):
  1. the lab's own key for that provider, if it has one;
  2. else, hosted, the host's key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), only for Anthropic or
     for OpenAI-compatible at exactly `https://api.openai.com/v1`, only for a model on the host's
     price list (`COMMONS_HOST_PRICES`, a file in the shape of a plan's `prices`), and only while
     the lab is approved and has some of its starter budget left;
  3. else, self-hosted, the server's key, as before; a local OpenAI-compatible model may need none;
  4. else the call is refused, with a line that names the role, the model and the key it needs.

  The key is read from the lab's secrets as the run goes, kept at most 30 seconds, so a key added
  or removed counts from a later call with no restart. Each call records who paid. A call the host
  paid for also records its cost at the host's prices of that day, in `host_spending`; changing the
  price list changes only later calls. The starter budget is checked before each call the host
  pays for. When it's used up the host's key stops, the call fails as any failed call does, the
  resident is quiet that turn, and the job's note and the lab's webhook say why, once. The plan's
  own budgets still apply at the plan's prices: they are the lab's limit on itself, and the starter
  budget is the host's limit on the lab.
- **The starter budget** is $5 when the operator approves a lab, for all time. The operator can
  change it, or make it no limit, on the Operator page. A lab made on the server (`lab setup`) has
  no limit. A lab with no `labs` row gets nothing on the host's key. What the host has paid for
  each lab is counted from `host_spending` by a `security definer` function that returns numbers
  only, as `lab_counts()` does.
- **Launch is on an upload's page,** for owners only, beside a plan with human copies and no
  problems. Pressing it shows the sign-off: the human worlds, the batches and when each opens,
  `validate`'s warnings, whose key pays for each model, and the grant it will use (its study,
  address and last four characters). Everything that would refuse the launch is listed there,
  before the confirm: a plan on the fake platform, no grant for the plan's study, a model nothing
  would pay for, a first batch already due, a run name that's taken, a lab that isn't approved,
  and a content check with no model in the plan (the app has no `--content-check`). Confirming
  makes a job of kind `launch`, and the same checks run again then. The sign-off reads the host's
  keys and price list as the runs worker does, so both say the same thing; compose gives both
  services the same settings.
- **A runs worker, `commons worker --runs`,** takes only `launch` jobs, and the 3a worker never
  takes them. It holds every run it can take at once, up to `COMMONS_MAX_RUNS` (20), each on a
  connection pool of its own, through the command line's own code: `launch <plan> --out <run>
  --yes --platform-url <grant's address>`, with `--minds model` unless a script plays the
  residents, then `resume <run>` each time it's taken again. The grant and the lab's keys reach
  the run in its own environment, read from the lab's secrets as it starts. The host's keys never
  do: every model goes through the payer. Holding a run is the run's own lock (ADR 28). A run
  whose worker stopped has no lock, and the next runs worker takes it and resumes it.
- **A job of kind `launch` stays `running` while its run goes,** and ends `done` when the run has
  finished and been measured. A run with people in it is never ended by a failure. When `launch`,
  `resume` or `end` exits with an error (Truman down for a while, a database write that failed,
  an End that closed only some worlds), the job is `stopped`, with the command's reason, and
  Carry on or End takes it again. Only a plan its upload can't load is `failed`, since an upload
  never changes. 3a's rule of failing after a third take doesn't apply, since every deploy
  restarts every run. A run taken three times in an hour without saving once is `stopped`
  instead, with that reason. A run waiting for its first batch saves on every pass, so waiting
  counts.
- **A run that needs a person** (`resume`'s exit 3) puts its job in a new state, `stopped`, with
  the question `resume` asked. Its page offers the two answers: "Nothing was made" and "It was
  made: <id>". A run stopped for another reason offers "Carry on". Editors and owners answer. The
  answer is recorded with who gave it and when, the job goes back to `waiting` with the answer as
  its flags, and its takes are cleared so a Carry on doesn't stop it again at once. An id can't
  start with `-`, which `resume` would read as a flag. If `resume` refuses the answer (an id that
  is one of the run's own worlds or seats, or one Truman doesn't know), the job is `stopped` again
  with the same question and the refusal, so the person can answer again.
- **Stop and End.** Stop (editors and owners): no new batch opens and residents go quiet. Worlds
  already open stay open on Truman, and the people in them carry on without residents. The job is
  `stopped`, with who stopped it and why, and Carry on resumes it. End (owners only, behind typing
  the run's name): the same, then every world the run opened is closed on Truman, and the run is
  measured and finished. It can't be undone. The runs worker reads both from the job's row every
  few seconds, and lets the run go at the end of the turn in hand. An End asked while a Stop is
  pending is kept. Each is written to the job's log with who and when, and the worker adds to the
  log rather than writing over it.
- **Stopping the runs worker:** on SIGTERM each run finishes its turn, saves and lets go of its
  lock, and the worker exits. Compose gives it two minutes. A run killed mid-turn loses that turn,
  as ADR 24 accepts.
- **Alerts:** every five minutes the runs worker checks each run's health as `status` does, and
  posts what's new to the lab's webhook, if it has one. The Operator page counts, for each lab, the
  runs going and the runs stopped, beside what the host has paid for it.

## Alternatives

- **A. One worker holding several jobs, with a slot kept for runs.** One service, but a sweep that
  runs the worker out of memory would take the live runs with it. They'd resume, but each would
  lose the turn in hand, in a world with people in it.
- **C. A process or container for each run,** as `launch --service` does with systemd. Best
  isolated, but the app would have to start and watch containers. That's for AWS, if ever.
- **A monthly budget, billing, or invoices.** More than a pilot needs. A starter budget for all
  time lets a lab try things, and its own keys do the rest.
- **Checking a key or a grant when it's saved.** It would call the service on every save, and a
  key that works today may not tomorrow. Truman chose the same. A bad key shows up as a failed call
  and a note on the job.
- **The host's OpenAI key at any address a plan names.** Any lab could collect it by naming its
  own server. It goes only to OpenAI's own address.
- **Counting the starter budget at the plan's prices.** A lab would be spending the host's money at
  prices it wrote. The host's price list is the host's.

## What's known and left

- An operator's "no limit" is stored as null, which is also "never set", so approving or
  reinstating the lab later, hosted, sets it to $5. The same happens to a lab made with `lab setup`
  on a hosted server.
- Several calls at once can overshoot the starter budget by a call or two, as in Truman: the budget
  is checked before each call, and the cost recorded after it.
- If the cost of a host-paid call can't be written, the call's answer is lost though the host paid.
- If `take_run` fails after taking a run's lock, that connection goes back to its pool holding it,
  until the pool closes.
- A held run's job log ends a take with `resume`'s own words, "To carry on: commons resume
  <run>", which the runs worker does by itself.
- The pilot still waits on Truman 3's shared reactions and folding, and on seats reading a post's
  comments.
