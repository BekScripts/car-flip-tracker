#!/usr/bin/env bash
# Install or update the app on the server. Safe to run again at any time.
# See docs/server-setup.md.
set -euo pipefail

min_compose="2.24.4"
# How long the app may take to become healthy.
wait_seconds="${DEPLOY_WAIT_SECONDS:-180}"

fail() {
  echo "Error: $*" >&2
  exit 1
}

fail_with_logs() {
  echo "--- Recent api logs ---" >&2
  docker compose logs --no-color --tail 50 api >&2 || true
  echo "-----------------------" >&2
  fail "$*"
}

check_docker() {
  command -v docker >/dev/null || fail "Docker is not installed."
  local version
  version="$(docker compose version --short 2>/dev/null)" ||
    fail "Docker Compose is not installed. It must be $min_compose or newer."
  version="${version#v}"
  version="${version%%[-+]*}"
  [ "$(printf '%s\n' "$min_compose" "$version" | sort -V | sed -n 1p)" = "$min_compose" ] ||
    fail "Docker Compose is $version. It must be $min_compose or newer."
  docker info >/dev/null 2>&1 ||
    fail "cannot talk to Docker. Check that it is running and that your user is in the docker group."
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
  back_up_before_update
  docker compose up -d --wait --wait-timeout "$wait_seconds" || fail_with_logs "the app did not start."

  local address
  address="$(docker compose port web 80)" || fail_with_logs "web does not publish a port."
  # Right after an update, nginx can need a few seconds to find the new api container.
  curl --fail --silent --show-error --noproxy '*' --output /dev/null --max-time 10 \
    --retry 5 --retry-delay 2 --retry-connrefused "http://$address/api/health" ||
    fail_with_logs "http://$address/api/health is not healthy."

  echo "Deployed $(git log -1 --format='%h %s')"
  echo "Healthy at http://$address"
}

main
