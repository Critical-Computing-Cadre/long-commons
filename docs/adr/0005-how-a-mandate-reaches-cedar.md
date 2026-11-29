# 5. How a mandate reaches Cedar

## Context

A resident acts under a mandate, and hard limits are enforced at the gate, outside the model. The
design picks Cedar, run in the process. It leaves open how seats, worlds, and actions map onto it.

## Decision

A mandate file is a name, a version, and **clauses**. Each clause is one Cedar policy, and its
name is the policy's id. For every look or act by a resident, the gate asks Cedar:

| Cedar     | What it is                                                                    |
| --------- | ----------------------------------------------------------------------------- |
| principal | `Seat::"<seat id>"`                                                           |
| action    | `Action::"<common class>"`, such as `Action::"reply"`                         |
| resource  | `World::"<world id>"`                                                         |
| context   | `actionName` (the platform's own name), `kind`, and `actsLastHour` (a number) |

- The action is the common class (ADR 2), so one mandate works on a forum and in a chat.
- `actsLastHour` counts what this seat did in the hour before, by the world's clock. Only things
  that happened count. Looks and refusals don't.
- A refusal names the first clause that forbade it. If nothing permitted it, the clause is
  `not-permitted`.
- Cedar skips a policy that fails when it runs, which for a forbid would let everything through.
  So a clause that fails refuses the call, and is named as the clause.
- No entities and no schema yet.
- Stand-ins have no mandate. They play people. They still go through the gate, so everything is
  recorded the same way.

## Alternatives considered

- **One policy text for a whole mandate.** A refusal couldn't say which rule caused it.
- **The platform's action name as the Cedar action.** A mandate would have to be rewritten for
  every platform.

## Consequences

- Mandates are written by hand in Cedar for now. The clause menu and the compiler that writes
  Cedar from it come with steering.
- `loadPlan` parses every clause and runs it once for each class, so a mandate that isn't Cedar,
  or that misspells a name in the context, stops a plan before any world is made.
- The gate is a module in the same process as the residents. The ways in for someone else's agent
  (MCP and HTTP) come later, and the seat key is already what they'll hold.
