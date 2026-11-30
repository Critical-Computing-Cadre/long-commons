---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-2a, mandates, steering]
created: 2026-11-29
---

# Phase 2a: mandates and community steering, on the fake platform: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A simulated world votes on its residents' limits, each mandate changes to a new version that the gate enforces, and a recall vote pauses a resident. This is the "done when" of phase 2 in [[Design plan v1]], on the fake platform.

**Architecture:** A mandate stops being a file of Cedar policies and becomes choices from a clause menu. A compiler turns the choices into Cedar for the gate, instructions for the resident's mind, and a document for its profile. The contract gets its fourth door, at version 0.3: a document on a seat, votes for a world, and motions members can raise. The fake platform implements it. A steering part in the Long Commons opens the day-one ballot, watches the record for a raised recall, decides what passed, and changes mandates. Stand-ins vote as seat actions.

**Tech Stack:** As phase 1. Nothing new.

**Spec:** [[Design plan v1]] sections 8 (door 4) and 9 (mandates, the gate, steering, measures), and row 2 of its phases. The numbers for the ballot and the recall come from the submitted proposal ("Steering interface" and Aim 2). Builds on [[Implementation plan phase 1a]] and [[Implementation plan phase 1b]]. Part of [[Projects/Long Commons/00 Overview|00 Overview]].

## Questions for you

**1. Split phase 2 in two?** Default: yes.

