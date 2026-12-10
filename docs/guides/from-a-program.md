# Sending plans from a program

How a script, a pipeline or another service uses a hosted Long Commons for a lab, with no one signed
in: upload a plan folder, ask for a sweep, wait, and download the files. It calls no model and
needs no keys, since a sweep runs on the fake platform (ADR 30). The decision is in
[ADR 32](../adr/0032-lab-tokens-and-promised-routes.md).

## Make a token

An owner of the lab opens Your lab, and under Tokens presses Make a token. Give it a name, such as
"Drew's model", and the least role it needs:

| Role   | Can                                          |
| ------ | -------------------------------------------- |
| viewer | read uploads, jobs, files and measures       |
| editor | also upload, and ask for simulations, sweeps |
| owner  | also read a sign-off, and ask for a launch   |

The value, which starts `lct_`, is shown once. Copy it then. Treat it like a password. It goes in the
`Authorization` header, never in an address. A lab's owners can revoke it on the same page, and the
next request is refused. Your lab shows when each token was last used.

```sh
export COMMONS="https://commons.example.org"   # the Long Commons's address
export COMMONS_TOKEN="lct_..."
curl -s -H "authorization: Bearer $COMMONS_TOKEN" "$COMMONS/api/token"
# { "lab": { "slug": "drews-lab", "name": "Drew's lab" }, "name": "Drew's model", "role": "editor" }
```

Everything below is under `$COMMONS/api/labs/<slug>/`. Write that as `$LAB`:

```sh
LAB="$COMMONS/api/labs/drews-lab"
```

## The promised routes

These seven are kept. Their paths, the fields named here and their status codes stay as they are.
Fields may be added, never removed or renamed, without a new ADR. Every error is
`{ "error": "<a line for a person>" }`. Other routes of the app may change, and a token can read
them only as its role allows.

| Route                           | Least role              | Answers                                                |
| ------------------------------- | ----------------------- | ------------------------------------------------------ |
| `POST /uploads`                 | editor                  | the upload: `id`, `checked`                            |
| `GET /uploads/:id`              | viewer                  | the same upload again                                  |
| `GET /uploads/:id/launch?path=` | owner                   | a plan's sign-off, with `refusals`                     |
| `POST /jobs`                    | editor; owner to launch | the job, or a 429 over the cap                         |
| `GET /jobs/:id`                 | viewer                  | the job: `id`, `kind`, `state`, `reason`, `run`, `log` |
| `GET /jobs/:id/files`           | viewer                  | a sweep's files: `[{ path, text }]`                    |
| `GET /runs/:run/measures`       | viewer                  | a run's measures: `[{ name, csv }]`                    |

### Upload a folder

`POST /uploads` takes `{ name, files: [{ path, text }] }`. Paths are relative. At most 200 files, 1 MB
a file and 5 MB in all, as in the app. A folder every path shares is taken off.

A program builds the JSON itself, since a shell is awkward at it:

```sh
curl -s -X POST "$LAB/uploads" \
  -H "authorization: Bearer $COMMONS_TOKEN" -H "content-type: application/json" \
  -d '{ "name": "norms", "files": [
        { "path": "sweep.yaml", "text": "..." },
        { "path": "plan.yaml",  "text": "..." } ] }'
```

It answers the upload: `id`, and `checked`, one entry for each plan and sweep with its `path`, its
`kind` (`plan` or `sweep`), its `problems` and its `warnings`, as `validate` gives them. A file with
problems is saved, and asking for it is a 400. `GET /uploads/:id` answers the same upload again.

### Ask for a job

`POST /jobs` takes `{ upload, kind, path, run? }`, where `kind` is `simulate`, `sweep` or `launch`,
and `path` is a file named in `checked`. A simulation or a launch needs `run`, the run's name on the
service. A sweep doesn't. A simulation or sweep must be a plan on the fake platform.

```sh
curl -s -X POST "$LAB/jobs" \
  -H "authorization: Bearer $COMMONS_TOKEN" -H "content-type: application/json" \
  -d '{ "upload": "<id>", "kind": "sweep", "path": "sweep.yaml" }'
```

