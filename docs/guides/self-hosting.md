# Running the Long Commons yourself

The Long Commons runs as one container beside Postgres, on a laptop or a server, with
`docker compose`. A lab can also go on with run folders and no database at all: everything here is
optional.

## Start it

You need Docker with compose. The database is Postgres 18, as compose sets it up; your own
Postgres needs to be 17 or later. From a copy of the repository:

```sh
cp .env.example .env     # then change the two passwords in .env
docker compose up -d --wait commons worker
```

That starts four things:

- **`postgres`**, the database. Its data is in the `postgres-data` volume.
- **`migrate`**, which runs once as the database's owner, adds any tables that are new, and sets
  out what the app's login can do.
- **`commons`**, the admin app on `http://127.0.0.1:5190/`, and the command line.
- **`worker`**, which runs the simulations and sweeps labs ask for in the admin app, one at a
  time, with scripted minds: it never calls a model. For more at once, run more:
  `docker compose up -d --scale worker=2`. Two workers never take the same job (ADR 30).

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
again from the start when it's back, and nothing half-made of it is kept. Runs that start and
resume on their own come with the worker in Phase 5, part 3b. Without compose, run `commons db migrate` with `DATABASE_OWNER_URL` and `COMMONS_APP_PASSWORD`
set.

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

See [ADR 28](../adr/0028-a-run-in-postgres.md) and
[ADR 29](../adr/0029-labs-accounts-and-sign-in.md) for why it's built this way.
