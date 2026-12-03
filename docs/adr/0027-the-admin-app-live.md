# 27. The admin app, live

## Context

During the pilot, a person watches three worlds with real people for three days. The admin app
(ADR 23) showed a run only as it was when the page loaded, and the switches from part 2 (ADR 25)
needed a shell on the server. The run's health and notices were only in `status`.

## Decision

- **A live part above a run's line view,** for a run with `state.json`. It shows:
  - the run's health, as `status` says it;
  - each batch, with its join link to copy;
  - each world's state and clock as the runner last saw them, its spend against its budget, and
    its removal time;
  - each resident, taking turns or quiet and why;
  - the notices, newest first.

  The live part, the line view and the review queue read again every 15 seconds until the run has
  finished. Pushing changes from the server was the other way. It would need the server to watch a
  folder another process writes, for a few seconds' gain.
- **What the runner saw is saved, not asked again.** The runner saves each world's state and clock
  in `state.json` on every pass. The page reads only the folder, never the platform. A resident is
  shown as removed once its world's last-seen clock passes the plan's time, so the page lags the
  runner by up to a pass and never runs ahead of it.
- **Acting from the page:** pause and unpause the line, a world or a resident, and set a budget.
  - Each action is a second step in the page. It says what will happen, takes an optional reason
    and the person's name, and asks for Confirm. It's never a browser dialog, and never one click.
  - `POST /api/runs/:run/controls` checks a change with the same `controlProblem` as the commands,
    and writes it with the same `changeControls`, to the same log. The page and the command line
    can't disagree.
  - Controls are refused once a run has finished.
  - The Phase 3 protections cover it: only its own host, only JSON, no other origin.
- **No words and no participant pseudonyms on the live part.** It shows keys, usernames, counts,
  dollars and times.
- **Reaching it on a server: an SSH tunnel,** with the same port on both ends, since the app answers
  only to its own address. Logins and hosting wait for Phase 5.

## Consequences

- The person watching needs SSH access to the server.
- **What the page can't do:** start, stop or resume a run. That stays with the server's service.
