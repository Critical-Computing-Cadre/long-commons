# 11. Steering: a ballot on the first day, and recall

## Context

The second reference line asks who sets the residents' limits. In one arm nobody does. In another
the people of the world do: they vote on limits, and they can recall a resident. The contract's
civic door (ADR 9) gives a platform three plain parts: a document on a seat, a vote, and motions.
Everything that is a rule has to live somewhere.

## Decision

The rules live in the Long Commons (`packages/commons/src/steering/steering.ts`). A plan says them:

```yaml
arms:
  fixed: { residents: 4 }
  community: { residents: 4, steering: community }
steering:
  ballot: { atHour: 1, openHours: 24, limits: [where, rate, tag, tone] }
  recall: { fromDay: 2, oneIn: 3, min: 4, openHours: 24, activeHours: 24 }
```

- **In every world of a line with a menu,** each resident gets version 1 of its mandate when it's
  seated: in force at the gate, and on its profile.
- **The ballot.** At its hour, one vote opens for each resident, with an item for each limit the
  plan names. When it closes, each item goes to the choice with the most votes. No votes, or a
  tie for first, keeps the menu's default. The resident gets a new version either way, so the
  record shows a ballot was held.
- **Recall.** From its first day, members may raise a recall of any resident that hasn't been
  recalled. The platform only lets them from that day, because that's when the motions are set.
  - A raised recall is read from the record at the next hour, and a vote opens.
  - It takes at least one in `oneIn` of the recently active people, and never fewer than `min`.
    Someone is recently active if they did anything in the last `activeHours`: an event in the
    record, or for a stand-in a look at the gate.
  - It passes if enough voted and more than half of the votes say recall. A tie doesn't pass.
  - A recalled resident is paused on the platform and at the gate, gets no more turns, and gets a
    last version of its mandate that says why. It doesn't come back.
  - One recall at a time for a resident.
  - Only a member raising a motion opens one: an event of class `vote` whose target is the
    motion, on or after the first day recalls are allowed.
  - A resident recalled before its ballot gets no ballot. If its ballot was open when it was
    recalled, the ballot decides nothing, so the recall stays its last version.
- **A vote cut short by its world closing decides nothing.** People weren't given the time they
  were told they had.
- **`validate` refuses steering that can't happen:** a ballot that would close after the world
  does, a first recall day past the world's last, a minimum of voters above the world's size, and
  a limit named twice.
- **A plan from before steering keeps its version.** The default, nobody steering, is left out of
  what's hashed.
- **Every vote is a row in `votes.jsonl`:** its counts at closing, who was eligible, how many it
  took, and what it decided.
- **Residents and the platform's cast don't vote.** People do, and stand-ins, who play people.

The example's numbers are the ones in the Many Worlds proposal: four limits for each resident on
the first day, recall from the second, a third of recently active people and at least four, 24
hours, and most agreeing.

## Why

- **The platform counts and the Long Commons decides,** so a study can change what passing means
  without any platform changing.
- **A ballot with no votes still makes a version.** Otherwise "nobody voted" and "no ballot was
  held" would look the same in the data.
- **"Recently active" includes looking.** Someone who reads every day and never posts is part of
  the community a recall speaks for. Dominic agreed to this for a first pass (2026-11-29). It
  makes a recall harder to pass than counting only people who wrote.

## What it leaves out

- **Live worlds.** Steering counts a world's hours, which only the simulated manager does. `live`
  refuses a plan with a menu.
- **Owner steering, and paired worlds** that inherit the limits another world voted. Phase 2b and
  phase 3.
- **Amendments.** After the first-day ballot, limits don't change. Only recall is left.
- **A recall takes up to an hour of a world's time to open,** because raised motions are read once
  an hour.
- **Truman 3 doesn't have the civic door,** so this runs on the fake platform only.
