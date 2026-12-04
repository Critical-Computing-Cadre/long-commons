# 29. Labs, accounts and sign-in, with each lab's rows kept apart

## Context

Part 1 of Phase 5 (ADR 28) put runs in Postgres, under a `lab` column that was always `local`. The
admin app had no sign-in: it was reached through a tunnel, and a reviewer typed their own name
beside a decision. That's enough for one lab on its own server. It isn't enough for a Long Commons
that several labs use, which is what Dominic wants: a Seahaven service that Drew's lab and others
sign in to, and that a lab can still run itself.

Dominic chose (2026-12-03):

- accounts of the Long Commons' own, not shared with Truman, but with the door kept open to one
  Seahaven sign-in later;
- the command line names its lab with `--lab`;
- Postgres keeps each lab's rows apart with row-level security, with one app login, and each
  transaction naming its lab;
- part 2 split in two: this, and then each lab's own model keys and a starter budget (2b). He
  later moved 2b into part 3b (2026-12-04, ADR 30).

## Decision

- **Labs, accounts, members and sessions** are four tables. A lab has a slug (the `lab` on every row
  of its runs), a name, and a status: `pending`, `approved` or `suspended`. An account is keyed by
  its email, stored lower-case. People are in a lab as an owner, an editor or a viewer:
  - a **viewer** reads the lab's runs, plans and review queue;
  - an **editor** also decides on the review queue and changes a run's switches;
  - an **owner** also adds and removes the lab's members. A lab always keeps an owner.
- **Passwords are hashed as Truman 3 hashes them** (`scrypt$N$r$p$salt$key`), so a hash could move
  between the two. With email as the key, linking accounts later is a small step: "sign in with
  Seahaven" over OpenID Connect on both services. That's a later decision.
- **A session is a cookie,** `commons_session`, `HttpOnly` and `SameSite=Lax`, and `Secure` on a
  hosted Long Commons. It lasts 14 days. The database keeps only the SHA-256 of its token.
  Resetting a password ends all of that account's sessions. Signing in and applying are limited to
  10 tries an address a minute. Hosted, the address is the last in `X-Forwarded-For`, the one the
  proxy in front added; any before it came from the client.
- **Postgres keeps each lab's rows apart.** Every run table has row-level security, with a policy
  that a row's `lab` is the transaction's `app.lab`. The database place opens every read and save
  with `set_config('app.lab', <lab>, true)`. The `true` ends the setting with the transaction, so
  a pooled connection never carries one lab's into another's request. With no lab named, the app's
  login sees no row and can write none. Every query still names its lab as well.
- **The operator's counts** come from one function, `lab_counts()`, which runs as the database's
  owner and returns only numbers for each lab: runs, worlds, model calls, and when a run was last
  saved.
- **What this protects against, and what it doesn't.** It catches the app's own mistakes: a query
  that forgets its lab, or a route that opens the wrong one. It doesn't stop someone who holds the
  database's login, since they can name any lab. Only the operator and the server hold it.
- **The admin app over the database needs sign-in.** A lab's runs are under `/api/labs/<lab>/`, for
  its members only. Anyone else, and any lab or run that isn't there, gets the same 404. A decision
  or a change records the signed-in person's name. A lab's plans were read only from
  `plans/<lab>/`; since ADR 30 they're uploaded and kept in the database. Run folders work as before, with no sign-in, on this computer only.
- **Hosted and self-hosted, one codebase,** as Truman (Truman ADR 70):
  - `HOSTED=true` lets a lab apply from the sign-in page. That makes a pending lab with the
    applicant as its owner. Until it's approved, its members can sign in and nothing more: its
    runs, plans and members are refused. No lab may be called `local`. An operator approves it on the Operator page, which shows each lab's
    application, owners and counts, and never a run.
  - Self-hosted, labs are made on the server with `commons lab setup`, approved from the start.
  - Operators are set on the server with `commons account operator`.
- **A pending or suspended lab's runs don't save.** Every write checks its lab's status first, and
  `simulate`, `live`, `launch` and `resume` check it before they start, so nothing is left behind
  and nothing reaches the platform. A run in a lab that's suspended stops at its next turn: "<lab>
  is suspended. Nothing was saved." Its members can still sign in, read and export, and its members
  can't change. Reinstating brings it back.
- **The command line names its lab.** `--lab`, else `COMMONS_LAB`, else the only lab, else `local`
  while there are no labs. With more than one, it refuses to guess and lists them.
- **Runs from before labs** are in `local`. `commons lab setup --adopt-local` moves them into the
  new lab, as the database's owner, all or none; it checks the login owns the tables before it
  makes the lab. `commons lab adopt-local <lab>` does the same for a lab that's there already. `--leave-local` keeps them reachable with
  `--lab local`. Setup refuses while `local` has runs and neither is said.
- **The migration that turns this on stops a Long Commons from part 1**, which never names a lab.
  It says so (`-- stop-the-api:`), and the self-hosting guide's update steps let runs stop first.
- **No email yet.** A password made on the server is printed once, for the operator to pass on.
  So an approved lab's owner adds people by email, and can see whether an account is there
  already. Labs are approved by the operator, so that's accepted until there are invitations.

## Alternatives

- **One Seahaven account for Truman and the Long Commons.** One sign-in for a lab that uses both.
  But a lab running the Long Commons itself may not run Truman, the Long Commons is a client of
  Truman through the contract and nothing more, and Truman holds participants' real accounts where
  the Long Commons holds pseudonyms. Kept for later, with the door open.
- **A Postgres role for each lab,** switched to with `SET ROLE`. Grants would back the policies, but
  approving a lab would make a database role, and every migration would grant to every role.
- **A database or schema for each lab.** The strongest separation, but every migration runs once
  per lab, and the operator's counts need a query per lab. Worth it with each lab's own encryption
  key (Truman ADR 82), after the AWS deployment.
- **Sign-in for run folders.** A laptop trial would then need an account. Folders stay on this
  computer only, as before.
