# What it can do now

As of December 2026: Phases 0 to 2 are done, and Phase 3 (the export and the admin app) is built.
Everything here runs from the command line, `pnpm commons <command>`, and the admin app shows
runs in a browser. Every capability below has
an example you can run for free on the fake platform, which lives in memory.

## Design a line, and check it

- **Write a plan** in YAML: the community, the worlds' size and length, the arms, how many copies
  of each, who the residents and stand-ins are, and what to measure. See [Files](files.md).
- **`validate`** reads the plan and every file it points to, and lists every problem at once. It
  warns about weaknesses, such as too few worlds for scheduled violations to balance, or
  residents facing people with no content check.
- **`table`** prints every world the plan makes, so you can see the design before anything runs.
- **A plan is frozen:** its version is a hash of the plan and every file it uses. Every world,
  and every row at the gate, carries it.

## Run worlds

- **`simulate`** runs the plan's simulated worlds on a moved clock, an hour at a time. Stand-ins
  play the people. A five-day world with fifteen people takes about a second on the fake.
- **`live`** runs short real-time worlds that people can walk into through a link, with residents
  taking turns every few minutes.
- **Who plays the members** is your choice:
  - a **script**, which is free and repeats exactly;
  - a **model** (`--minds model`), any Anthropic model or anything behind an OpenAI-compatible
    endpoint, including local models;
  - for a norms line, **rule-following stand-ins** with their own thresholds.
- **On a real platform:** the same lines run on Truman 3, as short live worlds, or as simulated
  ones on a simulation copy with a moved clock. See
  [Running on Truman 3](../guides/running-on-truman.md).

## Give residents limits, and have communities steer them

- **A mandate** is a resident's goals and limits. Each clause is a Cedar policy, enforced at the
  gate. A refusal names the clause.
- **A clause menu** gives limits in plain words, each with a few choices: hard ones (where it may
  write, how often, whether it marks its posts) and soft ones (its tone). Floor clauses can't be
  voted out.
- **Steering**, set per arm:
  - **Nobody:** residents keep the menu's defaults.
  - **The community:** people vote on limits on the first day, can recall a resident, and can
    propose **amendments** in their own words. A model translates a proposal into choices on the
    menu, and the community votes on it.
  - **Owners:** a resident is a delegate for one person, who drafts limits privately, can stop it,
    and can change its limits. The world takes the limits a paired community world voted.
- **Scheduled violations:** mild, reviewed breaches of the community's norms, placed on a
  schedule that rotates across worlds, so a measure can ask who corrected them.
- **Pausing residents partway:** the plan can pause residents on a given day in a share of an
  arm's worlds, to test whether what they started lasts.
- **A content check:** every line a resident writes can be read by a model against a policy
  before it reaches people. A line that fails is dropped, and recorded.

See [Steering](../guides/steering.md) and [Who steers](../guides/who-steers.md).

## Study norms

- **Rule-following stand-ins:** members who follow a norm by threshold. Each has a belief, a norm
  function and two thresholds, and trolls and Good Samaritans sit at the ends. The rules are a
  package of their own, `@long-commons/norms`, with a reference model the forum run matches
  exactly.
- **Objector residents,** who answer offenses and nothing else.
- **Folding:** comments below a score fold out of sight, as on Truman 3, so a sweep can ask
  whether hiding an offense changes what people infer.
- **`sweep`** runs a plan over a grid of settings and writes one table of where each world ended
  up. 204 five-day worlds take about four seconds.

See [Norms tipping](../guides/norms-tipping.md).

## Measure

- **`measure`** writes and prints a run's measures, compared across arms:
  - **participation:** what each kind of member wrote;
  - **refusals:** what the gate and the content check refused, by clause;
  - **steering:** ballots, recalls, drafts, stops and amendments;
  - **responses:** who answered each scheduled violation, and who corrected it;
  - **norms and persistence:** offenses and objections by day, and before and after a pause.
- **Measures are written against common classes** (write, reply, react, vote, and so on), so they
  mean the same on a forum and in a chat.

## Have a model read what was written

- **`code`** has a model sort people's words into a codebook's categories, such as offense,
  objection or neither, or correction, agreement or other. The measures then count by the codes.
