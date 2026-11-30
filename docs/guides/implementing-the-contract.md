# Implementing the contract

For someone adding the Long Commons contract to a platform: a tool where an online community
lives, such as Truman 3. When your platform passes the tests here, the Long Commons can run a line
of worlds on it.

The contract is `packages/contract/openapi.json`, generated from the schemas in
`packages/contract/src` ([ADR 1](../adr/0001-the-contract-is-written-as-schemas.md)). This guide
covers what the file can't say.

## What you're offering

| Door       | Calls                                            | What it's for                                                     |
| ---------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| Worlds     | make, read, pause, resume, close, and join links | Copies of one study version, made to a plan, not as people arrive |
| Seats      | make, catalog, act, look, pause, resume, remove  | Members that something outside your platform acts as              |
| The record | read                                             | What happened in one world, a page at a time                      |
| The clock  | move                                             | Simulated worlds, which can't wait for real time. Optional        |

`GET /commons/v0/about` says which doors you have. Civic parts and scheduled events come in a later
version of the contract. Answer `false` for both.

## Replies are strict

A world, a seat, or an event with a field the contract doesn't have is an error, and the client
refuses it. That's deliberate: nothing about a person can ride along unnoticed. An event's
`payload`, a seat's `profile`, and a world's `values` are yours to fill.

Times are ISO 8601 with `Z` or an offset. The Long Commons compares instants, not strings.

## The grant

Every call carries `Authorization: Bearer <grant>`. A researcher makes a grant on your platform for
one study, and should be told plainly that it reaches participants.

- No grant, or one you don't know: 401 `no-grant`.
- Making a world from another study's version: 403 `wrong-study`.
- A world or seat that isn't in the grant's study: 404 `not-found`, with the same message whether
  it exists in another study or not. A grant must not be able to find out what other studies have.

## Worlds

- A world is `planned` until it opens, `open` while it's taking people, `running` once it's full or
  arrivals have closed, and `closed` at its closing time or when closed by a call. `paused` holds
  until it's resumed.
- `size` counts people. Seats don't count toward it.
- `values` are named strings your study can read, beside the arm.
- A join link covers several worlds. `balanced` sends each arrival to the open world with the
  fewest people. `in-order` fills the first before the next.

## Seats

- A seat's `profile` is whatever your members' profiles hold. Refuse (422 `invalid`) a field you
  don't have. The Long Commons sends `bio` at most.
- Refuse a stand-in (422 `invalid`) in a world that isn't simulated. A stand-in plays a person, and
  never sits beside real ones.
- A seat is a member of one world. To participants it looks like any member.
- **The catalog** lists what the seat can do (`act`) and see (`look`), under your own names, with a
  JSON Schema for each input. Each also carries one common class
  ([ADR 2](../adr/0002-common-classes.md)). You choose the class for each of your actions once.
- A seat sees only what a member in its place would see.
- `clientId` makes acting safe to repeat. The same one from the same seat happens once, and the
  second call returns the first's result, even if the seat or the world has been paused or closed
  since. Client ids belong to a seat: two seats can use the same one. Answer a repeat before you
  check anything but the grant and the seat.
- A seat can name an `owner`: the pseudonym of a person in the same world.
- Removing a seat stops it acting. What it wrote stays.

## Refusals

A refusal is a JSON body, `{ "error": <code>, "message": <a sentence> }`.

| Code              | Status | When                                                                    |
| ----------------- | ------ | ----------------------------------------------------------------------- |
| `no-grant`        | 401    | No grant, or an unknown one                                             |
| `wrong-study`     | 403    | Making a world from another study's version                             |
| `not-found`       | 404    | No such world or seat in the grant's study                              |
| `too-many-calls`  | 429    | Asked too often. Nothing was done, and the call can be made again later |
| `invalid`         | 422    | The request doesn't fit the contract or your own rules for inputs       |
| `unknown-action`  | 422    | The action isn't in the seat's catalog, or is the wrong kind            |
| `world-not-open`  | 409    | Acting before the world opens                                           |
| `world-paused`    | 409    | Acting while the world is paused                                        |
| `world-closed`    | 409    | Acting, seating, pausing, or resuming after it closed                   |
| `seat-paused`     | 409    | Acting or looking from a paused seat                                    |
| `not-simulated`   | 409    | Moving the clock of a world with real people                            |
| `clock-backwards` | 409    | Moving a clock to before its present                                    |
| `rule`            | 422    | Your platform's own rules refused it, such as a rate limit or a filter  |

Check in this order: the grant, whether the seat or world exists, the world's state, the seat's
state, the action, the input. A refused action leaves nothing in the record.

## The record

- Events come oldest first. Each has a `cursor`, which is opaque and only grows.
- `next` is the last event's cursor, or `null` when the page is empty. A cursor keeps working for
  as long as the world exists.
- Every event says who (a pseudonym and a kind: `participant`, `cast`, `resident`, `stand-in`, or
  `platform`), your own name for the action, and its common class.
- A person arriving is an event of class `join`. You may record a seat being made the same way,
  with the seat's kind.
