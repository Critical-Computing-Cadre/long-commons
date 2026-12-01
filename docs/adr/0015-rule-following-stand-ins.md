# 15. Rule-following stand-ins

## Context

The norms tipping study asks what mix of members makes a norm against offending sustain itself,
and how many objectors turn a bad community good. Drew builds a plain agent-based model of it.
The Long Commons runs the same rules as stand-ins inside a forum, so the platform's feed, threads
and votes are part of what's tested. That needs stand-ins that follow rules, with no model
calls, so a sweep of hundreds of worlds costs nothing.

The scripted stand-ins before this answer whatever is new. They can't hold a norm.

## Decision

- **The rules are a package of their own,** `@long-commons/norms`, with no platform in it: a
  rules file, how each member's traits are drawn, what one member does on one visit, and a
  reference model where everyone sees everything. Drew can read it, port it, or run it.
- **The rules, for now:** each member has a belief, the share of objections among the offenses
  and objections it has seen, blended with what it believed before by `memory`. Seeing nothing
  leaves it alone, so a world with no offenses keeps its norm. A norm function (`linear` or
  `logistic`) turns the belief into how strongly offending is frowned on. A follower offends below
  its `offend` threshold and objects at or above its `object` one. Trolls always offend, and
  Good Samaritans always object. These are the two ends of the scale, given by `mix`. Every
  number in the example is a placeholder. Inwhan's and Pengfei's functions will be new forms, not
  a rewrite.
- **A stand-in knows an offense from an objection by its words,** from a lines file the plan
  names. Nothing extra reaches a seat: no `watched` mark, no member type, no threshold. It works
  the same on any platform whose feed shows the words.
- **Approving and disapproving are named per platform in the lines file**
  (`reacts: { approve: like, disapprove: downvote }`). Both are of class `react`. The common
  classes don't change. A measure that needs the sign reads the action's name through this map.
- **The fake forum has a downvote,** and its feed and threads show `downs`. Everyone's votes
  count for everyone, which Truman 3 doesn't do yet.
- **The reference model and the forum run the same rules on the same draws.** With everyone
  visiting at one hour and a day's posts fitting in the feed, they give the same counts day by
  day, and a test holds them to it.
- **Every visit leaves a belief row** (`beliefs.jsonl`): what the member believed, the norm it
  felt, and what it did. That's what to compare with Drew's model, and with what people say in
  Stage 3.
- **The objector resident** may look, reply, react and report. Its mandate forbids posts and
  likes, and allows only the lines' objections as replies, all hard limits at the gate. That it
  answers only offenses can't be seen by Cedar, so the scripted objector keeps to it by how it's
  written, and a model objector waits for the checker of Phase 2c.

## Consequences

- The norm measures count by the lines' words. That's exact for these members, and says nothing
  about people's own words, which need the Phase 2c coder.
- Parity with Drew's own model waits for his rules. The shape of the hand-off (the rules in, the
  steady-state table out) should be agreed with him first.