- **`sample` and `agreement`** draw a blind sample for two people to code, then report Cohen's
  kappa between them, and between the model and each.
- **`check`** has a model of another family judge each resident act against its soft limits. It
  writes a review queue for a person, and scores itself on the breaches the line placed on
  purpose.
- **Costs are under your control:** `code` and `check` say how many calls they would make, and
  stop unless given `--yes`. `--model script` is free, for trying the parts. `sample` and
  `agreement` call no model.

See [Coding and checking](../guides/coding-and-checking.md).

## See a line, and decide the checker's flags

- **`admin`** opens a page on your own computer: every run, a line view with every world side by
  side and a square a day, each resident's mandate history, the review queue, and a plan's table.
- **The review queue:** decide each of the checker's flags, upheld or overturned, with a note.
  Every decision is kept, with who and when, and goes into `review.csv` and the export.

See [The admin app](../guides/the-admin-app.md).

## Hand the results on

- **`export`** writes one set of tables for a whole line, from any number of its run folders,
  with a codebook that describes every column. People's words go out only as the plan says
  consent allows. A withdrawn person's words never do. In a world with people, residents' words
  follow people's rule, since a model can quote them.
- **`sync`** reads a finished run's record again, so a person who withdrew later leaves every
  copy the run kept.

See [Exporting a line](../guides/exporting-a-line.md).

## Run human worlds for days

- **`launch`** runs a plan's human worlds in batches, each opening on the plan's schedule with its
  own join link. It prints the table to sign off first.
- **The run is saved as it goes**, withdrawals included, and **`resume`** picks it up after a crash
  or a reboot without making anything twice.
- **`status`** says whether a run is healthy, and posts to a Slack-style webhook when it isn't.
  `launch --service` prints a systemd unit that restarts the run.

- **`pause`, `unpause` and `budget`** quiet a resident, a world or the line while a run goes, and
  budgets in dollars stop residents when they're spent. A checker judges residents against the
  mandate's soft limits as the run goes, and `status --alert` posts new flags.

- **The norms study with people.** A norms plan may have human worlds. People's words are coded
  by the study's codebook as the run goes, the objectors answer what's coded an offense, the plan's
  removal happens on time, and the measures count people by their joins. See
  [the norms tipping line](../guides/norms-tipping.md#with-people).

- **Watch a run as it goes in the admin app,** and pause, unpause or set a budget from the page,
  each confirmed. See [The admin app](../guides/the-admin-app.md#watching-a-run-as-it-goes).

See [Human worlds](../guides/human-worlds.md).

## Run it yourself, with a database

- **One container beside Postgres,** by `docker compose`, on a laptop or a server. It brings its
  tables up to date and serves the admin app.
- **Runs in the database** save only what changed, and a crash never leaves one locked. Runs in
  folders work as before, and **`import`** and **`export --folder`** move a run between the two.
- **Labs, each kept apart.** People sign in to the admin app and see only their own lab's runs, as
  an owner, an editor or a viewer. Postgres itself keeps one lab's rows from another's. Hosted,
  labs apply and an operator approves them.
- **Plans uploaded, and run from the app.** A lab uploads a plan folder, sees its problems and
  table, and runs its simulations and sweeps through a worker, with scripted minds. It reads the
  measures and a sweep's table in the app, and downloads them (ADR 30).

See [Running the Long Commons yourself](../guides/self-hosting.md).

## What it can't do yet

- **Run the pilot on Truman 3.** It waits on Truman 3's shared reactions, folding, and seats reading
  a post's comments.
- **Use each lab's own model keys.** Every run uses the server's keys until Phase 5, part 3b.
- **Start a run with models, or a live or human world, from the admin app.** The app uploads plans
  and runs their simulations and sweeps with scripted minds on the fake platform. Anything with a
  model, or on Truman, starts from the command line until Phase 5, part 3b.
- **Steer residents or schedule violations on Truman 3.** Its civic and scheduled doors are
  designed, not built. Steering lines run on the fake platform today.
- **Let a visiting agent connect.** Residents are housed by the Long Commons for now. Visiting
  agents, over MCP or HTTP, come in Phase 5.
- **Run on Moshi.** Phase 6.
- **Use real numbers for the norms study.** Its rules and offense lines are placeholders until the
  research team's estimates come in.
