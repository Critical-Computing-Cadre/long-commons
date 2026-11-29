---

type: note
project: Long Commons
status: active
tags: [long-commons, plan, phase-1b, truman]
created: 2026-11-29
---

# Phase 1b, part 1: the Long Commons on Truman 3 in real time: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `agent-share` line runs on a local Truman 3 as short real-time worlds: the Long Commons makes the worlds, seats residents, gives them turns by the wall clock, reads the record, and prints the same measure.

**Architecture:** The contract moves to 0.2 to match what building Truman's doors taught. The contract's tests learn to skip a door a platform says is closed. The world manager gets a second way to run a world, by the real clock, beside the moved one. Truman 3 is reached only through the contract's client, as the fake is.

**Tech Stack:** As phase 1a. Nothing new.

**Spec:** [[Design plan v1]] (section 10, row 1b). Truman's side: [[Outside members design]] section 6, and ADR 110 and 111 in `~/Code/truman3/docs/adr/`. Builds on [[Implementation plan phase 1a]]. Part of [[Projects/Long Commons/00 Overview|00 Overview]].

## What changed since the design

Read from `~/Code/truman3` on 2026-11-29.

- **Truman 3's doors 1 to 3 are already built**, in that repository, by another session. Worlds and the grant are pull request 207 (`commons-worlds`, open). Seats and the record are on `commons-seats` (20 commits, with uncommitted work in progress, not pushed as a pull request yet). Neither is merged.
- So phase 1b in this repository is not "build the doors". It's what joins the two: the contract agrees with Truman, the tests run against Truman, and the manager can run a world that isn't simulated.
- **The clock (door 6) is not in this plan.** It's Truman work, the largest of the six doors, and has no design past one paragraph. It's part 2, and needs a design note in Truman Next first.
- ADR 111 lists six places Truman differs from the phase 0 shapes. Task 1 settles each.

This plan touches only `~/Code/long-commons`. It changes nothing in `~/Code/truman3`. Two things it needs from Truman are listed under "Asked of Truman 3".

## Global Constraints

