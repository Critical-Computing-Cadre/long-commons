---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, norms, folding]
created: 2026-11-30
---

# Folding in the norms tipping line: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A world can fold comments whose score falls below a line the study sets, as Truman 3 does (its ADR 119), and the norms line's members see only what isn't folded. Whether a downvote that hides an offense changes what people infer (the study's RQ2) becomes an axis a sweep can run.

**Architecture:** The fake forum folds a comment (a reply, never a post) whose likes minus downs is below `foldBelow`, a value on the world. A folded comment shows without its words, and its replies fold with it. Offenses can now be comments as well as posts, so folding can reach them. The rules decide when a member offends by a comment. The threshold and objector minds count only what isn't folded. The reference model folds by the same rule, so parity still holds. The norm measures count how many offenses and objections folded.

**Tech Stack:** As the norms tipping plan. Nothing new.

**Spec:** Truman 3's [[Shared reactions and folding design]] (what folding is), the doc [Norms at the Tipping Point](https://claude.ai/artifact/Lt7h8kTQDMjnL7BZnibDj8) (RQ2: hiding), and [[Norms tipping line, what the Long Commons needs]]. Builds on `docs/plans/norms-tipping.md`, merged as pull request 8.

## Calls I made, for you to check

- **Offenses can be comments.** Truman folds comments only, and every offense in the line is a post today, so folding would hide nothing. The rules gain `asReply`, the chance an offense is a comment on a recent post rather than a post of its own. It defaults to 0, so a rules file without it runs as before.
- **Trolls can bury objections.** An objection is a comment too. Trolls downvote objections, so an objection can fold. That's the other half of RQ2, and it falls out of the same rule with nothing extra.
- **`foldBelow` is a value on the world,** set in an arm's `values` (`values: { foldBelow: "-2" }`). Values are what the contract already gives a platform's study, per world. Truman sets folding per condition, so its session will be asked to read `foldBelow` from a world's values. Left out, nothing folds.
- **The fake's score is likes minus downs.** The fake has likes, not upvotes. Truman's score is ups minus downs.
- **A folded comment shows to a seat as `{ id, folded: true, at }`:** no words, no author, and no replies. Reading the folded comment's own thread shows its replies folded too. This is the fake's guess at what Truman's seat view will be. The contract doesn't change, since a look's result is the platform's own.
- **Members never open a folded comment.** Truman lets a person click "Show", and records the click. A rule-following member doesn't click. An `opensFolded` chance can come later if the study wants it.
- **Folding is decided when a member looks,** from the votes so far. A comment can fold and unfold as votes come and go, as on Truman.
- **What a member counts:** offenses it can see (posts, and comments that aren't folded, under posts in the last day), and for each, its downs plus its replies that are objections and aren't folded.
- **A comment offense goes under the newest post in the member's feed that isn't an offense,** picked after the rules have drawn. If there's none, it's a post.

## Global Constraints

- Branch `norms-folding` off `main`. One pull request. Commits `git commit -s` ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in `CLAUDE.md` and the norms tipping plan's Global Constraints holds.
- A folded comment's words, author and replies never reach a seat's look.
- A rules file without `asReply` and a world without `foldBelow` behave exactly as before. The parity test from pull request 8 passes unchanged.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

- **`foldBelow` that isn't a number** (`"low"`). Expected: the fake refuses to make the world, naming the value. `validate` doesn't know the platform's values, so it can't refuse it. Test in Task 2.
- **A post with no comments, or a feed with no posts that aren't offenses, when a member offends by a comment.** Expected: it posts instead. Test in Task 3.
- **A folded offense with unfolded objections under it.** Expected: they fold with it, and none is counted. Test in Tasks 2 and 3.
- **A comment that folds and then unfolds** as a like comes in. Expected: it's seen again and counted again. Test in Task 2.
- **Parity with folding on.** Expected: exact, as without it. Test in Task 5.

---

### Task 1: Comment offenses in the rules

**Files:** `packages/norms/src/rules.ts`, `decide.ts`, their tests.

- `RulesFile` gains `asReply: Share.default(0)`.
- `Visit` gains `offendAsReply: boolean`. `visit` draws it last, once, and only when it offends: `next() < rules.asReply`. The existing draws keep their order, so every existing seed gives what it gave.
- [ ] Tests: `asReply: 1` with an offending follower gives `offendAsReply: true`, and `asReply: 0` gives false. A follower that doesn't offend draws nothing more: with `asReply: 1`, the rng's next value after `visit` is the same as with `asReply: 0`.
- [ ] Run, fail, implement, pass. Commit: `Rules: an offense can be a comment`.

### Task 2: Folding on the fake forum

**Files:** `packages/fake-platform/src/store.ts`, a new `fold.test.ts`.

- A world's `foldBelow` is `input.values.foldBelow`, parsed as a number when the world is made. If it isn't a number, the world is refused (422, `invalid`, "foldBelow is a score, a number, and this is …").
- A reply (anything with `replyTo`) is folded when `foldBelow` is set and `likes − downs < foldBelow`, or when the reply it answers is folded. Posts never fold.
- `read_thread` shows a folded reply as `{ id, folded: true, at }`. `read_thread` on a folded reply itself gives `{ post: { id, folded: true, at }, replies: [] }`. Unfolded ones show as now, with `folded: false`.
- [ ] Tests: with `foldBelow: "-1"`, two downvotes fold a reply for everyone, including its author, and a reply under it folds with it. A like brings the first back above the line, and it shows again. A post with three downvotes doesn't fold. Without `foldBelow`, nothing folds. `foldBelow: "low"` is refused.
- [ ] Run, fail, implement, pass. Commit: `The fake forum folds comments below a score the world sets`.

### Task 3: Minds that see only what isn't folded

**Files:** `packages/commons/src/minds/threshold.ts`, `objector.ts`, their tests.

- `offensesInSight` reads the feed (`limit: 50`), keeps posts in the last day, and for each reads its thread. Offenses are the posts with an offense's words, and the thread's unfolded replies with an offense's words. For each offense it reads that offense's own thread, and counts its downs plus its unfolded replies with an objection's words. Folded things aren't seen. The function also returns the newest recent post that isn't an offense, as `under`.
- The threshold mind, when the rules say `offendAsReply`, replies with an offense line under `under`, and posts when there's none.
- The objector answers what's in sight, as before, so it never answers a folded offense.
- [ ] Tests (with the stub forum in `threshold.test.ts`, extended with folded replies):
  - A comment offense counts, with its objections.
  - A folded comment offense isn't counted, nor are the objections under it.
  - A folded objection under a visible offense isn't counted.
  - `offendAsReply` writes a reply under the newest non-offense post, and posts when the feed has only offenses.
  - The objector doesn't answer a folded offense.
- [ ] Run, fail, implement, pass. Commit: `Minds count only what isn't folded, and can offend by a comment`.

### Task 4: The reference model folds

**Files:** `packages/norms/src/abstract.ts`, `abstract.test.ts`.

- `runAbstract` takes `foldBelow?: number`. An offense records whether it's a comment, and counts its one-click objections (downs). An objection counts its approvals and disapprovals. A comment offense folds when `−downs < foldBelow`. An objection folds when `approvals − disapprovals < foldBelow`, or when its offense is folded. A member sees what isn't folded, counted as Task 3 does.
- `AbstractDay` gains `folded`, the number of comments (offenses and objections) folded at the end of the day.
- [ ] Tests:
  - With `asReply: 1`, three Samaritans who always downvote, and `foldBelow: -2`, every offense folds once the third Samaritan has downvoted it. The next day followers see nothing, so their beliefs stay where they were.
  - Without `foldBelow`, the same rules give the counts they give today.
- [ ] Run, fail, implement, pass. Commit: `The reference model folds by the same rule`.

### Task 5: Parity, measures, the example, and the docs

**Files:** `packages/commons/src/norms-parity.test.ts`, `measures/norms.ts` and its test, `examples/norms-tipping/{rules.yaml,sweep.yaml}`, `docs/adr/0018-folding.md`, `docs/guides/norms-tipping.md`.

- **Parity:** a third and fourth case with `asReply: 0.5` and `foldBelow: -1`, for 1 and for 2 Samaritans. The fake run sets `values: { foldBelow: "-1" }` on the arm. Exact, day by day, as before.
- **Measures:** `NormRow` gains `offensesFolded` and `objectionsFolded`: that day's comments of each kind whose likes minus downs, counted from the record within a day of being written, fell below the world's `foldBelow`. Both are 0 when the world has none. `normRows` reads `foldBelow` from `world.values`.
- **The example:** `rules.yaml` gets `asReply: 0.5`. `sweep.yaml` adds the axis `"plan.arms.none.values": [{}, { foldBelow: "-1" }]`.
- **Docs:** ADR 18 (folding: where it's set, the fake's score, what a seat sees, comment offenses). A "Folding" section in the guide, with the example sweep's result.
- [ ] Write the parity and measure tests, run them and watch them fail, implement, and run them to pass. Run the example and the sweep, and write what they show into the guide.
- [ ] `pnpm check && pnpm typecheck && pnpm test`. Commit: `Folding in the norms line: parity, measures, the example and the guide`.

## After this

- **A note for the Truman session:** read `foldBelow` from a world's values, as well as from a condition. Also, a seat needs a way to read a post's comments (its `read_post`), which it found missing.
- `opensFolded`, if the study wants members who click "Show".
