#!/usr/bin/env bash
# Back up a throwaway stack to a local S3-compatible server, restore it and compare the data. Uses
# its own clone, project name, storage and database, and removes them at the end. On a machine with
# systemd and CI=true, also installs the timers and runs them once.
set -euo pipefail

project="cft-backup-test-$(openssl rand -hex 4)"
s3_image="versity/versitygw:v1.12.0"
s3_container="$project-s3"
free_port() {
  python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'
}
s3_port="$(free_port)"
web_port="$(free_port)"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Compose takes the shell's values over those in .env, so an exported one could reach another stack.
# shellcheck disable=SC2046 # one name per word
unset DEPLOY_WITHOUT_BACKUPS $(compgen -v COMPOSE_) \
  $(sed -n 's/^#\{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$repo/.env.example")
tmp="$(mktemp -d)"
server="$tmp/server"
units=()

cleanup() {
  local status=$?
  if [ "${#units[@]}" -gt 0 ]; then
    sudo systemctl disable --now "${units[@]/%/.timer}" >/dev/null 2>&1 || true
    for unit in "${units[@]}"; do
      sudo rm -f "/etc/systemd/system/$unit.service" "/etc/systemd/system/$unit.timer"
    done
    sudo systemctl daemon-reload || true
  fi
  if [ -f "$server/.env" ]; then
    cd "$server"
    [ "$status" -eq 0 ] || docker compose -p "$project" logs --no-color api || true
    docker compose -p "$project" down --volumes --rmi local >/dev/null 2>&1 || true
  fi
  docker rm --force "$s3_container" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  [ "$status" -eq 0 ] || echo "FAILED" >&2
}
trap cleanup EXIT

pass() { echo "ok: $*"; }

fail() {
  echo "Error: $*" >&2
  exit 1
}

# fails_with <expected message> <command...>: the command must fail with this message.
fails_with() {
  local expected="$1" output
  shift
  if output="$("$@" 2>&1)"; then
    fail "should have failed: $*"
  fi
  grep -qF -- "$expected" <<<"$output" || fail "expected '$expected' but got: $output"
  pass "fails with: $expected"
}

sql() {
  docker compose exec -T db sh -c 'exec psql -v ON_ERROR_STOP=1 -qAtX -U "$POSTGRES_USER" -d "$1"' \
    sh "$1"
}

# All rows and sequence values of a database, without the lines that differ on every dump.
data() {
  docker compose exec -T db sh -c 'exec pg_dump --data-only -U "$POSTGRES_USER" -d "$1"' sh "$1" |
    grep -v -e '^\\restrict' -e '^\\unrestrict' -e '^--'
}

snapshots() {
  (
    # shellcheck source=scripts/backup-lib.sh
    source scripts/backup-lib.sh
    restic snapshots --compact "$@" | awk '$1 ~ /^[0-9a-f]{8}$/ { print $1 }'
  )
}

add_user() {
  sql carflip <<<"INSERT INTO users (email, password_hash) VALUES ('$1', 'not-a-real-hash');"
}

migration() {
  sql carflip <<<"SELECT version_num FROM alembic_version"
}

# What a failed deploy must leave alone: the images, the containers, the migration and .deployed.
state() {
  local containers
  containers="$(docker compose ps --all --quiet | sort)" || return 1
  [ -n "$containers" ] || return 1
  # shellcheck disable=SC2086 # one container ID per word
  docker image inspect --format '{{.Id}}' "$project-api" "$project-web" &&
    docker inspect --format '{{.Name}} {{.Id}} {{.Image}} {{.State.StartedAt}}' $containers &&
    migration &&
    cat .deployed
}

# with_wrong_password <command...>: while the backup storage cannot be opened.
with_wrong_password() {
  cp backup.env "$tmp/backup.env"
  sed -i 's/^RESTIC_PASSWORD=.*/RESTIC_PASSWORD=wrong/' backup.env
  "$@"
  cp "$tmp/backup.env" backup.env
}

# push <message>: commits everything in the laptop's checkout and pushes it.
push() {
  git -C "$tmp/laptop" add --all
  git -C "$tmp/laptop" -c user.name=test -c user.email=test@example.com commit --quiet -m "$1"
  git -C "$tmp/laptop" push --quiet origin main
}

echo "== A server checkout, and an S3 server in the place of the storage provider"
git init --quiet --bare --initial-branch=main "$tmp/origin.git"
git -C "$repo" push --quiet "$tmp/origin.git" HEAD:refs/heads/main
git clone --quiet "$tmp/origin.git" "$server"
cd "$server"
cat >.env <<ENV
COMPOSE_PROJECT_NAME=$project
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
WEB_PORT=$web_port
APP_ORIGIN=http://localhost:$web_port
ENV
chmod 600 .env

s3_secret="$(openssl rand -hex 16)"
docker run --detach --quiet --name "$s3_container" --network host "$s3_image" \
  --access test-key --secret "$s3_secret" --port "127.0.0.1:$s3_port" posix /tmp >/dev/null
curl --silent --noproxy '*' --output /dev/null --retry 20 --retry-delay 1 --retry-connrefused \
  "http://127.0.0.1:$s3_port/" || fail "the S3 server did not start"
# The owner creates the bucket with the storage provider.
curl --fail --silent --show-error --noproxy '*' --request PUT --user "test-key:$s3_secret" \
  --aws-sigv4 "aws:amz:us-east-1:s3" "http://127.0.0.1:$s3_port/backups" ||
  fail "could not create the bucket"

echo "== Refusals"
fails_with "backup.env is missing" scripts/backup.sh
cat >backup.env <<ENV
RESTIC_REPOSITORY=s3:http://127.0.0.1:$s3_port/backups/car-flip-tracker
AWS_ACCESS_KEY_ID=test-key
AWS_SECRET_ACCESS_KEY=$s3_secret
RESTIC_PASSWORD=$(openssl rand -base64 33)
ENV
chmod 644 backup.env
fails_with "backup.env is open to other users" scripts/backup.sh
chmod 600 backup.env
fails_with "Run: scripts/backup.sh init" scripts/backup.sh
scripts/backup.sh init
pass "the backup storage is set up"
fails_with "the database is not running" scripts/backup.sh
fails_with "FAILED: backup" scripts/backup.sh

echo "== Start the app with some data"
docker compose up --detach --wait --quiet-pull db api
add_user one@example.com
add_user two@example.com

echo "== No update before a backup and a restore test"
fails_with "- backup-status/last-backup does not show a backup. Run: scripts/backup.sh" scripts/deploy.sh

echo "== Back up"
before_backup="$(data carflip)"
scripts/backup.sh | tee "$tmp/output"
grep -q "^Backup done: snapshot [0-9a-f]\{8\}$" "$tmp/output" || fail "no snapshot was reported"
first="$(snapshots)"
[ "$(wc -w <<<"$first")" -eq 1 ] || fail "expected one backup, found: $first"
grep -q " $first$" backup-status/last-backup || fail "last-backup is $(cat backup-status/last-backup)"
docker compose exec -T api python -c \
  'from app.backup_status import read_backup_status; assert read_backup_status().last_backup_at' ||
  fail "the api cannot read when the last backup ran"
pass "the api sees when the last backup ran"

fails_with "- backup-status/last-restore-test does not show a restore test" scripts/deploy.sh

echo "== Restore into the scratch database, leaving the live one alone"
add_user three@example.com
after_backup="$(data carflip)"
scripts/restore.sh | tee "$tmp/output"
grep -qF "Restored snapshot $first into the database carflip_restore" "$tmp/output" ||
  fail "restore.sh did not say where it restored to"
[ "$(data carflip_restore)" = "$before_backup" ] || fail "the restored data differs from the backup"
pass "the restored data is the same as at the backup"
[ "$(data carflip)" = "$after_backup" ] || fail "the live database changed"
pass "the live database was not touched"

echo "== The restore test"
scripts/restore-test.sh | tee "$tmp/output"
grep -qF "Restore test passed: snapshot $first" "$tmp/output" || fail "the restore test did not pass"
grep -q " $first$" backup-status/last-restore-test || fail "last-restore-test was not written"
[ -z "$(sql postgres <<<"SELECT 1 FROM pg_database WHERE datname = 'carflip_restore_test'")" ] ||
  fail "the restore test left its database behind"
pass "the restore test removed its database"

echo "== Only one at a time"
exec 8>>.backup.lock
flock 8
fails_with "another backup or restore is still running" \
  env BACKUP_LOCK_WAIT_SECONDS=1 scripts/backup.sh
exec 8>&-

echo "== A failed backup is not silent"
cp backup-status/last-backup "$tmp/last-backup"
cp backup.env "$tmp/backup.env"
sed -i.bak 's/^RESTIC_PASSWORD=.*/RESTIC_PASSWORD=wrong/' backup.env && rm backup.env.bak
fails_with "cannot open the backup storage" scripts/backup.sh
fails_with "FAILED: backup" scripts/backup.sh
cp "$tmp/backup.env" backup.env
cmp -s backup-status/last-backup "$tmp/last-backup" || fail "a failed backup changed last-backup"
pass "last-backup still shows the last good backup"

echo "== Every backup of the last 3 days is kept, and before that the last of each day"
# backup_at <days ago> <time>: a small backup dated in the past. Prints its ID.
backup_at() {
  local day id
  day="$(python3 -c 'import datetime as d, sys
print(d.datetime.now(d.UTC).date() - d.timedelta(days=int(sys.argv[1])))' "$1")"
  id="$(
    # shellcheck source=scripts/backup-lib.sh
    source scripts/backup-lib.sh
    restic backup --host "$snapshot_host" --time "$day $2" /etc/hostname |
      sed -n 's/^snapshot \([0-9a-f]*\) saved$/\1/p'
  )"
  [ -n "$id" ] || fail "could not make a backup dated $day $2"
  echo "$id"
}
# restic keeps the oldest backup while there are fewer than the rules ask for, so this one is the
# oldest, and the ones below are removed or kept by the rules alone.
oldest="$(backup_at 60 12:00:00)"
earlier_old="$(backup_at 5 01:00:00)"
later_old="$(backup_at 5 02:00:00)"
earlier_recent="$(backup_at 2 01:00:00)"
later_recent="$(backup_at 2 02:00:00)"
scripts/backup.sh >/dev/null
kept="$(snapshots)"
for id in "$oldest" "$later_old" "$earlier_recent" "$later_recent" "$first"; do
  grep -q "^${id:0:8}" <<<"$kept" || fail "backup $id was removed. Kept: $kept"
