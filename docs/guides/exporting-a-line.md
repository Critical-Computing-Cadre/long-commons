# Exporting a line

How to turn a line's run folders into one set of tables an analyst can use, with a codebook, and
how to make sure nobody who withdrew is in them. See [ADR 22](../adr/0022-the-export-and-sync.md)
for why it works this way.

## Run, then export

```sh
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-1
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-2
pnpm commons export runs/who-1 runs/who-2 --out exports/who-steers
```

`export` takes any number of run folders of one line, and refuses folders of different lines. It
writes into the folder you name:

| File              | One row is                               |
| ----------------- | ---------------------------------------- |
| `worlds.csv`      | a world                                  |
| `members.csv`     | a resident's or a stand-in's seat        |
| `actions.csv`     | an event in a world's record             |
| `gate.csv`        | a look or act tried at the gate          |
| `mandates.csv`    | a version of a resident's mandate        |
| `votes.csv`       | a vote the Long Commons opened           |
| `amendments.csv`  | a proposal to change a resident's limits |
| `violations.csv`  | a scheduled violation                    |
| `codes.csv`       | an item a model coded                    |
| `checks.csv`      | a resident act the checker judged        |
| `beliefs.csv`     | a visit by a rule-following stand-in     |
| `measures/<run>/` | each run's measures, as it wrote them    |
| `codebook.md`     | what every column of every file means    |

Every row starts with the line, the plan's version, the world, its arm, its copy, its batch and
its mode, so any file joins to `worlds.csv` and can be analysed by world.

## Whose words go out

The plan says, as the study's consent allows:

```yaml
export: { words: stand-ins } # none, stand-ins (the default), or all
```

- The cast's words always go out. They're the line's own.
- Stand-ins' words go out unless the plan says `none`.
- Real participants' words go out only with `all`.
- Residents' words go out as the line's own in simulated worlds. In a world with real people they
  follow participants' rule, since a resident is a model that can quote what people wrote or the
  usernames they chose, and they go out from no world where someone withdrew.
- A withdrawn person's words never go out.

A row whose words were held back keeps everything else, with an empty `words` cell and
`wordsStatus: withheld`. A model's reasons in `codes.csv` and `checks.csv` count as words, since
they can quote what the model read. `shareable` says which rows may leave the lab.

`shareable` answers "may this row leave the lab?", for your data-sharing rules. With
`words: all`, the export holds the words of people who consented, as they wrote them, including
any names they wrote. Keep it as you keep any identifiable data.

Never in an export: model calls, which hold prompts with people's words and the usernames
residents saw; and the platform's raw payloads.

**Opening the files in a spreadsheet:** a text cell that begins with `=`, `+`, `-` or `@` has a `'`
put before it, so the spreadsheet can't run it as a formula. Read the files with a CSV reader, or
import them as text, rather than double-clicking them.

## Sync before you export

A person can withdraw after a run has ended. Before exporting a run with people in it, read its
record again:

```sh
pnpm commons sync runs/pilot-1 --platform-url https://your-platform
```

It reads every world's record from the start. Anyone who withdrew since, and anything removed on
the platform, then leaves every copy the run kept: the record, codes and checks (they keep their
categories), the coder's and checker's model calls, proposals and `review.csv`. The measure files
hold counts, and are kept as they were; if you counted by a coder's codes, those counts stay. It
names any sample CSV in the run folder whose items, or what they answer, are gone or removed,
every time it runs. Copies elsewhere, such as an earlier export, are yours to delete. `export`
reminds you to sync a run that had people in it.

A run on the in-memory fake platform can't be synced, since its platform is gone. Nobody can
withdraw from one either: its people are stand-ins.
