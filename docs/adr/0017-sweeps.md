# 17. Sweeps

## Context

The norms tipping study maps where a norm against offending sustains itself: over the mix of
members, their thresholds, the starting state, and the number of objectors. That's a grid of many
plans, each run many times, with one table of where each world ended up. Drew's model does the
same in the abstract. The Long Commons runs the same rules inside a forum, so the platform's
design is in the result.

## Decision

- **A sweep file names a plan and a grid of dotted paths into it:**

  ```yaml
  plan: plan.yaml
  grid:
    "rules.mix.samaritan": [0, 0.07, 0.14]
    "rules.start.belief": [0.1, 0.9]
  ```

  A path starts with the part it changes: `plan`, `residents`, `mandate`, `menu`, `standIns`,
  `violations`, `rules` or `lines`. Every combination of values is a point, in the grid's order
  with the last path changing fastest.
- **Each point is the plan with those values set,** checked as `loadPlan` checks a plan (each
  file's schema, then everything between them) and given its own version. Every point is checked
  before any runs, and a bad one is named with its values and what's wrong.
- **Good start and bad start are a grid axis** (`rules.start.belief`), not a separate setting.
  Hysteresis is two values on it.
- **Every point runs with scripted minds** (`scriptedMinds`), one after another, each on a fresh
  platform. A sweep never calls a model, so it costs nothing but time.
- **`commons sweep <sweep> --out <dir>` writes three files:** `points.jsonl` (each point's values
  and version), `norms.csv` (every world-day, as the `norms` measure has it), and `steady.csv`
  (one row a world: its last day's rates, and whether the last two days' offense rates are within
  0.05 of each other). The point and its grid values are the first columns of both tables.
- **Only the tables are kept,** not each point's run folder. A point can be run again from its
  values with `simulate`, and gives the same record.

## Consequences

- Points run one after another. Several simulation copies in parallel would make a large sweep
  faster; the timing in the guide says whether that's needed yet.
- A sweep needs a norms line, since its tables are the norm measures.