done
! grep -q "^${earlier_old:0:8}" <<<"$kept" || fail "an earlier backup of 5 days ago was kept"
pass "kept $(wc -w <<<"$kept") backups: all of the last 3 days, and the last of each day before"

echo "== Replace the live database"
latest="$(snapshots --path /car-flip-tracker | tail -1)"
latest_data="$(data carflip)"
add_user four@example.com
before_replace="$(data carflip)"
fails_with "not confirmed" scripts/restore.sh --replace-live <<<"yes"
[ "$(data carflip)" = "$before_replace" ] || fail "the live database changed without confirmation"
scripts/restore.sh "$latest" --replace-live <<<"replace carflip" | tee "$tmp/output"
[ "$(data carflip)" = "$latest_data" ] || fail "the live database does not hold the backup"
pass "the live database holds the backup"
grep -q "^$latest" <<<"$(snapshots)" || fail "the backup before replacing removed the restored one"
pass "the restored backup from today is still stored"
fresh="$(sed -n 's/^The backup taken just before is snapshot \([0-9a-f]*\)\.$/\1/p' "$tmp/output")"
[ -n "$fresh" ] || fail "restore.sh did not report the backup it took first"
scripts/restore.sh "$fresh" >/dev/null
[ "$(data carflip_restore)" = "$before_replace" ] || fail "the backup before replacing is wrong"
pass "a backup was taken just before replacing"
docker compose exec -T api python -c \
  'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=4)' ||
  fail "the api is not healthy after replacing the database"
