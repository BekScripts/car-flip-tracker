# car-flip-tracker

Private web app for tracking cars from auction bid to sale: costs, loans and profit.

It runs on a home server and is used mostly from a phone. There is no public sign-up: users are
created from the command line (see Create your user). The API docs are at `/api/docs` in the
development setup (see Develop).

- `backend/`: FastAPI, SQLAlchemy 2, Alembic
- `frontend/`: React, TypeScript, Vite, wouter for routing
- `docker-compose.yml`: `db` (Postgres), `api`, and `web` (nginx, serves the frontend and proxies `/api`)
- `docker-compose.tailscale.yml` and `tailscale/`: only on the server, give the app its own Tailscale
  machine and HTTPS address, with no port open on the server

## Setup

You need Git and Docker with Compose 2.24.4 or newer.

```sh
git clone https://github.com/BekScripts/car-flip-tracker.git
cd car-flip-tracker
cp .env.example .env
```

Edit `.env`:

- Set `POSTGRES_PASSWORD`. `openssl rand -hex 32` prints a good one.
- Set `APP_ORIGIN` to the exact address you will open in the browser. The default matches
  `WEB_PORT=8080`; if you change the port, change both. Logging in from any other address fails,
  including `http://127.0.0.1:8080` when it is set to `http://localhost:8080`.
- Set `APP_TIMEZONE` to where the business is, if not New York. It decides what "today" is, as a
  name like `America/Chicago`.

Postgres only reads the password when it first creates its data volume. Changing it in `.env` later
does not change it in the database.

## Run

```sh
docker compose up --build        # add -d to run in the background
```

Open <http://localhost:8080> (or your `APP_ORIGIN`). You should see the login page.

### Create your user

With the app running, in another terminal:

```sh
docker compose exec api python -m app.cli create-user you@example.com
```

It asks for a password of at least 12 characters, without showing it. Then log in on the web page.
You stay logged in for 30 days after you last used the app.

### Reset the password

```sh
docker compose exec api python -m app.cli reset-password you@example.com
```

This also logs that user out on every device and lifts any login lockout. After 5 failed logins for
an email within 15 minutes, logging in with it is blocked until the 15 minutes have passed.

### Access from other devices

The app listens on 127.0.0.1 only, so other devices cannot reach it directly. To install it on the
home server and use it from your phone, follow [docs/server-setup.md](docs/server-setup.md). There
the app joins your [Tailscale](https://tailscale.com) network as its own machine, with its own HTTPS
address, and opens no port on the server. The guide also sets up the nightly encrypted backups and
explains how to restore one.

### Add to the home screen

The app has a web manifest and icons, so a phone can add it to its home screen and open it without
the browser bars: in Safari, Share, then Add to Home Screen; in Chrome, the menu, then Add to Home
screen or Install app. Chrome only offers to install it over HTTPS, or on `localhost`.

### Download your data

Under Business, then Downloads, pick a year and download the files for the accountant: the cars sold
with their costs and profit, the overhead, and every transaction, as CSV files that open in Excel,
Numbers and Google Sheets. All data downloads everything you entered as one JSON file, to keep a copy
or move it to another app. It has no password and nothing else about logging in. It lists your photos
and PDFs, but the files themselves are not in it. What each file holds is in "Exports" in
[docs/domain.md](docs/domain.md).

### Photos and PDFs

Expenses can have photos and PDFs, and cars can have photos. They are in the Docker volume `files`, and
their rows are in the database. Adding them is off until `backup-status/` shows a backup, a restore test
and a proof that backups with files restore. On the server, `scripts/files-release-check.sh` makes that
proof: see "Photos and PDFs" in [docs/server-setup.md](docs/server-setup.md). In the development setup
adding is always on. The limits are in "Files" in [docs/domain.md](docs/domain.md).

Each start removes what unfinished uploads and deletions left behind. You can also run it by hand:

```sh
docker compose exec api python -m app.cli clean-files
```

It never removes a file that the database names. With more than 25 files without a row it removes none
of them, because the database could be the wrong one, and says how many there are. If the numbers it
shows are right, run it again with `--remove` and exactly that number.

### Useful commands

```sh
curl -i http://localhost:8080/api/health   # 200 when healthy, 503 when the database is down
docker compose logs -f                     # follow logs
docker compose down                        # stop, keeping the data
```

`docker compose down -v` also deletes the volumes with the database and the files, and everything in
them.

## Develop

Same `.env`, with hot reload for both the backend and the frontend:

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Open <http://localhost:5173>. The development setup sets `APP_ORIGIN` to this address by itself, and
serves the API docs at <http://localhost:5173/api/docs>. This replaces the containers from the normal run and uses the same
database volume, so develop on a different machine from the server.

Every shared component (buttons, list rows, stats, sheets, form fields, toasts and so on) is shown
with made-up data at <http://localhost:5173/dev/components>, linked from the More screen. That page
is only in the development setup. Build new screens from these components, and add a new one there.

After changing dependencies, run the command again with `--renew-anon-volumes` so the web container
picks up the new packages.

## Test

With the development stack running, in another terminal:

```sh
alias dc='docker compose -f docker-compose.yml -f docker-compose.dev.yml'

# Backend, against the real Postgres container
dc exec api ruff check .
dc exec api ruff format --check .
dc exec api pytest

# Frontend
dc exec web npm run lint
dc exec web npm run typecheck
dc exec web npm test
docker compose build web          # type check and production build

# Scripts
docker run --rm -v "$PWD:/mnt:ro" koalaman/shellcheck:v0.11.0 scripts/*
scripts/test-issue.sh             # needs jq, but no Docker and no GitHub login
scripts/test-stack.sh             # needs python3 and curl, but not the development stack
scripts/test-backup.sh            # the same, on Linux only
```

`scripts/test-stack.sh` deploys your last commit with `scripts/deploy.sh` as a separate production
stack, logs in and out and adds photos through the web port, checks that an update without a proven backup is refused
and changes nothing, and removes everything it made.

`scripts/test-backup.sh` does the same with a local S3 server in place of the backup storage. It backs
up, restores, runs the restore test and replaces the live database, with made-up photos and PDFs, and
compares every row and byte. It also damages backups, stops the scripts halfway, runs
`scripts/files-release-check.sh`, and checks that failures are reported. In CI it also installs the
backup timers and runs them once.

The backend tests use their own database, named after `POSTGRES_DB` with `_test` added. They delete
and recreate it on every run, and refuse to run on a database whose name does not end in `_test`.

`scripts/test-issue.sh` checks with a fake `gh` that agents only get work from the owner of this
repository.

GitHub Actions runs the same checks, plus `docker compose build`, in seven jobs: on every push to a
pull request, and on `main` after a merge. That is free, so on your own machine only run the checks of
the part you changed, once before the pull request. Leave the stack and backup tests to GitHub, unless
you need them to find out what is wrong.

## Design

New screens follow the design guide in [docs/design/](docs/design/README.md): the rules in
[system.md](docs/design/system.md), and the shared parts on the component page, at
<http://localhost:5173/dev/components> in the development setup.

## Database migrations

The api container runs `alembic upgrade head` each time it starts. The models are in
`backend/app/models/`, one file per area, and are imported from `app.models`. To
create a migration after changing models, with the development stack running (`--user` lets the container
write the new file into your checkout):

```sh
dc exec --user "$(id -u):$(id -g)" api alembic revision --autogenerate -m "describe the change"
```
