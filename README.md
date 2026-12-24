# The Long Commons

The Long Commons runs a **line** of worlds: many copies of one online community from the same
start, with people and AI agents as members, where neighbours differ in one declared thing.

It exists because the question "what do agents do to a community?" needs counterfactual
communities. A real community happens once, and simulated people aren't a substitute. The Long
Commons makes the experiment cheap enough to repeat, for any lab, on any cloud.

It doesn't draw anything participants see. A community lives on a **platform**, such as
[Truman 3](https://github.com/Critical-Computing-Cadre/truman3), and the Long Commons reaches it
through a small contract.

**New here? Start with [docs/README.md](docs/README.md)**: what the Long Commons is, what it can
do now, how it works, why it's built this way, and where it's going, in a few short pages.

## Where it is

Phases 0 to 3 are done. From one command, a line runs as simulated worlds
on a moved clock (on the fake platform, or a simulation copy of Truman 3), or as short real-time
worlds people can walk into. Residents act only through a gate that checks their mandate.
Communities can steer them: a first-day ballot, recall, amendments in their own words, and owners
for delegates. A content check can read every line a resident writes before people do. Scheduled
violations, rule-following stand-ins, folding and sweeps support the norms study. A model can code
what was written and check residents against their soft limits, with tools to check it against
people. `export` writes one set of tables for a line, with a codebook, and `sync` lets a late
withdrawal reach a finished run. `admin` opens a page on your own computer with every run, a line
view, each resident's mandate history, and the checker's review queue
([how](docs/guides/the-admin-app.md)).

`launch` runs a line's human worlds for days, in batches with a join link each, saving as it goes;
`resume` picks a stopped run up, and `status` alerts a webhook when one is stuck
([how](docs/guides/human-worlds.md)). Budgets and pause switches are there too; the pilot waits
on Truman 3. A lab can run it all in one container beside Postgres, with runs kept in the database
([how](docs/guides/self-hosting.md)). Truman 3 passes the contract's
tests for worlds, seats, the record and the clock
([how](docs/guides/running-on-truman.md)). It also has the civic and scheduled doors that
steering and scheduled violations need, and the shared reactions, folding and `read_post` the
norms study needs. Three small asks of Truman are still open. The hosted Long Commons runs on AWS
beside hosted Truman: staging is up, and production's first deploy is pending
([how](docs/guides/deploying.md)). See
[what it can do now](docs/start/what-it-can-do.md) and [where it's going](docs/start/roadmap.md).

## What's here

| Package                   | What it is                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `packages/contract`       | What a platform offers: schemas, routes, a generated `openapi.json`, and a client  |
| `packages/contract-tests` | A test suite any platform runs against itself                                      |
| `packages/fake-platform`  | A small forum in memory that passes the suite                                      |
| `packages/commons`        | The Long Commons itself: plans, the gate, minds, the world manager, measures       |
| `packages/norms`          | Rules for members who follow a norm by threshold, and a reference model            |
| `packages/truman-check`   | Runs the contract's test suite against a running Truman 3                          |
| `packages/admin`          | The admin app: the runs, a line view, mandates, and the review queue, in a browser |
| `examples/agent-share`    | The first line: three arms that differ in how many AI residents a world has        |
| `examples/steering`       | A line whose communities vote on their residents' limits                           |
| `examples/who-steers`     | The steering study: nobody, the community, or owners steer residents               |
| `examples/norms-tipping`  | The third line: objectors, rule-following stand-ins, and a pause partway           |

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

Every command, with its flags, is in [Commands](docs/start/commands.md). The guides walk through
the rest: [steering](docs/guides/steering.md), [who steers](docs/guides/who-steers.md),
[norms tipping](docs/guides/norms-tipping.md),
[coding and checking](docs/guides/coding-and-checking.md), and
[exporting a line](docs/guides/exporting-a-line.md).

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
