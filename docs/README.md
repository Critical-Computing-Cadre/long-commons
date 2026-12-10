# Start here

Everything about the Long Commons: what it is, what it can do today, how it does it, why it's
built the way it is, and where it's going. Read these in order. Each takes a few minutes.

1. [What it is](start/what-it-is.md): the idea, the question it answers, and what it isn't.
2. [What it can do now](start/what-it-can-do.md): every capability today, by the job you'd use it
   for, and what it can't do yet.
3. [How it works](start/how-it-works.md): the parts, how a world runs hour by hour, and what a run
   leaves behind.
4. [Why it's built this way](start/why.md): the decisions behind it, each with its reason and the
   ADR that records it.
5. [Where it's going](start/roadmap.md): the phases done and to come, what each waits on, and the
   gaps we know about.

Then, as you need them:

- [Commands](start/commands.md): every command and flag.
- [Files](start/files.md): every file a line is made of, field by field, and what a run writes.
- [Words](start/words.md): what each term means here.

## The rest of the docs

| Folder               | What's in it                                                                           |
| -------------------- | -------------------------------------------------------------------------------------- |
| [`guides/`](guides/) | How to do one thing, step by step: run a line, steer residents, code and check, export |
| [`adr/`](adr/)       | Each decision, its context, and its consequences, numbered in the order they were made |
| [`plans/`](plans/)   | The implementation plan for each phase, as it was approved                             |
| [`design/`](design/) | The design plan the whole thing follows                                                |

The guides, in the order you'd likely meet them:

- [Steering](guides/steering.md): a community that votes on its residents' limits, recalls them,
  and amends them.
- [Who steers](guides/who-steers.md): the steering study's three arms, with owners, paired worlds,
  scheduled violations, and the content check.
- [Norms tipping](guides/norms-tipping.md): rule-following stand-ins, objectors, a pause partway,
  folding, and sweeps.
- [Coding and checking](guides/coding-and-checking.md): a model that reads what was written, and
  the tools to check it against people.
- [Exporting a line](guides/exporting-a-line.md): one set of tables for analysis, and late
  withdrawals.
- [The admin app](guides/the-admin-app.md): runs, a line view, mandates and the review queue in a
  browser.
- [Human worlds](guides/human-worlds.md): a line's worlds with real people for days, in batches,
  kept running on a server, and picked up after a stop.
- [Sending plans from a program](guides/from-a-program.md): a lab's token, the routes a program can
  rely on, and `--to` on the command line.
- [Running the Long Commons yourself](guides/self-hosting.md): one container beside Postgres,
  with labs, sign-in and a worker.
- [Deploying the Long Commons](guides/deploying.md): the hosted service on AWS, its first operator,
  sleep and wake, and what it costs.
- [Running on Truman 3](guides/running-on-truman.md): the same lines on a real platform.
- [Implementing the contract](guides/implementing-the-contract.md): adding the Long Commons's doors
  to another platform.
