# Commands

Run each as `pnpm commons <command>` from the repository's root. A command that fails prints
what's wrong and exits 1. Every example uses the fake platform, and costs nothing, unless it names
a model.

**Naming a model.** A flag that takes a model accepts:

- `script`: a free stand-in, for tests and dry runs;
- `anthropic:<name>`: needs `ANTHROPIC_API_KEY`;
- `openai-compatible:<name>` with `--base-url <url>`: for any endpoint that speaks OpenAI's chat
  API, including local models. Needs `OPENAI_API_KEY` if the endpoint wants one.

**Reaching a real platform.** A plan whose `community.platform` isn't `fake` needs
`--platform-url <url>`, and the study's commons grant in `COMMONS_GRANT`.

## Checking a plan

| Command           | What it does                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `validate <plan>` | Reads the plan and every file it names, and prints every problem at once, or `ok` with its version and how many worlds. Then any warnings. |
| `table <plan>`    | Prints every world the plan makes: key, arm, kind, people, residents, values, opening and closing.                                         |

## Running worlds

**`simulate <plan> --out <dir>`** runs the plan's simulated worlds on a moved clock, and writes the
run to a folder.

| Flag                      | What it's for                                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--minds script\|model`   | Who plays the members. `script` is the default. `model` uses the models named in the residents and stand-ins files. A norms line's stand-ins always follow its rules. |
| `--translator <model>`    | Needed for a line with amendments: who reads proposals as choices on the menu.                                                                                        |
| `--content-check <model>` | Needed for a line that checks residents' lines, unless the plan names the model.                                                                                      |
| `--platform-url <url>`    | For a plan on a real platform.                                                                                                                                        |

**`live <plan> --out <dir>`** runs the plan's live worlds in real time, and prints the link people
arrive through. Ctrl-c stops the run, writes what it has, and leaves the worlds open.

| Flag                      | What it's for                                                            |
| ------------------------- | ------------------------------------------------------------------------ |
| `--minds script\|model`   | Who plays the residents.                                                 |
| `--content-check <model>` | The content check's model. `script` is refused: live worlds face people. |
| `--platform-url <url>`    | For a plan on a real platform.                                           |

**`live`** saves the run as it goes. If it stops, `resume` picks it up.

**`launch <plan> --out <dir>`** runs the plan's human worlds for days, in batches. Without `--yes`
it prints the human worlds' table, with each one's batch and opening time, and stops: that's the
sign-off. With `--yes` it makes each batch an hour before it opens, prints its join link, and gives
residents turns until every world has closed. Ctrl-c stops it after the turn in hand. See
[Human worlds](../guides/human-worlds.md).

| Flag                                                         | What it's for                                                                                  |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `--yes`                                                      | Run it.                                                                                        |
| `--service`                                                  | With `--yes`: ready the run, make nothing, and print a systemd unit that runs and restarts it. |
| `--minds`, `--content-check`, `--platform-url`, `--base-url` | As for `live`. `script` is refused for the content check.                                      |

**`resume <dir> [--made-nothing | --made <id>] [--answer-only]`** picks up a live or launched run
that stopped. It carries on with the flags the run was started with, and refuses different ones.
It makes nothing twice. `--answer-only` records the answer and stops, for a service to carry on. If the run stopped while the platform was
making a world or a resident, it stops and asks (exit code 3): say `--made-nothing` if it isn't on
the platform, or `--made <id>` if it is, and the run removes it and makes it again.

**`end <run> [--yes] [--platform-url <url>]`** closes every world of a live or launched run on
the platform, for good, and measures the run. Without `--yes` it only lists the worlds it would
close. People in open worlds lose them, so it's for the research team to decide. It refuses a run
that's still going: stop it first. The platform's address is the one the run was started with,
unless `--platform-url` says.

