#!/usr/bin/env bash
# Deploy the last commit with scripts/deploy.sh into a throwaway production stack and check it from
# the outside. Uses its own clone, project name, port and database, and removes them at the end.
set -euo pipefail

email="owner@example.com"
password="$(openssl rand -hex 16)"
project="cft-stack-test-$$"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
url="http://localhost:$port"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tmp="$(mktemp -d)"
server="$tmp/server"

cleanup() {
  local status=$?
  if [ -f "$server/.env" ]; then
    cd "$server"
    [ "$status" -eq 0 ] || docker compose -p "$project" logs --no-color || true
    docker compose -p "$project" down --volumes --rmi local >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
  [ "$status" -eq 0 ] || echo "FAILED" >&2
}
trap cleanup EXIT

pass() { echo "ok: $*"; }

fail() {
  echo "Error: $*" >&2
  exit 1
}

commit() {
  git -C "$1" -c user.name=test -c user.email=test@example.com commit --quiet --allow-empty -m "$2"
}

# refuses <expected message> [command...]: the deploy must stop with this message.
refuses() {
  local expected="$1" output
  shift
  if output="$("$@" scripts/deploy.sh 2>&1)"; then
    fail "deploy.sh should have refused: $expected"
  fi
  grep -qF "$expected" <<<"$output" || fail "expected '$expected' but got: $output"
  pass "deploy refuses: $expected"
}

# request <expected status> <method> <path> [curl options...]: leaves the body in $tmp/body.
request() {
  local expected="$1" method="$2" path="$3" status
  shift 3
  status="$(curl --silent --show-error --noproxy '*' --max-time 10 --output "$tmp/body" \
    --write-out '%{http_code}' --request "$method" "$@" "$url$path")"
  [ "$status" = "$expected" ] || fail "$method $path returned $status, expected $expected"
  pass "$method $path returns $status"
}

echo "== A server checkout, with a local repository in the place of GitHub"
git init --quiet --bare --initial-branch=main "$tmp/origin.git"
git -C "$repo" push --quiet "$tmp/origin.git" HEAD:refs/heads/main
git clone --quiet "$tmp/origin.git" "$server"
cd "$server"

echo "== Refusals"
mkdir "$tmp/no-docker" "$tmp/old-compose"
for tool in bash dirname; do ln -s "$(command -v "$tool")" "$tmp/no-docker/$tool"; done
printf '#!/bin/sh\necho v2.24.3\n' >"$tmp/old-compose/docker"
chmod +x "$tmp/old-compose/docker"
refuses "Docker is not installed" env PATH="$tmp/no-docker"
refuses "Docker Compose is 2.24.3" env PATH="$tmp/old-compose:$PATH"
refuses ".env is missing"

cat >.env <<ENV
COMPOSE_PROJECT_NAME=$project
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
WEB_PORT=$port
APP_ORIGIN=$url
ENV
chmod 640 .env
refuses ".env is open to other users"
chmod 600 .env
git switch --quiet -c other
refuses "not main"
git switch --quiet main
echo change >>README.md
refuses "local changes"
git checkout --quiet README.md
commit . "Only on the server"
refuses "commits that are not on GitHub"
git reset --quiet --hard origin/main

echo "== First install"
scripts/deploy.sh

echo "== Only web publishes a port, and only on 127.0.0.1"
containers="$(docker compose ps --all --quiet)"
# shellcheck disable=SC2086 # one container ID per word
published="$(docker inspect --format '{{$service := index .Config.Labels "com.docker.compose.service"}}{{range $port, $bindings := .NetworkSettings.Ports}}{{range $bindings}}{{$service}} {{.HostIp}}:{{.HostPort}}->{{$port}} {{end}}{{end}}' $containers | sed '/^$/d; s/ $//')"
[ "$published" = "web 127.0.0.1:$port->80/tcp" ] || fail "published ports are: $published"
pass "$published"

echo "== Create a user"
# create-user only reads the password from a terminal, so give it one and type when asked.
EMAIL="$email" PASSWORD="$password" python3 - <<'PYTHON'
import os
import pty
import signal

password = os.environ.pop("PASSWORD").encode()
command = ["docker", "compose", "exec", "api", "python", "-m", "app.cli", "create-user"]
signal.alarm(60)
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], [*command, os.environ["EMAIL"]])

output = b""


def read() -> bool:
    global output
    try:
        chunk = os.read(terminal, 1024)
    except OSError:  # Linux reports the end this way
        chunk = b""
    output += chunk
    return bool(chunk)


for prompt in (b"New password: ", b"Repeat password: "):
    while prompt not in output:
        if not read():
            raise SystemExit(f"create-user stopped early: {output.decode()}")
    os.write(terminal, password + b"\n")
while read():
    pass
_, status = os.waitpid(pid, 0)
if status != 0:
    raise SystemExit(f"create-user failed: {output.decode()}")
if password in output:
    raise SystemExit("create-user showed the password")
PYTHON
pass "created $email"

echo "== Log in and out through the web port"
login="{\"email\": \"$email\", \"password\": \"$password\"}"
request 200 GET /
request 401 GET /api/auth/me
request 200 POST /api/auth/login --header "Origin: $url" --json "$login" --cookie-jar "$tmp/cookies"
request 200 GET /api/auth/me --cookie "$tmp/cookies"
grep -qF "\"$email\"" "$tmp/body" || fail "/api/auth/me returned $(cat "$tmp/body")"
request 204 POST /api/auth/logout --header "Origin: $url" --cookie "$tmp/cookies"
request 401 GET /api/auth/me --cookie "$tmp/cookies"

echo "== Update to a new commit, keeping the data"
git clone --quiet "$tmp/origin.git" "$tmp/laptop"
commit "$tmp/laptop" "A new version"
git -C "$tmp/laptop" push --quiet origin main
scripts/deploy.sh | tee "$tmp/output"
grep -qF "Deployed $(git -C "$tmp/laptop" rev-parse --short HEAD) A new version" "$tmp/output" ||
  fail "the new commit was not deployed"
request 200 POST /api/auth/login --header "Origin: $url" --json "$login"

echo "== Containers starting in the wrong order, which can happen after a reboot"
docker compose stop
docker start "$project-web-1" "$project-api-1"
for _ in $(seq 30); do
  restarts="$(docker inspect --format '{{.RestartCount}}' "$project-api-1")"
  [ "$restarts" -eq 0 ] || break
  sleep 1
done
[ "$restarts" -gt 0 ] || fail "api should have failed without its database and been restarted"
docker start "$project-db-1"
curl --fail --silent --show-error --noproxy '*' --output /dev/null --max-time 10 \
  --retry 30 --retry-delay 2 "$url/api/health" || fail "the app did not come back"
pass "the app came back by itself"

echo "== A broken app fails the deploy and shows why"
sed -i.bak 's|^APP_ORIGIN=.*|APP_ORIGIN=not-an-address|' .env && rm .env.bak
# It can never become healthy, so there is no need for the normal, longer wait.
refuses "APP_ORIGIN: Value error" env DEPLOY_WAIT_SECONDS=30

echo "All checks passed."
