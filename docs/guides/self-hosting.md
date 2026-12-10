# Running the Long Commons yourself

The Long Commons runs as one container beside Postgres, on a laptop or a server, with
`docker compose`. A lab can also go on with run folders and no database at all: everything here is
optional.

The hosted Long Commons, Seahaven's service, runs on AWS instead. See
[Deploying the Long Commons](deploying.md).

## Start it

You need Docker with compose. The database is Postgres 18, as compose sets it up; your own
Postgres needs to be 17 or later. From a copy of the repository:

```sh
cp .env.example .env     # then change the two passwords in .env
docker compose up -d --wait commons worker runs
```

That starts five things:

- **`postgres`**, the database. Its data is in the `postgres-data` volume.
- **`migrate`**, which runs once as the database's owner, adds any tables that are new, and sets
  out what the app's login can do.
- **`commons`**, the admin app on `http://127.0.0.1:5190/`, and the command line.
- **`worker`**, which runs the simulations and sweeps labs ask for in the admin app, one at a
  time, with scripted minds: it never calls a model. For more at once, run more:
  `docker compose up -d --scale worker=2`. Two workers never take the same job (ADR 30).
- **`runs`**, the runs worker, `commons worker --runs`, which keeps the runs labs launch from the
  admin app going, for days (ADR 31). It holds every launched run at once, up to
  `COMMONS_MAX_RUNS` (20). Each run it holds uses 3 database connections, and the worker 5 more,
  so keep `COMMONS_MAX_RUNS` × 3 + 5, with the app and the other worker, under Postgres's
  `max_connections` (100 unless changed).

Every port is bound to 127.0.0.1, so other computers can't reach them.

## Make your lab

Everyone signs in to the admin app, and sees only their own lab's runs. Make your lab, with you as
its owner:

```sh
docker compose exec commons node packages/commons/src/cli.ts lab setup \
  --slug my-lab --name "My lab" --email you@example.org --person "Your name"
```

It prints your password once. Sign in with it at `http://127.0.0.1:5190/`.

**If you ran the Long Commons before there were labs,** its runs are in a lab called `local`, and
setup asks what to do with them. To move them into your lab, run setup as the database's owner,
with `--adopt-local`:

```sh
docker compose exec -e DATABASE_OWNER_URL=postgres://commons:<POSTGRES_PASSWORD>@postgres:5432/commons \
  commons node packages/commons/src/cli.ts lab setup \
  --slug my-lab --name "My lab" --email you@example.org --person "Your name" --adopt-local
```

Or say `--leave-local` to keep them where they are, reached with `--lab local`, and move them
later with `lab adopt-local my-lab` (as the owner, the same way).

## Add people

An owner adds people on the app's **Your lab** page, or on the server:

```sh
docker compose exec commons node packages/commons/src/cli.ts lab add my-lab \
  --email ana@example.org --person Ana --role editor
```

A new account's password is shown once, for you to pass on. There's no email yet, so a person who
forgets theirs asks you, and you print a new one:

```sh
docker compose exec commons node packages/commons/src/cli.ts account reset-password ana@example.org
```

That signs them out everywhere. A **viewer** reads the lab's runs; an **editor** also decides on
the review queue and pauses residents; an **owner** also manages who's in the lab.

`lab list` shows every lab. With more than one, say which a command means with `--lab my-lab`, or
set `COMMONS_LAB` once.

## Run commands

Every command runs inside the `commons` container:

```sh
docker compose exec commons node packages/commons/src/cli.ts simulate examples/agent-share/plan.yaml --out demo-1
docker compose exec commons node packages/commons/src/cli.ts export demo-1 --out /tmp/demo-1
docker compose cp commons:/tmp/demo-1 ./demo-1-tables
```

A run named without a slash, such as `demo-1`, is kept in the database, in your lab. A name with a
slash, such as `./demo-1`, is a folder. The admin app shows each lab's runs to its members.

## Two logins, and labs kept apart

- **The owner** (`commons`, with `POSTGRES_PASSWORD`) makes and changes tables. Only `migrate`
  uses it.
- **`commons_app`** (with `COMMONS_APP_PASSWORD`) reads and writes rows, and can't change tables.
  The app and every command use it, and refuse to run as the owner.

Postgres itself keeps each lab's rows apart: the app's login sees only the rows of the lab it's
working for, and none when it names none. That guards against a mistake in the app. It doesn't
guard against someone who has the database's passwords, so keep `.env` to yourself.

## After each update

```sh
git pull
docker compose build
docker compose up -d --wait commons worker
```

`migrate` runs again on the way up, and nearly always only adds things. A migration that the
running Long Commons can't work under says so in a line starting `-- stop-the-api:`; the one that
turned on labs is one. For those, let runs stop first: `docker compose stop commons`, then update. But the `commons` container is made
again, and **a run started inside it (`launch`, `resume`) stops with it**. Nothing is lost: the run
was saved after its last turn. Resume each one once the container is up:

```sh
docker compose exec -d commons node packages/commons/src/cli.ts resume <run>
```