**`status <dir> [--alert <url>] [--quiet-minutes 30]`** says whether a run is running, finished,
waiting for you, or quiet. It exits 0 for running or finished, 1 otherwise. With `--alert`, it
posts one line to a Slack-style webhook when the run isn't healthy. Run it from cron.

**`pause <dir> (--line | --world <key> | --resident <key>/<username>) [--why <text>] [--by <name>]`**
quiets residents of a running run from their next turn. **`unpause`**, with the same options,
undoes one pause; any other still holds. **`budget <dir> (--line | --world <key>) <dollars>`**
sets a budget by hand in place of the plan's. `status` lists flags waiting, budgets spent and every
pause, and `--alert` posts each once. See [Human worlds](../guides/human-worlds.md#safety-while-it-runs).

**`sweep <sweep> --out <dir> [--platform-url <url>]`** runs a norms line's plan at every point of
a grid, with scripted minds, and writes `steady.csv` (where each world ended up), `norms.csv` and
`points.jsonl`.

## Measuring

**`measure <dir> [--codebook <file>]...`** writes a run's measures into its folder and prints them
by arm. With a codebook, the norm and response measures count by its codes instead of fixed lines.

## Reading what was written

| Command                                                              | What it does                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code <dir> --codebook <file> --model <model> [--yes]`               | Codes people's words with a model, into `codes.jsonl`. Without `--yes`, it only says how many calls it would make.                                                                                                                                         |
| `sample <dir> --codebook <file> --out <file> [--n 100] [--seed <n>]` | Draws a blind sample, spread over arms, for two people to code, into a CSV.                                                                                                                                                                                |
| `agreement <dir> --codebook <file> --sample <file>`                  | Reports Cohen's kappa between the two people, and between the model and each, from a filled sample.                                                                                                                                                        |
| `check <dir> --model <model> [--yes]`                                | Judges residents' acts against their soft limits, with a model of another family than the residents'. Writes `checks.jsonl` and `review.csv`, and scores itself on the line's seeded breaches. Without `--yes`, it only says how many calls it would make. |

## Handing results on

| Command                             | What it does                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `export <dir>... --out <dir>`       | Writes one set of tables for a line from its run folders, with `codebook.md`. People's words go out only as the plan's `export.words` allows.                                                                                                                                      |
| `sync <dir> [--platform-url <url>]` | Reads a finished run's record again, so a later withdrawal, or something removed on the platform, reaches every copy the run kept. Measure files are counts, and are kept as they were. Run it before an export of a run with people. A run on the in-memory fake can't be synced. |

## Sending to a hosted Long Commons

`simulate`, `sweep` and `launch` take `--to <url>` to send the plan's folder to a hosted Long
Commons for a lab, instead of running it here. The lab's token is read from `COMMONS_TOKEN`, never
a flag, and the lab comes from the token. A plain `http://` address is refused except `localhost`,
`127.0.0.1` and `[::1]`. Flags that mean something only to a run here (`--minds`, `--platform-url`,
`--service`, `--translator`, `--content-check`) are refused with `--to`. Every file under the
folder goes, except paths with a part starting with `.` and `node_modules`, within the app's
limits. See [Sending plans from a program](../guides/from-a-program.md).

| Command                                                    | What it does                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sweep <sweep> --to <url> [--wait] [--out <dir>] [--json]` | Uploads the sweep's folder and asks for a sweep. With `--wait`, follows the job to `done`, `failed` or `stopped`, and with `--out` writes its files (`steady.csv` among them) into a folder that isn't there yet. |
| `simulate <plan> --to <url> --out <run> [--wait] [--json]` | The same for a simulation, as the run `<run>` on the service. With `--wait`, names the run's measures and where to read them.                                                                                     |
| `launch <plan> --to <url> --out <run> [--yes] [--json]`    | Uploads and prints the sign-off, refusals first, then exits 1 if any. With `--yes`, it prints the sign-off, and then asks for the launch and prints the run's page. It doesn't wait. Needs an owner's token.      |

`--wait` exits 0 when the job is `done`, and 1 otherwise, with the reason. `--json` prints one JSON
object at the end, `{ upload, job, state, reason, page, files?, signoff? }` (`signoff` is there for
`launch`), and nothing else on stdout; log lines go to stderr,
and a refusal is `{ "error": ... }` with exit 1.

## Runs in a database

With `DATABASE_URL` set, a run named without a slash (`who-1`) is kept in the database, and one
with a slash (`./who-1`, `runs/who-1`) is a folder. Without it, every run is a folder, as before.
See [Running the Long Commons yourself](../guides/self-hosting.md).

- **`db migrate`** brings the database up to date as its owner (`DATABASE_OWNER_URL`), and sets out
  what the app's login, `commons_app`, can do. `COMMONS_APP_PASSWORD` makes that login.
- **`import <dir> [--as <name>]`** copies a run folder into the database.
- **`export <run> --folder <dir>`** writes a run, from the database or a folder, as a run folder.
- **`worker`** runs the simulations and sweeps labs ask for in the admin app, one at a time, with
  scripted minds, until ctrl-c or SIGTERM. It stops at once, and the job in hand is taken again by
  the next worker. Compose runs it as its own service. See
  [ADR 30](../adr/0030-plans-uploaded-and-a-worker.md).
- **`worker --runs`** holds every run labs launch from the admin app at once, up to
  `COMMONS_MAX_RUNS` (20), each with its lab's grant and keys, or the host's keys within the lab's
  starter budget. It needs `COMMONS_SECRET_KEY`, and hosted, reads the host's price list from
  `COMMONS_HOST_PRICES`. On SIGTERM each run finishes its turn and saves, and the next runs worker
  resumes it. Compose runs it as the `runs` service. See
  [ADR 31](../adr/0031-lab-keys-and-launched-runs.md).
- **`--lab <lab>`**, on any command that names a database run, says which lab it's in.
  `COMMONS_LAB` says it once. Without either, it's the only lab, or `local` while there are none.
  With more than one lab, a command refuses to guess.

## Labs and accounts

On the server, with `DATABASE_URL` set. A new password is printed once, to pass on. See
[ADR 29](../adr/0029-labs-accounts-and-sign-in.md).

- **`lab setup --slug <lab> --name <name> --email <email> --person <name>`** makes an approved lab
  and its first owner. If there are runs from before labs, add `--adopt-local` to move them in (as
  `DATABASE_OWNER_URL`), or `--leave-local` to keep them under `--lab local`.
- **`lab adopt-local <lab>`** moves the runs from before labs into a lab that's there already, as
  `DATABASE_OWNER_URL`.
- **`lab add <lab> --email <email> --person <name> [--role owner|editor|viewer]`** adds someone,
  making their account if it's new. A viewer by default.
- **`lab list`** lists the labs and whether each is approved.
- **`lab approve|suspend|reinstate <lab>`.** A suspended lab's runs stop at their next save.
- **`account reset-password <email>`** prints a new password and signs them out everywhere.
- **`account operator <email> [--off]`** lets them approve labs on the Operator page.

## Seeing runs

**`admin [--runs <dir>] [--port 5190]`** opens the admin app on this computer only: the runs under
the folder (`runs/` by default), a line view, each resident's mandate history, the review queue,
and a plan's table. Build the app first with `pnpm --filter @long-commons/admin build`. Ctrl-c
stops it. With `DATABASE_URL` set, people sign in, and each sees their own lab's runs, uploads
plans and runs them through the worker. `HOSTED=true` is for a Long Commons behind HTTPS that labs may apply to. `--listen 0.0.0.0` and
`--allow-host <host:port>` are for running it in a container.

## Checks for contributors

```sh
pnpm install
pnpm check      # formatting and lint (Biome)
pnpm typecheck
pnpm test       # Vitest. No test calls a model or needs Truman 3
```
