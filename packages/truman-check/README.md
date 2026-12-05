# The contract's tests, against Truman 3

`packages/contract-tests` is run here against a Truman 3 that is already running, from outside,
the way a researcher and a participant would reach it. Nothing in this package reaches inside
Truman, and nothing here runs unless the environment says where a Truman is: `pnpm test` shows it
as one skipped test.

It lives in this repository because the contract's tests aren't a published package yet, so Truman
can't import them. When they are, Truman should run them itself.

## What it does to Truman

- **A person arrives** with `POST /studies/<slug>/enter`, sending a made-up recruitment ID and the
  `w` code from a join link. The reply's cookie is that person.
- **Their pseudonym** is read from the world's record: the one `join` that wasn't there before.
  Truman doesn't tell a person their own.
- **A person posts** with `POST /posts`, as a form with `clientEventId`, `occurredAt`, and `body`,
  the same request a browser sends.
- **A person is withdrawn** with `pnpm study withdraw <slug> <recruitment ID> contract-check`,
  run in a Truman checkout pointed at the same database.
- A seat writes with `post` (`{ text }`), looks with `read_feed` (`{}`), and replies with
  `comment` (`{ on, text }`).
- **A person votes** with `POST /votes/<id>/choose` (`{ itemId, choiceId }`) and **raises a
  motion** with `POST /motions/<id>/raise`, as JSON with `clientEventId` and `occurredAt`, the
  requests the Community page sends. A stand-in does both with `cast_vote` (`{ vote, item, choice }`)
  and `raise_motion` (`{ motion }`). Truman ADR 122.
- **The study's own items** are `w1` and `w2` in `studies/commons-check/watched.csv`, for the
  scheduled door's tests. Truman ADR 120.

`commons-check` turns on every door: `worlds: { made: on-request, scheduled: true, civic: true }`.

## Running it

Use a database made for this. The tests make about forty worlds and leave them there.

1. In a Truman 3 checkout, with `DATABASE_URL` set to a scratch database:

   ```sh
   pnpm db:migrate
   pnpm admin setup "Commons check" commons-check-lab you@example.edu "Your name"   # prints a password
   pnpm study import <here>/studies/commons-check       && pnpm study launch commons-check
   pnpm study import <here>/studies/commons-check-other && pnpm study launch commons-check-other
   (cd apps/api && PORT=3187 node --env-file-if-exists=../../.env src/server.ts)
   ```
2. Here, make a grant for each study:

   ```sh
   pnpm grants http://localhost:3187 you@example.edu <password> commons-check commons-check-other
   ```
3. Run the tests, with the same `DATABASE_URL` so the withdraw command finds the database:

   ```sh
   TRUMAN_URL=http://localhost:3187 TRUMAN_GRANT=<first> TRUMAN_OTHER_GRANT=<second> \
   TRUMAN_STUDY_VERSION=commons-check@1 TRUMAN_ARM=none TRUMAN_DIR=<the checkout> \
   pnpm exec vitest run --project @long-commons/truman-check
   ```

A run makes close to 600 calls, and Truman allows a grant 600 a minute. Wait a minute between runs,
or most of the second one fails with "Too many calls".

## Where Truman 3 stands

**2026-12-04, every door,** against a simulation copy of Truman 3's `main` at `8c74e3b`
(3.0.0-beta.3, contract 0.4, migrations to 0094), with the civic and scheduled hooks: **76 pass,
0 fail, none skipped.** That's 17 tests of the civic door, 8 of the scheduled door, and the clock's.
The copy's database needs its base to exist first: `createdb <name>` for the database
`DATABASE_URL` names, then `pnpm simulation`.

**2026-11-29, with the clock,** against a simulation copy of Truman 3 (`pnpm simulation`, its
pull request 215, ADR 116), contract 0.2: **49 pass, 0 fail, none skipped.** Truman has every door
the contract tests. To run against a copy, start it with `pnpm simulation`, set `DATABASE_URL` to
what `pnpm simulation url` prints for the setup commands above, and use its port (3200 unless set)
in `TRUMAN_URL`.

A Truman that isn't a simulation copy says its clock door is closed, and skips those eight tests:

**2026-11-29, later,** against `main` with `commons-seats` merged (Truman's pull request 208),
contract 0.2: **41 pass, 0 fail, 8 skipped.** The three failures below are fixed, and asked too
often Truman now answers `too-many-calls`.

Skipped: the eight tests of the moved clock. Truman's `about` says that door is closed.

### Earlier

**2026-11-29,** against branch `commons-seats` as its working tree stood that morning (between
commits `fc22add` and `b63d0ad`), contract 0.2: **38 pass, 3 fail, 8 skipped.**

Skipped: the eight tests of the moved clock. Truman's `about` says that door is closed.

Failed, each for Truman to change:

| Test                                                             | What Truman does   | What the contract asks                                                                                    |
| ---------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------- |
| it says which contract and which doors                           | Says `0.1`         | `0.2`                                                                                                     |
| a repeat still returns the first result after the seat is paused | 409 `seat-paused`  | The same `clientId` again returns the first result, whatever has been paused since: the action did happen |
| a repeat still returns the first result after the world closes   | 409 `world-closed` | The same                                                                                                  |

Not caught by a test, and also for Truman: asked too often, it answers 429 with the code `rule`.
Contract 0.2 has `too-many-calls` for that.

Things this run settled in the contract instead (ADR 7): an event's `action` needn't be the
catalog's name, and a platform without the clock door needn't have its route.
