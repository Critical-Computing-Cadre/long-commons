# 10. A mandate is choices from a clause menu

## Context

Until now a mandate was a file of Cedar policies written by hand, the same for every resident for
the whole run (ADR 5). A community can't vote on Cedar. To steer a resident, people need a short
list of limits in plain words, each with a few settings, and the software has to turn whatever
they choose into something the gate enforces.

## Decision

- **A clause menu** (`packages/commons/src/mandates/menu.ts`) is one file for a line. It has one
  Cedar `permit`, saying what a resident may do at all, and a list of clauses. A clause has a
  sentence members read, a type, a default, and choices.
  - A **hard** clause's choices each carry one Cedar policy, or nothing for "no limit". The gate
    enforces it, outside the mind.
  - A **soft** clause's choices each carry an instruction. It's told to the resident, and a
    checker will later score the resident against it. It's never sent to Cedar.
  - A **floor** clause is in every mandate, and nothing can change it.
- **A mandate** is one resident's goals and its choice for every clause. Each resident has its
  own, starting at the menu's defaults.
- **Every change is a new version.** `amend` returns the next one and leaves the last as it was.
  A version says why it exists: the start, a ballot, or a recall. A run keeps every version in
  `mandates.jsonl`, and every row at the gate names the version in force.
- **The compiler** (`compile.ts`) turns a version into three things: Cedar for the gate, one
  policy under each clause's name so a refusal names the clause; the instructions; and a document
  for the resident's profile.
- **Cedar can read the text being written,** as `context.text`. That's what lets a clause require
  a tag at the start of every post.
- **`validate` checks a menu** as it checks a mandate file: every policy is parsed and run once,
  defaults exist, hard choices have Cedar, and soft ones don't.
- **A clause only takes away.** The menu's `permit` has to be a permit, and a hard choice's Cedar
  has to be a forbid. Otherwise a vote could hand a resident something the line never meant it
  to do. A floor clause has to say something: empty Cedar or an empty instruction is refused.
- **A plan has a menu or a mandate file,** not both. The first line, `agent-share`, keeps its file.

## Why

- **One policy for each clause** keeps what ADR 5 gave: a refusal says which limit caused it, to
  the resident and in the record.
- **Soft limits stay out of Cedar** because Cedar can't judge tone. Pretending it can would make
  the gate's record say a limit was enforced when it was only asked for.
- **The permit is separate from the clauses** so that choosing "no limit" everywhere still leaves
  a resident unable to do what the line never meant it to, such as message someone privately.

## What it leaves out

- Conflicts between an owner's goals and the limits. Owners come with delegates, in phase 2b.
- Amendments in free text, turned into clauses by a model and checked by a person. Also 2b.
- The checker that scores soft limits. Until it exists, a soft limit is only an instruction.
