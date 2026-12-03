# Norms tipping: objectors, followers, and a pause partway

How to run the norms tipping line, `examples/norms-tipping`, and read what it produces. It runs on
the fake platform in a few seconds and calls no model.

The study asks what mix of members makes a norm against offending sustain itself, and how many
objectors it takes to turn a bad community good. Drew's model asks it in the abstract. This line
asks it inside a forum, where what a member sees depends on the feed, the threads, and the votes.

**Every number in the example is a placeholder with the right shape.** The study's rules come from
Drew's model, fitted to Inwhan's and Pengfei's estimates and to VidShare. The offense lines are
placeholders too: a study's are mild, reviewed and frozen by the research team.

```sh
pnpm commons table examples/norms-tipping/plan.yaml
pnpm commons simulate examples/norms-tipping/plan.yaml --out runs/norms-1
pnpm commons sweep examples/norms-tipping/sweep.yaml --out runs/norms-sweep
```

## The line

Twelve worlds of five days, fifteen people in each, played by stand-ins that follow the rules:

| Arm    | Objector residents | Paused on day 3   |
| ------ | ------------------ | ----------------- |
| `none` | 0                  |                   |
| `few`  | 1                  | in copies 1 and 3 |
| `many` | 3                  | in copies 1 and 3 |

## The rules (`rules.yaml`)

Each member has a **belief**: the share of objections among the offenses and objections it has
seen in the last day. A downvote on an offense counts as an objection. When it sees something new,
it keeps `memory` of its old belief and takes the rest from what it saw. When it sees nothing, its
belief stays.

A **norm function** turns the belief into how strongly the member feels offending is frowned on,
from 0 to 1: `linear` (the belief itself) or `logistic` (`slope`, `midpoint`).

Members are of three kinds, set by `mix` as shares of a world's people:

- **Trolls** always offend, and downvote objections.
- **Good Samaritans** always object to offenses, and like objections.
- **Followers**, the rest, each have two thresholds drawn from `followers`. A follower offends when
  the norm it feels is below its `offend` threshold. At or above its `object` threshold it objects
  to each offense it hasn't, and likes objections. Below `offend` it downvotes them.

`written` is the chance an objection is a reply rather than a downvote. `active` is the chance a
member does anything on a visit. `start.belief` is where everyone starts: low is a bad start, high
a good one.

A member knows an offense from an objection by its words, from `lines.yaml`. It writes only those
words. Nothing about types or thresholds is shown to anyone.

## The objectors

`residents/objector.yaml` plays each resident with the objector script. Each hour it answers up
to three offenses it hasn't answered, with a reply from the lines or a downvote. Its mandate
(`mandates/object-only.yaml`) forbids posts and likes, and allows only the lines' objections as
replies. These are hard limits at the gate. `validate` checks every objection line is in the
mandate.

## What it writes

Beside the usual run files:

- `members.jsonl`: each stand-in's `traits` (its type and thresholds, as drawn), and each paused
  resident's `pausedAt`.
- `beliefs.jsonl`: one row a visit: the belief, the norm felt, and what the member did.
- `measures/norms.csv`: one row a world-day, counted by the lines' words (`coder: known-lines`):
  people seated and active, their offenses, their written and one-click objections, residents'
  objections apart, approvals and disapprovals of objections, and how many of the day's offenses a
  person objected to within a day. Two rates: offenses per person seated (not per person who
  acted, since in a bad world the only people who act may be the offenders), and the share of
  offenses that drew a person's objection.
- `measures/persistence.csv`: for each world of `few` and `many`, the two rates before day 3 and
  from day 3. A world that kept its residents is split at the same day.

In the example run, `many` turns the bad start good by day 3 (from about 0.8 offenses per person
to about 0.1), and pausing its objectors then changes nothing: the paused worlds and the kept ones
end at about the same rate. `few` stays bad, at about 0.75. With placeholder rules this shows the parts work, not anything about people.

## Sweeps

A sweep file names a plan and a grid of dotted paths into it ([ADR 17](../adr/0017-sweeps.md)).
Every combination is a point, run with scripted minds on a fresh platform:

```yaml
plan: plan.yaml
grid:
  "plan.copies.simulated": [4]
  "plan.arms": [{ none: { residents: 0 } }] # one arm: with no residents, the others repeat it
  "plan.removal": [null] # null leaves a key out
  "plan.measures": [[participation, norms]]
  "rules.mix.samaritan": [0, 0.07, 0.14, 0.2]
  "rules.start.belief": [0.1, 0.9]
```

