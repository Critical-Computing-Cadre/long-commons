# 6. Scripted minds

## Context

A run needs something to play the residents and the stand-ins. Models cost money, answer
differently each time, and can't be called from tests.

## Decision

A **mind** is whatever takes a member's turn. There are two kinds:

- **A script.** `forum-script.ts` plays residents and stand-ins on the fake platform's forum. It
  knows that forum's actions by name, and all its chance comes from a seed, so a run repeats
  exactly. It's the default, and what the tests use.
- **A model.** `modelMind` reads the platform's catalog, asks a model for one move at a time as
  JSON, and tells it what happened. It works on any platform. Every call is recorded.

## Alternatives considered

- **A script that reads the catalog.** It can pick an action by class, but can't fill in an input
  it doesn't understand.
- **Recorded model answers replayed in tests.** They go stale whenever a prompt changes.

## Consequences

- **A scripted run shows that the parts connect. It says nothing about people.** In the example,
  stand-ins write more where there are residents only because the script answers new posts.
- The script is the one file that names a platform's actions. A new platform gets its own script,
  or runs with models.
- Nothing tests a real model's answers. A run with models is the check.