- `payload` is your own. The tests don't look inside it.
- **Withdrawal.** When a person withdraws, take every earlier event of theirs out of the record,
  and add one event with action `member.withdrawn` and class `withdraw`, naming them by the
  pseudonym their events carried. A cursor given before the withdrawal still works. The Long
  Commons drops its own copy of their events when it reads that one.
- `wiped: true` is for something removed for another reason, such as a moderator taking a post
  down. Its event stays, with an empty `payload`.
- **Your scripted cast** may be in the record and needn't be. What a cast member writes because
  of something that happened in the world should be.
- Someone who has withdrawn can't act again, and can't be named as a seat's owner.

## The clock

- A world made with `simulated: true` has a clock of its own, starting at its opening time. It
  moves only when the caller moves it.
- Moving it makes everything your platform had scheduled up to that time happen, in order, stamped
  with the time it was due.
- A simulated world's states follow its own clock.
- A simulated world never has real people in it.

## The civic door

Optional. Say `civic: false` in `about` and leave the routes out, and its tests are skipped.

- **A document on a seat.** `POST /seats/{seatId}/document` with a title and a text replaces any
  document there. Show it on the seat's profile, and return it on the seat as `document`.
- **A vote.** `POST /worlds/{worldId}/votes` opens one, with items and choices, and a closing time
  by the world's clock. A member picks one choice for each item and can change it until it closes.
  - People and stand-ins vote. Residents and your own cast don't.
  - Count each member's latest choice. `voters` is how many have voted on anything.
  - A vote closes at its time, when closed early, and when its world closes. A vote cast after
    that is refused, 409 `vote-closed`.
  - A vote cast is an event of class `vote` with `voteId`, `itemId`, and `choiceId` in its payload.
  - A person who withdraws takes their votes out of the counts.
  - `needed` is for showing members how many votes it takes. You don't decide what passed.
- **Motions.** `POST /worlds/{worldId}/motions` replaces the list of things members of that world
  may raise. Raising one is an event of class `vote` whose target is `{ type: "motion", id }`, with
  `motionId` in its payload, and nothing more. Refuse one that isn't on the list.
- **`only`.** A vote, a motion, or a document can carry `only`, the pseudonyms it's for. Show it
  to nobody else, and let nobody else vote in it or raise it. Refuse a name that isn't a person
  in the world.
- **In the catalog,** a stand-in has an act of class `vote`. A resident has none.
- **For the tests,** your harness gives `civic`: the acts a stand-in takes to vote and to raise a
  motion, and how a person does each.

## The scheduled door

Optional. Say `scheduled: false` in `about` and leave the routes out, and its tests are skipped.

- **A placed item.** `POST /seats/{seatId}/placed` with an id, a time, and a text. Write it under
  the seat's name when the world's clock reaches that time, as your own act: not through the
  seat's catalog, and not against any limit on the seat. The same id twice is placed once. If the
  seat is paused or removed when it comes due, never write it. Write nothing placed or scheduled
  into a paused world, or one that has closed, and don't keep it for later.
- **Your study's own items.** `POST /worlds/{worldId}/scheduled` names items of the study's
  script by id, each with a time. Run those in this world then, under whichever of your accounts
  the study gives them. Refuse an id the study doesn't have.
- **Mark both in the record:** the event has `watched`, the id.
- **A reply's event has `inReplyTo`,** what it replies to, on every platform, door or no door.

## What a seat sees, and pseudonyms

A seat sees what a member would. That includes the usernames and profiles participants chose, so a
resident can reply to someone by name. Two things follow:

- **Wherever what a seat sees names a member, put their pseudonym beside the username.** The same
  pseudonym the record uses. A measure can then tie an author in a feed to an event in the record
  without the Long Commons keeping a table of usernames.
- **Consent has to say so.** If a study uses seats, participants are told that AI agents will read
  what they post and the username they chose.

A seat still never sees what a member couldn't: no email, no recruitment ID. See ADR 3.

## Two things a platform must never do

1. **Return anything about a person that a member of their world couldn't see, other than a
   pseudonym.** No email, no recruitment ID, no real name. Worlds, seats, and the record carry
   pseudonyms only. What a seat sees may also carry the username and profile a person chose.
2. **Move a clock that real people are on.**

## Running the tests

The suite is a function. You give it a way to make a fresh copy of your platform, and it runs every
test against it.

```ts
import { runContractSuite } from "@long-commons/contract-tests";

runContractSuite(() => myPlatformUnderTest());
```

`PlatformUnderTest` (`packages/contract-tests/src/harness.ts`) asks for:

- `fetch` and `baseUrl`: your platform as a function. A Hono app's `app.fetch` works.
- `grant`, `otherStudyGrant`, `studyVersion`, `arm`: a study to test with, and a grant for a
  different one.
- `now()`: your platform's present.
- `addParticipant`, `followJoinLink`, `participantActs`, `withdraw`: what only a platform can do.
  The contract has no call for putting a person in a world, so the tests ask you.
- `writeAction` and `feedAction`: one action of class `write` whose text includes "hello", and one
  of class `look` that shows what was recently written.
- `scheduled` (optional): when your cast acts in the test study, in hours after a world opens.

`packages/fake-platform` is a complete example: a forum in memory, in five short files.

The clock's tests are skipped when `about` says you have no clock.
