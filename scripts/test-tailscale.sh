#!/usr/bin/env bash
# Deploy the last commit with docker-compose.tailscale.yml turned on, without a real auth key, into a
# throwaway stack, and check what can be checked without joining a tailnet. Uses its own clone,
# project name and volumes, and removes them at the end.
set -euo pipefail

project="cft-tailscale-test-$$"
volume="$project-tailscale-state"
# Not a real key. Tailscale refuses it, and it must never show up in any output.
fake_key="tskey-auth-kTEST$(openssl rand -hex 8)-$(openssl rand -hex 16)"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Compose takes the shell's values over those in .env, so an exported one could reach another stack.
# shellcheck disable=SC2046 # one name per word
unset DEPLOY_WITHOUT_BACKUPS $(compgen -v COMPOSE_) \
  $(sed -n 's/^#\{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$repo/.env.example")
tmp="$(mktemp -d)"
server="$tmp/server"

cleanup() {
  local status=$?
  if [ -f "$server/.env" ]; then
    cd "$server"
    [ "$status" -eq 0 ] || docker compose -p "$project" logs --no-color || true
    docker compose -p "$project" down --volumes --rmi local >/dev/null 2>&1 || true
  fi
  docker volume rm "$volume" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  [ "$status" -eq 0 ] || echo "FAILED" >&2
}
trap cleanup EXIT

pass() { echo "ok: $*"; }

fail() {
  echo "Error: $*" >&2
  exit 1
}

# The app answers where Tailscale sends requests: http://127.0.0.1:80 in the shared network.
reachable() {
  local attempt
  for attempt in $(seq 30); do
    docker compose exec -T tailscale wget -q -T 5 -O /dev/null http://127.0.0.1/api/health \
      </dev/null 2>/dev/null && return 0
    [ "$attempt" -eq 30 ] || sleep 2
  done
  fail "the app cannot be reached from the tailscale container $1"
}

echo "== The serve config: HTTPS on 443 to nginx, and Funnel off"
python3 - "$repo/tailscale/serve.json" <<'PYTHON'
import json
import sys

config = json.load(open(sys.argv[1]))
assert set(config) == {"TCP", "Web", "AllowFunnel"}, config
assert config["TCP"] == {"443": {"HTTPS": True}}, config["TCP"]
assert config["Web"] == {
    "${TS_CERT_DOMAIN}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:80"}}}
}, config["Web"]
assert config["AllowFunnel"] == {"${TS_CERT_DOMAIN}:443": False}, config["AllowFunnel"]
PYTHON
pass "serve.json is valid, and says Funnel is off"

echo "== A server checkout, with a local repository in the place of GitHub"
git init --quiet --bare --initial-branch=main "$tmp/origin.git"
git -C "$repo" push --quiet "$tmp/origin.git" HEAD:refs/heads/main
git clone --quiet "$tmp/origin.git" "$server"
cd "$server"
cat >.env <<ENV
COMPOSE_PROJECT_NAME=$project
COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
APP_ORIGIN=https://cft-test.example.ts.net
TS_HOSTNAME=cft-test-$$
ENV
chmod 600 .env

echo "== An older Docker is refused before anything is changed"
# Docker 28.5.2 as far as deploy.sh can tell: only "docker version" answers differently.
mkdir "$tmp/old-docker"
cat >"$tmp/old-docker/docker" <<SH
#!/bin/sh
if [ "\$1" = version ]; then echo 28.5.2; exit 0; fi
exec "$(command -v docker)" "\$@"
SH
chmod +x "$tmp/old-docker/docker"
if PATH="$tmp/old-docker:$PATH" scripts/deploy.sh >"$tmp/output" 2>&1; then
  fail "deploy.sh should have refused Docker 28.5.2"
fi
grep -qF "Docker is 28.5.2. With Tailscale it must be 29.0.0 or newer" "$tmp/output" ||
  fail "expected the Docker version message: $(cat "$tmp/output")"
