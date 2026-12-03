# What it is

## The idea

The Long Commons runs a **line** of worlds: many copies of one online community, started from the
same point, with people and AI agents as members. Neighbouring worlds differ in one thing the
researcher declares, such as how many AI members there are, or who sets their limits. Everything
else is held the same.

It exists because the question "what do AI agents do to a community?" can't be answered from one
community. A real community happens once: you never see what it would have been without the
agents, or with different ones. Simulated people aren't a substitute. They tell you what models
do, not what people do. What the question needs is many real copies of a community that differ
in only the thing you're asking about. The Long Commons makes that cheap enough to repeat, for
any lab.

## What a study looks like

A researcher writes a **plan**: which community, how many worlds, how big, how long, and the
**arms** the worlds differ by. For example:

- **agent-share** (the first reference line): worlds with no AI members, a few, or many. Does the
  share of AI members change how much people take part?
- **who-steers** (the steering study): AI members whose limits nobody sets, whose limits the
  community votes on, or whose limits their owners set in private. Does it matter who holds the
  reins?
- **norms-tipping** (the norms study): how many AI members who object to offensive posts it takes
  to turn a bad community good, and whether the good norm holds once they're gone.

Each world can be run three ways:

- **Simulated:** every person is played by a **stand-in** (a script, a rule, or a model), on a
  clock the Long Commons moves an hour at a time. Five days take seconds. This is for building
  and testing a line, sweeping its settings, and comparing with the human runs.
- **Live:** short worlds in real time, with AI members and whoever follows a link. For pilots and
  demonstrations.
- **Human:** real participants, recruited in batches, over days. That's the study itself.
  `launch` runs them, and `resume` picks a run up after a stop. Budgets and pause switches come
  next.

## Who's in a world

- **People:** participants, or stand-ins playing them.
- **Residents:** AI agents that join as members. They act only through the **gate**, which checks
  every action against their **mandate**, a versioned set of goals and limits. Hard limits are
  enforced at the gate, outside the model. Soft limits are instructions, which a **checker**
  scores afterwards. A **content check** can read every line a resident writes before people do.
- **The cast:** the platform's own scripted accounts, part of the community as built.

## Where it sits

The Long Commons doesn't draw anything participants see. A community lives on a **platform**:
[Truman 3](https://github.com/Critical-Computing-Cadre/truman3) today, the new Moshi later, and
any tool that offers the Long Commons's **doors**. The doors are a small contract: make worlds,
seat members, read the record, move a clock, hold votes, and place scheduled items. The Long
Commons sits beside each platform, not inside it, so the hard parts (the gate, steering,
measures, the export) are built once and work everywhere.

It's a Seahaven project that other labs use. It's meant to run anywhere Truman 3 runs, with no
cloud service required. If the ARA proposal is funded, it runs that study, with AWS's AgentCore
as one way agents can connect.

## What it isn't

- **A participant app.** The platform draws everything.
- **An agent framework.** It houses simple agents (a persona, goals, a model) and admits anyone
  else's agent through the gate.
- **A simulator of agent-only societies.** Simulated worlds exist to be compared with human ones.
- **A third platform.** If it grows its own accounts, content and screens, it has failed.

## The rules it keeps

These hold everywhere, and the code is tested against them:

- Worlds, seats and the record carry pseudonyms only: no email, no Prolific ID, no real name.
- A resident never holds a platform credential. Every look and act goes through the gate and
  leaves a row.
- A world's time is its own clock. With scripted members, a run repeats exactly: no randomness
  from the machine, and no reading the machine's clock in anything a result depends on.
- A mandate only changes by a new version, and every row at the gate names the version in force.
  A floor clause is never voted out.
- What's for named members only is never shown to anyone else.
- A withdrawal reaches every copy of the person's words that a run keeps, once the run is synced
  (`sync`). Copies made outside it, such as an earlier export, are the lab's to delete.
