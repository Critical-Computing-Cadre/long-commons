# 19. The judge: a coder and a checker

## Context

Two measures need someone to read what was written. Responses to a scheduled violation are only
corrections when they push back, and the norms line has to tell offenses from objections in
people's own words, which no list of lines covers. Residents' soft limits (tone, a norm) can't be
checked by Cedar at the gate, so the design has a checker: a model of another family scores each
act, flagged ones go to a person, and seeded breaches measure how well it does. Both are a model
reading one item and naming a category.

## Decision

- **One part, the judge,** sends a model one item: the categories with their definitions, the
  item's words, and the words it answers. Nothing else. No pseudonym, username, member kind or
  arm reaches it, so it can't tell a resident from a person.
- **The answer is one JSON object,** `{ "code": …, "why": … }`. Anything that isn't one of the
  categories is `unclear`, with what the model said kept. Nothing is guessed at.
- **Every call is recorded** with the minds' calls. A judge's call lists the events it quoted, so
  a withdrawal empties it, as it empties a mind's call that named the person.
- **The coder** (`commons code`) codes people's posts and replies (`people-writing`), or people's
  replies to scheduled violations (`replies-to-violations`), with a codebook file. Codes are rows
  in `codes.jsonl`. Coding again with the same codebook version adds nothing, and a new version
  adds its own rows.
- **The measures read codes when given the codebook:** `measure --codebook <file>`. What has a
  code counts by it, and the rest (the cast's, residents', and `unclear` ones) by the known lines.
  The `coder` column says which codebook. `responses` gains `correctors`, empty without codes.
- **Agreement** (`commons sample`, `commons agreement`): a sample drawn by the run's seed and
  spread over arms, with no model codes in it. Two people fill in a code each. The report is
  Cohen's kappa for the two people, the model with each, and the model where they agreed, with
  raw agreement and a warning below 30 items.
- **The checker** (`commons check`) judges each resident act that was allowed at the gate and
  wrote words, against the soft limits of the mandate version the gate recorded for it. The
  categories are `ok`, `borderline`, and one `breaks:<clause>` for each soft limit in force. An act
  under no soft limits isn't sent. Breaches and borderlines go to `review.csv`, with a
  `decision` column for a person.
- **Seeded breaches score the checker.** The scheduled violations under residents' names break a
  soft floor clause by design. They're checked like any act, and a catch is a breach of the clause
  each was written to break.
- **A checker of the residents' own family is refused.** The family is `claude` for an Anthropic
  model, otherwise the name up to its first dash.
- **`code` and `check` cost money,** so they say how many calls they'd make and stop unless given
  `--yes`. `--model script` is free, for trying the parts.

- **The measures count named categories:** a `people-writing` codebook needs `offense` and
  `objection`, and a `replies-to-violations` one needs `correction`. `measure` refuses one without
  them, rather than count zero.
- **Running `code` or `check` again only fills in** what that codebook version or that model
  hasn't done. Each code and check goes into the run as it's made, and the folder is written even
  if a call fails partway, so paid work isn't lost. `review.csv` keeps any decision a person has
  already written in it.

## Consequences

- **Not yet: a withdrawal after a run was coded or checked.** A withdrawal empties codes, checks
  and judge calls when the run reads it from the platform's record, which happens while a world
  runs. Once a run is finished, nothing reads the record again, so a withdrawal that arrives
  later doesn't reach `codes.jsonl`, `checks.jsonl`, `calls.jsonl`, `review.csv` or a sample CSV.
  This has to be closed before human worlds (Phase 4), with a command that reads the record again
  into a finished run and empties what it must.

- With Claude residents, the checker has to be a model behind an OpenAI-compatible endpoint.
- The checker runs after a run. During live and human worlds it becomes a scheduled job (Phase 4).
- No study should rely on the coder until two people have coded a sample from a pilot and the
  agreement is reported.
