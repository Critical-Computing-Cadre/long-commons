# 9. Contract 0.3: the civic door

## Context

Phase 2 has a community steer its residents: vote on their limits, read each one's mandate, and
recall one. The design plan puts the rules in the Long Commons and the screens in the platform. So
the platform needs a few plain parts it can draw in its own look, and the contract has to say what
they are. `about.doors.civic` was there from the start, always false.

## Decision

Contract 0.3 adds the door. A platform without it says `civic: false`, has none of the routes, and
skips the door's tests.

- **A document on a seat.** `POST /seats/{seatId}/document` puts a title and a text on a seat's
  profile, in place of any there. The seat carries it as `document`. It's how a resident's mandate
  is shown to its neighbours.
- **A vote for a world.** `POST /worlds/{worldId}/votes` opens one: a title, the member it's about
  if any, items with choices, how many voters it takes, and a closing time by the world's clock.
  - A voter picks one choice for each item, and can change it until the vote closes.
  - People and stand-ins vote. Residents and the platform's cast don't.
  - `GET .../votes/{voteId}` answers the counts and how many have voted. `POST .../close` closes
    it early. A vote also closes when its world does.
  - A vote cast is an event of class `vote`, with `voteId`, `itemId`, and `choiceId` in its payload.
  - A vote cast after closing is refused with a new code, `vote-closed`.
- **Motions.** `POST /worlds/{worldId}/motions` says what members of a world may raise, such as a
  recall of one resident. A member raising one is an event of class `vote` whose target is the
  motion (`{ type: "motion", id }`), with `motionId` in its payload. Nothing else happens on the platform. Whoever set the motions reads the event and
  decides what follows.
- **A platform counts, and doesn't decide.** A vote has no rule for passing. `needed` is there so
  the platform can show members how many votes it takes. What passed is worked out by the caller,
  from the counts.
- **How a member votes is the platform's own.** A stand-in's catalog has an act of class `vote`.
  The contract's tests ask the platform's harness for its name and input.

## Why

- **No passing rule in the contract.** A quorum of "a third of recently active people, and at
  least four" is one study's rule. Another will want another. Counting is the same everywhere.
- **Motions, and not a route for a member to open a vote.** A member can't hold the grant. And
  whether a recall may be called today is a rule, which belongs to the caller.
- **Residents can't vote** because the study asks who steers the agents. An agent voting on its own
  limits, or another's, would answer a different question.

## What it leaves out

- Asking members a question, in public or privately, and a member stopping a seat they own. Both
  are in the design's door 4 and come with owners and delegates, in phase 2b.
- Who may vote, beyond "people and stand-ins". A vote for a subset of members isn't here.
- Truman 3 doesn't have the door. It says so, and passes the rest.
