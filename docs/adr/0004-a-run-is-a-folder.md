# 4. A run is a folder

## Context

The design gives the Long Commons its own Postgres database. Phase 1a runs only simulated worlds,
and a simulated line starts and finishes inside one command.

## Decision

A run is held in memory while it happens and written to a folder at the end: `plan.json`,
`worlds.jsonl`, `members.jsonl`, `gate.jsonl` (every call at the gate), `calls.jsonl` (every call
to a model), `record/<world>.jsonl` (this copy of each world's record), `cursors.json`, and
`measures/`. A run that stops early still writes what it has. There is no database yet.

## Alternatives considered

- **Postgres now.** Tables designed before anything has had to survive a restart would be guesses.
- **SQLite.** A second thing to migrate from later.

## Consequences

- A run can be read with any tool, zipped, and shared.
- Nothing survives the process dying part-way. That's fine for minutes and not for days, so a
  database has to come before worlds run in real time.
- **Prompts are stored as plain text.** The design stores references to record events, so that a
  withdrawal reaches the prompts that quoted someone. No one can withdraw from a simulated world.
  This must change before a world has real people in it.
- A run with models records token counts, the model that answered, and why it stopped, not cost. Prices change, and cost can be worked out later.
