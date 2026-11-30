# 13. Owners, delegates, and worlds that take another world's limits

## Context

The steering study compares two ways an agent's limits can be held. In one the community votes
them. In the other each agent's owner holds them, and the community has no say and can't see them.
For the comparison to be about who holds the limits and not what the limits are, each
owner-steered world gets the limits a community-steered world voted. Phase 2a had only the first.

## Decision

- **A resident has an owner.** `residents.delegates` in a plan says how many of an arm's residents
  are delegates, each acting for one person of its world. The rest act for the research operator.
  - The people are drawn by the plan's seed. The arm isn't in the seed, so world 1 of one arm and
    world 1 of another draw the same people.
  - A delegate is called `<name>-for-<its owner's username>`, and the platform holds who owns it.
  - In a simulated world the owner is a stand-in.
- **A draft.** Wherever there are delegates, each one's owner gets a vote only they can see, on
  the ballot's limits, over the ballot's hours. What they choose is kept as a draft and changes
  nothing. It's there to compare what owners would choose with what communities vote.
- **An arm its owners steer** says `steering: owner` and `pairedWith`, naming a community-steered
  arm with the same number of residents.
  - Each of its worlds follows the world with the same number in the paired arm: it opens
    `pairDelayHours` later, and runs after it.
  - No ballot, and no recall.
  - At the hour the ballot closes, each resident takes what the paired world voted for the
    resident in the same place. The version's cause is `inherited`, with the paired world's key.
  - If the paired world voted nothing for it, it keeps the menu's defaults and the run says so.
  - Nobody reads a mandate on a profile there, except a delegate's owner, who reads their own
    delegate's.
  - From `stopFromDay`, a delegate's owner may stop it. Only they can raise the stop. It takes
    effect at the next hour, with no vote, and the last version's cause is `stopped`.
- **An operator's residents** are stopped only by the researcher, with the pause there already is.

## Why

- **Pairs by number, and residents by place.** A delegate's name differs between two worlds,
  because its owner does. Its place among the residents doesn't.
- **A stop with no vote.** It's the owner's agent. The proposal gives owners the stop outright.
- **Drafts in both agent arms,** as the proposal has it, so they can be set beside the community's
  votes in one arm and beside the inherited limits in the other.

## What it leaves out

- **An owner changing limits.** That's an amendment, which comes with the community's own
  amendments in the next phase. Until then an owner can stop and nothing more.
- **An owner who withdraws.** A simulated world has nobody who can. In a world with people, the
  delegate would go on with nobody able to stop it. This has to be settled before human worlds.
- **Batches.** A pair is two worlds. Six worlds opening together is phase 3.
- **Live worlds.** As with all steering so far.
