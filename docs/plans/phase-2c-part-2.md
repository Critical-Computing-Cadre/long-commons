---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-2c, amendments, content-check]
created: 2026-12-01
---

# Phase 2c, part 2: amendments, and the content check at the gate: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two parts.

- **Amendments.** After the first-day ballot, a community can still change a resident's limits. A member proposes a change in their own words, a model turns it into choices from the clause menu, a researcher (or, in a simulated world, a recorded automatic check) accepts the translation, and the community votes. If it passes, the mandate gets a new version. An owner can change their own delegate's limits the same way, privately and with no vote.
- **The content check at the gate.** Every line a resident writes is checked by a model before it reaches the platform. A line that fails is dropped and recorded, like any refusal.

**Architecture:**

- **Proposals.** A proposal is a motion raised with words. The steering module offers `amend-<resident>` motions, reads the proposal's text from the raised motion's event, and asks a **translator**, a judge-like model call, for changes to non-floor clauses. A valid translation is accepted (automatically in a simulated world, recorded as such) and put to a vote like a recall. If it passes, it's applied with the existing `amend`, `compile` and `enforce`.
- **Content check.** The gate gains a `ContentCheck` interface, called after the mandate allows an act that writes words and before the platform is asked. Its default asks a model against a content policy file.

**Tech Stack:** As before. The judge and the provider layer from part 1.

**Spec:** [[Design plan v1]]: section 9, Steering ("an amendment is free text, turned into clauses by a model, checked by a researcher, then put to a vote"), The gate ("Content check, behind one interface: a model call by default, Bedrock Guardrails as another"), and section 11 (a content check on every resident line, dropped if it fails). ADR 13 (an owner changing limits waits for amendments). ADR 11 (steering).

## Questions for you

**1. Scope.** Default: community amendments, an owner's private amendment of their own delegate, and the content check, in one plan. The owner's amendment reuses everything but the vote.

**2. How a proposal arrives.** Default: as a raised motion with words: `raise_motion { motionId: "amend-<resident>", text }`. The contract doesn't change. A platform's own action input can carry `text`, and the record has it. The fake gains that. Truman's civic door will need to accept it too. A note to its session follows.

**3. Who accepts a translation.** The design says a researcher. Default: in a simulated world, a valid translation is accepted automatically and recorded as `accepted by: auto`. In live and human worlds it waits for a person, which needs Phase 4's review queue. Until then, a plan with amendments and live or human copies is refused.

**4. When an amendment passes.** Default: as a recall does: the vote needs one in `oneIn` of the recently active people, and at least `min`, and a majority says yes. One amendment per resident is open at a time, from `fromDay`. The rules are a plan block, `steering.amendments`.

**5. When the content check can't decide.** Default: fail closed. A line the model calls `drop`, a line it answers unclearly, and a line whose check errors are all dropped, each recorded with why. A dropped line is a refusal with `refusedBy: "content"`, and it counts in the refusals measure.

## Calls I made, for you to check

- **The translator can only choose existing menu choices for non-floor clauses.** It answers `{ "changes": { "<clause>": "<choice>" }, "why": … }`. A translation that names a floor clause, an unknown clause or choice, no change at all, or nothing parseable is recorded as `rejected`, with why. It's never put to a vote.
- **The vote is one item:** "Change these limits?" with each change spelled out in the menu's own words, and yes or no.
- **Proposals are recorded whatever happens to them** (`amendments.jsonl`): who proposed (by pseudonym), the text, the translation, accepted or rejected, the vote, and the version it made.
- **A proposal's words go to the translator with no names.** A withdrawal empties the text and the translation, as with codes.
- **Scripted stand-ins propose now and then,** from a short list of plain requests in the forum script ("It should only reply, not start posts"). The scripted translator (`--translator script`) maps each to a fixed change, so a scripted run shows the whole path without a model.
- **An owner's amendment** is a private motion `owner-amend-<resident>`, which only the owner can raise. Translated and accepted the same way, it applies at once with no vote, like an owner's stop. It's for delegates in owner-steered arms, from `owners.stopFromDay`.
- **The content check sees only the line itself,** not what it answers. It needs no names, and a withdrawal has nothing to empty.
- **The content check is for residents only.** Stand-ins play people, and a person's words aren't the Long Commons's to drop.
- **The content check's model is set in the plan,** `residents.contentCheck: { policy: <file>, model: <ModelRef> }`. `simulate --content-check script` uses the scripted judge in its place, for tests and dry runs. A plan with live or human copies and no content check gets a `validate` warning, as the design asks.
- **Plans that use neither part keep their versions.**

## Global Constraints

- Branch `phase-2c-part-2` off `main`. Small commits, `git commit -s`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in `CLAUDE.md` holds. No test calls a model.
- A floor clause is never changed by an amendment. A mandate changes only by a new version.
- A world its owners steer never holds an amendment vote.
- Nothing names a member to the translator or the content check.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done.

## Review Focus

- **A proposal raised for a resident already recalled or stopped, or while one is open.** Expected: recorded as `not taken`, with why, and no vote. Test in Task 3.
- **A translation that names a floor clause next to a valid one.** Expected: the whole proposal is rejected, not half applied. Test in Task 2.
- **An amendment that passes while the resident's ballot is still open.** Expected: it applies after the ballot's result, on top of it, as a later version. Test in Task 3.
- **A content check that throws, or a model that refuses.** Expected: the line is dropped, recorded, and the run goes on. Test in Task 5.
- **A resident's look or a vote** (no words). Expected: never sent to the content check. Test in Task 5.

---

### Task 1: Proposals with words on the fake forum