pass "the api is healthy again"

echo "== DEPLOY_WITHOUT_BACKUPS does nothing here, as on a server with its own project name"
fails_with "there is a backup.env" env DEPLOY_WITHOUT_BACKUPS=throwaway scripts/deploy.sh
mv backup.env "$tmp/backup.env"
fails_with "its database volume does not have the label of a test" \
  env DEPLOY_WITHOUT_BACKUPS=throwaway scripts/deploy.sh
mv "$tmp/backup.env" backup.env

echo "== Deploying is allowed now, and backs up"
db="$(docker compose ps --quiet db)"
scripts/deploy.sh | tee "$tmp/output"
grep -q "^Backup done" "$tmp/output" || fail "deploy.sh did not back up"
[ -n "$(snapshots --tag before-update)" ] || fail "there is no backup tagged before-update"
[ "$(docker compose ps --quiet db)" = "$db" ] || fail "the database container was replaced"
pass "deploy.sh took a backup, with the same database container before and after"

echo "== The same version again: a failed backup still stops it"
before="$(state)"
with_wrong_password fails_with "the backup failed" scripts/deploy.sh
[ "$(state)" = "$before" ] || fail "a failed backup changed the stack"

echo "== A build that fails, after the backup"
old_migration="$(migration)"
new_migration="cf0000000140"
git clone --quiet "$tmp/origin.git" "$tmp/laptop"
# Changes nothing, but shows whether the migrations ran.
cat >"$tmp/laptop/backend/alembic/versions/$new_migration.py" <<PYTHON
revision = "$new_migration"
down_revision = "$old_migration"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
PYTHON
# This version also wants a new database container, as with a newer Postgres.
sed -i 's/^  db:$/  db:\n    labels: {test: new}/' "$tmp/laptop/docker-compose.yml"
cp "$tmp/laptop/backend/Dockerfile" "$tmp/Dockerfile"
echo "RUN false" >>"$tmp/laptop/backend/Dockerfile"
push "A version that cannot be built"
# A stopped database is started for the backup, in the container that it has.
docker compose stop db
fails_with 'run scripts/deploy.sh again, not "docker compose up"' scripts/deploy.sh
[ "$(docker compose ps --quiet db)" = "$db" ] || fail "the database container was replaced"
pass "the database was backed up in its own container"
[ "$(migration)" = "$old_migration" ] || fail "the migrations ran"
grep -q "$(git rev-parse HEAD^)" .deployed || fail "a failed build changed .deployed"

