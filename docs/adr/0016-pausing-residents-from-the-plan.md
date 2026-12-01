# 16. Pausing residents from the plan

## Context

The norms tipping study asks whether a norm holds once the agents that pushed it are gone. So in
some worlds the residents are paused partway, and those worlds are compared with worlds that keep
them. Door 2 could already pause a seat, and a recall or an owner's stop used it, but a plan had
no way to say when, or in which worlds.

## Decision

- **A plan's `removal` block names the arms, the share of their worlds, and the day:**
  `removal: { arms: [few, many], share: 0.5, atDay: 3 }`. At the first hour of that day, before
  anyone's turn, every resident of those worlds still running is paused at the platform.
- **Which worlds is spread evenly by copy:** world `copy` of a listed arm is paused when
  `ceil(copy × share) > ceil((copy − 1) × share)`. With a half, that's copies 1, 3, 5 and so on.
  The other copies of the same arm are the matched worlds that keep their residents. A copy's
  stand-ins draw the same traits in every arm, so the matched worlds differ only in the pause.
- **The table shows when,** in a `pauses` column that appears only when some world pauses.
- **Each paused resident's member row has `pausedAt`,** so a measure can split a world's days at
  the pause.
- **`validate` refuses** an arm that doesn't exist or has no residents, a day the world never
  reaches, and removal in a plan with live or human copies. Day 1 can't be chosen: a world needs
  at least a day with its residents.

## Consequences

- Removal is for simulated worlds for now. Human worlds will need the same, with the pause
  recorded by the platform in the record so participants' days can be split the same way.
- A plan without `removal` keeps its version.
