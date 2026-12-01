# 22. The export, and sync

## Context

The design asks for one set of files for a line, shaped for multilevel analysis, with world and
batch on every row and a codebook. A run folder is the Long Commons's own working copy, with model
prompts, platform payloads and one file per kind of record. It's no format to hand an analyst.
And a person can withdraw after a run has ended. ADR 19 left that open for codes and checks: a
finished run never read the record again.

## Decision

- **`commons export <run>... --out <dir>`** writes one CSV per table for a line, from one or more
  of its run folders: worlds, members, actions, gate, mandates, votes, amendments, violations,
  codes, checks, beliefs. Each run's measure CSVs are copied as they were. The runs must be one
  line. Nothing is written until all of them have been read and checked.
- **Every row starts with** `line`, `planVersion`, `worldId`, `worldKey`, `arm`, `copy`, `batch`
  and `mode`. `batch` is 1 until batches exist.
- **The codebook is written from the same column definitions** the CSVs are written from, so the
  two can't drift. A test fails if a column has no description.
- **Words go out as the plan says consent allows.** `export: { words: none | stand-ins | all }`,
  with `stand-ins` the default. The cast's words are the line's own and always go out. Stand-ins'
  go out unless `none`. Participants' go out only with `all`. A withdrawn person's never do.
- **A model's words can quote people, so they're treated as people's.** A code's or a check's
  reason goes out only if every event it was shown may. A resident's posts, in a world with
  people, follow participants' rule (only with `all`), and go out from no world where someone
  withdrew, since a resident can quote anyone it saw, or the username they chose. In a simulated
  world, whose people are stand-ins, residents' words go out as the line's own.
- **Every row with words says** `wordsStatus` (shown, withheld, withdrawn or none) and
  `shareable`, whether its words may leave the lab.
- **A text cell a spreadsheet would run as a formula** (beginning with `=`, `+`, `-` or `@`) gets a
  leading `'`.
- **Not exported:** model calls, which hold prompts with people's words and the usernames
  residents saw beside them (ADR 3); and platform payloads, whose shape is the platform's own.
  With `words: all`, people's own words go out as written, which may include names they wrote.
- **Run folders are checked first:** two of different lines, two with the same folder name (their
  measures would overwrite each other), or one given twice, are refused.
- **`commons sync <run>`** reads each world's record from its platform again, from the start. The
  store's withdrawal logic then empties every copy of a withdrawn person's words: the record,
  codes and checks (keeping their categories), judge calls that quoted them, and their proposals.
  An event that comes back wiped (removed on the platform) empties the codes, checks, judge calls
  and proposals that quoted it. A mind's model call that saw a removed post isn't emptied; model
  calls are never exported. `review.csv` is written again. The measure files hold counts and are
  kept as they were: counts already made stay, as the design says. Any sample CSV in the run
  folder whose item, or what the item answers, is gone or removed is named, every time sync runs.
  Copies elsewhere, such as an earlier export, are the lab's to delete, and `sync` says so.
- **A run on the in-memory fake can't be synced:** its platform is gone. `sync` says so.

## Consequences

- An export is a snapshot. Before handing one out, sync the runs it came from.
- The admin app (Phase 3, part 2) can build its line view from the same tables.
