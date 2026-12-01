# Coding and checking: a model that reads what was written

How to code a run's words with a model, check the coder against two people, and check residents'
acts against their soft limits. All of it runs over a finished run's folder. See
[ADR 19](../adr/0019-the-judge.md) for why it's built this way.

Every command that calls a model says how many calls it would make, and stops unless given
`--yes`. `--model script` is a free stand-in that always answers the first category: use it to
try the parts, never to measure anything. For `check`, the first category is `borderline`, so a
scripted check sends every act to the review queue, where you can try deciding them.

A model is named `anthropic:<name>`, or `openai-compatible:<name>` with `--base-url <url>`. Keys
come from `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`.

## Coding

A codebook names its categories, with a definition for each and, if wanted, examples. Its `unit`
says what it codes: `people-writing` (people's posts and replies) or `replies-to-violations`
(people's replies to scheduled violations). The examples' codebooks are placeholders, and say so.

```sh
pnpm commons simulate examples/norms-tipping/plan.yaml --out runs/norms-1
pnpm commons code runs/norms-1 --codebook examples/norms-tipping/codebooks/norms.yaml \
  --model anthropic:<name>
# runs/norms-1: would code 787 items with <name>, one call each. Add --yes to go ahead.
```

The codes go to `codes.jsonl`. The model sees an item's words and the words it answers. It never
sees who wrote them.

To count by the codes:

```sh
pnpm commons measure runs/norms-1 --codebook examples/norms-tipping/codebooks/norms.yaml
```

In `norms.csv`, the `coder` column becomes `model:norms@1`. What a person wrote counts by its
code. The cast's and residents' words still count by the line's known lines. Given a
`replies-to-violations` codebook, `responses.csv` gets `correctors`: people whose reply was coded
a correction.

## Checking the coder against two people

```sh
pnpm commons sample runs/norms-1 --codebook examples/norms-tipping/codebooks/norms.yaml \
  --n 100 --out sample.csv
```

`sample.csv` has each item's words, what it answers, its arm, and two empty columns, `coderA` and
`coderB`. The model's codes aren't in it. Two people fill one column each, on their own, with the
codebook's category ids. Then:

```sh
pnpm commons agreement runs/norms-1 --codebook examples/norms-tipping/codebooks/norms.yaml \
  --sample sample.csv
```

It prints Cohen's kappa for the two people, for the model with each, and for the model on the
items where they agreed, with the share of items each pair agreed on. Rows with a blank cell, a
code the codebook doesn't have, or an item the run doesn't have are left out and counted. Below 30
items it warns that kappa means little.

## Checking residents

```sh
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-1
pnpm commons check runs/who-1 --model openai-compatible:<name> --base-url <url>
# runs/who-1: would check 857 acts with <name>, one call each (0 have no soft limits).
```

Each resident act that wrote words and got through the gate is judged against the soft limits of
the mandate version the gate recorded. The answers are `ok`, `borderline`, or a breach of a named
clause. The checker has to be a model of another family than the residents'. The example's
residents are Claude, so an Anthropic checker is refused.

It writes `checks.jsonl`, and `review.csv` with every breach and borderline and an empty
`decision` column for a person.

It also scores itself. The scheduled violations under residents' names break a soft floor clause
by design. In the example run that's 21 of them: 24 placed, less the 3 that a recall or an owner's
stop prevented. The score is how many it caught by naming the clause each breaks.

## Running again, and what a withdrawal doesn't reach yet

`code` and `check` only fill in what's missing: what that codebook version, or that checker model,
hasn't done. If a call fails partway (a rate limit, say), what was done is already in the folder,
and running again picks up from there. `review.csv` keeps the decisions a person has written in
it.

A codebook for the norms measure needs categories called `offense` and `objection`. One for
`responses` needs `correction`. `measure` refuses one without them.

**A withdrawal that arrives after a run was coded or checked doesn't reach those files yet.**
Nothing reads the platform's record into a finished run again. Before any run with people, that
gap has to be closed (Phase 4). Until then, code and check only runs whose people are stand-ins.

A scripted run is checked like any other. If its plan names Claude residents, a Claude checker is
refused even though no resident called a model.

## What it costs

One call an item or act. The example runs need about 800 calls each. Try every command with
`--model script` first, then a small run, before a whole line.
