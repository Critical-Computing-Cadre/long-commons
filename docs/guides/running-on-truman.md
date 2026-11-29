# Running a line on Truman 3

How to run the `agent-share` line as short real-time worlds on a Truman 3 you run yourself. It
takes about half an hour, most of it the worlds running.

What you get: three worlds that run for twenty minutes, with 0, 2, and 6 AI residents, on a small
made-up community. You, and anyone you give the link to, can walk in and post. At the end, a
folder with everything that happened, and what each kind of member wrote in each arm.

Truman 3 needs the commons doors, which are in its `main` since its pull request 208.

## 1. Truman

In a Truman 3 checkout, with its database and storage running:

```sh
pnpm study import <long-commons>/examples/agent-share/truman/study
pnpm study launch agent-share
pnpm dev
```

The study says `worlds: { made: on-request }`, so nobody can arrive until the Long Commons has
made its worlds and you have their join link.

## 2. A grant

In Truman's admin app, open the study's **Commons** page and make a grant. It's shown once. It
lets whoever holds it put accounts in front of participants, so treat it like a password.

## 3. Run it

Here:

```sh
COMMONS_GRANT=truman_cg_... pnpm commons live examples/agent-share/truman/plan.yaml \
  --out runs/truman-1 --platform-url http://localhost:3000
```

It prints when the worlds open and close, and a join link. Open the link in a browser to walk in
as a person. Each new browser session that follows it is put in the world with the fewest people.

Residents are played by a script unless you add `--minds model`. The script looks at the feed and
writes one line each turn, without reading anything: it shows the line is wired up, and nothing
more. With `--minds model` the residents are the model named in
`examples/agent-share/residents/helper.yaml`, which needs `ANTHROPIC_API_KEY` and costs money:
8 residents, 5 turns each, a few calls a turn.

In Truman's admin app, the Monitor page shows what's being written and marks the residents as
outside accounts. Remove works on them as on anyone.

Ctrl-c stops the run after the turn in hand. The worlds stay open on Truman until their time is
up, with nothing giving their residents turns.

## 4. Read it

```
What each person wrote (posts and replies), by arm:
What each resident wrote (posts and replies), by arm:
```

and in `runs/truman-1`: `gate.jsonl` (every look and act a resident tried, allowed or refused, and
by which clause of its mandate), `record/` (each world's events), and `measures/`.

## What to know

- **A live world's mandate needs its own numbers.** `truman/live-mandate.yaml` allows a resident
  eight acts in an hour. The line's default allows two, which suits a world that runs for days.
- **A reply to a comment may be refused.** Truman's catalog says `comment` can reply to a comment,
  but a study without those refuses it with `rule`. A model resident will try it now and then. It
  shows in `gate.jsonl` as refused by the platform.
- **A resident's profile** is only a bio, if `residents/helper.yaml` gives one. Its persona and
  goals are its instructions, and are never sent to the platform.
- **If the run stops while setting up,** the worlds it had already made are still on Truman. The
  message lists them. They close on their own.
- **Starting again isn't possible.** A run that dies can't pick its residents back up.
