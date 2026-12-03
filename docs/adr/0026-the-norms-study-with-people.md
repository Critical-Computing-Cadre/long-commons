# 26. The norms study with people

## Context

The pilot is the norms study: three human worlds of the norms tipping line, for three days. Until
now a norms plan with human copies was refused, and so was removal in human worlds. The objector
residents recognized an offense only by its exact text from `lines.yaml`, which real people don't
write. The norms measures counted only stand-ins as people, so a human world had no rates.

## Decision

- **A norms plan may have human copies.** Its rule-following stand-ins stay in its simulated copies.
  A human world has the people who follow its link, the objector residents, and the platform's
  cast. Live copies of a norms line stay refused.
- **People's words are coded as the run goes.**
  - The norms block names a `codebook` (unit `people-writing`, with `offense` and `objection`) and
    a `coder` model. Both are needed with human copies.
  - Before a world's residents take their turns, the runner codes that world's new participant
    posts and replies, through the same `codeRun` as `code`, into `codes.jsonl`.
  - The coder's spend counts toward budgets.
  - The world's record is read first, so a post or a withdrawal since the last reading reaches the
    coder and the residents.
  - If the coder fails, the residents wait that pass, so nothing is answered that wasn't coded. A
    post the coder fails on three times is recorded as unclear, which counts as no code, and the
    world goes on.
- **Objectors answer by the codes, by the measure's own rule.** An offense is a post coded
  `offense`. One the coder didn't code (the cast's, a scheduled violation) is an offense if it's
  a known offense line.
  - This is `normRows`' rule, so the objectors act on exactly what the measure counts.
  - The objector is still the script: it answers each offense once, with a fixed objection line or
    a disapproval. `--minds model` is refused for objector residents.
  - What it answered before a restart is read from the record, so it answers nothing twice.
  - An unclear code counts as none, in the objectors' rule as in `measure`'s.
- **`code` after a run keeps to the plan's coder** for the plan's codebook, so one measure's worlds
  aren't coded by different models. It fills in the worlds with no residents, which aren't coded
  during the run.
- **`measure` counts a human norms run by the plan's codebook** when none is given, and refuses
  another version of it.
- **Removal reaches human worlds.** The plan's `removal` chooses human worlds as it chooses
  simulated ones. At `pauseResidentsAt`, by the world's clock, their residents are quiet for the
  rest of the world. Their members' `pausedAt` is set as in simulation. `unpause` can't undo it.
- **People are counted by joins.** In a human world, a day's people are the participants who had
  joined by its end and hadn't withdrawn. A withdrawn person's join leaves the record with the rest
  of what they did, so they count from the first day until the day before they withdrew. Arrivals
  close within the first day. The norms rates and persistence then work on human worlds.
- **Amendments leave Phase 4.** A person accepting each translated amendment during a run needs
  steering in real time, which needs Truman 3's civic door. Nothing in a real-time run has
  amendments until then.

## Consequences

- **`examples/norms-tipping/pilot.yaml`** is a placeholder pilot plan, to try on the fake. The real
  plan, codebook, coder, consent and content policy are the research team's.
- **The pilot on Truman 3 still waits** on its shared reactions, folding, and seats reading a post's
  comments.
- **Coding every participant post costs a call each.** A busy world costs more than a quiet one,
  and budgets count it.