- Branch `phase-1b` off `main`. Commits `git commit -s` ending `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Everything in the repository's `CLAUDE.md` holds: no test calls a model, `packages/commons` reaches a platform only through the contract's client, a resident never holds the grant.
- No test in this repository needs Truman 3 running. The check against Truman (Task 3) is skipped unless `TRUMAN_URL` is set.
- A real-time world never gets a stand-in. Stand-ins are for simulated worlds only.
- A real-time world's time is the platform's clock (`world.now`), never this machine's. The machine's clock is used only to wait.
- The contract version is `0.2`. The manager refuses a platform that says another.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

1. **Someone withdraws from a live world while it's running:** their events leave the run's copy of the record, and the measure doesn't count them. Task 2.
2. **The platform is unreachable for a minute in a live run:** the run waits and tries again, and doesn't stop a world that real people may be in. Task 4.
3. **The run is stopped (ctrl-c) while worlds are open:** it says which worlds are still open on the platform and writes what it has. It doesn't close them. Task 4.
4. **A platform with the clock door closed is asked for simulated worlds:** `simulate` refuses before making anything, and names `live`. Task 4.
5. **A resident's turn takes longer than the time between turns:** the next turn waits for it. Turns for one seat never overlap. Task 4.

---

## File structure

```
packages/contract/src/version.ts              0.2
packages/contract/src/schemas.ts              RecordEvent's wiped comment; nothing else
packages/contract-tests/src/harness.ts        what a platform may leave out
packages/contract-tests/src/suite.ts          sections run by the doors a platform has
packages/contract-tests/src/sections/*.ts     the changed rules
packages/fake-platform/src/store.ts           withdrawal deletes; stand-ins refused outside simulated worlds
packages/commons/src/store.ts                 forget(worldKey, pseudonym)
packages/commons/src/plan/schema.ts           copies.live, and a live block
packages/commons/src/worlds/live.ts           runLive                                    (new)
packages/commons/src/minds/plain-script.ts    a script that works from a catalog's classes (new)
packages/commons/src/cli.ts                   the live command
packages/truman-check/                        the contract's tests against a running Truman (new)
examples/agent-share/truman/                  the study Truman imports, and a live plan    (new)
docs/adr/0007-contract-0-2.md, 0008-real-time-worlds.md
docs/guides/running-on-truman.md
```

---

### Task 1: Contract 0.2

Settles ADR 111's six differences. Each is a rule in the contract's tests and in the fake.

| Difference                                | Contract 0.2 says                                                                                                                      | Who changes                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| A world or seat outside the grant's study | 404 `not-found`, the same whether or not it exists. `wrong-study` (403) stays for making a world from another study's version          | Truman (it answers 403). See question 1 |
| Stand-ins outside simulated worlds        | Refused, 422 `invalid`                                                                                                                 | The contract and the fake               |
| After a withdrawal                        | The person's earlier events are gone. One `member.withdrawn` event, class `withdraw`, stays. An old cursor still works. Your answer 13 | The contract and the fake               |
| The platform's scripted cast              | May be in the record, needn't be                                                                                                       | The contract's wording only             |
| `read_thread`                             | Never required. The tests use `feedAction`                                                                                             | Nothing                                 |
| `cursor` isn't `id`                       | Already so                                                                                                                             | Nothing                                 |

**Files:** `packages/contract/src/version.ts`, `packages/contract-tests/src/sections/seats.ts`, `record.ts`, `packages/fake-platform/src/store.ts`, `docs/adr/0007-contract-0-2.md`, `docs/guides/` (the platform guide).

**Interfaces:**

- Produces: `CONTRACT_VERSION = "0.2"`. `RecordEvent.wiped` now means only "removed since", never "withdrawn".

- [ ] **Step 1: Tests first, in `sections/seats.ts`.** New test `a stand-in is refused in a world that isn't simulated`: `makeSeat(w.id, {username: "someone", kind: "stand-in"})` on an `openNow()` world rejects with status 422, code `invalid`. Change the three tests that seat a stand-in in a real-time world (lines 64, 209, 217) to `kind: "resident"`.
- [ ] **Step 2: Test first, in `sections/record.ts`.** Replace `a withdrawal wipes their words and keeps the count` with `a withdrawal takes their events out and leaves one that says so`: after `p.withdraw`, `since()` has no event with that pseudonym except exactly one with `class: "withdraw"`, `action: "member.withdrawn"`, `actor: {pseudonym, kind: "participant"}`. Reading from the cursor taken before the withdrawal returns that event and no `write`. The seat's feed count is back to `feedBefore`.
- [ ] **Step 3: Run.** `pnpm test packages/fake-platform`. Expected: FAIL, the two new tests, against the fake.
- [ ] **Step 4: Change the fake** in `store.ts`: `makeSeat` refuses a stand-in unless `world.simulated`. `withdraw` removes the person's events and appends `member.withdrawn`. Bump the version.
- [ ] **Step 5: Run the whole suite.** Expected: PASS. The phase 0 walkthrough test seats stand-ins in simulated worlds, so it's unchanged.
- [ ] **Step 6: Write ADR 7** (the table above, with reasons) and update the platform guide's withdrawal and stand-in paragraphs. Regenerate `openapi.json`. Commit.

### Task 2: The run's copy forgets a withdrawn person

Design plan v1 section 8: when the record shows a withdrawal, the Long Commons wipes its copy.

**Files:** `packages/commons/src/store.ts`, `store.test.ts`.

**Interfaces:**

- Consumes: `RunStore.addEvents(worldKey, events, cursor)` from phase 1a.
- Produces: `addEvents` drops, from that world's kept events, every event whose `actor.pseudonym` matches a `withdraw` event in the page, and keeps the `withdraw` event. Gate rows and model calls are untouched (they're about seats, never people).

- [ ] **Step 1: Test** `a withdrawal in the record removes that person's earlier events from the copy`: add three events (two by `p1`, one by `p2`), then a page with `member.withdrawn` by `p1`. `store.events(key)` is `p2`'s event and the withdrawal. After `writeRun` and `readRun`, the same.
- [ ] **Step 2: Test** `participation doesn't count someone who withdrew`: the same store through `participation()` has no row counting `p1`.
- [ ] **Step 3: Run, see both fail. Implement. Run, see both pass. Commit.**

### Task 3: The contract's tests against a running Truman

The suite needs things only a platform can do: add a person, have them post, withdraw them. The fake does them in memory. For Truman they're done the way a person would, over HTTP, plus Truman's own withdraw command.

**Files:** `packages/contract-tests/src/harness.ts`, `suite.ts`, new `packages/truman-check/src/truman.ts`, `truman.test.ts`, `README.md`.

**Interfaces:**

- Produces: `runContractSuite(make)` reads `GET /about` once and runs `clockSection` only when `doors.clock` is true, `seatsSection` only when `seats`, `recordSection` only when `record`. A skipped section is reported as skipped with the door's name, not passed.
- Produces: `PlatformUnderTest.otherStudyGrant` stays required.
- `packages/truman-check` exports nothing. Its one test file calls `runContractSuite` with a `PlatformUnderTest` built from the environment: `TRUMAN_URL`, `TRUMAN_GRANT`, `TRUMAN_OTHER_GRANT`, `TRUMAN_STUDY_VERSION`, `TRUMAN_ARM`, `TRUMAN_DIR` (a checkout, for `pnpm study withdraw`). With `TRUMAN_URL` unset the file is one skipped test that says how to run it.

- [ ] **Step 1: Test in `packages/fake-platform`:** a fake built with `doors.clock: false` passes the suite, and the clock section's tests show as skipped. Run, see it fail (the clock tests run and fail). Implement the door check in `suite.ts`. Run, pass. Commit.
- [ ] **Step 2: Read Truman's side before writing the adapter.** `~/Code/truman3/apps/api/src/commons/testing.ts` (how its own tests add a person and have them post), `apps/api/src/participants/enter.ts` (what following a join link does), and `apps/api/src/commons/catalog.ts` (the request for `post` and `read_feed`). Write down, in the package's README, the exact requests used. If a step needs something only reachable inside Truman's process, stop and list it under "Asked of Truman 3" instead of working around it.
- [ ] **Step 3: Write `truman.ts`:** `followJoinLink` fetches the join URL with a new cookie jar and reads the pseudonym (the participant ID) from the session. `addParticipant(worldId)` makes a one-world join link and follows it. `participantActs` sends the catalog's request for that action with the person's cookie. `withdraw` runs `pnpm study withdraw` in `TRUMAN_DIR`. `writeAction` is `{name: "post", input: {text: "hello from the contract"}}` and `feedAction` is `{name: "read_feed", input: {}}`, corrected to what Step 2 found.
- [ ] **Step 4: Run it against a local Truman** on the `commons-seats` branch (`pnpm dev` there, a study imported and launched, two grants made). Expected: the clock section skipped, and a list of failures. Each failure is one of: a rule Task 1 changed that Truman hasn't followed yet, a real difference to add to ADR 7, or a mistake in the adapter. Fix adapter mistakes. Record the rest in `packages/truman-check/README.md` under "Where Truman 3 stands", with the date and the Truman commit. Don't change Truman.
- [ ] **Step 5: Commit.**

### Task 4: Real-time worlds

**Files:** `packages/commons/src/plan/schema.ts`, `plan/table.ts`, new `worlds/live.ts`, `live.test.ts`, new `minds/plain-script.ts`, `cli.ts`, `docs/adr/0008-real-time-worlds.md`.

**Interfaces:**

- Consumes: `createGate`, `Minds`, `RunStore`, `RunStopped`, `table()` from phase 1a.
- Produces, in `Plan`: `copies.live: z.int().min(0).default(0)`, and an optional block
  `live: { minutes: number > 0, arrivalsCloseMinutes: number >= 0, turnEveryMinutes: number > 0, leadSeconds: int >= 0 (default 30) }`, required when `copies.live > 0`.
- Produces: `table(plan)` rows gain `mode: "simulated" | "live"`, and live rows have keys like `few-l1`.
- Produces:

  ```ts
  runLive(opts: {
    plan: FrozenPlan; client: CommonsClient; store: RunStore; minds: Minds;
    wait: (ms: number, signal: AbortSignal) => Promise<void>;
    signal: AbortSignal; log: (line: string) => void;
  }): Promise<{ joinLink?: string; stillOpen: string[] }>
  ```
- Produces: `plainScript(seat)`: a `Mind` that works on any platform from the catalog alone. It takes the first `act` of class `write` whose input schema has exactly one required string property and writes one line to it, once a turn. If there's none, it only looks. For checking the wiring without a model.
- Produces: `pnpm commons live <plan> --out <dir> --platform-url <url> [--minds script|model]`.

How a live run goes:

1. Checks `about`: contract `0.2`, and doors worlds, seats, record. Not the clock.
2. Makes every live world with `simulated: false`, opening `leadSeconds` after the platform's `now`, all at the same time, with residents seated to the arm. No stand-ins.
3. Makes one join link over all of them with the plan's `fill`, and prints it. Anyone who follows it is a person in the study.
4. Until every world is closed: waits to the next minute a resident is due (`turnEveryMinutes`, each resident offset by its index so they don't all write at once), reads `world.now` from the platform, gives due residents their turns through the gate, then reads each world's record into the store.
5. A call the platform doesn't answer is tried again after 5, 15, then 60 seconds, then every 60. The run never stops a world for that.
6. On `signal` (ctrl-c): finishes the turn in hand, reads the record once more, writes the run, and returns `stillOpen`. It doesn't close worlds: the researcher does that, in Truman or with a second ctrl-c prompt left for later.

- [ ] **Step 1: Schema tests:** `copies.live: 1` with no `live` block is refused and names `live`. `table()` for `copies: {simulated: 1, live: 1}` and three arms has six rows, three of each mode.
- [ ] **Step 2: `runLive` tests against the fake,** built with an injected clock, and a `wait` that moves that clock instead of sleeping:
  - `a live line makes real-time worlds, seats only residents, and returns a join link`
  - `residents take turns by the platform's clock until the world closes` (a 30-minute world, turns every 5: each resident has 6 gate rows of kind act)
  - `a person who follows the link is in the record, and the measure counts them as a participant`
  - `a withdrawal during the run leaves the copy` (Review Focus 1)
  - `an unanswered call is tried again and the run goes on` (a fetch that fails twice) (2)
  - `stopping leaves the worlds open and says which` (3)
  - `a slow turn delays the next and never overlaps it` (5)
- [ ] **Step 3: Run, see them fail. Implement `live.ts` and `plain-script.ts`. Run, pass.**
- [ ] **Step 4: Command line tests:** `live` on a plan with no live copies says so and exits 1. `simulate` against a platform whose `about` has `clock: false` exits 1 before making a world, with a message that names `live` (4). `live` prints the join link to stdout and progress to stderr.
- [ ] **Step 5: Implement, run the whole suite, write ADR 8, commit.**

### Task 5: The line on Truman 3

**Files:** `examples/agent-share/truman/study/` (a Truman study folder), `examples/agent-share/truman/plan.yaml`, `docs/guides/running-on-truman.md`, `README.md`.

- [ ] **Step 1: The study.** Copy Truman's `studies/starters/forum` and change: `worlds: { made: on-request }`, three conditions `none`, `few`, `many`, `length.days: 1`, and a consent page that says AI agents are members, and read what you post and your username (ADR 3). Run `pnpm study validate` on it from a Truman checkout. Expected: valid.
- [ ] **Step 2: The plan.** `community: { platform: truman3, study: agent-share, version: "agent-share@1" }`, the same arms, `worlds.size: 3`, `copies: { simulated: 0, live: 1 }`, `live: { minutes: 20, arrivalsCloseMinutes: 10, turnEveryMinutes: 4 }`. `pnpm commons validate` passes.
- [ ] **Step 3: The guide,** as numbered steps: start Truman, import and launch the study, make a grant on its Commons page, `COMMONS_GRANT=... pnpm commons live ...`, open the join link in a browser and post, watch a resident answer, read the output.
- [ ] **Step 4: Do it,** with `--minds script` first. Expected: three 20-minute worlds, residents' posts visible in Truman's Monitor marked as outside accounts, a participation table with a `participant` line if anyone joined. Record what happened, and anything that didn't work, in the vault walkthrough. **Then stop.** A run with `--minds model` spends money and is the first time model text is shown on a Truman site: it waits for Dominic.
- [ ] **Step 5: Commit, push, open the pull request.**

---

## Asked of Truman 3

Not done by this plan. For whoever is working in that repository.

1. **404 for a world or seat outside the grant's study,** if question 1 is answered that way.
2. **Anything Task 3 Step 2 finds** that can't be done from outside.

## Not in this plan

- **The clock (door 6).** Part 2. First a design note in Truman Next: a simulation copy of the API, its own database, a clock the caller moves, stand-ins allowed there.
- Running `truman-check` in Truman's own CI. It can't until this repository, or at least the contract and its tests, is public or published.
- Starting a live run again after a crash. Seat keys aren't saved, so a crashed run's residents can't be picked up. Fine for 20-minute worlds. Has to be solved before a real study.
- Closing worlds from the command line.

## Calls I made, for you to check

1. **Phase 1b is split.** Part 1 is real-time worlds on Truman as it will be once its two pull requests merge. Part 2 is the clock.
2. **Short real-time worlds have residents, the scripted cast, and whoever follows the join link.** No stand-ins: Truman refuses them beside real people, and the contract now does too. So with nobody following the link, a real-time world is residents talking to the cast and each other.
3. **Minutes, not hours, for live worlds,** in their own block of the plan, so a 20-minute world is possible. Simulated worlds keep hours and days.
4. **The check against Truman lives in this repository** and drives a running Truman from outside. The other way, Truman importing the tests, needs them published.
5. **A live run that's stopped leaves its worlds open.** Closing a world real people are in should be a person's choice.
6. **A second script, `plainScript`,** because the phase 1a scripts know the fake forum's actions and Truman's are different.

## Questions for you

**1. 403 or 404 for a world outside the grant's study?** The contract (phase 0) answers 404 `not-found` whether or not it exists. Truman answers 403 `wrong-study` whether or not it exists. Both hide the same thing. One has to move.

- **(a) 404, and Truman changes.** A lab that mistypes an ID is told it wasn't found, which is true. `wrong-study` keeps one meaning: you asked for another study's version. **My pick.**
- **(b) 403, and the contract changes.** No change to Truman's open pull request. The contract's tests, the fake, and the guide change here.
  **Answer:** (a), keep 404 and Truman changes (2026-11-29).

**2. Is part 1 worth doing before the clock?** It gets the Long Commons talking to a real Truman, and finds contract problems cheaply. But the exit Design plan v1 cares about is full simulated worlds, and that needs the clock. The other order: design and build the clock in Truman first, then run on Truman once, simulated. My pick is part 1 first: the clock's design would be guessing less, and real-time worlds are needed anyway for the human copies.
**Answer:** Part 1 first (2026-11-29).

**3. Who merges Truman's doors, and when?** Task 3 Step 4 and Task 5 Step 4 can run against the `commons-seats` branch as it is, but a moving branch means the list of differences goes stale. I'd wait for PR 207 and the seats pull request to merge before those two steps, and do Tasks 1, 2, and 4 now, since they need nothing from Truman.
**Answer:** Don't wait on Truman unless something is needed from it to move forward (2026-11-29).

Related: [[Design plan v1]], [[Implementation plan phase 1a]], [[Phase 1a walkthrough]], [[Outside members design]], [[Outside members plan 2]]
