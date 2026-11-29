# 7. Contract 0.2: what building Truman 3's doors changed

## Context

Contract 0.1 was written before any real platform offered it. Truman 3 then built worlds, seats,
and the record to the same shapes (its ADRs 110 and 111), and listed six places it came out
different. Each needed an answer: the contract moves, or Truman does.

## Decision

| Where they differed                        | Contract 0.2                                                                                                                          | Who changed                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A world or seat outside the grant's study  | 404 `not-found`, the same whether or not it exists. 403 `wrong-study` is only for asking to make a world from another study's version | Truman 3, which answered 403. Dominic's call, 2026-11-29 |
| A stand-in in a world that isn't simulated | Refused, 422 `invalid`                                                                                                                | The contract                                             |
| After a person withdraws                   | Their earlier events leave the record. One `member.withdrawn` event of class `withdraw` stays. A cursor from before still works       | The contract. Dominic's call, 2026-11-28                 |
| The platform's scripted cast               | May be in the record, needn't be                                                                                                      | The contract's wording                                   |
| An action that reads one thread            | Never required                                                                                                                        | Nothing: the tests only use `feedAction`                 |
| An event's `cursor` isn't its `id`         | Already so                                                                                                                            | Nothing                                                  |

Why each:

- **404.** Both answers hide whether the thing exists in another study. A lab that mistypes an id
  is told it wasn't found, which is true, and `wrong-study` keeps one meaning.
- **Stand-ins.** A stand-in is a model playing a participant. Seated beside real people, it would
  be a person who isn't one, in the data and in the room. Truman refused it and was right.
- **Withdrawal.** A platform that deletes a withdrawn person's events shouldn't have to keep a
  stub of each to satisfy the contract. Counts in a world's record can now go down. The Long
  Commons drops its own copy when it reads the withdrawal (`RunStore.addEvents`): their events,
  whenever they arrive, and the contents of any model call in that world that quoted them. Only an
  event by a `participant` counts as a withdrawal.
- **The cast.** A scripted post comes due by its time, and nothing runs at that moment on a
  platform that works out its feed when asked. Whoever made the world has the script already.

Running the tests against Truman 3 (2026-11-29) found three more:

- **Asked too often is its own refusal:** 429 `too-many-calls`. Truman limits a grant to 600 calls
  a minute and answered 429 `rule`, which is also what a site's own rule refusing an action says.
  The Long Commons treats any 429 as "ask again later", whatever its code.
- **An event's `action` is the platform's name for what happened,** and needn't be the catalog's
  name for what was asked. Truman records a post and a comment as `content.created`. The tests
  no longer compare the two.
- **A seat's `profile` holds what the platform's own members' profiles hold,** and a platform may
  refuse anything else. Truman takes `name`, `bio`, and `location`. The Long Commons now sends a
  `bio` if the residents file gives one, and nothing otherwise. It used to send the resident's
  persona and goals, which are instructions and were never meant to be shown.
- **A platform without the clock door needn't have the clock's route.** The tests that call every
  route leave it out when `about` says the door is closed.

`wiped` stays in the event's shape. It now means only that what the event made has been removed
for another reason, such as moderation.

The contract's tests already skip the moved clock for a platform whose `about` says it has none.
The fake platform can be built that way (`clockDoor: false`), and passes.

## Alternatives considered

- **403 everywhere.** No change to Truman's open pull request, but `wrong-study` would mean two
  things.
- **Emptied stubs after a withdrawal,** as 0.1 had. Counts survive, but the platform holds a trace
  of what a withdrawn person did.
- **Letting a platform choose whether to seat stand-ins beside people.** Then a plan that's safe
  on one platform isn't on another.

## Consequences

- A measure computed before a withdrawal and again after can differ. A run's folder should be
  measured again after its last read of the record.
- The manager accepts any `0.x` platform and says so when the minor version differs, since Truman
  3 says `0.1` until it follows.
