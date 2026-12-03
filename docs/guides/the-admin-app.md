# The admin app

A page in your browser that shows a line's runs, every world side by side, each resident's
mandate history, and the checker's review queue, where you decide its flags. It runs on your own
computer, reads the run folders under one folder, and writes only your decisions. See
[ADR 23](../adr/0023-the-admin-app.md) for why it's built this way.

## Open it

Build the app once, then open it on the folder your runs are in:

```sh
pnpm --filter @long-commons/admin build
pnpm commons simulate examples/who-steers/plan.yaml --out runs/who-1
pnpm commons check runs/who-1 --model script --yes
pnpm commons admin --runs runs
```

`check --model script` is free, and sends every resident act to the review queue as borderline,
so you can try the queue without paying for a model. A real checker sends only what it flags.

It prints an address such as `http://127.0.0.1:5190/`. Open it. Ctrl-c stops it. It listens only
on this computer, and has no login. It answers only to its own address, and takes a decision only
from its own page, so another website open in your browser can't read it or decide for you. Anyone
with an account on this computer can still reach it.

If it says the app isn't built, build it and reload the page.

A run that's still going (`live` or `launch`) saves after every turn, a file at a time, so the app
reads it whole. Reload to see the latest.

## The pages

- **Runs:** every run folder under `runs/`. Each shows its line, its plan's version, how many
  worlds, what kinds, whether a model coded or checked it, and how many of the checker's flags
  wait for a decision.
- **A run's line view:** every world side by side, grouped by arm. Each day is a square, darker
  for more posts and replies. Hover over one, or use a screen reader, for its numbers: people,
  stand-ins and residents active, and what was refused. Beside each world are its votes and what
  came of them, its proposals, how many residents were stopped, and the model tokens it used,
  by what used them.
- **A world:** its days as numbers, and each resident's mandate history, with every version, what
  changed it (start, ballot, recall, amendment, an owner), when, and which limits it changed.
- **The review queue:** the checker's breaches and borderlines. Each shows the world, the resident,
  the mandate in force, what the resident wrote, and the checker's reason. Decide whether it
  broke the limit. The first time, the page asks your name, and every decision you make records it
  with the time. A second decision on the same flag doesn't erase the first; the newest is in
  force. `review.csv` and the export carry your decisions. A note on a flag is emptied, as the
  checker's reason is, if someone the checker was shown later withdraws.

  You can still write `upheld` or `overturned` into `review.csv`'s `decision` column by hand. Each
  counts as a decision by `review.csv`, on a flag nobody has decided in the app. Any other word you
  write there is kept in the file, but isn't counted. Decisions are added a line at a time, so a
  `check`, `code` or `sync` running on the same run doesn't lose them.
- **A plan's table:** give a plan's path under the same folder, and see its problems, its
  warnings, and every world it would make, as `validate` and `table` print them.

## What it won't show

Words follow the export's rule. A participant's words, and a resident's words in a world with
people, show only where the plan's `export.words` lets them out, and a withdrawn person's never.
A flag whose words are held back says so.

## For development

Run the API and the app's development server side by side:

```sh
pnpm commons admin --runs runs           # the API, on 127.0.0.1:5190
pnpm --filter @long-commons/admin dev    # the app, on 127.0.0.1:5191, asking the API for /api
```
