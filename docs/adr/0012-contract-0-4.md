# 12. Contract 0.4: things for named members only, and the fifth door

## Context

The steering study has an arm where each agent's owner, not the community, holds its limits. An
owner drafts limits privately and can stop their own agent. And every world gets scheduled
violations, some under an agent's name, which the measures then follow. Contract 0.3 had votes
and motions for everyone, and no way to schedule anything.

## Decision

- **`only`.** A vote, a motion, and a document on a seat can each carry `only`: the pseudonyms of
  the members it's for. Nobody else is shown it, can vote in it, or can raise it. Naming someone
  who isn't a person in the world is refused. This is how an owner drafts limits (a vote only they
  see), stops their agent (a motion only they can raise), and reads their agent's mandate when the
  community can't.
- **The caller checks that `only` was kept.** The platform answers with the list it was given. A
  platform from before 0.4 would take the request, drop the list, and show a private thing to
  everyone, so the Long Commons stops a run when the list doesn't come back.
- **A stand-in can own a seat,** in a simulated world, where stand-ins are the people.
- **A reply says what it replies to,** in a new field on its event, `inReplyTo`. A measure of who
  answered a post can't be written without it.
- **The fifth door, `scheduled`.** A platform without it says so and skips its tests.
  - `POST /seats/{seatId}/placed` has the platform write something under a seat's name at a set
    time, as the study's own act. The same id sent twice is placed once. An item due while its
    seat is paused, or after it's removed, is never written. Nor is anything placed or scheduled
    written while its world is paused, or after it's closed.
  - `POST /worlds/{worldId}/scheduled` says which items of the study's own script run in this
    world, and when. The items belong to the study on the platform, with their words and the
    account that says them. The caller names them by id.
  - Either kind of item is marked in the record: its event has `watched`, the id it was given.

## Why

- **`only`, and not a new part for private questions and another for an owner's stop.** Three
  parts already exist, and a list of who each is for covers both needs with nothing new to draw.
- **A placed item isn't a seat's action.** It doesn't go through the catalog or count against a
  rate. It's the researchers' words under the agent's name, which a study has to be able to tell
  apart from what the agent did. `watched` is how.
- **The study's own items stay on the platform.** Their words are part of the community the
  researchers wrote there. The Long Commons only says which run where, so it can balance them
  across worlds.

## What it leaves out

- Taking a placed item back before its time. Pausing the seat does it.
- Asking a member an open question, with an answer in words. Votes with choices cover drafting.
- Truman 3 has neither `only` nor the fifth door.