So update between runs where you can. A job the worker had in hand when it stopped is taken
again from the start when it's back, and nothing half-made of it is kept.

Runs launched from the admin app need none of that. On a stop, `runs` lets each finish its turn
and save (compose gives it two minutes), and when it's back it takes every one again and resumes
it, making nothing twice. A run killed mid-turn loses that turn. A run taken three times in an
hour without saving waits for a person, who presses Carry on on its page.

Without compose, run `commons db migrate` with `DATABASE_OWNER_URL` and `COMMONS_APP_PASSWORD`
set.

## Keys, grants, and the host's keys

A lab that launches human worlds from the app keeps its model keys and its Truman grant in the Long
Commons, on its **Your lab** page (owners only). They're sealed with the server's key, so set one
before anyone saves a key:

```sh
openssl rand -base64 32    # put it in .env as COMMONS_SECRET_KEY=...
```

Keep it, and back it up apart from the database. Without it the app won't keep a key, and the
keys already kept can't be opened: owners have to paste them again. Changing it has the same
effect.

The other settings, all in `.env`:

- **`COMMONS_TRUMAN_URL`**: the Truman 3 address a grant gets when its owner leaves the address out.
- **`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`**: the host's keys. Self-hosted (no `HOSTED`), they pay
  for any model a lab has no key of its own for, as before. Hosted, they pay only within each lab's
  starter budget, and only as the next item says.
- **`COMMONS_HOST_PRICES`**: hosted, the host's price list: a file in the shape of a plan's
  `prices`, dollars per million tokens by model name. The host's keys pay only for models on it,
  only for Anthropic or for OpenAI at exactly `https://api.openai.com/v1` (never an address a plan
  names), and the starter budget is counted at these prices. Without it the host pays for nothing.

  ```yaml
  # host-prices.yaml
  claude-opus-5-5: { input: 15, output: 75 }
  ```

  It's a path inside the containers. The app needs it as well as `runs`, since Launch's sign-off
  says whose key will pay. Mount it into both with a `compose.override.yaml` beside `compose.yaml`,
  which compose reads by itself:

  ```yaml
  services:
    commons:
      volumes: ["./host-prices.yaml:/config/host-prices.yaml:ro"]
    runs:
      volumes: ["./host-prices.yaml:/config/host-prices.yaml:ro"]
  ```

  and set `COMMONS_HOST_PRICES=/config/host-prices.yaml`. A changed price counts from later calls.
- **`COMMONS_MAX_RUNS`**: the most runs one runs worker holds (20). More wait until one ends.

Hosted, a lab gets a starter budget of $5 on the host's keys when an operator approves it. The
operator changes it, or makes it no limit, on the **Operator** page, which also shows what each lab
has used and how many of its runs are going or stopped. A lab made with `lab setup` has no limit.
Several calls at once can go over a budget by a call or two. See ADR 31.

## Moving runs in and out

- **`import <dir> [--as <name>]`** copies a run folder into the database. Decisions typed into its
  `review.csv` come with it.
- **`export <run> --folder <dir>`** writes a run from the database as a run folder, with its
  `review.csv`. Nothing is locked in.

## Backups

Back the database up every day with `pg_dump`, and keep each backup 30 days:

```sh
docker compose exec -T postgres pg_dump -U commons -Fc commons > backups/commons-$(date +%F).dump
find backups -name 'commons-*.dump' -mtime +30 -delete
```

A lab may keep its backups for another period. Whatever it is, the consent form says it, since a
withdrawn person stays in the backups until then.

## When a person withdraws

- **The live data** loses their rows at the run's next save.
- **The tables** they were in are vacuumed straight after, so Postgres marks the space their rows
  took for reuse. The bytes may stay in the database's files until they're written over, and a
  vacuum can't clear rows another reader still has open until that reader is done.
- **The backups** keep them until the backups' period passes, 30 days unless the lab says
  otherwise.
- **Postgres's change log** is recycled by Postgres in the ordinary way.

## Reaching the admin app from another computer

The app needs sign-in, but its traffic isn't encrypted on its own. Don't open its port to the
internet without HTTPS in front of it. Reach it through an SSH tunnel:

```sh
ssh -L 5190:127.0.0.1:5190 <server>
# Then open http://localhost:5190/
```

or through a private network such as Tailscale, or behind a proxy that serves it over HTTPS and
adds the client's address to the end of `X-Forwarded-For` (nginx's `$proxy_add_x_forwarded_for`
does). The limit on sign-in tries counts that last address. With HTTPS in front, set `HOSTED=true` in
`.env`: the sign-in cookie is then sent over HTTPS only, and labs can apply to use your Long
Commons, for an operator to approve (`account operator <email>` makes you one). If the app is published on a port other than 5190,
set `COMMONS_PORT` in `.env`, so it answers to that port: it refuses any address it wasn't told.

See [ADR 28](../adr/0028-a-run-in-postgres.md),
[ADR 29](../adr/0029-labs-accounts-and-sign-in.md) and
[ADR 31](../adr/0031-lab-keys-and-launched-runs.md) for why it's built this way.
