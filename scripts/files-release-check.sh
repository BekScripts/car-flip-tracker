#!/usr/bin/env bash
# Prove on this server that backups with photos and PDFs can be restored. Only then does the app take
# any. Run by the owner. See "Photos and PDFs" in docs/server-setup.md.
#
# It never touches the app, its database, files or backups. It works in a clone of the checked-out
# commit, as a separate Compose project with its own database and volumes, with made-up data only, and
# in a storage folder of its own beside the real one. All steps are the scripts of that clone, which
# never see the .env of the app or the address of its backups.
set -euo pipefail

[ $# -eq 0 ] || {
  echo "Usage: scripts/files-release-check.sh" >&2
  exit 2
}
cd "$(dirname "${BASH_SOURCE[0]}")/.."
main="$PWD"

proof="backup-status/files-restore-proof"
proof_folder=".files-proof"
log=".files-proof.log"
proof_project='^cft-files-proof-[0-9a-f]{8}$'
# The first snapshot in the storage folder of this check. A folder with others and without this one
# belongs to something else.
marker_host="car-flip-tracker-files-proof"

(umask 077 && : >>.files-proof.lock)
exec 8>>.files-proof.lock
flock -n 8 || {
  echo "Error: another files-release-check.sh is still running." >&2
  exit 1
}
# First of all, so that no photo or PDF is taken when this fails or is stopped at any moment.
rm -f "$proof"

# What the scripts print can name the storage and this server, so it only goes into the log.
rm -f "$log"
(umask 077 && : >"$log")
exec 3>&1 >>"$log" 2>&1

say() {
  echo "$*"
  # The terminal can be gone. Cleaning up goes on then.
  echo "$*" >&3 || true
}

pass() { say "ok: $*"; }

fail() {
  say "Error: $*"
  exit 1
}

# step <what>: what is going on, for the message when it fails.
step() {
  current="$*"
  say "== $current"
}

# remove_stack <project>: everything of a stack of this check, also what a killed run left.
remove_stack() {
  local name="$1" list ids problem=""
  [[ "$name" =~ $proof_project ]] || return 1
  # Its restic containers first, because one of them may use the volume.
  for list in "docker ps --all --quiet --filter label=car-flip-tracker.restic=$name" \
    "docker ps --all --quiet --filter label=com.docker.compose.project=$name"; do
    ids="$($list)" || return 1
    # shellcheck disable=SC2086 # one ID per word
    [ -z "$ids" ] || docker rm --force --volumes $ids || problem=1
  done
  ids="$(docker volume ls --quiet --filter "label=com.docker.compose.project=$name")" || return 1
  # shellcheck disable=SC2086 # one name per word
  [ -z "$ids" ] || docker volume rm $ids || problem=1
  ids="$(docker network ls --quiet --filter "label=com.docker.compose.project=$name")" || return 1
  # shellcheck disable=SC2086 # one ID per word
  [ -z "$ids" ] || docker network rm $ids || problem=1
  ids="$(docker image ls --format '{{.Repository}}' | grep -Fx -e "$name-api" -e "$name-web" || true)"
  # shellcheck disable=SC2086 # one name per word
  [ -z "$ids" ] || docker image rm $ids || problem=1
  [ -z "$problem" ]
}

# The names of the stacks of this check that still have anything, such as after a power cut.
leftover_stacks() {
  {
    docker ps --all --format '{{.Label "com.docker.compose.project"}}' &&
      docker ps --all --format '{{.Label "car-flip-tracker.restic"}}' &&
      docker volume ls --format '{{.Label "com.docker.compose.project"}}' &&
      docker network ls --format '{{.Label "com.docker.compose.project"}}' &&
      docker image ls --format '{{.Repository}}' | sed 's/-\(api\|web\)$//'
  } >"$proof_folder/names" || return 1
  grep -E "$proof_project" "$proof_folder/names" | sort -u || true
}

# prepare_storage: makes the storage folder of this check, or empties it. Runs in the clone.
prepare_storage() (
  # shellcheck source=scripts/backup-lib.sh
  source scripts/backup-lib.sh
  status=0
  restic cat config >/dev/null || status=$?
  if [ "$status" -eq 10 ]; then
    restic init
  elif [ "$status" -ne 0 ]; then
    exit 1
  fi
  # Without taking a lock, since a run that was killed can have left one.
  all="$(restic snapshots --no-lock --compact | awk '$1 ~ /^[0-9a-f]{8}$/ { print $1 }')"
  marker="$(restic snapshots --no-lock --compact --host "$marker_host" |
    awk '$1 ~ /^[0-9a-f]{8}$/ { print $1 }')"
  if [ -n "$all" ] && [ -z "$marker" ]; then
    echo "The folder beside the backups holds something else." >&2
    exit 1
  fi
  # Only one of these checks runs at a time, and nothing else uses this folder.
  restic unlock --remove-all
  [ -n "$marker" ] || restic backup --host "$marker_host" /etc/hostname
  empty_storage
)

