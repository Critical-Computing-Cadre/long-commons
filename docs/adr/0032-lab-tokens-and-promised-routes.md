# 32. Lab tokens, and routes that programs can rely on

## Context

People will keep using the admin app. Other programs need to act for a lab with no one signed in:
scripts, pipelines and services. The first is Drew's model. ADR 15 proposes the hand-off between
Drew's model and the Long Commons as "the rules in, the steady-state table out". That is still to
be agreed with Drew, so part 3c moves the files that already exist and leaves their content alone.
The loop is:

1. Drew's model writes a plan and a sweep as a folder.
2. It uploads the folder to the hosted Long Commons.
3. It asks for a sweep or a simulation on the fake platform. That calls no model and needs no keys
   (ADR 30).
4. It waits for the job to finish.
5. It downloads `steady.csv` and the sweep's other files.

Launching the human pilot is the same, with an owner's sign-off before it and no download after it.

Dominic decided (2026-12-09): tokens are for programs and the app stays the way people use it; 3c is
built around that loop; approach A below; a launch made with a token also names a person, the owner
who made the token; and a lab has at most 10 waiting jobs, which the operator can raise.

## Decision

- **A lab token belongs to a lab, not a person.** It has a name, a role (`viewer`, `editor` or
  `owner`), who made it and when, when it was last used, and whether it was revoked, by whom and
  when. Only owners make and revoke tokens, on Your lab, beside the keys. Everyone in the lab sees
  the list. A pending lab can't make one, and a token of a lab that becomes pending is refused. A
  suspended lab's tokens read and change nothing, as its members do.
- **Its value is shown once.** It is `lct_` and 32 random bytes in base64url, so a secret scanner
  can spot one in a repository. The database keeps only its SHA-256, in `lab_tokens`, under
  row-level security on `lab` (ADR 29). Looking one up happens before a lab is known, so it goes
  through a `security definer` function, `token_for(hash)`, which returns only the lab, the id, the
  name, the role and the lab's status.
- **`Authorization: Bearer lct_...`** works on any route under `/api/labs/:lab/`. A token that is
  unknown or revoked is a 401, "This token isn't valid." A token of another lab is a 404. A request
  with both a cookie and a token is a 400. Revoking works on the next request. A token never reaches
  `/api/me`, sign-in, sign-out, applying or the operator's routes. `GET /api/token` answers a token
  with its lab's slug and name, and the token's name and role.
- **What a token does is recorded as the token and the person who made it:** "Drew's model (token,
  made by Dominic)", in an upload's `by` and a job's `by`. A launch made with a token still names
  someone who answers for it.
- **Some routes are refused to every token, whatever its role** (403, with a line saying so): the
  members and secrets routes, the token routes, a launched run's Stop, End and answers, a run's
  controls, and deciding on the review queue. The list is `TOKEN_REFUSED`, and a test names a
  place for every lab route. A program uploads, asks for jobs, launches and reads. What changes a
  run that is going, or what goes in its record, is a person's.
- **Failed tokens are rate-limited** by address, 10 a minute, as sign-in is. A good token is not
  counted, so polling is fine.
- **At most 10 jobs `waiting` a lab,** of every kind, from the app or a token. Jobs `running` don't
  count. Over the cap, `askJob` refuses and `POST /jobs` answers 429. The count and the new row are
  in one transaction that locks the lab's row, so two jobs asked at once can't both slip under. The
  cap is `labs.job_cap`, 10 unless set. The operator can change it, or make it no limit, on the
  Operator page (`POST /api/operator/labs/:lab/job-cap`). A lab made with `lab setup` has no limit.
- **Seven routes are promised,** in `docs/guides/from-a-program.md`. Their paths, the fields named
  there and their status codes stay. Fields may be added, never removed or renamed, without a new
  ADR. Every error is `{ "error": "<a line for a person>" }`. A test, `admin/promised.itest.ts`,
  holds their shape.
- **The command line is the ready-made client.** `simulate`, `sweep` and `launch` take `--to <url>`,
  with `--wait`, `--out` and `--json`. The token is read from `COMMONS_TOKEN`, never a flag, since
  a flag ends up in shell history and `ps`. The lab comes from the token. `--to` refuses a plain
  `http://` address except `localhost`, `127.0.0.1` and `[::1]`. `launch --to` does not wait: a
  launched run goes for days, and its Stop, End and questions are in the app.

## Alternatives

- **A. Tokens on the app's existing routes, with a short list promised (chosen).** A token works
  wherever the cookie works, with its own role. Least new code, and the app and programs can't
  drift apart. The cost is remembering which routes are promised, which the test holds.
- **B. A separate, versioned interface for programs** (`/api/v0/...`). The cleanest promise, but
  two sets of routes for the same seven calls. It can grow out of the promised list if a second
  program needs it.
- **C. The command line is the only promise.** The smallest promise, but Drew's model would need
  Node 24 and this repository, which is a burden if it is written in Python or R.
- **A token that is a person's session by another name.** It would sign in to the app and reach the
  members and keys. A leaked token would then add a member or read which keys are set.
- **A token with an expiry.** Someone would have to renew it in the middle of a study. The list's
  "last used" shows one that has been forgotten.

## What's known and left

- Tokens never expire. They work until an owner revokes them.
- A token outlives the owner who made it, so a pipeline doesn't stop when a person leaves. Its rows
  keep the maker's name as it was when the token was made.
- Uploads and job files are kept for ever.
- Carry on, and a person's answers to a stopped launch, move it back to `waiting` even when the lab
  is at the cap. They are a person's action on a run with people in it.
- A valid token sent from an address that has already used up the failed-token limit can briefly get
  a 429, so a guess that would have been right can't be told from one that is wrong.
- At the cap, a run name already held by a waiting job gives the 429, not the name-taken 400.
- Folder mode has no labs or sign-in, so it has no tokens.
- What a rules file holds, and how `steady.csv` maps to Drew's model, is still to be agreed with
  Drew.
