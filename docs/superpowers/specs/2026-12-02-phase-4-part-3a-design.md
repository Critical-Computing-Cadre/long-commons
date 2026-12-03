# Phase 4, part 3a: the norms study, ready for people

## Why

The pilot is the norms study: three human worlds of the norms tipping line, for three days
(Dominic, 2026-12-02). Today the Long Commons refuses a norms plan with human copies. It also
refuses removal, the objectors paused partway, in human worlds. And the objector residents
recognize an offense only by its exact text from `lines.yaml`, which real people won't write. So
in a human world they'd never object.

This part makes the norms line run with real people:

- people's offenses are recognized by the study's own codebook while the run goes;
- the objectors answer them as they do in simulation;
- the planned removal happens on time.

The pilot itself still waits on Truman 3's shared reactions, folding, and seats reading a post's
comments. This part can be tried end to end on the fake platform.

Part 3b, the admin app live, comes after. Accepting translated amendments during a run leaves
Phase 4 (Dominic, 2026-12-02). Nothing in a real-time run has amendments until steering runs in
real time, which needs Truman 3's civic door.

## Goals

- **A norms plan may have human copies.** Its rule-following stand-ins stay in its simulated
  copies, as every stand-in does. A human world has the people who follow its link, the objector
  residents, and the platform's own cast.
- **Offenses are recognized by the codebook as the run goes.**
  - The plan's `norms` block names a codebook and a coder model.
  - Before an objector's turn, the runner codes every person's post and reply in that world that
    the coder hasn't coded yet. It uses the coder that `code` uses.
  - The codes go to `codes.jsonl`, the same records `code` writes. `measure --codebook` then counts
    by exactly the codes the objectors acted on.
  - The coder's calls count toward the world's budget.
- **The objectors answer by the codes.** In a human world, the objector script takes a post as an
  offense when its code is `offense`. It answers each offense once, with one of the fixed objection
  lines or a disapproval, with the chance the rules give, up to its acts per turn. Its mandate still
  allows replies only in those lines.
- **Removal in human worlds.**
  - The plan's `removal` applies to human copies too, chosen as for simulated ones.
  - At the planned time, by the world's clock, those worlds' residents go quiet for the rest of the
    world. It works through the same quiet path as a pause, with the reason `removed by the plan`.
  - Their members' `pausedAt` is set, as in simulation, so the persistence measure works the same.
  - The table shows when.
- **An example pilot plan,** `examples/norms-tipping/pilot.yaml`, beside the simulated one:
  - three human worlds (none, few, many), one batch, three days;
  - removal from day 2 in the few and many worlds;
  - the placeholder codebook and a coder;
  - a checker, budgets, prices and reviewers.

  It's marked as a placeholder: the real plan, codebook, consent and content policy are the
  research team's.
- **`validate` refuses** a norms plan with human copies that has no codebook or coder. It names
  the codebook's missing categories, as `measure` does.

## Non-goals

- Anything in the admin app (3b).
- Amendments during a run.
- Truman 3's doors. A note to the Truman session asks again for what the pilot needs from them.
- Rule-following stand-ins in human worlds. They never sit beside real people.
- Live copies of a norms line. Human only, since that's the pilot.

## Anti-goals

- **An objector answering a post nobody coded as an offense,** or answering one offense twice.
- **Codes the objectors acted on that differ from the codes the measures count.**
- **A withdrawn person's words kept in a code.** Codes follow the withdrawal rules `code` already
  has.
- **A removal that happens at a time a person's machine chose,** or not at all after a restart. It's
  the world's clock, and the plan decides it.

## Constraints

- No test calls a model or needs Truman 3. The fake platform has participants who post (as in the
  runner tests), and a scripted coder.
- Pseudonyms only. The coder sees an item's words and what it answers, never who wrote them, as
  now.
- Part 2's safety applies: the coder's spend counts, a paused or removed resident is quiet, and
  `status` reports as before.

## Approaches

Dominic chose each of these, the recommended one in each case:

- **Recognizing offenses: the codebook, coded during the run, with the scripted objector answering
  by the codes.** The other way was a model objector that reads the feed and judges for itself.
  It's simpler, but its idea of an offense isn't the codebook's, and the measures would count by a
  different one.
- **Removal is built for human worlds,** so the pilot tests the whole design, persistence included.
  The other way was to leave it out of the pilot.

## Calls I made

- **The plan's fields:** `norms: { rules, lines, codebook: <file>, coder: <ModelRef> }`. Codebook
  and coder are needed only with human copies.
- **When coding happens:** just before a world's first objector turn in a pass, for that world
  only. A world with no residents is never coded during the run. `code` can code it afterwards with
  the same codebook, and the measures then count every world the same way.
- **A coder failure,** such as an endpoint that's down, makes the objectors skip that turn. Nothing
  is answered that wasn't coded. The coder is tried again next pass. The world goes on.
- **The removal's reason:** `removed by the plan from day N`. It sits with part 2's switches but is
  separate from them: `unpause` can't undo it.
- **What the coder may code:** only people's words, that is, participants'. Residents' and the
  cast's words are the line's own, and their known lines already say what they are.

## Left to the builder

- **How the objector script gets its offense test:** an `isOffense` passed into `objectorMind` /
  `offensesInSight`, built from the codes by post id.
- **The pilot plan's numbers.** They're placeholders with the right shape, said so in the file.

## Answers to the builder check

- **Who counts as a person in a human world's day** (Dominic, 2026-12-02): everyone who has joined
  by that day, from the day they joined to the end, unless they withdrew. In simulation it stays the
  stand-ins, all present from the start. The norms measure's `people`, and so its rates and
  persistence, use this for human worlds. A join is the record's `join` event. A withdrawal removes
  the person from that day on.
- **What the objectors take as an offense:** a post the coder coded `offense`, or, for one it
  didn't code (the platform's cast, or a scheduled violation), a known offense line. That's
  `normRows`' own rule, so the objectors act on exactly what the measure counts. A code of `unclear`
  isn't an offense.
- **`code` after a run** uses the plan's `norms.coder` when `--model` is left out, and refuses a
  different model for the plan's codebook. Otherwise worlds in one measure could be coded by
  different models without anyone seeing it.
- **A norms line's residents always use the objector script in human worlds.** `launch` and `resume`
  refuse `--minds model` for residents whose file says `script: objector`.
- **The coder is a model in use,** so with budgets it needs a price. The codebook's unit must be
  `people-writing`.
