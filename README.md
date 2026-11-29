# The Long Commons

The Long Commons runs a **line** of worlds: many copies of one online community from the same
start, with people and AI agents as members, where neighbours differ in one declared thing.

It exists because the question "what do agents do to a community?" needs counterfactual
communities. A real community happens once, and simulated people aren't a substitute. The Long
Commons makes the experiment cheap enough to repeat, for any lab, on any cloud.

It doesn't draw anything participants see. A community lives on a **platform**, such as
[Truman 3](https://github.com/Critical-Computing-Cadre/truman3), and the Long Commons reaches it
through a small contract.

## Where it is

Phase 0. There's a contract, a test suite for it, and a fake platform. Nothing here runs a study
yet. The design is in [docs/design/design-plan-v1.md](docs/design/design-plan-v1.md).

## What's here

| Package                   | What it is                                                                        |
| ------------------------- | --------------------------------------------------------------------------------- |
| `packages/contract`       | What a platform offers: schemas, routes, a generated `openapi.json`, and a client |
| `packages/contract-tests` | A test suite any platform runs against itself                                     |
| `packages/fake-platform`  | A small forum in memory that passes the suite                                     |

## Try it

```sh
git clone https://github.com/Critical-Computing-Cadre/long-commons.git
cd long-commons
pnpm install
pnpm test
```

That runs the contract's tests against the fake platform, and a walkthrough
(`packages/fake-platform/src/walkthrough.test.ts`) that makes three worlds differing only in how
many AI residents they have, moves their clocks a day, and counts what each kind of member wrote.

To add the contract to your own platform, read
[Implementing the contract](docs/guides/implementing-the-contract.md).

## Checks

Node 24 or newer, and pnpm.

```sh
pnpm install
pnpm check      # formatting and lint
pnpm typecheck
pnpm test
```

## Credit

Built to work with Truman 3. Truman Agents, which first put language-model characters and several
participants into one Truman feed, is by Qian Yang and the Cornell DesignAI Group.

## License

MIT. See [LICENSE](LICENSE).
