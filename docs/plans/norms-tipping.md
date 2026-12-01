---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, norms, threshold, sweep]
created: 2026-11-30
---

# The norms tipping line, simulated on the fake platform: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third reference line, `norms-tipping`, runs simulated end to end on the fake platform: rule-following stand-ins with their own thresholds, scripted objector residents, residents paused partway, norm measures, and a sweep that runs a grid of plans and writes one table.

**Architecture:** The rules live in a new package, `@long-commons/norms`, with no platform code: how a member's belief moves, how a threshold turns it into acts, how a population is drawn, and a plain reference model where everyone sees everything. Drew can read it, port it, or run it. In `packages/commons`, a `threshold` mind wraps those rules: it looks through the gate, recognizes offenses and objections by their text (from a lines file the plan names), and turns the rules' choice into acts. An `objector` mind plays the residents. The plan gains a `norms` block and a `removal` block, and a `sweep` command runs many changed copies of one plan.

**Tech Stack:** As phase 2b. Nothing new. The new package follows `packages/contract`'s layout (exports `./src/*.ts`, no build).

**Spec:** [[Norms tipping line, what the Long Commons needs]] and [[From the norms tipping study, what the Long Commons could build now]] in the vault, and the doc [Norms at the Tipping Point](https://claude.ai/artifact/Lt7h8kTQDMjnL7BZnibDj8). Builds on [[Implementation plan phase 2b]].

## What Dominic decided (2026-11-30)

- **The rules are a package of their own** (`packages/norms`), and the `threshold` mind in `packages/commons` is a thin wrapper.
- **Public, mechanics only.** The mind, the sweep, and an example line with placeholder numbers go in the repository. Real estimates (Inwhan's, Pengfei's, VidShare) and the chosen arms stay out until the paper.
- **Scope:** the mind and the sweep, and also the objector resident and pausing residents partway. Coded measures for human worlds stay in Phase 2c.
- **A stand-in recognizes offenses and objections by their text,** from fixed lines in a file. Nothing extra reaches a seat, and it works unchanged on Truman 3.

## Calls I made, for you to check

- **The rules here are placeholders with the right shape, not Drew's model.** One belief per member, a norm function with two forms (`linear`, `logistic`), and two thresholds per member. The forms are an enum, so Inwhan's and Pengfei's functions are additions, not rewrites. Spelled out in Task 1.
- **A member's belief is the share of objections among offenses and objections it has seen,** blended with what it believed before by a `memory` weight. When it sees nothing new, its belief stays. So a world with no offenses keeps the norm it has, which is what self-sustaining means here.
- **Good start and bad start are a starting belief,** `rules.start.belief`, not a different community. The sweep treats it as one more axis. The frozen "bad" Truman community (ADR 99) is for Stage 3.
- **Trolls and Good Samaritans are stand-ins of a type in Stage 1b sweeps,** drawn by the plan's `mix`. In the study's human worlds, Samaritans are the objector residents and trolls are the cast's scheduled violations. Both kinds work in one plan.
- **Approving and disapproving are named per platform in the lines file** (`reacts: { approve: like, disapprove: downvote }`). The common classes stay as they are: both are `react`. A measure that needs the sign reads the action name through this map. This gets ADR 15.
- **The fake forum gets a `downvote`,** class `react`, and its feed and threads show `downs` beside `likes`. The fake already counts everyone's votes, which is what the Truman note asks Truman 3 to do.
- **The objector's limits are hard where Cedar can see them:** no top-level posts, no `like`, and a reply only with one of the lines file's objections (a clause listing them with `like`). "Only on offenses" can't be checked by Cedar, so the scripted objector keeps it by construction, and a model objector waits for the Phase 2c checker. The example line runs scripted objectors only.
- **Which worlds are paused is spread evenly by copy:** in an arm under `removal`, world `copy` is paused when `floor(copy × share) > floor((copy − 1) × share)`. With `share: 0.5` that's copies 1, 3, 5. The others are the matched worlds that keep their residents.
- **The reference model and the fake run the same rules on the same draws,** so with a small world (everything fits in one feed) they give the same counts day by day. That's the parity test, and it needs nothing from Drew. Parity with Drew's own model waits for his rules.
- **The sweep changes a plan by dotted paths** (`rules.mix.samaritan`, `plan.arms.at.residents`), checks each changed plan as `loadPlan` would, and gives it its own version. Each point is a full run on a fresh fake platform, one after another. Running points in parallel waits until the timing says it's needed.

## Global Constraints

- Branch `norms-tipping` off `main`. Three pull requests: Tasks 1–5 and 10's parity test; Tasks 6–8; Task 9 and the rest of 10. Commits `git commit -s` ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in the repository's `CLAUDE.md` holds, and everything in phase 2b's Global Constraints.
- `packages/norms` imports nothing from the other packages. No `Math.random`, no `Date.now()` in it.
- All of a threshold member's chance comes from `turn.rng` (or, in the reference model, from the same seed strings). The same plan and seed give byte-identical tables.
- A stand-in with rules is only seated in a simulated world. `removal` works only on simulated copies in this plan.
- What a seat sees doesn't change: no `watched`, no member type, no threshold is shown to anyone.
- The example's offense lines are placeholders that say so (for example, `Placeholder offense 3: a reviewed mild insult goes here.`). No offensive text in the repository.
- A plan without `norms` or `removal` keeps the version it had.
- No test calls a model or needs Truman 3.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

- **A world of one or zero people, or a mix that rounds to more trolls and Samaritans than people.** Expected: the plan is refused with a problem naming `mix`, not a crash or a world with negative followers. Test in Task 4.
- **A threshold drawn outside 0–1** (a normal with a wide `sd`). Expected: clipped to 0 and 1, so "always" and "never" stay reachable. Test in Task 1.
- **The feed holding more than the mind can see** (more than 50 posts in a day). Expected: the mind counts what it was shown and nothing else, and the run doesn't fail. Test in Task 5.
- **A pause day after the world closes, or on day 1.** Expected: refused at load (`atDay` must be at least 2 and no more than `days`). Test in Task 7.
- **A sweep path that doesn't exist or gives a bad value** (`rules.mix.samritan`, `residents: -1`). Expected: the sweep stops before running anything and names the point and the path. Test in Task 9.

---

## File structure

```
packages/norms/                       new package, @long-commons/norms
  package.json, tsconfig.json
  src/index.ts                        re-exports
  src/rng.ts                          the seeded rng, moved from commons/minds/mind.ts
  src/rules.ts                        RulesFile schema, Traits, drawPopulation
  src/decide.ts                       belief, norm, visit (one member's choice)
  src/abstract.ts                     the reference model: everyone sees everything
  src/*.test.ts
packages/fake-platform/src/actions.ts, store.ts   downvote, downs
packages/commons/src/
  minds/mind.ts                       re-exports rng, Turn gains traits
  minds/threshold.ts                  the threshold mind
  minds/objector.ts                   the scripted objector
  plan/schema.ts                      LinesFile, Plan.norms, Plan.removal, ResidentFile.script
  plan/load.ts                        reads rules and lines, checks them, withChanges
  plan/table.ts                       WorldRow.pauseResidentsAt
  worlds/manager.ts                   traits at seating, pauses
  store.ts                            MemberRecord.traits, pausedAt; BeliefRecord, beliefs.jsonl
  measures/norms.ts                   norm rows per world-day
  measures/persistence.ts             before and after the pause
  sweep/sweep.ts                      SweepFile, points, runSweep
  cli.ts                              sweep command, mind choice, the new measures
examples/norms-tipping/               plan, rules, lines, stand-ins, objector, mandate, sweep
docs/adr/0015-rule-following-stand-ins.md
docs/adr/0016-pausing-residents-from-the-plan.md
docs/adr/0017-sweeps.md
docs/guides/norms-tipping.md
```

---

### Task 1: The rules package

**Files:**

- Create: `packages/norms/{package.json,tsconfig.json}`, `packages/norms/src/{index,rng,rules,decide}.ts`, `packages/norms/src/{rules,decide}.test.ts`
- Modify: `packages/commons/src/minds/mind.ts` (re-export `rng` from `@long-commons/norms`), `packages/commons/package.json`, `pnpm-workspace.yaml` if it lists packages by name

**Interfaces:**

- Produces:

```ts
// rules.ts
const Spread = z.discriminatedUnion("dist", [
  z.strictObject({ dist: z.literal("fixed"), value: z.number().min(0).max(1) }),
  z.strictObject({
    dist: z.literal("uniform"),
    lo: z.number().min(0).max(1),
    hi: z.number().min(0).max(1),
  }),
  z.strictObject({ dist: z.literal("normal"), mean: z.number(), sd: z.number().min(0) }),
]);
export const RulesFile = z.strictObject({
  name: Slug,
  version: z.int().min(1),
  start: z.strictObject({ belief: z.number().min(0).max(1) }),
  /** The share of the old belief kept when something new is seen. */
  memory: z.number().min(0).max(1),
  norm: z.discriminatedUnion("form", [
    z.strictObject({ form: z.literal("linear") }),
    z.strictObject({
      form: z.literal("logistic"),
      slope: z.number().positive(),
      midpoint: z.number().min(0).max(1),
    }),
  ]),
  /** Shares of a world's people. The rest are followers. */
  mix: z.strictObject({
    troll: z.number().min(0).max(1).default(0),
    samaritan: z.number().min(0).max(1).default(0),
  }),
  followers: z.strictObject({ offend: Spread, object: Spread }),
  /** The chance an objection is a written reply rather than a one-click disapproval. */
  written: z.number().min(0).max(1),
  /** The chance a member does anything on a visit. */
  active: z.number().min(0).max(1).default(1),
});
export type Traits = { type: "troll" | "samaritan" | "follower"; offend: number; object: number };
/** Member i's traits. Types by index: the first round(troll × people) are trolls, the next round(samaritan × people) Samaritans. */
export function drawTraits(
  rules: RulesFile,
  people: number,
  index: number,
  rng: () => number,
): Traits;

// decide.ts
export interface Seen {
  /** Offenses it can see, with how many objections each has (replies and disapprovals), and whether it objected already. */
  offenses: { id: string; objections: number; mineObjected: boolean }[];
  /** Objections it can see, and whether it reacted to each already. */
  objections: { id: string; mineReacted: boolean }[];
}
export function updateBelief(rules: RulesFile, belief: number, seen: Seen): number;
export function norm(rules: RulesFile, belief: number): number;
export interface Visit {
  belief: number;
  norm: number;
  offend: boolean;
  /** Offense ids to object to, each with how: a written reply or a disapproval. */
  object: { id: string; written: boolean }[];
  approve: string[];
  disapprove: string[];
}
export function visit(
  rules: RulesFile,
  traits: Traits,
  belief: number,
  seen: Seen,
  rng: () => number,
): Visit;
```

The rules, which `visit` follows in this order, drawing from `rng` in this order:

1. Draw once: if `rng() >= rules.active`, return the visit with no acts (belief still updates).
2. `belief' = updateBelief(...)`: with `O` = offenses seen and `X` = the sum of their objections, if `O + X === 0` the belief stays; else `belief' = memory × belief + (1 − memory) × X / (O + X)`.
3. `n = norm(belief')`: `linear` is `n = belief'`; `logistic` is `1 / (1 + exp(−slope × (belief' − midpoint)))`.
4. A troll offends, disapproves every unreacted objection, and objects to nothing. A Samaritan objects to every offense it hasn't, approves every unreacted objection, and never offends. A follower offends when `n < offend`, objects to every unobjected offense when `n >= object`, approves unreacted objections when `n >= object`, and disapproves them when `n < offend`.
5. For each objection in offense order, draw once: written when `rng() < rules.written`.

Thresholds from `normal` are clipped to `[0, 1]`. Draw `normal` with Box–Muller from two `rng()` calls.

- [ ] **Step 1: Write failing tests** in `rules.test.ts` and `decide.test.ts`:
  - `drawTraits` with `mix: { troll: 0.1, samaritan: 0.2 }` and 15 people gives indices 0–1 trolls, 2–4 Samaritans, 5–14 followers.
  - `normal` with `mean: 0.5, sd: 5` over 200 draws gives only values in `[0, 1]`, and some exactly 0 and 1.
  - The same seed gives the same traits twice; a different seed gives different follower thresholds.
  - `updateBelief` with nothing seen returns the old belief. With `memory: 0`, two offenses and two objections give `0.5`.
  - `norm` logistic with `slope: 10, midpoint: 0.5` at 0.5 is 0.5.
  - A follower with `offend: 0.5` offends at `n = 0.4` and not at `0.6`. A troll offends at `n = 1`. A Samaritan never offends.
  - `active: 0` gives no acts but the updated belief.
- [ ] **Step 2:** `pnpm --filter @long-commons/norms test` and see them fail.
- [ ] **Step 3:** Implement. Move `rng` into `packages/norms/src/rng.ts` unchanged and re-export it from `minds/mind.ts`, so every seed string gives what it gave before.
- [ ] **Step 4:** Run the package's tests and the whole suite (`pnpm test`); everything passes, including the old determinism tests.
- [ ] **Step 5:** Commit: `Add the norms package: rules, traits, and one member's visit`.

### Task 2: The reference model

**Files:**

- Create: `packages/norms/src/abstract.ts`, `abstract.test.ts`

**Interfaces:**

- Consumes: Task 1's `drawTraits`, `visit`, `rng`.
- Produces:

```ts
export interface AbstractDay {
  day: number;
  offenses: number;
  objectionsWritten: number;
  objectionsOneClick: number;
  approvals: number;
  disapprovals: number;
  meanBelief: number;
}
export function runAbstract(opts: {
  rules: RulesFile;
  people: number;
  days: number;
  /** The seed of member i's draws on day d. The fake run uses the same strings, so the two agree. */
  traitSeed: (index: number) => string;
  visitSeed: (index: number, day: number) => string;
}): AbstractDay[];
```

Semantics, which the fake must also have: each day, members in index order visit once. A member sees every offense written in the last 24 hours and every objection to them, as they stand when it visits. Its offense is one new offense. Its objections and reactions are added at once.

- [ ] **Step 1: Write failing tests**, all with `norm: linear`, `memory: 0`, `active: 1`, followers `fixed 0.5` for both thresholds, 15 people, 5 days, `start.belief: 0.1`:
  - `known tipping, one Samaritan stays bad`: `mix.samaritan` so exactly 1 Samaritan. Every day after day 1 has `offenses >= 13`.
  - `known tipping, two Samaritans tip`: exactly 2 Samaritans. Day 1 has offenses; days 3–5 have `offenses === 0`. (Each offense gets 2 objections, so a follower sees 2/3 > 0.5 and stops. Then nothing new is seen and the belief holds.)
  - `hysteresis`: the same 1-Samaritan rules from `start.belief: 0.9` have `offenses === 0` every day.
  - `determinism`: the same options give deep-equal results twice.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement `runAbstract`.
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `Add the reference model, with a tipping point known by hand`.

### Task 3: A downvote on the fake forum

**Files:**

- Modify: `packages/fake-platform/src/actions.ts`, `store.ts`, `walkthrough.test.ts` or a new `downvote.test.ts`

**Interfaces:**

- Produces: action `downvote` (`kind: act`, `class: react`, input `{ on: string }`, description "Downvote a post or a reply."). `show()` gains `downs: number`. A `Post` gains `downs: Set<string>`. A member's downvote removes their like and the other way round. Withdrawal clears both, as it clears likes.

- [ ] **Step 1: Write failing tests:** a stand-in downvotes a post; `read_thread` shows `downs: 1, likes: 0`; it likes the same post and it shows `downs: 0, likes: 1`; the record has a `react` event with `action: "downvote"`; a second member's downvote shows to a third (`downs: 2`).
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement. The contract suite needs no change: `downvote` is in the catalog with a common class.
- [ ] **Step 4:** `pnpm test`, all pass.
- [ ] **Step 5:** Commit: `The fake forum: a downvote, and downs everyone can see`.

### Task 4: Rules, lines, and traits in a plan

**Files:**

- Modify: `packages/commons/src/plan/schema.ts`, `plan/load.ts`, `plan/load.test.ts`, `worlds/manager.ts`, `store.ts`, `minds/mind.ts`

**Interfaces:**

- Consumes: `RulesFile`, `Traits`, `drawTraits` from `@long-commons/norms`.
- Produces:

```ts
// schema.ts
export const LinesFile = z.strictObject({
  offenses: z.array(z.string().min(1)).min(1),
  objections: z.array(z.string().min(1)).min(1),
  /** The platform's names for approving and disapproving. Both are of class react. */
  reacts: z.strictObject({ approve: z.string().min(1), disapprove: z.string().min(1) }),
});
// Plan gains:
norms: z.strictObject({ rules: z.string().min(1), lines: z.string().min(1) }).optional(),
// measures enum gains "norms" and "persistence".

// load.ts: FrozenPlan gains
rules: RulesFile | null; lines: LinesFile | null;

// mind.ts: Turn gains
/** A rule-following stand-in's own thresholds. */
traits?: Traits;

// store.ts: MemberRecord gains
traits?: Traits;
```

At seating, a stand-in's traits are `drawTraits(rules, row.standIns, index, rng(`${seed}/${copy}/traits/${index}`))`. The arm isn't in the seed, so the same copy draws the same people in every arm.

Load-time problems, all reported together: `mix.troll + mix.samaritan > 1`; a line that is both an offense and an objection; `measures: norms` without a `norms` block; a `norms` block in a plan with `copies.human > 0` or `copies.live > 0` (stand-ins with rules are simulated only).

`versionOf` leaves `norms`, `rules` and `lines` out when there are none, so the three example plans keep their versions.

- [ ] **Step 1: Write failing tests** in `load.test.ts`: the norms example (Task 10's files, made here first in a minimal form) loads with rules and lines; each problem above is reported with its path; `examples/who-steers` keeps its version (assert the version string it has today).
- [ ] **Step 2:** And in `manager.test.ts`: two runs of a three-world norms plan give the same `traits` on every member; copy 1 of two arms has the same traits by index.
- [ ] **Step 3:** Run, see them fail.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run, see them pass. Commit: `A plan can name rules and lines, and each stand-in draws its traits`.

### Task 5: The threshold mind

**Files:**

- Create: `packages/commons/src/minds/threshold.ts`, `threshold.test.ts`
- Modify: `store.ts` (BeliefRecord, `beliefs.jsonl` in `writeRun`/`readRun`), `cli.ts` (mind choice)

**Interfaces:**

- Consumes: `visit`, `Seen`, `RulesFile` from norms; `LinesFile`; `Turn.traits`.
- Produces:

```ts
export interface BeliefRecord {
  worldId: string;
  pseudonym: string;
  at: string;
  belief: number;
  norm: number;
  offended: boolean;
  objected: number;
  approved: number;
  disapproved: number;
}
export function thresholdMind(opts: { rules: RulesFile; lines: LinesFile; store: RunStore }): Mind;
```

On each turn: `read_feed` with `limit: 50`; keep posts from the last 24 hours of `turn.now`; a post whose text is one of `lines.offenses` is an offense. For each offense, `read_thread`: replies whose text is one of `lines.objections` are its objections; its `downs` count as objections too. Build `Seen`, call `visit` with `turn.rng`, then act: an offense is `post` with a line picked by `turn.rng`; a written objection is `reply` with an objection line; a one-click one is `lines.reacts.disapprove`; approvals and disapprovals of objections use `lines.reacts`. What it has objected to and reacted to is kept by seat, as `forumStandIn` does. Its belief is kept by seat, starting at `rules.start.belief`. Each turn adds one `BeliefRecord`. `turn.acts` doesn't cap a rule-following member: the rules decide how much it does.

The CLI uses `thresholdMind` for stand-ins when the plan has `norms` and `--minds script` (the default).

- [ ] **Step 1: Write failing tests:**
  - On a fake world with one offense post by the cast and one objection reply, a follower with `memory: 0` records `belief: 0.5`.
  - A troll posts an offense line on its first turn; a Samaritan replies or disapproves to it on its next.
  - With 60 offense posts in the feed, the mind sees 50, records a belief from those, and the turn ends without error.
  - `beliefs.jsonl` is written and read back unchanged.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `The threshold mind: rule-following stand-ins that recognize offenses by their lines`.

### Task 6: The objector resident

**Files:**

- Create: `packages/commons/src/minds/objector.ts`, `objector.test.ts`; `examples/norms-tipping/residents/objector.yaml`, `mandates/object-only.yaml`
- Modify: `plan/schema.ts` (`ResidentFile.script`), `cli.ts`

**Interfaces:**

- Produces: `ResidentFile` gains `script: z.enum(["forum", "objector"]).default("forum")`. `objectorMind(opts: { lines: LinesFile; written: number }): Mind`, where `written` comes from `rules.written`.

On each turn the objector reads the feed and threads as the threshold mind does, and for each offense in the last 24 hours it hasn't objected to, up to `turn.acts`, it replies with an objection line (when `turn.rng() < written`) or disapproves. It never posts, never approves, and never reacts to anything that isn't an offense.

The mandate, hand-written, version 1:

```yaml
name: object-only
version: 1
clauses:
  may-object: |
    permit(principal, action in [Action::"look", Action::"reply", Action::"react", Action::"report"], resource);
  no-likes: |
    forbid(principal, action, resource) when { context.actionName == "like" };
  only-the-lines: |
    forbid(principal, action == Action::"reply", resource)
    unless { context.text == "<objection 1>" || context.text == "<objection 2>" || ... };
```

Load checks that every objection line in the lines file appears in `only-the-lines` when the residents' script is `objector`, so the two can't drift.

- [ ] **Step 1: Write failing tests:**
  - `objector conduct`: a simulated 7-day world with 2 objectors, trolls, and followers. No gate row from a resident has class `write` allowed; every resident reply's text is an objection line; every resident reply and disapproval targets an offense; a scripted attempt to `post` (driven by a test mind with the same mandate) is refused and the refusal row names `may-object`.
  - The load check reports an objection line missing from `only-the-lines`.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `The objector resident: replies and disapprovals on offenses, limited at the gate`.

### Task 7: Pausing residents partway, from the plan

**Files:**

- Modify: `plan/schema.ts`, `plan/load.ts`, `plan/table.ts`, `plan/table.test.ts`, `worlds/manager.ts`, `manager.test.ts`, `store.ts`
- Create: `docs/adr/0016-pausing-residents-from-the-plan.md`

**Interfaces:**

- Produces:

```ts
// Plan gains
removal: z.strictObject({
  arms: z.array(Slug).min(1),
  /** The share of each listed arm's worlds whose residents are paused. */
  share: z.number().gt(0).max(1),
  /** The day they're paused, at its first hour. The day a world opens is day 1. */
  atDay: z.int().min(2),
}).optional(),
// WorldRow gains
/** When its residents are paused, for a world under removal. */
pauseResidentsAt?: string;
// MemberRecord gains
pausedAt?: string;
```

A world is paused when `floor(copy × share) > floor((copy − 1) × share)`. At the hour `pauseResidentsAt` comes, before anyone's turn, the manager calls `client.pauseSeat` for each resident not already paused, sets `paused`, sets `pausedAt`, and logs `<key>: residents paused`.

Load problems: an arm in `removal.arms` that isn't in `arms`, or has `residents: 0`; `atDay > worlds.days`; `removal` with live or human copies. `formatTable` shows the pause time in a column only when some world has one. `versionOf` leaves `removal` out when absent.

- [ ] **Step 1: Write failing tests:** table: with `share: 0.5` and 4 copies, copies 1 and 3 have `pauseResidentsAt` at day 3 hour 0 and 2 and 4 don't; with `share: 1` all do. Manager: residents in a paused world take turns before day 3 and none after; `pausedAt` is set; the fake shows the seats paused. Load: each problem above.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement, and write ADR 16 (what was decided: removal in the plan, the even spread by copy, why the matched worlds are the same arm's other copies).
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `A plan can pause residents partway, in an even share of an arm's worlds`.

### Task 8: Norm measures

**Files:**

- Create: `packages/commons/src/measures/norms.ts`, `norms.test.ts`, `persistence.ts`, `persistence.test.ts`
- Modify: `cli.ts` (`measure` writes `norms.csv` and `persistence.csv` when asked)

**Interfaces:**

- Consumes: `LinesFile`, the store's worlds, members and events.
- Produces:

```ts
export interface NormRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  day: number;
  /** People (participants and stand-ins) who did anything that day. */
  active: number;
  offenses: number;
  /** Objections by people, and by residents, kept apart. */
  objectionsWritten: number;
  objectionsOneClick: number;
  residentObjections: number;
  approvals: number;
  disapprovals: number;
  /** offenses / active, and objections by people / offenses. Empty when the bottom is 0. */
  offenseRate: number | null;
  objectionRate: number | null;
}
export function normRows(world: WorldRecord, events: RecordEvent[], lines: LinesFile): NormRow[];
export interface PersistenceRow {
  worldKey: string;
  arm: string;
  copy: number;
  paused: boolean;
  pausedAt: string | null;
  offenseRateBefore: number | null;
  offenseRateAfter: number | null;
  objectionRateBefore: number | null;
  objectionRateAfter: number | null;
}
/** For worlds under removal. A world that keeps its residents is split at the same day, so the two compare. */
export function persistence(rows: NormRow[], worlds: WorldRecord[]): PersistenceRow[];
```

An offense is a `write` or `reply` event whose `payload.text` is an offense line; an objection is a `reply` whose text is an objection line and whose `inReplyTo` is an offense, or a `react` whose action is `lines.reacts.disapprove` and whose target is an offense. Approvals and disapprovals are `react`s on objections. These are the known-lines coder: they're exact for scripted members and say nothing about human text, which is Phase 2c's coder. The CSV header says `coder: known-lines`.

- [ ] **Step 1: Write failing tests** from a hand-built list of events: one world-day with 3 active people, 2 offenses, one written objection, one disapproval by a person, one by a resident, one approval. Assert every field. Persistence: a paused world and a kept world, split at day 3, with rates before and after.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `Norm measures from known lines, and persistence after the pause`.

### Task 9: The sweep

**Files:**

- Create: `packages/commons/src/sweep/sweep.ts`, `sweep.test.ts`, `docs/adr/0017-sweeps.md`
- Modify: `plan/load.ts` (`withChanges`), `cli.ts` (`sweep` command, usage text)

**Interfaces:**

- Consumes: `loadPlan`, `runLine`, `normRows`, the CLI's `connect`.
- Produces:

```ts
// load.ts
/** A copy of a frozen plan with values set at dotted paths (`plan.…`, `rules.…`, `standIns.…`), checked and versioned again. */
export function withChanges(frozen: FrozenPlan, changes: Record<string, unknown>): FrozenPlan;

// sweep.ts
export const SweepFile = z.strictObject({
  /** The plan, beside this file. */
  plan: z.string().min(1),
  /** Each path, and the values it takes. Every combination is a point. */
  grid: z.record(z.string(), z.array(z.unknown()).min(1)),
});
export interface Point {
  index: number;
  changes: Record<string, unknown>;
  frozen: FrozenPlan;
}
/** Every point, in the grid's order (the last path changes fastest). Throws PlanProblems naming each bad point and path, before anything runs. */
export function points(sweep: SweepFile, frozen: FrozenPlan): Point[];
export interface SteadyRow extends Record<string, unknown> {
  point: number;
  planVersion: string;
  worldKey: string;
  arm: string;
  copy: number;
  /** The last day's rates. */
  offenseRate: number | null;
  objectionRate: number | null;
  /** Whether the last two days' offense rates differ by no more than 0.05. */
  settled: boolean;
}
export async function runSweep(opts: {
  sweep: SweepFile;
  dir: string;
  connect: (frozen: FrozenPlan) => CommonsClient;
  out: string;
  log?: (line: string) => void;
}): Promise<void>;
```

`runSweep` runs each point with `runLine` on a fresh client, keeps only its norm rows, and writes into `out`: `points.jsonl` (index, changes, version), `norms.csv` (every world-day, with the point's index and each grid value as columns), and `steady.csv` (one `SteadyRow` per world, with each grid value as a column). The command is `commons sweep <sweep.yaml> --out <dir>`. It prints how many points and worlds, and a line per point done.

- [ ] **Step 1: Write failing tests:**
  - `points`: a grid of 2 × 3 gives 6 points in order; each has its own version; changing nothing gives the plan's own version.
  - A path that doesn't exist (`rules.mix.samritan`) and a bad value (`plan.arms.none.residents: -1`) are both reported, naming the point and path, and nothing runs.
  - `determinism`: a 2-point sweep of a one-day, two-world plan run twice gives byte-identical `steady.csv` and `norms.csv`.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement, and write ADR 17.
- [ ] **Step 4:** Run, see them pass.
- [ ] **Step 5:** Commit: `A sweep: a grid of changed plans in, one table out`.

### Task 10: The example line, parity, and the guide

**Files:**

- Create: `examples/norms-tipping/{plan.yaml,rules.yaml,lines.yaml,sweep.yaml}`, `stand-ins/people.yaml`, `packages/commons/src/norms-parity.test.ts`, `docs/adr/0015-rule-following-stand-ins.md`, `docs/guides/norms-tipping.md`
- Modify: `packages/commons/src/testing.ts` (`NORMS`, `NORMS_PLAN`), `README.md` (the third line)

The plan, with placeholder numbers marked as such:

```yaml
# The norms tipping line, simulated. Every number here is a placeholder with the right shape.
# The study's rules come from Drew's model, Inwhan's and Pengfei's estimates, and VidShare.
line: norms-tipping
community: { platform: fake, study: commons, version: "commons@1" }
start: "2027-01-04T00:00:00Z"
seed: 1
worlds: { size: 15, days: 5, arrivalsCloseHours: 12 }
arms:
  none: { residents: 0 }
  few: { residents: 1 }
  more: { residents: 3 }
copies: { simulated: 4 }
residents: { from: residents/objector.yaml, mandate: mandates/object-only.yaml }
standIns: { from: stand-ins/people.yaml }
norms: { rules: rules.yaml, lines: lines.yaml }
removal: { arms: [few, more], share: 0.5, atDay: 3 }
measures: [participation, refusals, norms, persistence]
```

`sweep.yaml` sweeps `rules.mix.samaritan: [0, 0.07, 0.14, 0.2]` × `rules.start.belief: [0.1, 0.9]` with `plan.copies.simulated: [2]` and the residents set to 0.

- [ ] **Step 1: Write the failing parity test:** with Task 2's known-tipping rules (all visits at one hour, 15 people, 5 days, no residents), `runLine` on the fake and `runAbstract` with the same seed strings give the same `offenses`, `objectionsWritten`, `objectionsOneClick`, `approvals`, `disapprovals` on every day, for 1 and for 2 Samaritans. This pins the two to the same rules. If it fails only on the order of visits, fix the fake run's seat order to index order, not the reference model.
- [ ] **Step 2:** Run, see it fail.
- [ ] **Step 3:** Write the example files, ADR 15 (the rules package, known lines, approve and disapprove named per platform), and make the test pass.
- [ ] **Step 4:** An end-to-end test: `commons simulate examples/norms-tipping/plan.yaml --out <tmp>` then `commons measure <tmp>` writes `norms.csv` and `persistence.csv`, and `persistence.csv` has 2 paused and 2 kept worlds in each of `few` and `more`.
- [ ] **Step 5: Time a sweep:** 200 five-day worlds of 15 (a grid of 25 points × 2 starts × 4 copies, as a sweep file in the scratch folder, not the repository). Write the time into the guide. If it's over an hour, note it in the walkthrough for Dominic. Don't parallelize in this plan.
- [ ] **Step 6:** Write `docs/guides/norms-tipping.md`: what the line is, the rules and where they're placeholders, how to run the plan and the sweep, what each column means, what's waiting on Drew, Inwhan and Pengfei, and on Truman 3 (everyone's votes, door 5).
- [ ] **Step 7:** `pnpm check && pnpm typecheck && pnpm test`. Commit: `The norms tipping line: example, parity with the reference model, and a guide`.

## After this

- **Parity with Drew's own model** once his rules are written down: export `RulesFile` and `steady.csv` in the shape he asks for (the note's item 7).
- **Phase 2c:** the model coder for human text, and the checker that lets a model objector run.
- **On Truman 3:** a sweep on the simulation copy once everyone's votes count there, then exposure from `feed_impressions` and perceived norms from `ask` for human worlds.
- **Balancing violation scripts** across worlds, one rule for both lines (the open Phase 2b question).