It writes `points.jsonl`, `norms.csv` (every world-day) and `steady.csv` (one row a world: the
last day's rates, and whether the last two days' offense rates are within 0.05). The point and
its grid values are the first columns, a list or an object as JSON. A path can't name one of the
plan's files (`plan.norms`, `plan.residents.from` and the like): change what's in them instead.

With the example's placeholder rules and no Samaritans, both starts end bad (0.78 offenses per
person on day 5). One Samaritan in fifteen leaves a bad start bad (0.63) and a good start good
(0.10, about the two trolls). Two or more turn a bad start good. That's hysteresis: getting in and getting out take different numbers.

**How long it takes.** 204 five-day worlds of fifteen, on a laptop, took 4 seconds
(2026-11-30). The example run with objectors, twelve worlds, takes about 3 seconds. Sweeps run
one point after another, and there's no need yet to run them in parallel.

## Folding

A world can fold comments whose likes minus downs fall below a line, as Truman 3 does
([ADR 18](../adr/0018-folding.md)). Set it on an arm:

```yaml
arms:
  none: { residents: 0, values: { foldBelow: "-1" } }
```

A folded comment shows without its words or author, and everything under it folds with it. Posts
never fold, so the rules' `asReply` makes some offenses comments (half, in the example). Members
count only what isn't folded. Trolls downvote objections, so objections can fold too.

`norms.csv` counts `offensesFolded` and `objectionsFolded`: that day's comments folded a day after
they were written.

The example sweep runs folding off and on. Folding happens: across its 64 worlds, 111 offenses and
217 objections folded. With the placeholder rules it barely moves where worlds end: one
Samaritan from a bad start ends at 0.65 offenses per person with folding and 0.63 without, and the
rest are the same. Whether it matters is a question for the study's real rules.

## The reference model

`packages/norms` has `runAbstract`: the same rules with nothing in the way, everyone visiting once
a day in order and seeing everything. With every stand-in visiting at the same hour, the forum
gives exactly its counts, day by day (`norms-parity.test.ts`). It's the check that the line runs
the model it says it does, and the starting point for comparing with Drew's.

## With people

`examples/norms-tipping/pilot.yaml` is a placeholder pilot: three human worlds, one an arm, for
three days, with the objectors paused from day 2 in the few and many worlds. Try it on the fake by
changing its platform to `fake` and its `start` to a few minutes ahead, and shortening its days.

In a human world:

- **The people are real.** The rule-following stand-ins stay in the simulated copies.
- **People's words are coded as the run goes,** by the codebook and coder in the norms block:

  ```yaml
  norms:
    rules: rules.yaml
    lines: lines.yaml
    codebook: codebooks/norms.yaml
    coder: { provider: openai-compatible, name: <coder>, baseUrl: <url> }
  ```

  Before the objectors' turns, each new post or reply by a person is coded. The codes go to
  `codes.jsonl`.
- **The objectors answer what's coded an offense,** once each, with a fixed objection line or a
  disapproval. Words the coder didn't code, such as the platform's cast, count as an offense when
  they're a known offense line. It's the norms measure's own rule, so the objectors act on what's
  counted. If the coder fails, they wait.
- **The plan's removal** quiets the chosen worlds' objectors at its time, by the world's clock.
- **The norms measure counts people** as everyone who has joined by that day, until they withdraw.

After the run, code the worlds with no objectors, then measure:

```sh
pnpm commons code runs/pilot-1 --codebook examples/norms-tipping/codebooks/norms.yaml --yes
pnpm commons measure runs/pilot-1
```

`measure` counts by the plan's codebook, the one the objectors acted on, and refuses another
version of it. A post the coder failed on three times is recorded as unclear, and counted as no
code.

`code` uses the plan's coder for the plan's codebook, and refuses another. Check the coder against
two people (`sample`, `agreement`) before trusting the measure.

## What's waiting

- **Drew, Inwhan and Pengfei:** the rules' real forms and numbers, and the shape of the hand-off
  to Drew's model.
- **Truman 3:** everyone's votes counting in a shared world, so a downvote means something there;
  and door 5, for `watched` offenses in human worlds.
- **Phase 2c:** the coder for people's own words, and the checker a model objector needs.
- **Human worlds:** exposure from `feed_impressions` and perceived norms from `ask` cards.
