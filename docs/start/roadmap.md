# Where it's going

The design plan sets out seven phases, each with a "done when". This page says where each stands,
what's next, and what waits on whom. The approved implementation plan for each step is in
[`plans/`](../plans/).

## The phases

| Phase | What                                                                                                            | Done when                                                                              | Where it is                                                                                                                                        |
| ----- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | The contract as schemas, and a fake platform that implements it                                                 | The contract's tests pass against the fake                                             | Done                                                                                                                                               |
| 1a    | Plan, world manager, gate with Cedar and a rate cap, housed residents, stand-ins, one measure, the command line | The agent-share line runs on the fake with stand-ins, on a moved clock                 | Done                                                                                                                                               |
| 1b    | Truman 3 gets doors 1 to 3, then the clock                                                                      | The same line runs on Truman 3, live and simulated                                     | Done. Truman 3 passes the contract's tests for worlds, seats, the record and the clock                                                             |
| 2     | Mandates with versions, steering, the checker. Truman 3 gets doors 4 and 5                                      | A simulated world votes on limits, the mandate changes, and a recall pauses a resident | Done on the fake, with owners, scheduled violations, the coder, amendments and the content check. Truman 3's doors 4 and 5 are designed, not built |
| 3     | An admin app (the table, a line view, the review queue), the export and codebook, batches                       | A second person runs a line without help                                               | Part 1 (the export, its codebook, sync) is built. Part 2 (the admin app) is next                                                                   |
| 4     | Real participants: Prolific links for a batch, withdrawal, budgets, the safety checks, a small human pilot      | Three human worlds run for three days                                                  | Not started                                                                                                                                        |
| 5     | Hosted, visiting residents, AgentCore, the steering study as a reference line                                   | The ARA design can be written as a plan and run simulated end to end                   | The steering study already runs simulated. The rest isn't started                                                                                  |
| 6     | Moshi as a second platform                                                                                      | The same plan runs on a Moshi community by changing one line                           | Not started                                                                                                                                        |

## Next: Phase 3, part 2, the admin app

A screen for the researcher, so the command line isn't the only way in:

- **The table** of a plan's worlds, before anything runs.
- **A line view:** every world side by side, with its arm, its day, who's active, what was voted,
  and what it has spent.
- **A mandate's history:** every version, what changed it, and when.
- **The review queue:** a person accepts or rejects translated amendments, and decides the
  checker's flags. Today the first is automatic in simulated worlds, and the second is a CSV.

## Then: Phase 4, real participants

- **Batches:** recruiting people into worlds in waves, through Prolific links, with the plan's
  `fill` rule. The plan already reads `batches` and `fill`, and keeps them unused until now.
- **A person accepts each translated amendment** during a live or human world, through the review
  queue. Until then, `validate` refuses amendments in a plan with live or human copies.
- **The checker and the content check as running jobs** during human worlds, not after them.
- **Budgets and pause switches** for a world and for a line.
- **A database** in place of run folders, since days of real time have to survive a restart.
- **A three-world, three-day pilot.** It doubles as the norms study's pilot.

## What waits on others

- **Truman 3's civic and scheduled doors** (votes, motions, profile documents, `only`, placed and
  scheduled items). Steering and scheduled violations need them to run on Truman. The design note
  is in the Truman Next notes, waiting on six answers.
- **Truman 3's shared reactions and folding** (its pull request #230), and **a way for seats to
  read a post's comments**, for the norms study on Truman. A note asks for `foldBelow` to be read
  from a world's values.
- **`raise_motion` with words** on Truman, for amendments there.
- **The norms study's real rules:** Drew's model, fitted to Inwhan's and Pengfei's estimates and
  the VidShare data, and the shape of the hand-off between Drew's model and the Long Commons.
- **Decisions only the PI can make:** how to balance scheduled violations when an arm has ten
  worlds and there are twelve scripts. And, for any study, the real clause menu, content policy,
  codebooks and human coders, which are the research team's and the IRB's.

## Gaps we know about

Each review left small things that weren't worth fixing at the time. The ones a user might meet:

- Runs are folders, so a real-time world that runs for days doesn't survive the process dying.
  That's Phase 4's database.
- Removal pauses more worlds than its share asks for when the share is small (0.3 of 4 copies
  pauses 2).
- `measure` uses the first of two codebooks of the same kind, silently.
- The steering table counts an owner's amendments as proposed and passed, but not as voted.
- A resident's words on a raised motion aren't content-checked.
- A filled sample with the same item twice counts it twice.
