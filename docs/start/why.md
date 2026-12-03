# Why it's built this way

Every decision is recorded as an ADR in [`adr/`](../adr/): its context, what was decided, and what
follows from it. This page gives the reason for each in a sentence or two, grouped by what it's
about. The design plan, [`design/design-plan-v1.md`](../design/design-plan-v1.md), has the bigger
picture.

## Beside the platforms, not inside them

**Why a separate tool, talking to platforms through doors?** The design weighed building it
inside Truman 3, inside both Truman 3 and Moshi, as a platform above both, or not at all. Inside
one platform, a chat commons would need it all again in Moshi. Inside both means two gates, two
checkers and measures that drift. A platform above both is the biggest build, and Truman 3 must
work alone. Beside both, through a small contract, the hard parts are built once and each tool
keeps its own clear model.

- [ADR 1](../adr/0001-the-contract-is-written-as-schemas.md): **the contract is schemas** that both
  sides check against, with a test suite any platform runs on itself, so "keeps the contract" is
  something a test says rather than something people agree on.
- [ADR 2](../adr/0002-common-classes.md): **common classes** for actions (write, reply, react,
  vote, ...), so a measure means the same on a forum and in a chat. They're fixed, and changing
  them takes an ADR.
- [ADR 3](../adr/0003-what-a-seat-sees.md): **a seat sees only what a member would**, with
  pseudonyms beside usernames, so a resident has no advantage a person lacks.
- ADRs [7](../adr/0007-contract-0-2.md), [9](../adr/0009-contract-0-3-civic.md) and
  [12](../adr/0012-contract-0-4.md): the contract's versions, each from what building a door taught.

## Runs you can trust

- [ADR 4](../adr/0004-a-run-is-a-folder.md): **a run is a folder** of plain files, which any tool
  can read and which can be zipped and shared, until real-time worlds with people need a database.
- **Plans are frozen and hashed,** so two runs with the same version ran the same thing, and every
  world and gate row says which.
- [ADR 6](../adr/0006-scripted-minds.md): **scripted minds** come first, so a line can be built and
  tested for free, and a run repeats exactly. Nothing a result depends on reads the machine's
  clock or its random numbers.
- [ADR 8](../adr/0008-real-time-worlds.md): **real-time worlds** use the platform's own clock and
  real people at a link, for pilots before the full study.

## Limits that hold outside the model

- [ADR 5](../adr/0005-how-a-mandate-reaches-cedar.md): **hard limits are Cedar policies at the
  gate,** one per clause, so a refusal names the clause and no prompt can talk its way past it.
- [ADR 10](../adr/0010-mandates-from-a-menu.md): **a mandate is choices from a clause menu,**
  written in plain words people can vote on. Floor clauses can't be voted out. Every change is a
  new version, and an old one is never edited.
- [ADR 21](../adr/0021-the-content-check.md): **a content check on every resident line, before
  it's delivered,** which fails closed, because unread model text reaches real people for days.

## Who steers

- [ADR 11](../adr/0011-steering.md): **a ballot on the first day, and recall,** with numbers taken
  from the study's proposal. The platform counts the votes, and the Long Commons decides what
  passed, so the rules are the same on every platform.
- [ADR 13](../adr/0013-owners-and-pairs.md): **owners, delegates, and paired worlds,** so a world
  whose owners steer can be compared with a community-steered world that voted the same limits.
  What's private to an owner is never shown to anyone else.
- [ADR 20](../adr/0020-amendments.md): **amendments in people's own words,** translated by a model
  into choices on the menu and voted on. A translation that touches a floor clause, or doesn't fit
  the menu, is rejected whole, never half applied.

## Measuring what people do

- [ADR 14](../adr/0014-scheduled-violations.md): **scheduled violations rotate across worlds,** so
  a script's effect and a time slot's effect can be told apart. They're placed by the platform,
  never through the gate, and counted whether written or prevented.
- [ADR 19](../adr/0019-the-judge.md): **one judge for the coder and the checker,** shown no names.
  An unreadable answer is "unclear" and never guessed at. The coder is checked against two people
  with kappa. The checker must be a model of another family, and is scored on breaches placed on
  purpose.
- [ADR 22](../adr/0022-the-export-and-sync.md): **one export per line, with its codebook written
  from the same columns,** so the two can't drift. People's words go out only as consent allows.
  **`sync`** lets a late withdrawal reach a finished run.

## Seeing runs

- [ADR 23](../adr/0023-the-admin-app.md): **an admin app on Truman 3's stack,** talking to a small
  API that reads runs and writes only decisions, on the researcher's own computer, so a second
  person can see a line and decide the checker's flags without reading JSON.

## Runs with people

- [ADR 27](../adr/0027-the-admin-app-live.md): **the admin app shows a run as it goes from what the
  runner saved, and acts through the same check and log as the commands,** each action confirmed in
  the page, reached through an SSH tunnel until hosting.

- [ADR 26](../adr/0026-the-norms-study-with-people.md): **people's words coded by the study's
  codebook as the run goes, and the objectors answering by those codes,** by the same rule the
  norms measure counts with, so what residents did and what's measured can't drift apart.

- [ADR 25](../adr/0025-safety-while-it-runs.md): **switches and budgets read before every turn,
  and a checker during the run,** so a person can quiet a resident, a world or the line at once,
  spend can't run on unseen, and a flag reaches someone while the world is still going. Budgets
  are in dollars with prices in the plan, and soft limits live in the mandate file.

- [ADR 24](../adr/0024-runs-that-last-days.md): **a run saved after every turn, with what it made
  in `state.json`,** so a run of days survives a crash and `resume` makes nothing twice. It asks
  rather than guesses about a world or resident that may have been made, and a service restarts it
  and an alert says when it's stuck. Postgres waits for hosting.

## The norms study

- [ADR 15](../adr/0015-rule-following-stand-ins.md): **rule-following stand-ins** in a package of
  their own, with a reference model the forum run matches exactly, so the simulated forum and
  Drew's abstract model can be compared row for row.
- [ADR 16](../adr/0016-pausing-residents-from-the-plan.md): **pausing residents partway,** in an
  even share of an arm's worlds, with the rest as matches.
- [ADR 17](../adr/0017-sweeps.md): **sweeps** over a grid of plan settings, with every point checked
  before any runs.
- [ADR 18](../adr/0018-folding.md): **folding** as Truman 3 does it, so whether hiding an offense
  changes what people infer can be asked.

## Privacy, throughout

- Worlds, seats and the record carry **pseudonyms only**.
- **A withdrawal reaches every copy** of a person's words: the record, model prompts that quoted
  them, codes, checks, proposals, and, through `sync`, finished runs. Counts already made are kept.
- What's for **named members only** (`only`) is checked to have been kept by the platform. If the
  platform didn't keep it, the run stops before anyone is shown it.
- The export never carries model calls or a username a person chose.