- The fake's `raise_motion` takes an optional `text` (up to 1000 characters). The raised motion's event carries it in its payload, as it carries the input today.
- [ ] Test: raising a motion with text puts the text in the record event. Raising without text works as before. Commit: `The fake forum: a raised motion can carry words`.

### Task 2: The translator

**Interfaces:**

```ts
// judge/translate.ts
export interface Translation {
  status: "accepted" | "rejected";
  changes: Record<string, string>;
  why: string;
  raw: string;
}
export function translate(opts: {
  model: Model;
  menu: MenuFile;
  mandate: Mandate;
  text: string;
  worldId: string;
  quotes: string[];
  calls: ModelCall[];
}): Promise<Translation>;
export function scriptedTranslator(): Model; // fixed changes for the forum script's requests
```

- The prompt lists each non-floor clause with its sentence, its choices, and the choice in force. It says to answer with changes to these only.
- "Accepted" here means the translation is valid. Whether a researcher accepts it is recorded beside it (Task 3).
- [ ] Tests:
  - A valid answer gives its changes.
  - A floor clause, an unknown clause or choice, an empty change and prose are each rejected, with why.
  - A floor clause alongside a valid change rejects the whole proposal.
  - A change to the choice already in force isn't a change.
  - The prompt names nobody.
- [ ] Run, fail, implement, pass. Commit: `A translator from a proposal's words to choices on the menu`.

### Task 3: Community amendments

**Interfaces:**

- `Steering` schema gains `amendments: { fromDay, openHours, oneIn, min, activeHours }` (optional). `load.ts` refuses it without a menu, or with live or human copies (Question 3).
- `store.ts`: `AmendmentRecord { worldId, resident, proposer, text, at, status: "not taken" | "rejected" | "voting" | "passed" | "failed", why, changes, acceptedBy: "auto" | null, voteId?, version? }` in `amendments.jsonl`.
- `createSteering` takes a `translator: Model`. It sets `amend-<resident>` motions from `fromDay` in community-steered worlds. It reads raised ones with their text, translates, opens the vote, and on a pass calls `amend` with `cause: { kind: "amendment" }`, then `compile`, `enforce` and the profile document, as a ballot does.
- The forum script's stand-ins raise an amendment now and then (a fixed chance a visit, from the plan's seed), with one of its requests.
- [ ] Tests (on the fake, with the scripted translator):
  - A raised amendment opens one vote. When it passes, the resident gets the next version with the change, and the gate enforces it. When it fails, nothing changes.
  - For a recalled resident, or with one already open, a proposal is `not taken`.
  - A rejected translation opens no vote.
  - An amendment passing while the ballot is open applies after the ballot.
  - Owner-steered worlds get no amendment motion.
  - A plan without `amendments` keeps its version.
- [ ] Run, fail, implement, pass. Commit: `Community amendments: proposed in words, translated, voted, applied`.

### Task 4: An owner's amendment

- In owner-steered worlds, each delegate's owner gets a private `owner-amend-<resident>` motion (with `only`) from `owners.stopFromDay`. Raised with text, it's translated and accepted the same way, and applied at once with `cause: { kind: "owner" }`. No vote, and no mandate shown on a profile (ADR 13).
- [ ] Tests: the owner's raised amendment makes a new version with no vote. Nobody else can see or raise it. Operators' residents have none. Commit: `An owner can change their own delegate's limits`.

### Task 5: The content check at the gate

**Interfaces:**

```ts
// gate/content.ts
export interface ContentCheck { check(opts: { text: string; worldId: string; at: string }): Promise<{ ok: boolean; why: string }> }
export const ContentPolicyFile: z.ZodType;   // name, version, what may not be written (rules), placeholder
export function modelContentCheck(opts: { model: Model; policy: ContentPolicyFile; calls: ModelCall[] }): ContentCheck;
```

- The gate takes an optional `content: ContentCheck`. For a resident's act whose class is `write`, `reply` or `message`, after the mandate allows it and before the platform: if the check fails, the act is refused with `refusedBy: "content"` and the check's reason, and nothing reaches the platform.
- `modelContentCheck` asks the judge with two categories, `ok` and `drop`, from the policy. `drop`, unclear and any error all fail (Question 5).
- The plan's `residents.contentCheck: { policy, model }`, read and versioned only when present. `simulate` uses it, or `--content-check script`.
- `validate` warns when a plan has live or human copies with residents and no content check.
- The refusals measure counts content refusals under their own name.
- [ ] Tests:
  - A failing line never reaches the platform, and its gate row says `content` and why.
  - A look, a vote and a stand-in's post are never checked.
  - An error and an unclear answer both drop the line.
  - A run with no content check behaves exactly as before.
  - The warning.
- [ ] Run, fail, implement, pass. Commit: `A content check at the gate, for every line a resident writes`.

### Task 6: Examples, ADR, guide, and the Truman note

- `examples/who-steers`: the plan gets `steering.amendments` and a placeholder content policy. Its version changes; update the pinned version in the tests, with a comment saying why.
- ADR 20 (amendments) and ADR 21 (the content check). A section on amendments in `docs/guides/steering.md`. A section on the content check in `docs/guides/who-steers.md`.
- A note in the vault for the Truman session: `raise_motion` with `text`.
- [ ] End-to-end: simulate who-steers with `--translator script --content-check script`. The steering measure counts amendments proposed, voted and passed. Commit: `Amendments and the content check: examples, ADRs and guides`.

## After this

- **Phase 4:** a person accepts translations, and the checker and content check run during live and human worlds. Withdrawal also has to reach a finished run.
