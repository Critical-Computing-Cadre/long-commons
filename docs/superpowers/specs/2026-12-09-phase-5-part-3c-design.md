# Phase 5, part 3c: lab tokens, and plans sent from the command line or another program

## Why

People will keep using the app. A lab token is for **other programs**: scripts, pipelines and
services that act for a lab with no one signed in (Dominic, 2026-12-09). The first is Drew's model.
ADR 15 proposes the hand-off as "the rules in, the steady-state table out", still to be agreed with
Drew. So 3c is built around that loop, and is to be adapted for other programs later:

1. Drew's model writes a plan and a sweep (the rules), as a folder.
2. It uploads the folder to the hosted Long Commons.
3. It asks for a sweep (or a simulation) on the fake platform. That calls no model and needs no keys
   (ADR 30).
4. It waits for the job to finish.
5. It downloads `steady.csv`, and the sweep's other files.

Launching the human pilot is the same, with a sign-off before it and no download after it.

## Goals

- **A lab token** lets a program act for one lab, with a role, from any language, over HTTP.
- **The routes the loop needs are written down and kept stable.** A program written against them
  keeps working across releases.
- **The command line is the ready-made client:** `simulate --to`, `sweep --to` and `launch --to`,
  with `--wait` and `--json`.

## Non-goals

- **A separate interface for programs** (`/api/v0/…`, approach B below). It can grow out of the
  promised list if a second program needs it.
- **The rest of the app's routes for programs.** A token can read the app's other lab routes as
  its role allows, but nothing promises their shape.
- **The hand-off's content.** What a rules file holds and how `steady.csv` maps to Drew's model is
  agreed with Drew, not here. 3c moves the files that already exist.
- **Tokens on a Long Commons with no database.** Folder mode has no labs or sign-in.
- **Changing a run that's going, from a program.** Stop, End, answers, pause and budgets, and the
  review queue stay a person's, in the app, and the server refuses them to a token (below).

## Anti-goals

- **A token that is a person's password by another name.** It never signs in to the app, and never
  reaches the operator's routes, sign-in, applying, or another lab.
- **A run with people in it that no person answers for.** A launch made with a token also names
  the owner who made the token.
- **One lab's program holding up every other lab's jobs.**
- **A token's value anywhere but once, when it's made.** Not in a list, a log, a job, `state.json`
  or an export. The database keeps only its hash.
- **A program doing what a person in the same role couldn't.** The token's role decides, through the
  same checks.
- **Tokens on the command line as a flag.** A flag ends up in shell history and `ps`. The command
  line reads it from `COMMONS_TOKEN`.

## Constraints

- Plain words, a test first, an ADR (32).
- An upload goes through `saveUpload` with the same checks and limits as the app's (ADR 30: 200
  files, 1 MB a file, 5 MB in all, relative paths, a shared top folder taken off).
- Jobs go through `askJob`, with every refusal the app gives.
- Each lab's rows are kept apart by row-level security (ADR 29). The tokens table has a `lab`
  column, so the test that checks every such table covers it.
- No test calls a model, and none needs Truman 3.

## Approaches (Dominic chose A, 2026-12-09)

- **A. Tokens on the app's existing routes, with a short list promised stable.** A token works
  wherever the session cookie works, with its own role. The routes the loop needs are written down
  in a guide and promised; the rest stay free to change. The command line gets `--to`. Least new
  code, and the app and programs can't drift apart. The cost: remembering which routes are promised.
  A test holds their shape.
- **B. A separate, versioned interface for programs.** The cleanest promise, but two sets of routes
  for the same five calls.
- **C. The command line is the only promise.** The smallest promise, but Drew's model would need
  Node 24 and this repository, which is a burden if it's in Python or R.

## The design

### Lab tokens

- **A token belongs to a lab, not a person.** It has a name (such as "Drew's model"), a role
  (`viewer`, `editor` or `owner`), who made it and when, when it was last used, and whether it was
  revoked, and by whom and when. A token outlives the owner who made it leaving the lab, since a
  pipeline shouldn't stop when a person leaves. Another owner can revoke it.
- **Only owners make and revoke tokens,** on **Your lab**, beside the keys. Everyone in the lab sees
  the list: name, role, made by, made, last used. Nobody sees a value after it's made.
- **Its value is shown once,** when it's made, with a line saying it won't be shown again. It's
  `lct_` and 32 random bytes in base64url, so secret scanners can spot one in a repository. The
  database keeps its SHA-256, as for sessions.
