# Running the Long Commons yourself

The Long Commons runs as one container beside Postgres, on a laptop or a server, with
`docker compose`. A lab can also go on with run folders and no database at all: everything here is
optional.

## Start it

You need Docker with compose. The database is Postgres 18, as compose sets it up; your own
Postgres needs to be 17 or later. From a copy of the repository:

```sh
cp .env.example .env     # then change the two passwords in .env
docker compose up -d --wait commons
```

That starts three things:

- **`postgres`**, the database. Its data is in the `postgres-data` volume.
- **`migrate`**, which runs once as the database's owner, adds any tables that are new, and sets
  out what the app's login can do.
- **`commons`**, the admin app on `http://127.0.0.1:5190/`, and the command line.

Every port is bound to 127.0.0.1, so other computers can't reach them.

## Run commands

Every command runs inside the `commons` container:

```sh
docker compose exec commons node packages/commons/src/cli.ts simulate examples/agent-share/plan.yaml --out demo-1
docker compose exec commons node packages/commons/src/cli.ts export demo-1 --out /tmp/demo-1
docker compose cp commons:/tmp/demo-1 ./demo-1-tables
```

A run named without a slash, such as `demo-1`, is kept in the database. A name with a slash, such
as `./demo-1`, is a folder. The admin app lists the database's runs.

## Two logins

- **The owner** (`commons`, with `POSTGRES_PASSWORD`) makes and changes tables. Only `migrate`
  uses it.
- **`commons_app`** (with `COMMONS_APP_PASSWORD`) reads and writes rows, and can't change tables.
  The app and every command use it, and refuse to run as the owner.

## After each update

```sh
git pull
docker compose build
docker compose up -d --wait commons
```

`migrate` runs again on the way up, and only adds things. But the `commons` container is made
again, and **a run started inside it (`launch`, `resume`) stops with it**. Nothing is lost: the run
was saved after its last turn. Resume each one once the container is up:

```sh
docker compose exec -d commons node packages/commons/src/cli.ts resume <run>
```

So update between runs where you can. Runs that start and resume on their own come with a worker
in Phase 5, part 3. Without compose, run `commons db migrate` with `DATABASE_OWNER_URL` and `COMMONS_APP_PASSWORD`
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

The app has no sign-in yet (that comes with labs and accounts). Don't open its port to the
internet. Reach it through an SSH tunnel:

```sh
ssh -L 5190:127.0.0.1:5190 <server>
# Then open http://localhost:5190/
```

or through a private network such as Tailscale. If the app is published on a port other than 5190,
set `COMMONS_PORT` in `.env`, so it answers to that port: it refuses any address it wasn't told.

See [ADR 28](../adr/0028-a-run-in-postgres.md) for why it's built this way.