echo "== A failed backup leaves no new images behind"
cp "$tmp/Dockerfile" "$tmp/laptop/backend/Dockerfile"
push "A version that works"
before="$(state)"
with_wrong_password fails_with "the backup failed" scripts/deploy.sh
[ "$(git rev-parse HEAD)" = "$(git -C "$tmp/laptop" rev-parse HEAD)" ] || fail "the new version was not pulled"
[ "$(state)" = "$before" ] || fail "a failed backup changed the stack: $(diff <(echo "$before") <(state))"
pass "the images, containers and migration are the same"
docker compose up --detach --wait
[ "$(migration)" = "$old_migration" ] || fail "docker compose up started the new version"
pass "docker compose up still runs the old migration"

echo "== An update, 13 days after the restore test"
tested="$(python3 -c 'import datetime as d
print((d.datetime.now(d.UTC) - d.timedelta(days=13)).strftime("%Y-%m-%dT%H:%M:%SZ"))')"
sed -i "s/^[^ ]*/$tested/" backup-status/last-restore-test
scripts/deploy.sh | tee "$tmp/output"
[ "$(migration)" = "$new_migration" ] || fail "the update did not run the new migration"
snapshot="$(sed -n 's/^Backup done: snapshot \([0-9a-f]*\)$/\1/p' "$tmp/output")"
[ -n "$snapshot" ] || fail "deploy.sh did not back up"
manifest="$(
  # shellcheck source=scripts/backup-lib.sh
  source scripts/backup-lib.sh
  restic dump "$snapshot" "$snapshot_dir/manifest.tsv"
)"
grep -qx "migration.$old_migration" <<<"$manifest" ||
  fail "the backup was not taken before the migrations: $manifest"
pass "the backup is from before the new migration"

echo "== Damage is found"
docker exec "$s3_container" sh -c \
  'for f in /tmp/backups/car-flip-tracker/data/*/*; do printf broken > "$f"; done'
fails_with "FAILED: restore test" scripts/restore-test.sh

if [ "${CI:-}" = true ] && command -v systemctl >/dev/null; then
  echo "== Timers"
  # Undamaged storage, for the runs below.
  sed -i 's|/backups/car-flip-tracker$|/backups/timers|' backup.env
  scripts/backup.sh init >/dev/null
  units=(car-flip-tracker-backup car-flip-tracker-restore-test)
  scripts/install-backup-timers.sh
  for unit in "${units[@]}"; do
    systemctl is-enabled --quiet "$unit.timer" || fail "$unit.timer is not enabled"
    systemctl is-active --quiet "$unit.timer" || fail "$unit.timer is not active"
    grep -qx "Persistent=true" "/etc/systemd/system/$unit.timer" || fail "$unit.timer does not catch up"
    sudo systemctl start "$unit.service" ||
      fail "$unit.service failed: $(journalctl --no-pager -u "$unit.service" | tail -20)"
    pass "$unit runs under systemd"
  done
fi

echo "All checks passed."