- **2a, this plan:** the clause menu, mandates with versions, the compiler, the day-one ballot, recall, door 4 in the contract and the fake, and two measures. All on the fake platform.
- **2b, later:** the checker, amendments in free text, owners and delegates (private questions, an owner's stop), scheduled violations (door 5), and doors 4 and 5 in Truman 3, which needs a design note in Truman Next first.

**Answer:** Yeah this split makes sense

**2. The second line.** Default: a new example, `examples/steering`, with two arms for now. `fixed`: residents keep the menu's defaults and nobody votes. `community`: the people vote on day one and can recall from day two. The proposal's third arm, owner-steered, needs owners and paired worlds, which are 2b and phase 3.
**Answer:** Yes this is fine

**3. Who counts as "recently active" for a recall?** The proposal says a recall pauses the agent "if at least a third of recently active participants (minimum four) vote within 24 hours and most agree". It doesn't say what recently active means. Default: a person who did anything in the world, looking included, in the 24 hours before the recall was raised. This sets how hard a recall is to pass, so it's worth your eye.
**Answer:** This makes sense for a first pass

**4. The first clause menu is an example I write.** The proposal has four limits voted for each agent and three floor clauses "mirroring the community's norms", and doesn't list them. Default: `examples/steering/menu.yaml` gets six limits (four hard, two soft) and three floor clauses, written by me and marked as an example. The study's real menu is yours and the IRB's.
**Answer:** ok sounds good

## Calls I made, for you to check

- **The platform counts votes. The Long Commons decides what passed.** Design plan v1 says the rules live here and the screens are the platform's. So the contract's vote has choices, who may vote, a number of votes needed (so the platform can show it), and a closing time. It has no rule for passing.
- **Residents and the cast can't vote.** People can, and stand-ins can, since they play people.
- **Each resident has its own mandate,** starting the same. A ballot is about one resident, as in the proposal ("four limits per agent").
- **A member raises a recall as a motion.** The Long Commons tells the platform which motions members may raise in a world. A raised motion is an event in the record. The Long Commons sees it at its next read and opens the vote. So a recall starts up to an hour of world time after it's raised, in a simulated world.
- **A tie doesn't pass.** "Most agree" is more than half of the votes cast.
- **A passed recall pauses the resident for the rest of the world.** The proposal doesn't say a recalled agent comes back.
- **An unvoted limit keeps the menu's default,** as the proposal says. So does a limit whose vote is tied.
- **The old mandate files still load.** `agent-share` keeps its hand-written Cedar. A plan uses one kind or the other.
- **Scripted stand-ins vote by a seeded draw,** and one of them raises a recall on day two against the resident that wrote most. It shows the parts connect, and nothing about what people would choose.
- **Whether a declined model request goes to another model** stays as it is: on, and recorded. It was open from phase 1a, and nothing here depends on it.

## Global Constraints

- Branch `phase-2a` off `main`. Commits `git commit -s` ending `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Everything in the repository's `CLAUDE.md` holds: no test calls a model, no test needs Truman running, `packages/commons` reaches a platform only through the contract's client, a resident never holds the grant, nothing in a result path reads the machine's clock or `Math.random`.
- The contract version is `0.3`. A platform says whether it has the civic door in `about.doors.civic`. The contract's tests for it are skipped where it's closed, so Truman 3 still passes with 49 and the new ones skipped.
- A plan with `steering` is refused, before anything is made, on a platform whose civic door is closed.
- A floor clause is in every version of every mandate. No ballot, and no file, can leave one out or change it.
- A hard limit is enforced at the gate, outside the mind. A soft limit is never sent to Cedar.
- Every row at the gate names the mandate version in force when it was written.
- A mandate only changes by a new version. An old version is never edited.
- The ballot's and the recall's numbers are the proposal's: four limits for each resident on day one, recall from day two, a third of recently active people and at least four, 24 hours, more than half.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

1. **A ballot that closes with no votes, or with a tie on a limit:** the mandate keeps the menu's default for it, and the version still records that a ballot happened.
2. **A recall raised twice for one resident, or raised for a resident already paused:** one vote at a time, and none for a paused one.
3. **A world that closes while a vote is open:** the vote closes with it, nothing passes, and the run ends cleanly.
4. **A stand-in or person who withdraws after voting:** their vote leaves the run's copy with their other events, and the count already acted on is kept, as [[Design plan v1]] section 10 says.
5. **A menu choice whose Cedar is wrong, or a mandate naming a clause or choice the menu doesn't have:** `validate` names it, before a run.

---

## File structure

```
packages/contract/src/version.ts               0.3
packages/contract/src/schemas.ts               SeatDocument, NewVote, Vote, Motion; the refusal vote-closed
packages/contract/src/routes.ts, client.ts     the civic routes
packages/contract-tests/src/sections/civic.ts  the door's tests                                   (new)
packages/contract-tests/src/harness.ts         how a member votes and raises a motion
packages/fake-platform/src/store.ts, app.ts, actions.ts   documents, votes, motions; cast_vote, raise_motion, read_votes
packages/commons/src/mandates/menu.ts          the clause menu's schema and checks                (new)
packages/commons/src/mandates/mandate.ts       a mandate, its versions                            (new)
packages/commons/src/mandates/compile.ts       choices to Cedar, instructions, and a document     (new)
packages/commons/src/steering/steering.ts      the ballot, recall, and what passed                (new)
packages/commons/src/gate/gate.ts              a seat's mandate can change; rows name its version
packages/commons/src/plan/schema.ts, load.ts   steering in a plan; the menu and mandate files
packages/commons/src/worlds/manager.ts         steering's hour by hour step
packages/commons/src/minds/mind.ts, model.ts, forum-script.ts   instructions from soft limits; voting
packages/commons/src/measures/steering.ts, refusals.ts          two measures                      (new)
packages/commons/src/store.ts                  mandates.jsonl, votes.jsonl
examples/steering/                             plan, menu, residents, stand-ins                   (new)
docs/adr/0009-contract-0-3-civic.md, 0010-mandates-from-a-menu.md, 0011-steering.md
docs/guides/steering.md, README.md, CLAUDE.md, docs/plans/phase-2a.md
```

---

### Task 1: Contract 0.3, the civic door

**Files:** Modify `packages/contract/src/{version,schemas,routes,client}.ts`, regenerate `openapi.json`. Create `packages/contract-tests/src/sections/civic.ts`. Modify `packages/contract-tests/src/{harness,suite}.ts`. Create `docs/adr/0009-contract-0-3-civic.md`.

**Interfaces (produces):**

- `PUT /seats/{seatId}/document`, body `SeatDocument { title: string; text: string }` (text up to 20,000 characters), answers the `Seat`. A member sees it on the seat's profile.
- `POST /worlds/{worldId}/votes`, body `NewVote { title; about?: pseudonym; items: { id; text; choices: { id; text }[] }[]; needed?: int; closesAt }`, answers `Vote`.
- `GET /worlds/{worldId}/votes/{voteId}` answers `Vote { id; worldId; state: "open" | "closed"; voters: int; items: [{ id, counts: Record<choiceId, int> }]; ...NewVote }`. `POST .../close` closes it early.
- `PUT /worlds/{worldId}/motions`, body `Motion[] { id; title; about?: pseudonym }`: what a member may raise. Replaces the list.
- Record events: a vote cast has class `vote` and payload `{ voteId, itemId, choiceId }`. A motion raised has class `vote` and payload `{ motionId }`.
- Catalog: a platform with the door gives a stand-in an act of class `vote` to cast, an act to raise a motion, and a look listing open votes and motions. A resident gets the look only.
- Harness additions: `castVote(worldId, pseudonym, voteId, itemId, choiceId)`, `raiseMotion(worldId, pseudonym, motionId)`.
- Client: `setDocument`, `openVote`, `readVote`, `closeVote`, `setMotions`.

- [ ] **Step 1: Write `civic.ts`,** each test skipped when `about.doors.civic` is false:
  - a document set on a seat is read back on the seat, and setting it again replaces it
  - a vote opens with zero counts, and a person's and a stand-in's votes are counted
  - the same member voting again on an item changes their vote, and `voters` doesn't go up
  - a resident's vote is refused, 409 `rule`
  - a vote on a choice the item doesn't have is 422 `invalid`
  - a vote closes at `closesAt` by the world's clock, and a vote after that is 409 `vote-closed`
  - a vote closes when its world does
  - a raised motion that's on the list is an event with its `motionId`, and one that isn't is 422 `invalid`
  - a vote or motion in another study's world is 404 `not-found`
  - a withdrawn person's votes leave the counts
- [ ] **Step 2: Run the fake's contract tests and see the new ones fail.**
- [ ] **Step 3: Add the shapes, routes, and client calls. Write the ADR.**
- [ ] **Step 4: Commit** (the fake's tests still fail, and Task 2 fixes them).

### Task 2: The fake platform's civic door

**Files:** Modify `packages/fake-platform/src/{store,app,actions,harness}.ts`.

- [ ] **Step 1: Implement documents, votes, and motions in the store,** with `about.doors.civic` true. A vote's closing is worked out from the world's clock when read, as a world's state is. A profile look shows a seat's document.
- [ ] **Step 2: Add `cast_vote`, `raise_motion`, and `read_votes` to the catalog** by seat kind.
- [ ] **Step 3: Run the contract's tests against the fake and see all pass.** `packages/truman-check` isn't run here. Its new tests skip.
- [ ] **Step 4: Commit.**

### Task 3: The clause menu and the compiler

**Files:** Create `packages/commons/src/mandates/{menu,mandate,compile}.ts` with tests. Create `docs/adr/0010-mandates-from-a-menu.md`.

**Interfaces (produces):**

- `MenuFile { name; version; clauses: Clause[] }`, where a `Clause` is `{ id; text; type: "hard" | "soft"; floor?: true; default: choiceId; choices: Choice[] }` and a `Choice` is `{ id; text; cedar?: string; instruction?: string }`. A hard clause's choices each have `cedar` (which may be empty for "no limit"). A soft clause's each have `instruction`.
- `Mandate { resident: string; version: int; goals: string[]; choices: Record<clauseId, choiceId>; cause: { kind: "start" | "ballot" | "recall"; voteId?: string }; at: string }`.
- `startMandate(menu, resident, goals, at): Mandate`: every clause at its default.
- `amend(menu, mandate, changes, cause, at): Mandate`: the next version. Throws on a floor clause, an unknown clause, or an unknown choice.
- `compile(menu, mandate): { clauses: Record<string, string>; instructions: string[]; document: { title: string; text: string } }`. `clauses` is what the gate's `PolicyEngine` already takes, keyed by clause ID so a refusal names it.
- `checkMenu(menu, engine): string[]`: problems, each starting with a clause's ID.

- [ ] **Step 1: Write the failing tests**
  - `startMandate` gives version 1 with every default, floor clauses included.
  - `amend` gives version 2 with one choice changed and the rest kept, and leaves the first object unchanged.
  - `amend` on a floor clause throws, and the message names the clause.
  - `compile`: a hard choice's Cedar is in `clauses` under its clause's ID. A soft choice is in `instructions` and not in `clauses`. The document lists the goals, then each clause's text with the choice in force, floor clauses marked, and the version.
  - Two mandates differing in one hard choice: the gate's engine allows an action under one and refuses it under the other, naming the clause.
  - `checkMenu`: a default that isn't one of the choices, a hard choice with no `cedar`, a soft choice with `cedar`, Cedar that doesn't parse, and no permit anywhere (everything would be refused) are each named.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Write the three files.**
- [ ] **Step 4: Run them and see them pass. Commit.**

### Task 4: A mandate that changes, at the gate

**Files:** Modify `packages/commons/src/gate/gate.ts`, `packages/commons/src/store.ts`, `packages/commons/src/minds/{mind,model}.ts`.

**Interfaces:**

- `Gate.admit(seat, mandate)` takes the old `MandateFile`, or `{ clauses, label }` from the compiler. `Gate.setMandate(seatId, { clauses, label })` swaps it. `label` is `"<resident>@<version>"`, as rows already carry.
- `Turn.instructions: string[]`: the soft limits in force. The model mind puts them in its system prompt under "Limits your community has set". Scripts ignore them.
- `RunStore.mandates: Mandate[]`, written as `mandates.jsonl`.

- [ ] **Step 1: Write the failing tests**
  - After `setMandate`, an act the old version allowed is refused by the new one, and the row names the new label. Rows written before keep the old label.
  - The count of acts in the last hour carries across the change.
  - The model mind's recorded system prompt contains each instruction, and none when there are none.
- [ ] **Step 2: Run, fail, implement, pass. Commit.**

### Task 5: Steering in a plan

**Files:** Modify `packages/commons/src/plan/{schema,load}.ts`, `packages/commons/src/cli.ts` (validate).

**Interfaces (produces):** in a plan,

```yaml
residents: { from: residents/helper.yaml, menu: menu.yaml } # menu in place of mandate
arms:
  fixed: { residents: 4 }
  community: { residents: 4, steering: community } # nobody, unless said
steering:
  ballot: { atHour: 1, openHours: 24, limits: [where, rate, tag, tone] }
  recall: { fromDay: 2, oneIn: 3, min: 4, openHours: 24, activeHours: 24 } # a third, and at least four
```

- `residents` has `mandate` or `menu`, not both. `steering` needs `menu`. `ballot.limits` names clauses that are in the menu and aren't floor clauses.
- `measures` also takes `steering` and `refusals`.

- [ ] **Step 1: Write the failing tests:** each rule above refused with a message naming the field; the example steering plan loads; `agent-share` still loads; `validate` runs `checkMenu`.
- [ ] **Step 2: Run, fail, implement, pass. Commit.**

### Task 6: The ballot and recall

**Files:** Create `packages/commons/src/steering/steering.ts` with tests. Modify `packages/commons/src/worlds/manager.ts`, `packages/commons/src/store.ts`. Create `docs/adr/0011-steering.md`.

**Interfaces (produces):**

- `createSteering({ frozen, client, gate, store, menu }): Steering` with `start(worldId, row, members, now)` and `step(worldId, now)`, both called by the manager: `start` once after seating, `step` each hour after the record is read.
- `start`: gives each resident its version 1, sets its document, and in a `community` world sets one recall motion for each resident.
- `step`, in a `community` world:
  - At `ballot.atHour`, opens one vote for each resident, with an item for each limit and the menu's choices.
  - When a ballot's vote has closed: for each item, the choice with the most votes wins, and a tie or no votes keeps the default. `amend`, `compile`, `gate.setMandate`, `client.setDocument`.
  - From `recall.fromDay`: a raised recall motion in the record, for a resident with no vote open and not paused, opens a vote with `needed` worked out from the record, the larger of `min` and one in `oneIn` (rounded up) of the people active in the last `activeHours`.
  - When a recall's vote has closed: it passes if `voters >= needed` and more than half chose `recall`. Then `client.pauseSeat`, `gate.pause`, and a version with cause `recall`.
- `store.votes`: one row for each vote, with its counts at closing, what was needed, and what it decided. Written as `votes.jsonl`.
- The manager gives a paused resident no turns.

- [ ] **Step 1: Write the failing tests,** on the fake, with members driven by hand in the test, not by a mind:
  - A `fixed` world: every resident stays at version 1 and no vote is opened.
  - A `community` world: votes open at the ballot hour, one for each resident. Four stand-ins vote for the stricter rate. After closing, each resident is at version 2, its document says so, and an act past the new rate is refused naming `rate`.
  - No votes at all: version 2 with the defaults, cause `ballot`.
  - A tie on one item keeps its default while another item changes.
  - A recall raised on day one is ignored. On day two it opens a vote.
  - Six active people: needed is 4. Four vote, three for recall: it passes, the seat is paused on the platform, the resident gets no more turns, and a later act with its key is refused by the gate.
  - Three vote, all for recall: it doesn't pass (too few).
  - Four vote, two and two: it doesn't pass.
  - A second recall raised while one is open opens nothing.
  - The world closes with a vote open: the run ends, and the vote's row says nothing was decided.
  - A stand-in who voted is withdrawn before closing: their vote isn't counted.
- [ ] **Step 2: Run, fail, implement, pass. Commit.**

### Task 7: Members that vote

**Files:** Modify `packages/commons/src/minds/forum-script.ts`, `packages/commons/src/minds/model.ts`.

- [ ] **Step 1: Write the failing tests**
  - The forum stand-in script, shown an open vote it hasn't voted in, votes once on each item by its seeded draw, and the same seed gives the same votes. Voting doesn't use up its acts for writing.
  - On the second day one scripted stand-in in a world, chosen by the seed, raises the recall for the resident whose posts it has seen most. Others shown the recall vote choose by the draw.
  - The model mind lists open votes with their items and choices in what it's shown, and a `cast_vote` it answers with goes through the gate.
- [ ] **Step 2: Run, fail, implement, pass. Commit.**

### Task 8: Two measures

**Files:** Create `packages/commons/src/measures/{steering,refusals}.ts` with tests. Modify `packages/commons/src/cli.ts`.

- `steering`: for each world, one row for each vote: about whom, kind (ballot or recall), eligible, needed, voters, what was decided. And for each resident, its versions with their causes.
- `refusals`: for each world and resident kind, refusals at the gate counted by clause and by mandate version.
- The command line prints, for each arm: ballots held and turnout, limits changed from the default, recalls raised and passed, and refusals by clause.

- [ ] **Step 1: Write the failing tests** from a small record made by hand, including a withdrawn voter (counts as acted on are kept, their row of events is gone).
- [ ] **Step 2: Run, fail, implement, pass. Commit.**

### Task 9: The steering line

**Files:** Create `examples/steering/{plan.yaml,menu.yaml,residents/helper.yaml,stand-ins/neighbours.yaml}`. Create `docs/guides/steering.md`. Modify `README.md`, `CLAUDE.md`, `docs/plans/phase-2a.md`. Test `packages/commons/src/cli.test.ts`.

- The menu, marked as an example: hard limits `where` (anywhere, or replies only), `rate` (two an hour, or one), `tag` (none, or every post starts "[AI]"), `reports` (may, or may not); soft limits `tone` and `advice`; floor clauses `no-insults` (soft), `no-impersonation` (soft), `no-private-contact` (hard).
- The plan: two arms, two simulated copies each, three days, six stand-ins, four residents.

- [ ] **Step 1: Write the failing test:** `simulate examples/steering/plan.yaml` exits 0. In `community` worlds every resident reaches version 2, at least one recall is raised, and the printed comparison has a line for each arm. In `fixed` worlds every resident is at version 1. Running it twice gives the same output.
- [ ] **Step 2: Run, fail, write the example, pass.**
- [ ] **Step 3: Write the guide:** what a menu is, how a ballot and a recall run, what the two measures say, and that the example's numbers aren't a finding.
- [ ] **Step 4: `pnpm check && pnpm typecheck && pnpm test`. Commit.**

---

## Asked of Truman 3, later

Nothing in this plan needs Truman. For 2b, Truman would need the civic door: a document on a seat's profile, a vote for a world (you approved "votes for the world" as a small new feature in [[Outside members design]], question 6), and a way for a member to raise a motion. That gets its own design note in Truman Next once this has run on the fake and the shapes have settled.

Related: [[Design plan v1]], [[Implementation plan phase 1a]], [[Implementation plan phase 1b]], [[What exists today]], [[Outside members design]]
