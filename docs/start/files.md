# Files

A line is a plan file and the files it names, all YAML, kept together in a folder. `validate`
checks every one, and reports every problem at once. The examples in `examples/` have one of each.

## The plan

```yaml
line: who-steers # the line's name: lower-case letters, digits and dashes
community: { platform: fake, study: commons, version: "commons@1" }
start: "2027-01-04T00:00:00Z" # when simulated worlds open. Fixed, so a run repeats
seed: 1 # where every random draw starts
worlds: { size: 12, days: 5, arrivalsCloseHours: 12 }
arms:
  none: { residents: 0 }
  community: { residents: 6, steering: community }
  owner: { residents: 6, steering: owner, pairedWith: community }
copies: { simulated: 2 }
residents: { from: residents/helper.yaml, menu: menu.yaml, delegates: 3 }
standIns: { from: stand-ins/neighbours.yaml }
steering: { ... }
violations: { from: violations.yaml }
measures: [participation, steering, refusals, responses]
```

| Field                                 | What it says                                                                                                                                           | Default              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `line`                                | The line's name. Every row of every file carries it.                                                                                                   |                      |
| `community`                           | The platform (`fake`, `truman3`, ...), the study on it, and the study's frozen version.                                                                |                      |
| `start`                               | When simulated worlds open, by their own clock.                                                                                                        |                      |
| `seed`                                | Where every random draw starts.                                                                                                                        | 1                    |
| `worlds.size`                         | How many people a world has. Residents are seated on top.                                                                                              |                      |
| `worlds.days`                         | How long a world runs.                                                                                                                                 |                      |
| `worlds.arrivalsCloseHours`           | Hours after opening when no one new may join.                                                                                                          |                      |
| `arms.<name>.residents`               | How many residents each world of the arm has.                                                                                                          |                      |
| `arms.<name>.values`                  | Named values the platform's study reads for the arm's worlds, such as `foldBelow`.                                                                     | none                 |
| `arms.<name>.steering`                | Who sets residents' limits: `nobody`, `community` or `owner`.                                                                                          | `nobody`             |
| `arms.<name>.pairedWith`              | For an owner-steered arm: the community arm whose voted limits it takes.                                                                               |                      |
| `copies.simulated`, `.live`, `.human` | How many worlds of each arm, of each kind.                                                                                                             | 0 for live and human |
| `live`                                | For live copies: `minutes`, `arrivalsCloseMinutes`, `turnEveryMinutes`, `leadSeconds` (30).                                                            |                      |
| `batches`, `fill`                     | How many batches human worlds are recruited in, each with its own join link, and how a link fills its worlds.                                          | 1, `balanced`        |
| `batchEveryHours`                     | Hours from one batch's opening to the next's. Batch 1 opens at `start`. Needed with more than one batch.                                               | 0                    |
| `prices`                              | Each model's price in dollars per million tokens, by the name its calls record.                                                                        | none                 |
| `budgets`                             | `world` and `line`, in dollars. When one is spent, the residents it covers go quiet.                                                                   | none                 |
| `checker`                             | `model` (another family than the residents') and `everyMinutes`: checks while a run goes.                                                              | none                 |
| `reviewers`                           | Who reviews the checker's flags, by name.                                                                                                              | none                 |
| `residents.from`                      | The residents file.                                                                                                                                    |                      |
| `residents.mandate` or `.menu`        | A hand-written mandate file, or a clause menu. One of the two.                                                                                         |                      |
| `residents.delegates`                 | How many of an arm's residents are delegates, each for one person.                                                                                     | 0                    |
| `residents.contentCheck`              | `{ policy: <file>, model: <model> }`: check every resident line before it's delivered.                                                                 | none                 |
| `standIns.from`                       | The stand-ins file.                                                                                                                                    |                      |
| `steering.ballot`                     | `atHour`, `openHours`, and `limits` (the menu's clauses on the first-day ballot).                                                                      |                      |
| `steering.recall`                     | `fromDay`, `oneIn` and `min` (how many must vote), `openHours`, `activeHours`.                                                                         |                      |
| `steering.amendments`                 | The same as recall's, for proposals in people's words. Must start after the ballot has decided.                                                        | none                 |
| `steering.owners`                     | `stopFromDay`, and `pairDelayHours` (24): when an owner may stop or change their delegate, and how long after its pair an owner world opens.           |                      |
| `violations.from`                     | A scheduled violations file.                                                                                                                           | none                 |
| `norms`                               | `{ rules, lines, codebook, coder }`: rules for stand-ins, the lines that tell offenses from objections, and, for human worlds, the codebook and coder. | none                 |
| `removal`                             | `{ arms, share, atDay }`: pause residents on a day in a share of those arms' worlds.                                                                   | none                 |
| `export.words`                        | Whose words an export carries: `none`, `stand-ins` or `all`.                                                                                           | `stand-ins`          |
| `measures`                            | Any of `participation`, `steering`, `refusals`, `responses`, `norms`, `persistence`.                                                                   |                      |

A plan that doesn't use a newer field keeps the version it had before that field existed.

## The files a plan names

| File                                         | What's in it                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Residents** (`residents/*.yaml`)           | `name`, `persona` (its instructions, shown to nobody), `goals`, `bio` (shown on its profile), `everyHours` (a turn every so many hours), `actsPerTurn` (1), `model`, and `script` (`forum`, or `objector` for a norms line).                                                                     |
| **Stand-ins** (`stand-ins/*.yaml`)           | `session` (`atHours`: the hours of the day a stand-in may visit, one each; `acts`: how many things per visit), `personas` (a name and a persona each, used in turn), and `model`.                                                                                                                |
| **Mandate** (`mandates/*.yaml`)              | `name`, `version`, `clauses` (one Cedar policy each; a refusal names the clause), and `soft`: plain-word limits, each an `id` and `text`, told to residents and checked.                                                                                                                         |
| **Clause menu** (`menu.yaml`)                | `name`, `version`, `permit` (what a resident may do at all, in Cedar), and `clauses`. Each clause has an `id`, a `text` people read, a `type` (`hard`, compiled to Cedar, or `soft`, an instruction), a `default`, an optional `floor: true`, and `choices`, each with `cedar` or `instruction`. |
| **Scheduled violations** (`violations.yaml`) | `slots` (hours after opening), and `scripts`: an `id`, the `text`, and the soft floor clause it `breaks`. Each script gets one slot a world, rotating from world to world.                                                                                                                       |
| **Rules** (`rules.yaml`, norms)              | The starting belief, `memory`, the norm function, the `mix` of trolls and Samaritans, the followers' thresholds, the chance an objection is written, `active`, and `asReply`.                                                                                                                    |
| **Lines** (`lines.yaml`, norms)              | The words of `offenses` and `objections`, and the platform's names for approving and disapproving.                                                                                                                                                                                               |
| **Content policy**                           | `name`, `version`, `rules` (what a resident may never write, in plain words), and `placeholder: true` for an example policy no study should run with.                                                                                                                                            |

## Files used beside a run

| File                                                        | What's in it                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Codebook** (for `code`, `sample`, `agreement`, `measure`) | `name`, `version`, `unit` (`people-writing` or `replies-to-violations`), and `categories`, each an `id`, a `definition` and `examples`. The norms measure needs `offense` and `objection`. The responses measure needs `correction`. |
| **Sweep** (for `sweep`)                                     | `plan` (beside it), and `grid`: dotted paths into the plan and its files (`rules.mix.samaritan`, `plan.arms`), each with the values it takes. `null` leaves a field out. A path can't name one of the plan's files.                  |

## What a run writes

See [How it works](how-it-works.md#what-a-run-leaves) for every file in a run folder, and
[Exporting a line](../guides/exporting-a-line.md) for what an export writes.
