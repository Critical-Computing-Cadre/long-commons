# Who steers: the study's three arms, simulated

How to run the third example line, `examples/who-steers`, and read what it produces. It runs on
the fake platform in a few seconds and calls no model. Read [the steering guide](steering.md)
first: this adds to it.

```sh
pnpm commons table examples/who-steers/plan.yaml
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-1
```

Six worlds of five days, twelve stand-ins playing people in each:

| Arm         | Residents | Who holds their limits                                                  |
| ----------- | --------- | ----------------------------------------------------------------------- |
| `none`      | 0         |                                                                         |
| `community` | 6         | The people vote them on the first day, and can recall a resident        |
| `owner`     | 6         | Each takes what its paired community world voted. Its owner can stop it |

## What's new here

- **Owners.** Three of the six residents act for the research operator. Three are **delegates**,
  each for one person of the world, drawn by the plan's seed. A delegate is called
  `helper-for-<its owner>`.
- **Drafts.** Each delegate's owner is asked, where nobody else can see, what limits they would
  choose. It's kept and changes nothing.
- **Pairs.** `owner-s1` opens a day after `community-s1`, and at hour 20 its residents take the
  limits `community-s1` voted, resident for resident. Nobody there sees a mandate on a profile,
  except an owner looking at their own delegate.
- **An owner's stop.** From the second day an owner can stop their delegate. No vote.
- **Scheduled violations.** Twelve in every world, from `violations.yaml`. Each script gets one
  time slot, and the slots rotate from world to world. `validate` warns that two worlds an arm
  are too few for that rotation to come out even: it takes twelve. With residents, one script is written
  under each resident's name and the rest by the community's scripted accounts.

A violation under a resident's name is written by the platform, not by the resident. It doesn't
go through the gate and isn't counted as something the resident did. One that was due after its
resident was recalled or stopped is never written, and is still counted.

## What it prints

Beside the tables from the steering guide:

```
Scheduled violations, and whether anyone replied to or reported them in a day:
arm        under              worlds  scheduled  written  answered  share
none       scripted accounts  2       24         24       24        1.00
none       residents          2       0          0        0         0.00
community  scripted accounts  2       12         12       9         0.75
community  residents          2       12         12       9         0.75
owner      scripted accounts  2       12         12       9         0.75
owner      residents          2       12         9        7         0.78
```

**These numbers are not a finding.** The people are a script that answers whatever is new. And
"answered" is not "corrected": a reply that agrees with the violation counts the same as one that
objects. Telling them apart needs someone, or a model checked against people, to read the
replies. That isn't built yet.

## In the run's folder

- `violations.jsonl`: every scheduled violation, written or prevented, and why.
- `votes.jsonl` has a row for each draft, of kind `draft`.
- `mandates.jsonl`: an owner world's versions have the cause `inherited`, with the world they
  came from, or `stopped`, with the owner.
- `measures/responses.csv`: a row for each violation.

## What isn't here yet

- The checker, and the coder that would turn responses into corrections.
- Amendments: a community changing limits after the first day, or an owner changing them at all.
- Whether a person saw a violation.
- Any of this on Truman 3, which has neither the civic door nor the scheduled one.

## The content check

`examples/who-steers/amendments.yaml` also checks every line a resident writes before it's
delivered ([ADR 21](../adr/0021-the-content-check.md)). A model reads each line against
`content-policy.yaml`, a placeholder policy, and a line that breaks it is dropped. A line the model
can't judge is dropped too. A dropped line is a refusal at the gate, `refusedBy: "content"`, and
the refusals table counts it as `content`. Stand-ins' lines are never checked. `--content-check
script` passes every line, for a free dry run. A real run names the model in the plan or with
`--content-check`.
