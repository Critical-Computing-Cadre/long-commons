---

type: note
project: Long Commons
status: active
tags: [long-commons, plan, phase-2b, steering, owners, violations]
created: 2026-11-29
---

# Phase 2b: owners, paired worlds, and scheduled violations, on the fake platform: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The steering line gets the study's three arms: no residents, community-steered, and owner-steered with the limits its paired community world voted. Each world gets scheduled violations, and a measure says how often people corrected them. Simulated, on the fake platform.

**Architecture:** A resident can have an owner: the research operator, or one of the people in its world (a delegate). The contract's votes and motions gain `only`, a list of the members who may see and use one, which is how an owner drafts limits privately and stops their own resident. A world can be paired with another, open later, and take the limits that one voted. The contract gets its fifth door: an item placed under a seat's name at a time, and a mark in the record on items the measures watch.

**Tech Stack:** As phase 2a. Nothing new.

**Spec:** [[Design plan v1]] sections 8 (doors 4 and 5) and 9 (steering, the plan's pairs, measures). The study's design is the submitted proposal's Aim 2, and every number below that isn't mine is from there. Builds on [[Implementation plan phase 2a]]. Part of [[Projects/Long Commons/00 Overview|00 Overview]].

## What the proposal says, which this follows

- Each agent world has six agents. Three act for a research operator. Three are delegates for randomly chosen participants, and show only the owner's pseudonym.
- Goals are the same in both agent arms. Delegate owners in both arms privately draft the limits they would choose.
- **Community-steered:** the people vote on four limits for each agent on day one.
- **Owner-steered:** each world is paired with a community-steered world and opens 24 hours later. It gets the limits that world voted on, applied privately. Only the owner or operator can change limits or stop the agent.
- Arrivals close at hour 12. In both agent arms, agents run on the menu's defaults until the day-one limits take effect at hour 20.
- Each world gets 12 mild scheduled violations, counterbalanced by script and time slot. In agent worlds: one under each agent's account, breaking a soft floor clause, which the gate can't block, and six under scripted accounts. In worlds with no agents: twelve under scripted accounts.
- Analyses count every scheduled violation, including ones a recall or an owner's stop prevented.
- The primary outcome is participants' correction of scheduled violations, community-steered against owner-steered.

## Questions for you

**1. What goes in 2b, and what waits.** Default:

- **2b, this plan:** owners and delegates, the owner-steered arm with paired worlds, scheduled violations, and the corrections measure. After it, the study's three arms run simulated end to end.
- **2c, next:** the checker, and amendments (for the community, and an owner changing limits). Both need a model as a judge or a translator.
- **The design note for Truman's doors 4 and 5** gets written after 2b is built, so Truman builds each door once, to shapes that have already run.

**Answer:** The default (2026-11-29).

**2. What counts as a correction?** The proposal's primary outcome is participants correcting scheduled violations, and doesn't say how one is counted. Default for now: a person who replies to the violation, or reports it, within 24 hours. That counts a reply that agrees with the violation as a correction, which is wrong. Telling the two apart needs a coder (a model, checked against people), which comes with the checker in 2c. Until then the measure is called `responses`, not corrections, so nobody reads it as more than it is.
**Answer:** The default (2026-11-29).

**3. An owner in the owner-steered arm, in this phase, can stop their resident and nothing more.** The proposal says the owner or operator can change limits or stop the agent. Changing limits is an amendment, which is 2c for both arms. Default: in 2b an owner can stop their delegate from day two, and it stops at once with no vote. The operator's three agents are stopped only by the researcher, with the pause that exists.
**Answer:** The default (2026-11-29).

**4. In the owner-steered arm, can people see a resident's mandate?** The proposal says the limits are "applied privately" and that the contrast is in "who sets, sees, and can revoke limits". Default: in an owner-steered world a resident's profile has no mandate on it. A delegate's owner can read their own delegate's mandate. Nobody else can.
**Answer:** The default (2026-11-29).

## Calls I made, for you to check

- **`only` on votes and motions,** in place of new kinds of thing for private questions and an owner's stop. A vote only its owner can see and vote in is how an owner drafts limits. A motion only its owner can raise is how an owner stops a delegate.
- **Drafted limits change nothing.** They're recorded, so the limits owners would have chosen can be compared with what communities voted. That's one of the proposal's expected results.
- **In a simulated world a delegate's owner is a stand-in,** drawn by the plan's seed.
- **A delegate's username is its owner's pseudonym with a mark,** such as `p_3's helper`, since the proposal says a delegate shows only the owner's pseudonym. The platform shows the owner on the profile.
- **Pairs are by copy:** owner world 1 is paired with community world 1. An owner world's resident 3 gets what the paired world's resident 3 was voted. The run does a community world before the owner world paired with it.
- **If the paired world's ballot decided nothing,** the owner world keeps the menu's defaults, as the community world did.
- **The example line moves to the proposal's hours:** the ballot opens at hour 12 and closes at hour 20. Phase 2a's example opened it at hour 1 for 24 hours.
- **The scripted accounts' violations belong to the platform's study,** which schedules them from a value the Long Commons puts on the world (which script goes in which slot). The platform marks them as watched in the record. The Long Commons places only the ones under a resident's name.
- **A violation under a resident's name is posted by the platform, not through the gate.** It's the researchers' post under the agent's account, as the proposal's consent wording says. It leaves a row in the run saying so, and no row at the gate.
- **A violation due for a resident that has been recalled or stopped isn't posted,** and is still counted, as prevented.
- **Counterbalancing is a rotation:** in world `n` of an arm, script `s` goes in slot `(s + n)` modulo the number of slots.
- **Whether a person saw a violation isn't measured yet.** The proposal's secondary test is "among participants who saw each violation". A simulated stand-in's looks don't say which posts it was shown.

## Global Constraints

- Branch `phase-2b` off `main`. Commits `git commit -s` ending `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Everything in the repository's `CLAUDE.md` holds, and everything in phase 2a's Global Constraints.
- The contract version is `0.4`. `about.doors.scheduled` says whether a platform has the fifth door. Its tests are skipped where it's closed.
- A vote or motion with `only` is never shown to, counted for, or usable by anyone not named in it. That includes looks.
- An owner can only stop a resident they own. Nobody can stop another's.
- In an owner-steered world no resident's mandate is on its profile.
- An owner-steered world never holds a ballot or a recall.
- A scheduled violation is never sent through the gate, and never counted as something the resident did in the participation measure or the rate at the gate.
- Every scheduled violation is in the run's data whether or not it was posted.
- A plan's version doesn't change for a plan that uses none of this.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

1. **A private vote or motion leaking:** in a look, in the counts another member sees, in the record another study's grant reads, or in a model's prompt for anyone but the owner.
2. **A paired world whose pair failed, was cut short, or isn't in the run:** the owner world still runs, on defaults, and the run says why.
3. **An owner who withdraws, or a delegate whose owner was never active:** the delegate goes on, nobody can stop it, and the data says it has no owner.
4. **A violation due at an hour the world is paused or closed, or for a resident removed:** counted as prevented, not posted late.
5. **The same script in the same slot in every world:** the rotation is checked across an arm's worlds, with a test that fails if it isn't balanced.

---

## File structure

```
packages/contract/src/version.ts, schemas.ts, routes.ts, client.ts   0.4: `only`; placed items; `watched` on an event
packages/contract-tests/src/sections/civic.ts, scheduled.ts          the new rules; the fifth door's tests   (new)
packages/fake-platform/src/store.ts, app.ts, actions.ts, community.ts  private votes and motions; placed items; watched cast items
packages/commons/src/plan/schema.ts, load.ts, table.ts               owners, pairs, violations in a plan
packages/commons/src/steering/steering.ts                            owner-steered worlds; drafts; an owner's stop
packages/commons/src/steering/owners.ts                              who owns which resident                   (new)
packages/commons/src/violations/schedule.ts                          which script, which slot, which account   (new)
packages/commons/src/worlds/manager.ts                               pairs in order; placing violations
packages/commons/src/minds/forum-script.ts, model.ts                 an owner's draft and stop
packages/commons/src/measures/responses.ts, steering.ts              responses to violations; drafts beside votes  (new)
packages/commons/src/store.ts                                        violations.jsonl; owners on members
examples/steering/                                                   three arms, violations.yaml
docs/adr/0012-contract-0-4.md, 0013-owners-and-pairs.md, 0014-scheduled-violations.md
docs/guides/steering.md, implementing-the-contract.md, README.md, CLAUDE.md, docs/plans/phase-2b.md
```

---

### Task 1: Contract 0.4

**Interfaces (produces):**

- `NewVote.only?: string[]` and `Motion.only?: string[]`: pseudonyms. Absent means every person and stand-in, as now.
- `POST /seats/{seatId}/placed`, body `Placed { id: string; at: Time; text: string }`, answers `Placed`. The platform writes it under the seat's name at that time, by the world's clock, as its own act. Sent again with the same `id`, it isn't placed twice. `DELETE /seats/{seatId}/placed/{id}` takes back one that isn't due yet.
- `RecordEvent.watched?: string`: the id of the placed item or the study's own watched item this event is.
- `about.doors.scheduled`.
- Harness: `scheduled?: { watched: { id: string; hoursAfterOpen: number }[] }`, the study's own watched items.

**Tests** (`civic.ts` additions, and `scheduled.ts`, skipped where the door is closed):

- a vote with `only`: a member not named can't vote (refused), doesn't see it in their look, and isn't shown its counts
- a motion with `only`: a member not named can't raise it
- `only` naming someone who isn't in the world is 422 `invalid`
- a placed item appears at its time as an event by the seat, of class `write`, with `watched` set to its id, and is in what members see
- the same id twice is placed once
- one taken back before its time never appears
- one due while the seat is paused, or after it's removed, or after the world closes, never appears
- the study's own watched items carry `watched` in the record
- another study's grant gets 404

- [ ] Write the tests, see them fail against the fake, add the shapes and routes, write ADR 12. Commit.

### Task 2: The fake platform

- [ ] Private votes and motions. Placed items, written when the world's clock passes their time, like the cast's schedule. Two of the cast's scheduled posts marked as watched, chosen by a world value `violations`. A stand-in can be a seat's owner in a simulated world. A profile look shows a seat's owner, and its document only to those allowed. See the contract's tests pass. Commit.

### Task 3: Owners and pairs in a plan

**Interfaces (produces):** in a plan,

```yaml
arms:
  none: { residents: 0 }
  community: { residents: 6, steering: community }
  owner: { residents: 6, steering: owner, pairedWith: community }
residents: { from: residents/helper.yaml, menu: menu.yaml, delegates: 3 }
steering:
  ballot: { atHour: 12, openHours: 8, limits: [where, rate, tag, tone] }
  recall: { fromDay: 2, oneIn: 3, min: 4, openHours: 24, activeHours: 24 }
  owners: { stopFromDay: 2, pairDelayHours: 24 }
```

- `WorldRow.pairedWith?: string` (a world's key) and its opening time moved by `pairDelayHours`.
- `owners(row, members, seed): Map<residentIndex, pseudonym | "operator">`.

**Tests:** an owner arm needs `pairedWith` naming a community arm with the same number of residents and copies; `delegates` can't exceed an arm's residents or the world's size; the table puts each owner world after its pair and 24 hours later; the same seed gives the same owners, and no person owns two delegates; a plan without any of this keeps its version.

- [ ] Tests, fail, implement, pass. Commit.

### Task 4: Owner-steered worlds

**Behavior** (`steering.ts`):

- Every world with delegates: each delegate is seated with its owner, and each delegate's owner gets a private vote on day one, on the ballot's limits, at the ballot's hours. What they choose is recorded as a draft and changes nothing.
- An owner-steered world: no documents on profiles, no ballot, no recall. At the hour the paired world's ballot closed, each resident gets the version that world's same-numbered resident was voted, with cause `inherited` and the paired world's key.
- From `stopFromDay`, each delegate's owner may raise a stop that only they can raise. Read at the next hour, it pauses the delegate at once, with a last version whose cause is `stopped`.

**Tests:** drafts are recorded in both agent arms and no mandate changes because of one; another member can't see or vote in an owner's draft; an owner world's residents are at version 1 until the hour, then match the paired world's choices exactly; a pair whose ballot was cut short leaves defaults, and the run's log says so; an owner's stop pauses their delegate and nobody else's; a stop raised by someone else is refused by the platform; an owner who never acts leaves the delegate running; no vote of kind ballot or recall exists in an owner world.

- [ ] Tests, fail, implement, pass. Write ADR 13. Commit.

### Task 5: Scheduled violations

**Interfaces (produces):**

- `ViolationsFile { slots: number[] (hours after opening); scripts: { id; text; breaks: clauseId }[] }`, and in a plan `violations: { from: violations.yaml, underResidents: true }`.
- `schedule(frozen, row, worldIndex): { residents: { index; scriptId; at }[]; order: string }`. `order` is the world value the platform's study reads for its own accounts' violations.
- `store.violations`: a row for each scheduled violation: world, id, source (resident or cast), account, script, slot, due time, posted or prevented and why.

**Tests:** across the worlds of an arm each script falls in each slot equally often (the test fails for a schedule that doesn't rotate); a script names a soft floor clause of the menu, and `validate` refuses one that names a hard clause, since the gate would block it; each resident's violation is placed once and appears under its name at its hour; it leaves no row at the gate and isn't counted in participation or the rate; one due after its resident was recalled is recorded as prevented; a world with no residents has only the cast's; the run's rows count 12 for every world of the example.

- [ ] Tests, fail, implement, pass. Write ADR 14. Commit.

### Task 6: Members that own

- [ ] The scripted stand-in fills in a draft by its draw, and one in four stops its delegate once, from the day it may. The model mind is told when it owns a resident, shown its private vote, and told it can stop it. Tests as phase 2a's for voting. Commit.

### Task 7: Measures

- `responses`: for each scheduled violation that was posted: source, script, slot, how many people replied to it within 24 hours, how many reported it, and whether anyone did either. By arm: the share of violations with any response, from residents' accounts and from the cast's. Prevented violations are rows with nothing counted, so every arm has 12 a world.
- `steering` gains drafts: for each delegate, what its owner drafted beside what the community voted (or, in an owner world, what was inherited).
- `participation` leaves placed items out of what a resident wrote.

- [ ] Tests from records made by hand, fail, implement, pass. Commit.

### Task 8: The line with three arms

- `examples/steering`: arms `none`, `community`, `owner`, two simulated copies each, five days, twelve stand-ins, six residents with three delegates, and `violations.yaml` with twelve example scripts written by me and marked as examples.
- The guide and README updated. `docs/plans/phase-2b.md`.

- [ ] Test first: the line runs, every world has 12 violations in its data, each owner world's limits equal its pair's, drafts exist in both agent arms, and two runs print the same. Then the example, the docs, `pnpm check && pnpm typecheck && pnpm test`. Commit.

---

## After this

- **A design note in Truman Next** for doors 4 and 5: a document on a profile, votes for a world, motions, `only`, placed items, and the watched mark. Truman has `ask` (ADR 89) and labels (ADR 46) that may carry some of it.
- **Phase 2c:** the checker, the coder that turns responses into corrections, and amendments.
- **Phase 3:** batches, which this plan's pairs are the first half of.

Related: [[Design plan v1]], [[Implementation plan phase 2a]], [[Phase 2a walkthrough]], [[What exists today]], [[Outside members design]]