[ -z "$(docker compose ps --all --quiet)" ] || fail "deploy.sh started containers"
pass "deploy refuses Docker 28.5.2, and starts nothing"

echo "== First install, without an auth key"
scripts/deploy.sh 2>&1 | tee "$tmp/output"
grep -qF "Healthy inside the stack" "$tmp/output" || fail "the deploy did not check the app"
grep -qF "Warning: the app's Tailscale machine is not connected (state: NeedsLogin)" "$tmp/output" ||
  fail "the deploy did not warn that Tailscale is not connected"
grep -qF "Set TS_AUTHKEY in .env" "$tmp/output" || fail "the deploy did not say how to connect"
pass "deployed, with a warning that the machine is not connected"
# To a file first: grep -q stops reading early, which would fail the pipe.
docker compose logs tailscale >"$tmp/logs" 2>&1
grep -qF "TS_AUTHKEY is empty" "$tmp/logs" ||
  fail "the tailscale container did not say that the key is missing"
pass "the tailscale container says the key is missing"

echo "== No container publishes a port"
# shellcheck disable=SC2046 # one container ID per word
published="$(docker inspect --format '{{range $port, $bindings := .NetworkSettings.Ports}}{{range $bindings}}{{$port}} {{end}}{{end}}' $(docker compose ps --all --quiet) | tr -d '[:space:]')"
[ -z "$published" ] || fail "published ports: $published"
pass "none"

echo "== Recreating or restarting tailscale or web keeps the app reachable"
reachable "after the first install"
for service in tailscale web; do
  docker compose up -d --wait --force-recreate "$service" >/dev/null 2>&1
  reachable "after recreating $service"
  pass "recreated $service"
  docker compose restart "$service" >/dev/null 2>&1
  reachable "after restarting $service"
  pass "restarted $service"
done

if [ "${CI:-}" = true ] && command -v systemctl >/dev/null; then
  echo "== Docker restarts, as after a reboot"
  sudo systemctl restart docker
  reachable "after Docker restarted"
  pass "the app came back by itself"
fi

echo "== The machine's identity survives down --volumes"
docker compose -p "$project" down --volumes >/dev/null 2>&1
docker volume inspect "$volume" >/dev/null || fail "down --volumes deleted $volume"
pass "$volume is still there"

echo "== A key that Tailscale refuses ends with a clear message, and is never shown"
docker volume rm "$volume" >/dev/null
echo "TS_AUTHKEY=$fake_key" >>.env
scripts/deploy.sh >"$tmp/output" 2>&1 || fail "deploy.sh failed: $(cat "$tmp/output")"
grep -qF "Warning: the app's Tailscale machine is not connected" "$tmp/output" ||
  fail "no warning: $(cat "$tmp/output")"
grep -qF "a one-time key works only once, and keys expire" "$tmp/output" ||
  fail "no clear message about the key: $(cat "$tmp/output")"
# Wait until Tailscale has tried the key, so the logs have everything it says about it.
for _ in $(seq 30); do
  docker compose logs tailscale >"$tmp/logs" 2>&1
  grep -qF "invalid key" "$tmp/logs" && break
  sleep 2
done
grep -qF "invalid key" "$tmp/logs" || fail "Tailscale did not refuse the key"
reachable "while Tailscale cannot log in"
if grep -qF "$fake_key" "$tmp/output" "$tmp/logs"; then
  fail "the key was shown"
fi
pass "the deploy warned and said why, without showing the key"
sed -i.bak '/^TS_AUTHKEY=/d' .env && rm .env.bak

echo "== A broken app fails the deploy and shows why"
sed -i.bak 's|^APP_ORIGIN=.*|APP_ORIGIN=not-an-address|' .env && rm .env.bak
if env DEPLOY_WAIT_SECONDS=30 scripts/deploy.sh >"$tmp/output" 2>&1; then
  fail "deploy.sh should have failed with a broken app"
fi
grep -qF "APP_ORIGIN: Value error" "$tmp/output" || fail "expected the api's error: $(cat "$tmp/output")"
pass "deploy refuses a broken app"

echo "All checks passed."
