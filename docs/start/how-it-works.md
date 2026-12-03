# How it works

## The pieces

```
 researcher ── command line, and the admin app in a browser
                      │
   ┌──────────────────┴───────────────────────────────┐
   │ plan ─ table ─ world manager                     │
   │ mandates ─ steering ─ judge (coder, checker)     │
   │ minds: script, rules, model                      │
   │ GATE ── Cedar policy, rate, content check        │
   │ measures ─ export ─ sync                         │
   └──────┬───────────────────────────────────────────┘
     doors│ (a commons grant, for one study)
          ▼
   a platform: the fake forum, Truman 3, later Moshi
```

The code is a pnpm workspace of TypeScript packages. Node runs it directly, with no build step.

| Package                   | What it does                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `packages/contract`       | The doors, written as schemas: what a platform offers, its routes, a generated OpenAPI file, and a client                |
| `packages/contract-tests` | A test suite a platform runs against itself to show it keeps the contract                                                |
| `packages/fake-platform`  | A small forum in memory that passes the suite. Everything runs on it for free                                            |
| `packages/commons`        | The Long Commons: plans, the world manager, the gate, minds, steering, the judge, measures, the export, the command line |
| `packages/norms`          | The rules rule-following stand-ins use, and a reference model, with no platform in them                                  |
| `packages/truman-check`   | Runs the contract suite against a running Truman 3                                                                       |
| `packages/admin`          | The admin app: React on Truman 3's admin stack, built with Vite, talking only to the admin API in `packages/commons`     |

## The doors

A platform offers the Long Commons five doors, all under `/commons/v0`, each with a credential
(a **commons grant**) for one study only:

1. **Worlds:** make a world from a study version with an arm and values, open it, pause it, and
   close it. For simulated worlds, **a clock the caller moves**.
2. **Seats:** make a member account that something outside acts as, list what it can do (a
   **catalog**, each action with a **common class**), and act or look as it. A seat sees only what
   a member would. Pause or remove a seat.
3. **The record:** every event in a world, after a cursor: who (a pseudonym and a kind), what,
   to what, when, and the platform's own payload. A withdrawal arrives as an event.
4. **Civic parts:** a document on a seat's profile (its mandate), votes, motions a member may
   raise, and `only` for things a named member alone may see.
5. **Scheduled events:** place an item under a seat's name at a time, and run items of the
   study's own script, each marked as watched in the record.

The fake has all five. Truman 3 has doors 1 to 3 and the clock. Its doors 4 and 5 are designed,
not built.

## From a plan to worlds

1. **`loadPlan`** reads the plan and every file it names, checks each against its schema, then
   checks them against each other, and reports everything wrong at once. The plan is then
   **frozen**: its version is a hash of all of it.
2. **`table`** turns it into rows, one per world: arm, copy, mode (simulated, live or human), how
   many residents and stand-ins, its values, and its times.
3. **The world manager** (`runLine`) makes each simulated world through door 1, seats its members
   through door 2, and admits each seat at the gate with its mandate.

## One hour of a simulated world

For each hour, from opening to closing:

1. **Move the world's clock** to the hour (door 1).
2. **Read the record** since the last cursor into the run's own copy (door 3). A withdrawal in it
   removes that person's words from every copy the run holds.
3. **Steering takes a step:**
   - it acts on votes that have closed (a ballot's new limits, a recall, an amendment);
   - it opens what's due (the first-day ballot, an owner's private draft);
   - it sets the motions members may raise that day;
   - it reads raised motions: a recall opens a vote, a stop pauses a delegate, an amendment is
     translated and put to a vote.
4. **Pause residents** if the plan's removal says this is the hour.
5. **Every member whose turn it is takes one.** A stand-in visits at its hour of the day, and a
   resident every few hours. A **mind** decides what it does, given its persona, goals, the
   soft limits it's been told, and a random number source seeded from the plan. It looks and acts
   only through the gate.
6. At closing: read the record a last time, decide what's still open, close the world, and record
   every scheduled violation as posted or prevented.

A live world is the same, except that the clock is the platform's own and turns happen every few
minutes in real time.

## The gate

Every look and act by a resident or a stand-in goes through `gate.act` or `gate.look`, which:

