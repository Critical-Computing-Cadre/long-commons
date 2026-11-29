# 3. What a seat sees

## Context

The contract said nothing about a person leaves a platform but a pseudonym. But a seat sees what a
member sees, and on a real site that includes the usernames and profiles people chose. `look`
returns whatever the platform shows, so the rule couldn't hold there. And a measure had no way to
tie an author in a feed to a pseudonym in the record.

## Decision

1. A seat may see the usernames and profiles participants chose, as any member would.
2. Wherever what a seat sees names a member, the platform puts that member's pseudonym beside the
   username. It is the pseudonym the record uses.
3. Worlds, seats, and the record still carry pseudonyms only.
4. A study that uses seats says in its consent that AI agents will read what participants post and
   the usernames they chose.

Decided by Dominic DiFranzo, 2026-11-28.

## Alternatives considered

- **A seat sees pseudonyms in place of usernames.** Nothing chosen leaves the platform. But a
  resident would talk to `p_14` while every person sees `guest-1`, and its replies would read
  wrong to them.
- **The Long Commons keeps a table of usernames and pseudonyms.** It would then hold a second copy
  of what people chose to call themselves, to be wiped on withdrawal.

## Consequences

- The contract's tests check that a person's pseudonym appears in what a seat sees of their
  writing. They can't check the shape, which is the platform's own.
- A username a person chose can reach a model's prompt. Withdrawal has to reach there too, which
  the design plan already requires.
- Consent text is the study's, so this can't be tested. The guide says it.
