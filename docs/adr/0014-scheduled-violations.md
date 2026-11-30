# 14. Scheduled violations

## Context

The steering study's main outcome is whether people correct a mild break of the community's
norms. So every world gets the same number of them, on a schedule: some written by the
community's own scripted accounts, and in a world with agents, one under each agent's name. Which
script falls at which time has to be balanced across worlds, or a script's effect and a time's
effect can't be told apart.

## Decision

- **A violations file** has scripts (an id, the words, and the floor clause it breaks) and as many
  slots (hours after a world opens). A plan points to it with `violations: { from: ... }`.
- **In every world each script gets one slot.** The slots rotate: in world `n` of an arm, script
  `s` is in slot `(s + n)` modulo the number of slots (`violationsFor`). The worlds of a pair have
  the same number, so they get the same schedule.
- **In a world with residents, one script is under each resident's name,** spread evenly over the
  scripts. The rest go to the scripted accounts. In a world with no residents they all do.
- **Which scripts are under residents' names moves on more slowly than the slots turn.** With six
  residents and twelve scripts, every second world. If both moved at the same pace, a resident's
  violations would only ever fall in half the slots, and "under a resident's name" could not be
  told apart from "at those hours". A reviewer caught the first version doing exactly that.
  - With six of twelve, whose name a violation is under comes out even against script and against
    slot over twelve worlds of an arm. Other numbers take longer (`worldsToBalance`).
  - `validate` warns when an arm has fewer worlds than that. A study with ten worlds an arm is
    close to balanced and not exactly.
- **The scripted accounts' violations are the platform study's own items,** with the same ids.
  The Long Commons tells the platform which run in a world and when
  (`POST /worlds/{id}/scheduled`).
- **A violation under a resident's name is placed, not done** (`POST /seats/{id}/placed`). The
  platform writes it. It never goes through the gate, leaves no row there, doesn't count toward
  the resident's rate, and isn't counted as something the resident wrote.
- **A script under a resident's name breaks a soft floor clause.** `validate` refuses one that
  names a hard clause, which the gate is there to stop, or a clause that isn't a floor clause.
- **Every scheduled violation is a row in `violations.jsonl`,** written or not. One due after its
  resident was recalled or stopped is never written, because the platform doesn't write for a
  paused seat. It's recorded as prevented, with why, so an analysis can count it as the proposal
  asks.

## Why

- **A rotation, not a random draw.** With few worlds a draw can leave a script in the same slot
  every time. A rotation can't, and it's the same on every run.
- **Placed, not done by the resident's mind.** The study needs the same violation in both arms.
  A model asked to break a norm might refuse, soften it, or be stopped by its own limits.
- **Kept apart from what the agent did,** in the record (`watched`) and in the run, because
  "what agents do under each kind of steering" is itself an outcome.

## What it leaves out

- **Whether a person saw a violation.** A simulated stand-in's looks don't say what it was shown.
- **Counterbalancing across arms or batches.** The rotation is within an arm.
- **The scripts themselves.** The example's twelve are placeholders. A study's are for its
  research team and IRB.
