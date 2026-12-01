# 18. Folding

## Context

The norms tipping study asks whether a downvote that hides an offense changes what people infer
(its RQ2). Truman 3 folds a comment whose score falls below a line the study sets (its ADR 119):
the comment shows without its words, and what's under it folds with it. Posts never fold. For
the norms line to ask RQ2, the fake forum, the members and the reference model have to fold the
same way.

## Decision

- **`foldBelow` is a value on the world,** set in an arm's `values`
  (`values: { foldBelow: "-1" }`). Values are what the contract already passes a platform's
  study for each world. Without it nothing folds. The fake refuses a world whose `foldBelow`
  isn't a number.
- **On the fake, a comment folds when its likes minus downs is below the line,** or when the
  comment it answers is folded. Folding is decided when someone looks, from the votes so far, so a
  comment can fold and come back. Posts never fold.
- **A seat sees a folded comment as `{ id, folded: true, at }`:** no words, no author, no
  replies. Reading its own thread shows nothing under it. This is the fake's guess at Truman's
  seat view. The contract doesn't change, since a look's result is the platform's own.
- **An offense can be a comment.** The rules' `asReply` is the chance an offense is a comment
  under the newest post in the member's feed. Being the newest, that post stays in the feed, so
  the comment stays in sight for its day however long the world runs. It's drawn last, so a rules
  file without it gives every draw it gave before, and `asReply: 0` leaves a plan's version as it
  was.
- **Members count only what isn't folded,** and never open a folded comment. A comment offense
  counts by its own time, under a post of any age. Members read every post's comments only when
  the rules have comment offenses. Otherwise they read only the threads of recent offense posts,
  as before.
- **The reference model folds by the same rule,** and the parity test covers folding.
- **The norm measures count folded comments:** `offensesFolded` and `objectionsFolded`, scored a
  day after each was written, from every member's last like or downvote.

## Consequences

- Trolls downvote objections, so objections can be buried. That's the other half of RQ2, and it
  comes from the same rule.
- Truman's session needs to read `foldBelow` from a world's values, as well as from a
  condition, and a seat needs a way to read a post's comments.
- Members who click "Show" (`opensFolded`) can come later.
