# 23. The admin app

## Context

Phase 3's "done when" is that a second person runs a line without help. The command line runs
and measures a line, but reading a run means reading JSON, and the checker's review queue was a
CSV to edit by hand. The design asks for an admin app with the table, a line view, a mandate's
history, and the review queue.

## Decision

- **A React app on Truman 3's admin stack:** React, TanStack Router and Query, Tailwind and Vite,
  at Truman's versions, in its own package, `packages/admin`. The design names React with Vite,
  the people who maintain Truman know it, and Phase 4's live line view needs a page that updates
  as worlds run. It has a build step (`vite build`). The rule against build steps is for the
  Node packages, which still run TypeScript directly.
- **It talks only to a small API** in `packages/commons/src/admin/`, built with Hono, as the
  contract is. Each answer is a pure function of a run (`runSummary`, `lineView`,
  `mandateHistory`, `reviewQueue`), tested without a browser. The API's types live in a file with
  no Node in it, which the app imports, so the two can't drift.
- **`commons admin --runs <dir>` serves both on 127.0.0.1 only,** with no login. It reads only
  under the folder it's given, with links followed and paths that leave it refused, a plan file's
  own link included. It answers only requests addressed to its own host and port, so a site that
  points its name at 127.0.0.1 can't read it. It takes a decision only as JSON and from no other
  origin, so a page elsewhere in the same browser can't send one. Hosting it, with accounts, is
  Phase 5.
- **It reads, and writes only decisions.** It can't start, stop or change a run. Running stays on
  the command line until Phase 4.
- **A decision is a row** in `decisions.jsonl`: the item, upheld or overturned, a note, who and
  when. Every one is kept, and the newest on an item is in force. A decision is added as a line,
  one at a time per run, and a command that writes the run keeps any it didn't read, so a long
  `check` or `sync` doesn't lose decisions made while it ran. `review.csv` is written from them,
  keeping what a person typed into it. `upheld` or `overturned` typed there counts as a decision
  by `review.csv` on a flag not yet decided in the app. The export has a `decisions` table. A
  note follows the checker's reason: shown and exported only where the reason may be, and emptied
  when someone it may quote withdraws. Its time is the clock in the room, since a person
  deciding is not part of any world's time.
- **Spend is tokens, by what made the calls** (a mind, the coder, the checker, the translator, the
  content check), not money, as ADR 4 has it. New calls record what made them.
- **It shows words by the export's rule** (ADR 22), through the same function, so the app is
  never a way around it.

## Consequences

- CI builds the app, so a change that breaks it fails a pull request.
- Accepting translated amendments while a live world runs is a new kind of review item in Phase 4.
