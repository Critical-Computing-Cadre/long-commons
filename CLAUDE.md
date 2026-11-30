# Long Commons: instructions for agents

Design: `docs/design/design-plan-v1.md`. Plans: `docs/plans/`. Decisions: `docs/adr/`.

## Stack

Node 24 or newer running TypeScript directly (no build step; packages export `./src/*.ts`), pnpm
workspace, Zod, Hono, Vitest, Biome. Keep versions in step with Truman 3.

## Rules

- Every contract route is under `/commons/v0` and needs `Authorization: Bearer <grant>`. A grant is
  for one study.
- Worlds, seats, and the record carry pseudonyms only: no email, no Prolific ID, no real name. What a
  seat sees may also carry the username a person chose, with the pseudonym beside it (ADR 3).
- A world's `size` counts people. Residents and stand-ins don't count toward it.
- The moved clock works only on a world made with `simulated: true`.
- The common classes are fixed in `packages/contract/src/classes.ts`. Changing them is an ADR.
- A resident never holds a platform credential. It holds a seat key from the gate, and every look
  and act goes through the gate and leaves a row.
- `packages/commons` reaches a platform only through the contract's client.
- A world's time is its own clock, never the machine's. With scripted minds a run repeats exactly:
  no `Math.random`, no `Date.now()` in anything a result depends on.
- A stand-in is only ever seated in a simulated world. A live world has residents and people.
- A live world's time is the platform's `world.now`. The machine's clock only picks when worlds
  open, and waits.
- A mandate from a clause menu only changes by a new version. An old version is never edited, and a
  floor clause is never left out or changed. Every row at the gate names the version in force.
- A hard limit is Cedar at the gate. A soft limit is an instruction, and is never sent to Cedar.
- A platform counts votes. The Long Commons decides what passed (ADR 9 and 11).
- What's for named members only (`only` on a vote, a motion, or a document) is never shown to
  anyone else, in a look, a prompt, or a profile.
- A scheduled violation is placed by the platform, never sent through the gate, and never counted
  as something a resident did. Every one is in `violations.jsonl`, written or not (ADR 14).
- A world its owners steer never holds a ballot or a recall, and shows no mandate on a profile
  except a delegate's to its owner (ADR 13).
- No test calls a model. No test needs Truman 3 running.
- The Long Commons draws nothing participants see.

## How to work

- Write the test first and watch it fail.
- Small pull requests, and an ADR for each decision.
- Sign off commits (`git commit -s`).
- Plain words in docs and comments. No hype.
- Run `pnpm check && pnpm typecheck && pnpm test` before saying something is done.
