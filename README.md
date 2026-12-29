# car-flip-tracker

Private web app for tracking cars from auction bid to sale: costs, loans and profit.

This is the skeleton: one page showing whether the API and database are healthy.

- `backend/`: FastAPI, SQLAlchemy 2, Alembic
- `frontend/`: React, TypeScript, Vite
- `docker-compose.yml`: `db` (Postgres), `api`, and `web` (nginx, serves the frontend and proxies `/api`)

## Setup

You need Git and Docker with Compose 2.24.4 or newer.

```sh
git clone https://github.com/BekScripts/car-flip-tracker.git
cd car-flip-tracker
cp .env.example .env
```

Edit `.env` and set `POSTGRES_PASSWORD`. `openssl rand -hex 32` prints a good one.

Postgres only reads the password when it first creates its data volume. Changing it in `.env` later
does not change it in the database.

## Run

```sh
docker compose up --build        # add -d to run in the background
```

Open <http://localhost:8080> (or your `WEB_PORT`). It should say "All systems healthy".

The app listens on 127.0.0.1 only, so other devices, including your phone, cannot reach it yet.
There is no login, so do not expose it as it is.

```sh
curl -i http://localhost:8080/api/health   # 200 when healthy, 503 when the database is down
docker compose logs -f                     # follow logs
docker compose down                        # stop, keeping the data
```

`docker compose down -v` also deletes the database volume and everything in it.

## Develop

Same `.env`, with hot reload for both the backend and the frontend:

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Open <http://localhost:5173>. This replaces the containers from the normal run and uses the same
database volume, so develop on a different machine from the server.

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
```

GitHub Actions runs the same checks on every pull request, plus `docker compose build`.

## Database migrations

The api container runs `alembic upgrade head` each time it starts. There are no migrations yet. To
create one after changing models, with the development stack running (`--user` lets the container
write the new file into your checkout):

```sh
dc exec --user "$(id -u):$(id -g)" api alembic revision --autogenerate -m "describe the change"
```
