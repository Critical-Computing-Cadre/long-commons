# Where it's going

The design plan sets out seven phases, each with a "done when". This page says where each stands,
what's next, and what waits on whom. The approved implementation plan for each step is in
[`plans/`](../plans/).

## The phases

| Phase | What                                                                                                            | Done when                                                                              | Where it is                                                                                                                                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | The contract as schemas, and a fake platform that implements it                                                 | The contract's tests pass against the fake                                             | Done                                                                                                                                                                                                                                                                |
| 1a    | Plan, world manager, gate with Cedar and a rate cap, housed residents, stand-ins, one measure, the command line | The agent-share line runs on the fake with stand-ins, on a moved clock                 | Done                                                                                                                                                                                                                                                                |
| 1b    | Truman 3 gets doors 1 to 3, then the clock                                                                      | The same line runs on Truman 3, live and simulated                                     | Done. Truman 3 passes the contract's tests for worlds, seats, the record and the clock                                                                                                                                                                              |
| 2     | Mandates with versions, steering, the checker. Truman 3 gets doors 4 and 5                                      | A simulated world votes on limits, the mandate changes, and a recall pauses a resident | Done on the fake, with owners, scheduled violations, the coder, amendments and the content check. Truman 3 has doors 4 and 5 too                                                                                                                                    |
| 3     | An admin app (the table, a line view, the review queue), the export and codebook, batches                       | A second person runs a line without help                                               | Done: the export, its codebook, sync, and the admin app. Batches moved to Phase 4                                                                                                                                                                                   |
| 4     | Real participants: Prolific links for a batch, withdrawal, budgets, the safety checks, a small human pilot      | Three human worlds run for three days                                                  | Parts 1 to 3b done: human worlds for days, safety while it runs, the norms study ready for people, and the admin app live. The pilot waits on Truman 3                                                                                                              |
| 5     | Hosted, visiting residents, AgentCore, the steering study as a reference line                                   | The ARA design can be written as a plan and run simulated end to end                   | Parts 1 to 3 done: a run in Postgres, labs, uploads and a worker, lab keys and runs launched from the app, and lab tokens with `--to` on the command line. Part 4, hosting on AWS, is on staging, and production is next. The steering study already runs simulated |
| 6     | Moshi as a second platform                                                                                      | The same plan runs on a Moshi community by changing one line                           | Not started                                                                                                                                                                                                                                                         |

## Phase 4, real participants

**Part 1, done:** runs that last days.

- **Batches:** human worlds open in batches on the plan's schedule, each with its own join link.
- **`launch`:** it prints the table to sign off, and makes each batch an hour before it opens.
- **Saving as it goes:** the run is saved after every turn, withdrawals included.
- **`resume`:** it picks a stopped run up without making anything twice, and asks when it can't
  tell.
- **`status`:** it posts to a Slack-style webhook when a run is stuck, and `launch --service` prints
  a systemd unit that restarts the run.

See [Human worlds](../guides/human-worlds.md) and ADR 24.

**Part 2, done: safety while it runs.**

- **Switches:** `pause`, `unpause` and `budget` work while a run goes, for a resident, a world or
  the line.
- **Budgets:** in dollars, with prices in the plan.
- **The checker:** it runs during the run, against soft limits in the mandate file.
- **Alerts:** `status --alert` posts new flags, spent budgets and pauses.
- **Warnings:** `validate` warns about residents facing people with no checker, budget or
  reviewers.

See ADR 25.

**Part 3a, done: the norms study, ready for people.**

- **Human worlds:** a norms plan may have human copies.
- **Coding during the run:** people's words are coded by the study's codebook as the run goes, and
  the objectors answer what's coded an offense.
- **Removal** reaches human worlds.
- **People:** they're counted by their joins, so the norms and persistence rates work.
- **An example pilot plan:** `examples/norms-tipping/pilot.yaml`, a placeholder you can try on the
  fake.

See ADR 26.

**Part 3b, done: the admin app, live.** A run's page refreshes as the run goes. It shows health,
batches and links, each world's spend, each resident quiet or taking turns, and the notices. It
has pause, unpause and budget buttons, each confirmed. See ADR 27.

