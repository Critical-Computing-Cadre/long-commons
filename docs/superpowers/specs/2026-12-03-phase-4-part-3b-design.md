# Phase 4, part 3b: the admin app, live

## Why

During the pilot, a person watches three worlds with real people for three days. Today the admin
app shows a run only as it was when the page loaded. Pausing, unpausing and setting a budget need
a shell on the server. And the run's health and notices are only in `status`, or in Slack.

This part lets the person watching a run see it as it goes, and act on it from the page.

## Goals

- **A run page while it goes,** at `/runs/<run>` for a run with `state.json`. It refreshes every 15
  seconds and shows:
  - **health:** running, finished, waiting for you (with what to do), or quiet, as `status` says;
  - **each batch:** its opening and closing time, its status, and its join link, which a person
    can copy;
  - **each world:** its state, spend against its budget in dollars, whether it's paused, and its
    removal time;
  - **each resident:** whether it's taking turns, or why it's quiet (the line, its world, itself,
    removed by the plan, or a spent budget);
  - **the notices:** flags waiting (with a link to the review queue), budgets spent, and every
    change to the switches, newest first.
- **The line view and review queue refresh too,** every 15 seconds, while the run hasn't finished.
- **Acting from the page:**
  - pause and unpause the line, a world or a resident;
  - set a world's or the line's budget.

  Each action asks for the person's name, remembered as the review queue remembers it, and an
  optional reason. It shows what it will do and asks again in the page before writing. It writes
  through `changeControls`, the same as the commands, so the command line and the page see the same
  switches.
- **The API**
  - `GET /api/runs/:run/live`: health, batches, worlds, residents and notices, all at once.
  - `POST /api/runs/:run/controls`, with `{ what, level, target, dollars?, why, by }`. It's checked
    as the commands check it (a world key or username the run has, and a budget only where prices
    count it), and refused for a run that isn't live or human.
- **Reaching it on a server: an SSH tunnel** (Dominic, 2026-12-03). The guide gives
  `ssh -L 5190:127.0.0.1:5190 <server>` with the same port on both ends, because the app answers
  only to its own address.

## Non-goals

- Logins, accounts, or listening beyond 127.0.0.1. Those come with hosting in Phase 5.
- Starting, stopping or resuming a run from the page. The process belongs to the server's service.
- Amendments.
- Any change to what words the app shows. The export's rule stands.

## Anti-goals

- **A pause or budget change made by a stray click.** Every action is confirmed in the page.
- **A page and the commands disagreeing about the switches.** There's one log, `controls.jsonl`.
- **The live page showing words, or a participant's pseudonym.** It shows keys, usernames, counts,
  dollars and times. The review queue keeps its own rule.
- **A write from another site.** The Phase 3 protections hold for the new POST: its own host only,
  JSON only, no other origin.

## Constraints

- **The stack:** the app's stack and its tests (render tests with a memory router), and the API's
  pure functions over a run folder, tested without a browser.
- **What's only read:** `health`, `notices`, `readControls`, `spendOf` and `quietBecause` are reused,
  not rewritten.
- **Clocks:** nothing reads the machine's clock except where `status` already does. A
  control's time is the machine's, a person's act.

## Approaches

- **Polling every 15 seconds** (picked). It's simple, and works through an SSH tunnel and any
  proxy. A run changes on the order of minutes.
- **Server-sent events,** pushed on every save. They're quicker to show a change, but a run is
  written by another process, so the server would have to watch the folder. That's more parts for
  a few seconds.
- **Dominic chose the SSH tunnel** over a shared password, so nothing is exposed and no login is
  built before Phase 5.

## Calls I made

- **The refresh** is every 15 seconds, and stops when the run has finished.
- **Confirmation** is a second step in the page, not a browser dialog. Browser dialogs block
  automation, and are easy to click through.
- **A resident's state on the page** comes from `quietBecause` plus the plan's removal, read on the
  server at request time. It's the same answer the runner gives at the next turn, but it can lead
  the runner by up to a turn.
- **What the page reads, and what it writes:** spend, health and notices are read the same way
  `status` reads them, with no new files. The page writes `controls.jsonl` and `controls.json`, as
  the commands do, and nothing else.

## Answers to the builder check (my calls)

- **A world's state** is what the runner last saw. On every pass the runner saves each world's
  `state` and clock (`now`) from its `readWorld` into `state.json` as `seen: { <key>: { state, now
  } }`. The page reads only the folder: never the platform, and never the machine's clock.
- **The live part sits above the line view** on the existing run page, `/runs/<run>`, when the run
  has `state.json`. The routes and links stay as they are. The line view below it refreshes with it.
- **"Removed by the plan"** is judged by the world's last-seen clock: a resident is removed once
  `seen[key].now ≥ pauseResidentsAt`, or once its `pausedAt` is set. So the page lags the runner by
  up to a pass, and never runs ahead of it. The "ahead by up to a turn" in Calls I made is replaced
  by this.
- **Controls are refused once a run has finished** (`state.finished`). The page then shows no
  buttons.
- **Health uses `status`'s 30 minutes.** `pricesMissing` moves out of `cli.ts` into a module the
  server can use, with the environment passed in. The person's name is kept under the review
  queue's key.
