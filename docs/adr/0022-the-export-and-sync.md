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
  with `stand-ins` the default. Residents' and the cast's words are the line's own and always go
  out. Stand-ins' go out unless `none`. Participants' go out only with `all`. A withdrawn person's
  never do. A model's reason (a code's or a check's) counts as words, since it can quote what it
  read: it goes out only if every event it was shown may. Each row with words says `wordsStatus`
  and `shareable`.
- **Not exported:** model calls, which hold prompts with people's words; platform payloads, whose
  shape is the platform's own; and any username a person chose, which never enters a run anyway.
- **`commons sync <run>`** reads each world's record from its platform again, from the start. The
  store's withdrawal logic then empties every copy of a withdrawn person's words: the record,
  codes and checks (keeping their categories), judge calls, and proposals. An event that comes
  back wiped empties what quoted it the same way. `review.csv` and the measures are written
  again. Sample CSVs in the run folder that held words now gone are named. Copies elsewhere,
  such as an earlier export, are the lab's to delete, and `sync` says so.
- **A run on the in-memory fake can't be synced:** its platform is gone. `sync` says so.

## Consequences

- An export is a snapshot. Before handing one out, sync the runs it came from.
- The admin app (Phase 3, part 2) can build its line view from the same tables.
