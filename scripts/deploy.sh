#!/usr/bin/env bash
# Install or update the app on the server. Safe to run again at any time.
# See docs/server-setup.md.
set -euo pipefail

min_compose="2.24.4"
# With Tailscale, web shares the network of another container. Older Docker can start web first
# after a reboot and then never start it again. See docs/server-setup.md.
min_docker_tailscale="29.0.0"
# How long the app may take to become healthy.
wait_seconds="${DEPLOY_WAIT_SECONDS:-180}"

fail() {
  echo "Error: $*" >&2
  exit 1
}

fail_with_logs() {
  echo "--- Recent api logs ---" >&2
  docker compose logs --no-color --tail 50 api >&2 || true
  if uses_tailscale; then
    echo "--- Recent tailscale messages ---" >&2
    tailscale_messages >&2
  fi
  echo "-----------------------" >&2
  fail "$*"
}

# Tailscale logs a lot. These are the lines about starting and logging in.
tailscale_messages() {
  docker compose logs --no-color --tail 500 tailscale 2>&1 |
    grep -E ' (start|boot): |backend error|Received error' | tail -n 15 || true
}

# Whether .env turns on docker-compose.tailscale.yml.
uses_tailscale() {
  # Not grep -q: it stops reading at the first match, and pipefail would count that as a failure.
  docker compose config --services 2>/dev/null | grep -x tailscale >/dev/null
}

# The Tailscale machine's identity is kept in a volume that Docker Compose never creates or deletes.
create_tailscale_volume() {
  uses_tailscale || return 0
  local project
  project="$(docker compose config | sed -n 's/^name: //p')"
  docker volume create "$project-tailscale-state" >/dev/null ||
    fail "could not create the volume $project-tailscale-state."
}

# Print a version without its "v" or anything after "-" or "+": v2.24.4-desktop.1 is 2.24.4.
plain_version() {
  local version="${1#v}"
  echo "${version%%[-+]*}"
}

# at_least <minimum> <version>: whether the version is the minimum or newer.
at_least() {
  [ "$(printf '%s\n' "$1" "$2" | sort -V | sed -n 1p)" = "$1" ]
}

check_docker() {
  command -v docker >/dev/null || fail "Docker is not installed."
  local version
  version="$(docker compose version --short 2>/dev/null)" ||
    fail "Docker Compose is not installed. It must be $min_compose or newer."
  version="$(plain_version "$version")"
  at_least "$min_compose" "$version" ||
    fail "Docker Compose is $version. It must be $min_compose or newer."
  docker info >/dev/null 2>&1 ||
    fail "cannot talk to Docker. Check that it is running and that your user is in the docker group."
}

# Checked before anything is changed, so an older Docker leaves the running version as it was.
check_docker_for_tailscale() {
  uses_tailscale || return 0
  local version
  version="$(docker version --format '{{.Server.Version}}' 2>/dev/null)" ||
    fail "could not read the version of the Docker server."
  version="$(plain_version "$version")"
  at_least "$min_docker_tailscale" "$version" || fail "Docker is $version. With Tailscale it \
must be $min_docker_tailscale or newer, or the app may not start again after a reboot. Update \
Docker, then run scripts/deploy.sh again. See docs/server-setup.md. Nothing was changed."
}

check_env_file() {
  [ -f .env ] || fail ".env is missing. Copy .env.example to .env and fill it in."
  local exposed
  exposed="$(find -L .env \( -perm -040 -o -perm -020 -o -perm -004 -o -perm -002 \))"
  [ -z "$exposed" ] || fail ".env is open to other users of this machine. Run: chmod 600 .env"
}

check_checkout() {
  local branch changes
  branch="$(git symbolic-ref --quiet --short HEAD)" || branch="no branch"
  [ "$branch" = main ] || fail "the checkout is on $branch, not main. Run: git switch main"
  changes="$(git status --porcelain)" || fail "git could not read the checkout."
  [ -z "$changes" ] || fail "the checkout has local changes:
$changes"
}