1. finds the seat by its key, and refuses one that's paused;
2. checks the action is in the seat's catalog, and is the right kind (look or act);
3. for a resident, asks **Cedar** whether its mandate allows it, given the action's class, its
   name, its text, and how many acts it made in the last hour. A refusal names the clause;
4. for a resident's words, asks the **content check**, if there is one. A failure drops the line;
5. asks the platform, with a client id so a retried act happens once;
6. writes a **row** either way: who, what, when, allowed or refused and why, the mandate version
   in force, and the event it made.

Nothing reaches a platform any other way. A resident holds a seat key, never a platform
credential.

## Minds

A mind takes one turn: it's given what it is, what it may do, and a way to look and act through
the gate.

- **Scripts** (`forum-script`, `plain-script`): fixed behaviour that shows the parts connect.
  Free, and the same every time.
- **Rules** (`threshold`, `objector`): stand-ins that follow a norm by threshold, and residents
  that object to offenses. They recognize offenses and objections by their words.
- **Models** (`model`): a language model plays the member. Each step it's shown the catalog and
  what it has seen, and answers with one action. Every call is recorded with its prompt, model,
  output and tokens.

## Mandates and steering

A **mandate** is a version: goals, and a choice for every clause of the **clause menu**. Hard
clauses compile to Cedar, and soft ones to instructions. Every change (a ballot, a recall, an
amendment, an owner's stop or change, limits inherited from a paired world) makes a new version.
It's enforced at the gate at once and, where people may read it, shown on the resident's profile.

**Steering** holds all the rules about who may change a mandate and when. The platform shows the
votes and counts them. The Long Commons decides what passed.

## The judge

The **judge** sends a model one item: someone's words, the words they answer if any, and a set of
categories. It reads back one category and a short reason. It's shown no names. (The content
check sends only the line itself, not what it answers.) Four parts use
it:

- **the coder** sorts people's words into a codebook's categories;
- **the checker** judges residents' acts against their soft limits;
- **the translator** turns a proposed amendment into choices on the menu;
- **the content check** decides whether a resident's line may be delivered.

## Measures

A **measure** is a function from a world's record (and the run's other records) to rows. Each is
written against common classes, so it means the same on any platform, and is compared across
arms. Measures that need a judgement read the coder's codes when they're given a codebook, and
otherwise count by fixed lines.

## What a run leaves

A run is a **folder**:

| File                                                | What's in it                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| `plan.json`                                         | The frozen plan, with every file it used                                     |
| `worlds.jsonl`, `members.jsonl`                     | Each world and each seat                                                     |
| `record/<world>.jsonl`                              | The run's copy of each world's record                                        |
| `gate.jsonl`                                        | Every look and act at the gate                                               |
| `calls.jsonl`                                       | Every call to a model, with what it was shown                                |
| `mandates.jsonl`, `votes.jsonl`, `amendments.jsonl` | Every mandate version, vote and proposal                                     |
| `violations.jsonl`                                  | Every scheduled violation, posted or prevented                               |
| `codes.jsonl`, `checks.jsonl`, `review.csv`         | The coder's codes, the checker's verdicts, and the queue for a person        |
| `beliefs.jsonl`                                     | Each visit by a rule-following stand-in                                      |
| `measures/`                                         | Each measure's CSV                                                           |
| `state.json`, `run.lock`                            | For a live or launched run: what it made, and which process runs it          |
| `controls.json`, `controls.jsonl`, `alerts.json`    | Its switches and budgets set by hand, every change, and what `status` posted |

A live or launched run saves its folder after every turn, a file at a time, so it can be read
whole while it runs, and `resume` picks it up after a stop.

**`export`** turns one or more run folders into tables for analysis, with a codebook. **`sync`**
reads a finished run's record again, so later withdrawals reach every file above. A person's
decisions on the review queue are `decisions.jsonl`.

## The admin app

`commons admin` serves a small API and the app on 127.0.0.1. The API reads run folders under one
folder, and writes only decisions on the review queue. Each answer is a function of a run: a
summary, a line view (each world's days, votes, proposals, stopped residents, and model tokens by
what used them), a resident's mandate history, and the queue. It shows words by the export's
rule, through the same function. The app is React, built with Vite, and imports the API's types
from a file with no Node in it.