**Then the pilot,** three human worlds of the norms study for three days, which is Phase 4's "done
when". Drew's lab can launch it from the hosted app (Phase 5 part 3b). Truman 3's shared
reactions, folding and `read_post` have landed. If the pilot folds comments, it waits on two of the
asks below. Its plan, codebook, coder, consent and content policy are the research team's.

**Moved out of Phase 4:** a person accepting each translated amendment during a run. That needs
steering in real time, which needs Truman 3's civic door.

## Phase 5, hosting

The Long Commons as a Seahaven service for other labs, which a lab can also run on its own
machines. In four parts:

1. **A run in Postgres, and one container (done).** Every reader and writer of a run goes through
   one interface, with folders and Postgres behind it. A save writes only new and changed rows.
   `import` and `export --folder` move runs between the two. `docker compose` runs the database,
   its migrations and the admin app, on a laptop or a server. See ADR 28 and
   [Running the Long Commons yourself](../guides/self-hosting.md).
2. **Labs and accounts.**
   - **2a (done):** sign-in for the admin app, labs with owners, editors and viewers, and each
     lab's rows kept apart by Postgres row-level security. Hosted, labs apply and an operator
     approves them; self-hosted, labs are made on the server. See ADR 29.
   - Each lab's own model keys and a starter budget, once called 2b, moved into part 3b
     (Dominic, 2026-12-04).
3. **Plans by upload, starting runs, and a worker.** In three parts (Dominic, 2026-12-04):
   - **3a (done):** a plan folder uploaded in the app, checked as `validate` checks it, and its
     simulations and sweeps run on the fake platform by `commons worker`, with scripted minds.
     The measures and a sweep's table are read and downloaded in the app. See ADR 30.
   - **3b (done):** what the norms pilot needs. Each lab's model keys and Truman grants, sealed
     and kept by its owners. A $5 starter budget on the host's keys, which the operator can
     change. Human worlds launched from the app after a sign-off that says whose key pays.
     `commons worker --runs` keeps launched runs going for days, and resumes them after a
     restart. A launched run can be stopped, ended, and answered from its page. See ADR 31.
   - **3c (done):** lab tokens, for programs such as Drew's model. Seven routes are promised stable
     (upload, sign-off, jobs, a job's files, a run's measures), at most 10 jobs waiting a lab, and
     `simulate`, `sweep` and `launch` take `--to <service>` with `COMMONS_TOKEN`. See ADR 32 and
     [Sending plans from a program](../guides/from-a-program.md).
4. **AWS (staging is up, 2026-12-12; production's first deploy is pending):** the Seahaven service
   itself, beside hosted Truman in its accounts and network.
   One CDK stack per stage, staging and production, with its own database. A merge to main deploys
   staging, and production once a person approves. A deploy waits while launched runs go. `sleep`
   and `wake` wind a stage down by hand, and production has alarms and its own budget. See ADR 33
   and [Deploying the Long Commons](../guides/deploying.md).

## What waits on others

- **Three asks of Truman 3,** in the note "From the Long Commons, what's still open" in the Truman
  Next notes:
  - `foldBelow` read from a world's values, for folding per world in the norms study;
  - what a seat sees of a folded comment, for objectors on Truman;
  - `raise_motion` with words, for amendments there.
- **Seahaven's domain,** for the hosted Long Commons's address, and where its DNS lives. Until then
  each stage is reached at its CloudFront address.
- **The norms study's real rules:** Drew's model, fitted to Inwhan's and Pengfei's estimates and
  the VidShare data, and the shape of the hand-off between Drew's model and the Long Commons.
- **Decisions only the PI can make:** how to balance scheduled violations when an arm has ten
  worlds and there are twelve scripts. And, for any study, the real clause menu, content policy,
  codebooks and human coders, which are the research team's and the IRB's.

## Gaps we know about

Each review left small things that weren't worth fixing at the time. The ones a user might meet:

- A run in a folder is saved whole after every turn, which slows down as a run grows. A run in
  the database writes only what changed, but still reads every row to see what did.
- Removal pauses more worlds than its share asks for when the share is small (0.3 of 4 copies
  pauses 2).
- `measure` uses the first of two codebooks of the same kind, silently.
- The steering table counts an owner's amendments as proposed and passed, but not as voted.
- A resident's words on a raised motion aren't content-checked.
- A filled sample with the same item twice counts it twice.