It answers the job, with `state: "waiting"`. A launch needs an owner's token. A program should read
the sign-off first. The server checks the refusals again when it is asked, but it doesn't need the
sign-off to have been read:
`GET /uploads/:id/launch?path=pilot.yaml` lists everything that would refuse it in `refusals`
(empty means it can go), with the human worlds, the batches, who pays for each model, and the grant.

### Read a job

`GET /jobs/:id` answers `id`, `kind`, `state`, `reason` (null, or why it didn't finish), `run` (the
run's name, or null) and `log`. The `state` is one of `waiting`, `running`, `done`, `failed` or
`stopped`. A sweep or simulation ends `done` or `failed`. A launched run goes for days, and a
launch is read in the app.

When a sweep is `done`, `GET /jobs/:id/files` answers `[{ path, text }]`, with `steady.csv` among
them. For a simulation, `GET /runs/<run>/measures` answers `[{ name, csv }]`.

## The loop, as a script

It polls every 5 seconds, which is fine: a good token's requests aren't counted against any limit.

```sh
#!/bin/sh
set -eu
AUTH="authorization: Bearer $COMMONS_TOKEN"
LAB="$COMMONS/api/labs/$(curl -sf -H "$AUTH" "$COMMONS/api/token" | jq -r .lab.slug)"

# 1. Upload (upload.json is { name, files }).
UPLOAD=$(curl -sf -X POST "$LAB/uploads" -H "$AUTH" -H "content-type: application/json" \
  --data @upload.json | jq -r .id)

# 2. Ask for the sweep.
JOB=$(curl -sf -X POST "$LAB/jobs" -H "$AUTH" -H "content-type: application/json" \
  -d "{\"upload\":\"$UPLOAD\",\"kind\":\"sweep\",\"path\":\"sweep.yaml\"}" | jq -r .id)

# 3. Wait.
while :; do
  STATE=$(curl -sf -H "$AUTH" "$LAB/jobs/$JOB" | jq -r .state)
  case "$STATE" in done) break ;; failed|stopped) echo "The job $STATE" >&2; exit 1 ;; esac
  sleep 5
done

# 4. Download.
curl -sf -H "$AUTH" "$LAB/jobs/$JOB/files" | jq -r '.[] | select(.path=="steady.csv") | .text' > steady.csv
```

`curl -f` makes a refusal a failure. Without it, read the body: it is `{ "error": "..." }`.

## When it says 429

A lab has at most 10 jobs waiting at once, of every kind, from the app or a token. Jobs already
running don't count. Over that, `POST /jobs` answers 429 and `{ "error": "<lab> has 10 jobs waiting.
Ask again when some have started." }` (with the lab's own cap in place of 10). Wait, then ask
again. The operator can raise a lab's cap.

At the cap, asking for a run name that a waiting job already holds also gives the 429, not the
name-taken 400. A 429 can also come from a valid token sent from an address that has already sent
ten tokens that weren't valid in the last minute. Wait a minute.

## When it says 503

A 503 with the asleep page means the service is asleep. Ask its operator. Trying again won't wake
it. The same page can show for a minute while the service restarts.

## What a token can't do

- Sign in to the app, or reach `/api/me`, applying or the operator's routes.
- Reach another lab (a 404).
- Change who is in the lab, or its keys, or make or revoke tokens (403).
- Stop, End or answer a launched run, change a run's controls, or decide on the review queue (403).
  Those are a person's, in the app.
- Be sent along with a cookie: that is a 400.
- Work once revoked, or while its lab is pending (401, 403). A suspended lab's token reads and
  changes nothing.

A token's value appears nowhere after it is made: not in the list, a job or an export.

## The command line does all this

`commons sweep --to` is the ready-made client. It reads the token from `COMMONS_TOKEN`, so the token
never shows in the shell's history, and finds the lab from it.

```sh
export COMMONS_TOKEN="lct_..."
pnpm commons sweep examples/norms-tipping/sweep.yaml \
  --to https://commons.example.org --wait --out sweeps/first
ls sweeps/first    # steady.csv, and the sweep's other files
```

It uploads the sweep's folder, asks for the sweep, prints the job's page, and with `--wait` follows
the log until the job ends. It exits 0 on `done`, and 1 otherwise, with the reason. `--out` must not
exist yet. `--json` prints one object at the end and nothing else on stdout. See
[Commands](../start/commands.md#sending-to-a-hosted-long-commons).