# empty_storage: removes the made-up backups. Only the marker stays. In the clone, with backup-lib.sh.
empty_storage() {
  local all marker made
  all="$(snapshot_ids)" && marker="$(snapshot_ids --host "$marker_host")" && [ -n "$marker" ] ||
    return 1
  mapfile -t made < <(grep -Fxv -- "$marker" <<<"$all" || true)
  [ "${#made[@]}" -eq 0 ] || restic forget --prune "${made[@]}"
}

storage_ready="" project="" cleaned="" current="starting"

clean_up() {
  local problem=""
  if [ -n "$storage_ready" ]; then
    (
      cd "$clone" || exit 1
      # shellcheck source=scripts/backup-lib.sh
      source scripts/backup-lib.sh
      restic unlock --remove-all && empty_storage
    ) || problem=1
  fi
  [ -z "$project" ] || remove_stack "$project" || problem=1
  # Holds a copy of backup.env.
  rm -rf "$proof_folder" || problem=1
  [ -z "$problem" ]
}

finish() {
  local status=$?
  trap '' HUP INT TERM
  cd "$main"
  if [ -z "$cleaned" ]; then
    clean_up || say "Not everything could be removed. The next run of this script does that first."
  fi
  if [ "$status" -ne 0 ]; then
    rm -f "$proof"
    say "FAILED while: $current. The app takes no photos and PDFs."
  fi
  say "The full output is in $log. It is not for GitHub, because it can name your storage and server."
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

step "Checking this server"
for tool in docker git curl openssl; do
  command -v "$tool" >/dev/null || fail "$tool is not installed."
done
[ -f backup.env ] || fail "backup.env is missing. Set up backups first."
changes="$(git status --porcelain)" || fail "git could not read the checkout."
[ -z "$changes" ] || fail "the checkout has local changes, so this would prove another version."
commit="$(git rev-parse HEAD)"
address="$(sed -n 's/^RESTIC_REPOSITORY=//p' backup.env | tail -n 1)"
while [[ "$address" = */ ]]; do address="${address%/}"; done
# Without a folder, a name beside it would be another bucket.
[[ "$address" =~ ^s3:(https?://)?[^/]+/[^/]+/.*[^/]$ ]] ||
  fail "RESTIC_REPOSITORY in backup.env must start with s3: and have a folder behind the bucket."

step "Removing what an earlier run left behind"
mkdir -p "$proof_folder"
chmod 700 "$proof_folder"
stacks="$(leftover_stacks)" || fail "Docker did not say what is there."
for name in $stacks; do
  remove_stack "$name" || fail "could not remove $name, which an earlier run left behind."
done
rm -rf "$proof_folder"

step "Making a separate copy of the app"
umask 022
mkdir -m 700 "$proof_folder"
project="cft-files-proof-$(openssl rand -hex 4)"
clone="$main/$proof_folder/$project"
tmp="$main/$proof_folder/work"
mkdir "$tmp"
git clone --quiet --no-checkout . "$clone"
git -C "$clone" checkout --quiet --detach "$commit"
(
  umask 077
  grep -v '^RESTIC_REPOSITORY' backup.env >"$clone/backup.env"
  echo "RESTIC_REPOSITORY=$address-files-proof" >>"$clone/backup.env"
)
# So that nothing of it starts again by itself, such as after a power cut.
cat >"$proof_folder/once.yml" <<'YAML'
services:
  db: {restart: "no"}
  api: {restart: "no"}
  web: {restart: "no"}
YAML
# For what the scripts of the clone put aside, so that it goes away with the rest.
export TMPDIR="$tmp"
cd "$clone"
# shellcheck source=scripts/files-proof-lib.sh
source scripts/files-proof-lib.sh
clear_environment .env.example
write_env .env "$project" 0
echo "COMPOSE_FILE=docker-compose.yml:../once.yml" >>.env

step "Making its storage folder ready"
prepare_storage
storage_ready=1

step "Building and starting it"
docker compose build
docker compose up --detach --wait
open_throwaway_gate

step "Adding a made-up car, expense, photos and PDF"
add_made_up_data
pass "the app took them, with a photo of 49 megapixels"
remember

step "Backing up"
scripts/backup.sh files-proof
step "Running the restore test"
scripts/restore-test.sh

step "Deleting its database, photos and PDFs"
wipe_throwaway
step "Restoring them into a new database and volume"
# shellcheck disable=SC2119 # the latest backup
replace_with_backup
came_back
step "Removing the copy again"
cd "$main"
clean_up || fail "not everything could be removed."
cleaned=1

step "Writing the proof"
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$commit" "$file_total" \
  >"backup-status/.files-restore-proof"
mv "backup-status/.files-restore-proof" "$proof"
say "Passed. With a backup and a restore test of the app itself, it takes photos and PDFs now."
