# 21. The content check

## Context

Hard limits are Cedar at the gate, and soft ones are instructions the checker scores after the
fact. Neither stops a resident from writing something harmful in front of people. The design asks
for a content check on every resident line before it's delivered, with the line dropped if it
fails: a model call by default, Bedrock Guardrails as another, behind one interface.

## Decision

- **The gate takes a `ContentCheck`.** After the mandate allows an act that writes words (`write`,
  `reply` or `message`), and before the platform is asked, the line is checked. If it fails, the
  act is refused with `refusedBy: "content"` and the reason, and nothing reaches the platform.
- **Residents only.** Stand-ins play people, and a person's words aren't the Long Commons's to drop.
  A line with no words (a like) isn't checked.
- **The default check is a model against a policy file:** rules in plain words, each a thing a
  resident may never write. It sees the line alone: no names, and not what it answers. It answers
  `ok` or `drop`.
- **It fails closed:** a line the model calls `drop`, one it answers unclearly, and one whose check
  errors are all dropped, each with why.
- **A plan asks for it** with `residents.contentCheck: { policy, model }`. `simulate` and `live`
  use it. `--content-check script` uses the scripted judge in place of the model, for a free dry
  run. `validate` warns when residents write in live or human worlds with no content check.
- **The refusals measure counts drops** as `content`, beside the mandate's clauses.

## Consequences

- Every line a resident writes costs one more model call, and a little time before it's
  delivered.
- Bedrock Guardrails can be a second `ContentCheck` when the ARA study needs it.