- **No expiry.** A token works until it's revoked. The list's "last used" shows one that's forgotten.
  _(The builder's call, open to change: an expiry date would need someone to renew it mid-study.)_
- **A pending lab can't make tokens,** and a token of a lab that becomes pending is refused, as a
  session is. A suspended lab's tokens read, and change nothing, as its members do.
- **Revoking is at once,** on the next request. It's kept as a row, so the list can show who revoked
  what, and when.

### Signing in with a token

- **`Authorization: Bearer lct_…`** on any route under `/api/labs/:lab/`. The guard looks the hash
  up. A token that's unknown or revoked is a 401, "This token isn't valid." A token of another lab
  is a 404, as for a person who isn't in the lab.
- **A request carries a cookie or a token, not both.** With both, it's refused (400), so a browser
  can never be steered into using a token it didn't mean to.
- **What a token does is recorded as the token and the person who made it,** as "Drew's model
  (token, made by Dominic)" wherever the app writes who did it: an upload's `by`, a job's `by`. So a
  launch made with a token still names a person who answers for it (Dominic, 2026-12-09). The name
  is the owner's at the time the token was made, and stays so if they later leave. Each use sets `last_used`, at most once a minute so a
  polling program doesn't write on every request.
- **`GET /api/token`** answers a token with its lab's slug and name, the token's name and role. The
  command line uses it so a person never has to type the lab. A cookie gets a 404 there.
- **A token never reaches** `/api/me`, sign-in, sign-out, applying, or the operator's routes.
- **Some lab routes are refused to every token, whatever its role** (403, with a line naming what a
  token can't do):
  - the members routes and the secrets routes, so a leaked token can't add a member or read which
    keys are set;
  - the token routes, so a leaked token can't make another that outlives revoking it;
  - a launched run's Stop, End and answers (`/jobs/:id/stop`, `/end`, `/answer`);
  - a run's switches (`/runs/:run/controls`: pause and budgets);
  - deciding on the review queue (`POST /runs/:run/review`).

  So a program uploads, asks for jobs, launches, and reads. Everything that changes a run already
  going, or what goes in its record, is a person's. A test lists every lab route and says, for
  each, whether a token reaches it, so a new route has to be placed on one side.
- **Failed tokens are rate-limited** by address, as sign-in is (10 a minute), so guessing is no
  cheaper than guessing a password.

### At most 10 waiting jobs a lab

- **A lab has at most 10 jobs `waiting` at once,** of every kind, from the app or a token (Dominic,
  2026-12-09). Jobs `running` don't count, so a long launched run never uses up the cap.
- **Over the cap,** `askJob` refuses: "<lab> has 10 jobs waiting. Ask again when some have
  started." `POST /jobs` answers it with a 429, so a program knows to wait and ask again.
- **The operator can raise or lower a lab's cap** on the Operator page, beside its starter budget.
  It's a `job_cap` column on `labs`, 10 unless set.
- Self-hosted has the same cap, which `lab setup` sets to no limit for a lab made on the server, as
  it does for the starter budget.
- Two jobs asked at once can't both slip under the cap: the count and the new row are in one
  transaction that locks the lab's row.

### The promised routes

These are under `/api/labs/:lab/`. Their paths, the fields named here, and their status codes are
promised. Fields may be added, never removed or renamed, without a new ADR. Every error is
`{ "error": "<a line for a person>" }`.

| Route                           | What it does                                                                                                                                                       | Least role              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `POST /uploads`                 | Uploads a folder: `{ name, files: [{ path, text }] }`. Answers the upload: `id`, and `checked`, each plan's and sweep's `path`, `kind`, `problems` and `warnings`. | editor                  |
| `GET /uploads/:id`              | The same upload again.                                                                                                                                             | viewer                  |
| `GET /uploads/:id/launch?path=` | A plan's sign-off: the human worlds, the batches, who pays, the grant, and `refusals`.                                                                             | owner                   |
| `POST /jobs`                    | Asks for a job: `{ upload, kind: simulate \| sweep \| launch, path, run? }`. Answers the job, or a 429 over the cap.                                               | editor; owner to launch |
| `GET /jobs/:id`                 | A job: `id`, `kind`, `state` (`waiting`, `running`, `done`, `failed`, `stopped`), `reason`, `run`, and its `log`.                                                  | viewer                  |
| `GET /jobs/:id/files`           | A sweep's files: `[{ path, text }]`, with `steady.csv` among them.                                                                                                 | viewer                  |
| `GET /runs/:run/measures`       | A run's measures: `[{ name, csv }]`.                                                                                                                               | viewer                  |

The guide (`docs/guides/from-a-program.md`) gives each with `curl`, the loop above as a short
script, and how long to wait between polls (every 5 seconds is fine).

### The command line

`--to <url>` sends the command to a hosted Long Commons instead of running it here. The token is
read from `COMMONS_TOKEN`. Without it, the command says so and stops. The lab comes from the token.

- **`commons sweep --to <url> <sweep.yaml> [--wait] [--out <dir>] [--json]`**
  - Uploads the sweep file's folder, named after the folder, and asks for a sweep of it.
  - Prints the job's id and its page in the app.
  - With `--wait`, it polls until the job is `done`, `failed` or `stopped`, printing new log lines as
    they come. On `done` with `--out`, it writes the job's files into `<dir>`, which must not exist.
    It exits 0 on `done`, and 1 otherwise, with the reason.
- **`commons simulate --to <url> <plan.yaml> --out <run> [--wait] [--json]`**
  - The same, for a simulation. `--out` names the run on the service. With `--wait`, it prints the
    run's measures' names and where to read them.
- **`commons launch --to <url> <plan.yaml> --out <run> [--yes] [--json]`**
  - Uploads, and prints the sign-off as `launch` prints its table. Any refusals come first, and it
    then exits 1.
  - With `--yes`, it asks for the launch job and prints the run's page. It doesn't wait: a launched
    run goes for days, and Stop, End and its questions are in the app.
  - Needs an owner's token.
- **What's uploaded:** every file under the plan's or sweep's folder, except paths with a part
  starting with `.` (such as `.git`), and `node_modules`. Before sending, the command checks the
  same limits as the server, and names the biggest files if it's over, so a run folder left inside a
  plan's folder gives a clear line, not a 413.
- **`--json`** prints one JSON object at the end: `{ upload, job, state, reason, page, files? }`,
  and nothing else on stdout. Log lines go to stderr. Refusals are `{ "error": … }`, with exit 1.
- **A refusal from the service** is printed as the service gave it, with the HTTP status only when
  it's not a 4xx (a 5xx or a lost connection, which it retries three times, as the app does).

### The app

**Your lab** gets a **Tokens** section under the keys:

```
Tokens                                                        [Make a token]
Drew's model     editor   made by Dominic, 9 Dec    last used 2 min ago   [Revoke]
CI               viewer   made by Drew, 1 Dec       never used            [Revoke]
```

Make a token asks for a name and a role. The next view shows the value once, with Copy, and "This
won't be shown again." Revoke asks to confirm. Only owners see the buttons.

### Data

A `lab_tokens` table, with these columns:

- `id`
- `lab`
- `name`
- `role`
- `hash` (unique)
- `made_by`
- `made_at`
- `last_used_at`
- `revoked_by`
- `revoked_at`

It has row-level security on `lab`, like every lab table. Looking a token up by its hash happens
before a lab is known, so it goes through a `security definer` function, `token_for(hash)`. It
returns only the lab, the id, the name, the role and the lab's status, as `take_job()` returns only
what it must.

## What's decided, and what's the builder's

**Dominic decided:**

- tokens are for programs, the app stays the way people use it;
- 3c is built around Drew's model's loop;
- approach A;
- a launch made with a token also names a person, the owner who made it;
- at most 10 waiting jobs a lab, and the operator can raise it.

**My calls in this design (correct any):**

- a token belongs to the lab, not a person;
- owners make tokens;
- no expiry;
- cookie or token, never both;
- what tokens are refused: members, secrets, tokens, Stop, End, answers, a run's switches, and
  deciding reviews;
- the command line reads `COMMONS_TOKEN`, never a flag;
- `launch --to` doesn't wait;
- only a failed token counts toward the rate limit, so polling every 5 seconds is fine;
- `--to` refuses a plain `http://` address, except `localhost` and `127.0.0.1`, so a token never
  crosses a network in the clear.

**Left to the builder:**

- the migration's number;
- how the guard is split between cookie and token;
- the exact wording of lines;
- how the command line's client is laid out;
- the polling interval inside `--wait` (about 5 seconds).
