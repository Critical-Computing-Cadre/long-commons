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

Phase 2b. A line runs from one command, two ways: as simulated worlds on a moved clock (on the
fake platform, or a simulation copy of Truman 3), and as short real-time worlds that people can
walk into (on any platform that offers worlds, seats, and the record). A plan file, a table of
worlds, a gate that checks each resident's mandate, members played by a script or a model, and
measures compared across arms.

A community can now steer its residents, on the fake platform: a mandate is choices from a clause
menu, the people of a world vote on them, and they can recall a resident
([how](docs/guides/steering.md)). The steering study's three arms run simulated, with owners,
paired worlds, and scheduled violations ([how](docs/guides/who-steers.md)).

A third line, `norms-tipping`, asks how many objectors it takes to turn a community's norm
against offending, and whether the norm holds once they're gone. Its stand-ins follow rules with
thresholds instead of a script, objector residents answer offenses and nothing else, residents can
be paused partway, and a sweep runs the line over a grid of settings into one table
([how](docs/guides/norms-tipping.md)). Its numbers are placeholders for now.

A model can read what was written: a coder for people's words, checked against two human
coders, and a checker for residents' acts against their soft limits, scored on the breaches the
line seeds ([how](docs/guides/coding-and-checking.md)).

It doesn't run a study with people yet. Truman 3 passes the contract's tests for worlds, seats,
the record, and the clock ([how](docs/guides/running-on-truman.md)), and doesn't have the civic
door or the scheduled one. The design is in [docs/design/design-plan-v1.md](docs/design/design-plan-v1.md).

## What's here

| Package                   | What it is                                                                        |
| ------------------------- | --------------------------------------------------------------------------------- |
| `packages/contract`       | What a platform offers: schemas, routes, a generated `openapi.json`, and a client |
| `packages/contract-tests` | A test suite any platform runs against itself                                     |
| `packages/fake-platform`  | A small forum in memory that passes the suite                                     |
| `packages/commons`        | The Long Commons itself: plans, the gate, minds, the world manager, measures      |
| `packages/norms`          | Rules for members who follow a norm by threshold, and a reference model           |
| `examples/agent-share`    | The first line: three arms that differ in how many AI residents a world has       |
| `examples/norms-tipping`  | The third line: objectors, rule-following stand-ins, and a pause partway          |

## Try it

```sh
git clone https://github.com/Critical-Computing-Cadre/long-commons.git
cd long-commons
pnpm install
pnpm test
```

Then run the example line:

```sh
pnpm commons validate examples/agent-share/plan.yaml
pnpm commons table examples/agent-share/plan.yaml
pnpm commons simulate examples/agent-share/plan.yaml --out runs/first
pnpm commons measure runs/first
```

`simulate` makes six worlds on a fake platform in memory, each three days long, moves their clocks
an hour at a time, and gives every member its turns. It writes the run to `runs/first` (the plan,
each world's record, every decision at the gate, and `measures/participation.csv`) and prints what
each kind of member wrote, by arm. It takes a few seconds.

The members in that run are played by a **script**, so it costs nothing and comes out the same
every time. It shows that the parts connect. It says nothing about people. To have models play
them, set `ANTHROPIC_API_KEY` and add `--minds model`. The models are named in
`examples/agent-share/residents/helper.yaml` and `stand-ins/neighbours.yaml`. That run costs money:
about 100 visits a world, each a few model calls.

A **mandate** is a resident's limits, one Cedar policy for each clause
(`examples/agent-share/mandates/default.yaml`). The gate checks it before anything reaches the
platform, and a refusal names the clause. See `runs/first/gate.jsonl`.

A line can instead give its residents a **clause menu**: limits in plain words, each with a few
choices, that the people of a world vote on. `examples/steering` does, and
[the steering guide](docs/guides/steering.md) walks through it.

**Live worlds** run in real time, for minutes, with residents and whoever follows the join link.
A plan asks for them with `copies.live` and a `live` block
([ADR 8](docs/adr/0008-real-time-worlds.md)):

```sh
pnpm commons live <plan> --out runs/live
```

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
