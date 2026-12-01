# 20. Amendments

## Context

After the first-day ballot, a community could only recall a resident, never change its limits
(ADR 11), and an owner could only stop their own delegate (ADR 13). The design says an amendment
is free text, turned into clauses by a model, checked by a researcher, then put to a vote.

## Decision

- **A proposal is a motion raised with words.** Where the community steers, each resident still
  running has an `amend-<resident>` motion from `steering.amendments.fromDay`. A member raises it
  with `text`. The contract doesn't change: a platform's own action input can carry `text`, and
  the record has it. The fake forum takes it.
- **A translator turns the words into choices on the menu.** It's shown the non-floor clauses, each
  with its choices and the one in force, and the proposal's words. It's shown no names. It answers
  with changes. A floor clause, an unknown clause or choice, or no change at all rejects the whole
  proposal, which is never half applied.
- **In a simulated world a valid translation is accepted without a person,** and recorded as
  `acceptedBy: "auto"`. In live and human worlds a person has to accept each one, which needs
  Phase 4's review queue, so a plan with amendments and live or human copies is refused.
- **The vote passes as a recall does:** one in `oneIn` of the people active in the last
  `activeHours` vote, at least `min`, and most say yes. One item, the change spelled out in the
  menu's own words, not the proposer's, so a withdrawal has nothing to reach on the platform. One
  amendment per resident is open at a time.
- **Amendments start after the ballot has decided.** A ballot, and an owner world's inherited
  limits, set every limit on their list, so an amendment passed before them would be undone.
  `validate` refuses an `amendments.fromDay`, or an `owners.stopFromDay` in a line with
  amendments, that starts before then. It also refuses one that starts after the world closes,
  or a `min` larger than a world's people.
- **If it passes, the mandate gets a new version,** `cause: { kind: "amendment" }`, enforced at the
  gate and shown on the profile as a ballot's is. An amendment whose vote closes while its
  resident's ballot is open waits for the ballot, and applies on top of what it chose.
- **An owner's amendment** is a private `owner-amend-<resident>` motion, which only the delegate's
  owner can raise, from `owners.stopFromDay`, where the line has amendments. It's translated and
  accepted the same way and applies at once, `cause: { kind: "owner" }`, with no vote. Nobody else
  sees it or the mandate, as ADR 13 has it.
- **Every proposal is recorded,** in `amendments.jsonl`, whatever came of it: not taken (no words, a
  resident already stopped, or one already open), rejected, voting, passed, or failed (voted down,
  too few voted, its resident stopped first, or the world closed first). A proposer who withdraws
  loses their words. The steering table counts proposals, votes and passes by arm.
- **`simulate` needs `--translator`** for a line with amendments: `script` (free, for the forum
  script's plain requests), or a model.

## Consequences

- Truman's civic door needs `raise_motion` to accept `text`.
- A person accepting translations comes with Phase 4.