# The new api runs the migrations as it starts, so back up first. Not needed on the first install.
back_up_before_update() {
  [ -n "$(docker compose ps --all --quiet api)" ] || return 0
  if [ ! -f backup.env ]; then
    echo "Warning: backups are not set up, so none was taken before this update." >&2
    echo "See \"Backups\" in docs/server-setup.md." >&2
    return 0
  fi
  docker compose up -d --wait db || fail "the database did not start."
  scripts/backup.sh before-update || fail "the backup failed, so the new version was not started."
}

# Everything runs inside main, so bash has read the whole file before git pull can replace it.
main() {
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  check_docker
  command -v curl >/dev/null || fail "curl is not installed."
  check_env_file
  check_docker_for_tailscale
  check_checkout

  local before after
  before="$(git rev-parse HEAD)"
  git pull --ff-only origin main || fail "could not update from GitHub. Nothing was deployed."
  after="$(git rev-parse HEAD)"
  # Continue with the version of this script that belongs to the new code.
  [ "$before" = "$after" ] || exec scripts/deploy.sh
  [ "$after" = "$(git rev-parse FETCH_HEAD)" ] ||
    fail "the checkout has commits that are not on GitHub. Nothing was deployed."

  docker compose build || fail "the build failed. The running version was not touched."
  create_tailscale_volume
  back_up_before_update
  docker compose up -d --wait --wait-timeout "$wait_seconds" || fail_with_logs "the app did not start."

  local address
  if address="$(docker compose port web 80 2>/dev/null)"; then
    check_health_through_port "$address"
    echo "Deployed $(git log -1 --format='%h %s')"
    echo "Healthy at http://$address"
  elif uses_tailscale; then
    check_health_inside
    echo "Deployed $(git log -1 --format='%h %s')"
    echo "Healthy inside the stack, where Tailscale passes requests to it"
    report_tailscale
  else
    fail_with_logs "web does not publish a port."
  fi
}

# Right after an update, nginx can need a few seconds to find the new api container.
check_health_through_port() {
  curl --fail --silent --show-error --noproxy '*' --output /dev/null --max-time 10 \
    --retry 5 --retry-delay 2 --retry-connrefused "http://$1/api/health" ||
    fail_with_logs "http://$1/api/health is not healthy."
}

# Without a port on the server, ask from the tailscale container, the way Tailscale reaches nginx.
check_health_inside() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    docker compose exec -T tailscale wget -q -T 10 -O /dev/null http://127.0.0.1/api/health \
      </dev/null 2>/dev/null && return 0
    [ "$attempt" -eq 6 ] || sleep 2
  done
  fail_with_logs "the app is not healthy: http://127.0.0.1/api/health in the tailscale container failed."
}

# Say whether the app's Tailscale machine is on the tailnet. Being off it is a warning, because the
# app itself is fine and Tailscale keeps trying to connect.
report_tailscale() {
  local status state="" name attempt
  for attempt in $(seq 10); do
    status="$(docker compose exec -T tailscale tailscale status --json --peers=false </dev/null)" ||
      status=""
    state="$(sed -n 's/^  "BackendState": "\(.*\)",$/\1/p' <<<"$status")"
    case "$state" in Running | NeedsLogin | NeedsMachineAuth | Stopped) break ;; esac
    [ "$attempt" -eq 10 ] || sleep 2
  done
  name="$(sed -n 's/^    "DNSName": "\(.*\)\.",$/\1/p' <<<"$status" | head -n 1)"

  if [ "$state" = Running ] && grep -q '^    "Online": true' <<<"$status"; then
    echo "Tailscale machine connected: https://$name"
    return 0
  fi
  {
    echo "Warning: the app's Tailscale machine is not connected (state: ${state:-unknown})."
    echo "The app is running, but cannot be reached until it is."
    if [ "$state" = NeedsLogin ]; then
      echo "It has not joined the tailnet. Set TS_AUTHKEY in .env to a new auth key and run"
      echo "scripts/deploy.sh again. See docs/server-setup.md."
    fi
    echo "--- Recent tailscale messages ---"
    tailscale_messages
    echo "-----------------------"
  } >&2
}

main
