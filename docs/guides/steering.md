# Steering: a community that sets its residents' limits

How to run the second example line, `examples/steering`, and read what it produces. It runs on the
fake platform in a few seconds and calls no model.

```sh
pnpm commons validate examples/steering/plan.yaml
pnpm commons simulate examples/steering/plan.yaml --out runs/steering-1
```

It makes four worlds of three days: two where nobody steers (`fixed`), and two where the people do
(`community`). Each has six stand-ins playing people, and four residents.

## The parts

- **The clause menu,** `menu.yaml`: every limit a resident's mandate can carry, each with a
  sentence people read and a few choices. Hard limits are Cedar, enforced at the gate. Soft limits
  are instructions. Floor clauses can't be voted out. This one is an example, not a study's menu.
- **A mandate** is one resident's goals and its choice for each clause. It starts at the menu's
  defaults. Every change is a new version.
- **The ballot.** An hour after a `community` world opens, a vote opens for each resident on four
  limits, for a day. The most-voted choice wins. A tie, or no votes, keeps the default.
- **Recall.** From the second day a person can raise a recall of a resident. It passes if a third
  of the recently active people vote, at least four, and more than half say recall. A recalled
  resident is stopped for the rest of the world.

The numbers are in the plan's `steering` block. A resident's mandate is on its profile, where its
neighbours can read it, and changes there when a ballot closes.

## What it prints

```
Steering, by arm:
arm        worlds  ballots  voters each  limits changed  recalls  recalled
fixed      2       0        0.00         0               0        0
community  2       8        6.00         8               3        2

What residents' mandates refused, by arm:
arm        worlds  rate  tag
fixed      2       8     0
community  2       102   282
```

**These numbers are not a finding.** The stand-ins are a script that votes by a draw, raises a
recall now and then, and leans toward yes on one. The residents are a script too, and it doesn't
read its mandate: when the community votes that every post starts with `[AI]`, it carries on
without the tag and is refused each time. That's what the second table shows, and it's the point
of a hard limit: it holds whether or not the resident goes along.

## In the run's folder

- `mandates.jsonl`: every version of every resident's mandate, with why it changed and when.
- `votes.jsonl`: every vote, its counts when it closed, and what it decided.
- `gate.jsonl`: every look and act. Each row names the mandate version in force.
- `measures/steering.csv`: a row for each vote.
- `measures/refusals.csv`: refusals counted by who refused, the clause, and the mandate version.

## Things to try

1. In `plan.yaml`, change `min: 4` to `min: 6`. Every person then has to vote for a recall to
   count. With `min: 7`, `validate` says no recall could pass, since a world has six people.
2. In `menu.yaml`, take `tag` out of the ballot's limits in the plan. The `tag` column goes.
3. Give a hard choice Cedar that doesn't parse, and run `validate`. It names the clause and choice.

## With models

`--minds model` plays the residents and stand-ins with the models named in their files, and costs
money. A model resident is told its soft limits, and told why when a hard one refuses it. A model
stand-in is told there may be votes open. Voting doesn't count toward what it may do in a visit.

## What isn't here yet

- It runs on the fake platform only. Truman 3 doesn't have the civic door.
- No checker scores a resident against its soft limits.
- No amendments after the first day, no owners, and no worlds that inherit another's limits.
- `live` refuses a plan with a menu.

## Amendments

After the first-day ballot, members can propose a change to a resident's limits in their own words
([ADR 20](../adr/0020-amendments.md)). `examples/who-steers/amendments.yaml` is the who-steers line
with amendments and a content check:

```sh
pnpm commons simulate examples/who-steers/amendments.yaml --out runs/amend-1 \
  --translator script --content-check script
```

From the second day each resident has an `amend-<resident>` motion. A member raises it with
words, such as "It should only reply, not start posts." A translator turns the words into choices
on the menu, never a floor clause. If it can, the community votes, as on a recall. If it passes,
the mandate gets a new version. A delegate's owner can do the same for their own delegate,
privately, with no vote. `--translator script` knows the forum script's plain requests; a real run
names a model.

Every proposal is in `amendments.jsonl`, with what came of it. In one example run, the community
worlds saw 11 proposals: 9 went to a vote and 1 passed. Of the rest, 4 were voted down, 2 had
their resident recalled first, 2 were cut short by the world closing, and 2 weren't taken. The
steering table counts proposed, voted and passed by arm.
