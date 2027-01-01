#!/usr/bin/env bash
# Back up a throwaway stack with made-up photos and PDFs to a local S3-compatible server, restore it
# and compare everything. Uses its own clone, project name, storage and database, and removes them at
# the end. With CI=true, also installs the systemd timers and runs them once.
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
tmp="$(mktemp -d)"
server="$tmp/server"
# An install from before the photos and PDFs.
old_server="$tmp/old-server"
old_project="cft-backup-test-$(openssl rand -hex 4)"
units=()
older=""

cleanup() {
  local status=$?
  [ -z "$older" ] || kill -KILL -- "-$older" 2>/dev/null || true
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
  if [ -f "$old_server/.env" ]; then
    cd "$old_server"
    # All of it is made up.
    [ "$status" -eq 0 ] || [ ! -f .files-proof.log ] || tail -n 60 .files-proof.log
    docker compose -p "$old_project" down --volumes --rmi local >/dev/null 2>&1 || true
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

# shellcheck source=scripts/files-proof-lib.sh
source "$repo/scripts/files-proof-lib.sh"
clear_environment "$repo/.env.example"

# fails_with <expected message> <command...>: the command must fail with this message. Leaves all that
# it said in $output.
fails_with() {
  local expected="$1"
  shift
  if output="$("$@" 2>&1)"; then
    fail "should have failed: $*"
  fi
  grep -qF -- "$expected" <<<"$output" || fail "expected '$expected' but got: $output"
  pass "fails with: $expected"
}

# A docker that can wait before one command, so that a test can do something at exactly that moment.
# The real scripts need no switch for the tests this way.
real_docker="$(command -v docker)"
pause="$tmp/pause"
fake_docker="$tmp/fake-docker"
mkdir "$fake_docker"
cat >"$fake_docker/docker" <<FAKE
#!/usr/bin/env bash
pause="\$PAUSE_FOLDER"
at="\$(cat "\$pause/at" 2>/dev/null)"
if [ -n "\$at" ] && [[ "\$*" == *"\$at"* ]]; then
  echo >>"\$pause/seen"
  if [ "\$(wc -l <"\$pause/seen")" -eq "\$(cat "\$pause/nth")" ]; then
    rm "\$pause/at"
    touch "\$pause/reached"
    until [ -e "\$pause/go" ]; do sleep 0.1; done
  fi
fi
exec "$real_docker" "\$@"
FAKE
chmod +x "$fake_docker/docker"

# pause_at <n> <docker arguments> <command...>: starts the command, and returns when it is about to
# run docker with these arguments for the nth time. Then use go_on or kill_it.
pause_at() {
  local at="$2"
  rm -rf "$pause"
  mkdir "$pause"
  echo "$1" >"$pause/nth"
  echo "$at" >"$pause/at"
  shift 2
  # In a process group of its own, so that all of it can be killed at once, as by a power cut.
  PAUSE_FOLDER="$pause" PATH="$fake_docker:$PATH" setsid "$@" >"$tmp/output" 2>&1 <<<"replace carflip" &
  paused=$!
  until [ -e "$pause/reached" ]; do
    kill -0 "$paused" 2>/dev/null || fail "it never ran docker $at: $(cat "$tmp/output")"
    sleep 0.1
  done
}

go_on() {
  touch "$pause/go"
  wait "$paused"
}

kill_it() {
  kill -KILL -- "-$paused"
  wait "$paused" 2>/dev/null || true
}

# said <text>: the command that was paused must have said this.
said() {
  grep -qF -- "$1" "$tmp/output" || fail "expected '$1' but got: $(cat "$tmp/output")"
  pass "it says: $1"
}

# As when the database restarts: ends the session that holds the lock of the photos and PDFs.
end_lock_session() {
  [ "$(sql carflip <<<"SELECT count(pg_terminate_backend(pid)) FROM pg_locks WHERE locktype = 'advisory'")" = 1 ] ||
    fail "expected one session with the lock"
}

# The names of the photos and PDFs in the volume, also while the api is stopped.
names_in_volume() {
  docker run --rm --volume "${project}_files:/files:ro" postgres:18.7-alpine \
    ls /files/stored
}

# not_in <file> <other file>: the lines of the first that the other does not have.
not_in() {
  grep -vxF -f "$2" "$1" || true
}

stored_name() {
  sql carflip <<<"SELECT stored_name FROM files WHERE id = $1"
}

# remember_all: the live rows, photos and PDFs, to compare with later.
remember_all() {
  data carflip >"$tmp/rows.before"
  stored_files >"$tmp/files.before"
}

s3() {
  docker exec "$s3_container" sh -c "$1"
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

# adding_is_off: the app refuses a photo.
adding_is_off() {
  [ ! -e backup-status/files-restore-proof ] || fail "there is a proof"
  request 409 PUT "/api/cars/$car/photos/$(cat /proc/sys/kernel/random/uuid)" --data-binary "@$tmp/photo.jpg"
  pass "the app takes no photos"
}

# not_touched: the app, its rows, files and backups are as before the release check.
not_touched() {
  [ "$(state)" = "$state_before" ] || fail "the release check changed the app"
  data carflip | cmp -s - "$tmp/rows.before" || fail "the release check changed the rows"
  stored_files | cmp -s - "$tmp/files.before" || fail "the release check changed the files"
  [ "$(snapshots)" = "$snapshots_before" ] || fail "the release check changed the backups"
  [ "$(cat backup-status/last-backup backup-status/last-restore-test)" = "$status_files" ] ||
    fail "the release check changed the status of the backups"
  pass "the app, its data and its backups were not touched"
}

# proof_leftovers: whatever the release check still has in Docker or in the checkout.
proof_leftovers() {
  docker ps --all --format '{{.Names}} {{.Label "car-flip-tracker.restic"}}' | grep cft-files-proof || true
  docker volume ls --quiet | grep cft-files-proof || true
  docker network ls --format '{{.Name}}' | grep cft-files-proof || true
  docker image ls --format '{{.Repository}}' | grep cft-files-proof || true
  ls -d .files-proof 2>/dev/null || true
}

# fit_to_paste: nothing about the storage or the server was printed.
fit_to_paste() {
  local word
  for word in "$tmp" "$server" "$s3_port" s3: backups/ test-key "$s3_secret" "$project" "$proof_file_name"; do
    ! grep -qF -- "$word" "$tmp/output" || fail "the release check printed '$word'"
  done
  said "It is not for GitHub"
}

# stale_lock <env file> <folder in the bucket>: what a restic that was killed leaves in the storage.
stale_lock() {
  local id
  id="$(
    # shellcheck source=scripts/backup-lib.sh
    source "$repo/scripts/backup-lib.sh"
    cd "$server"
    docker run --detach --interactive --rm --network host --env-file "$1" "$restic_image" \
      --no-cache backup --stdin
  )"
  for _ in $(seq 100); do
    [ -z "$(s3 "ls /tmp/backups/$2/locks 2>/dev/null")" ] || break
    sleep 0.2
  done
  docker kill "$id" >/dev/null
  [ -n "$(s3 "ls /tmp/backups/$2/locks")" ] || fail "there is no lock in $2"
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
write_env .env "$project" "$web_port"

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

# older_install: what an install from before the photos and PDFs goes through, with the release check. In
# a stack and storage folder of its own, and beside the tests below, because it does not need them.
older_install() {
  set +m
  project="$old_project" server="$old_server" tmp="$tmp/older"
  pause="$tmp/pause"

  echo "== An install from before the photos and PDFs"
  files_commit="$(git -C "$repo" log --diff-filter=A --format=%H -- backend/app/files.py | tail -n 1)"
  git init --quiet --bare --initial-branch=main "$tmp/old-origin.git"
  git -C "$repo" push --quiet "$tmp/old-origin.git" "$files_commit^:refs/heads/main"
  git clone --quiet "$tmp/old-origin.git" "$server"
  cp "$tmp/backup.env" "$server/backup.env"
  cd "$server"
  write_env .env "$project" "$(free_port)"
  scripts/deploy.sh
  add_user from-before@example.com
  # Cars with a text in the one field for notes that there was: an ordinary one, one that is longer
  # than a note may be now, and a blank one.
  sql carflip <<'SQL'
INSERT INTO cars (user_id, year, make, model, stage, notes)
SELECT users.id, 2018, 'Toyota', 'Camry', 'bidding', texts.text
FROM users, (VALUES (1, E' Two keys\r\n\n=1+1 \t🚗 '), (2, repeat('made up ', 1000)), (3, E' \n')) AS texts (n, text)
ORDER BY texts.n;
SQL
  # car_texts <table> <column>: the texts that are not blank, as they are.
  car_texts() {
    sql carflip <<<"SELECT md5($2), length($2) FROM $1 WHERE $2 ~ '[^[:space:]]' ORDER BY id"
  }
  old_texts="$(car_texts cars notes)"
  [ "$(wc -l <<<"$old_texts")" -eq 2 ] || fail "the made-up cars have no texts"
  old_volume() { docker volume ls --quiet | grep -x "${project}_files" || true; }
  [ -z "$(old_volume)" ] || fail "the old version already has a volume for files"
  # The new scripts, while the old version still runs.
  git -C "$repo" push --quiet "$tmp/old-origin.git" HEAD:refs/heads/main
  git pull --quiet --ff-only
  scripts/backup.sh init
  scripts/backup.sh | tee "$tmp/output"
  from_before="$(sed -n 's/^Backup done: snapshot \([0-9a-f]*\)$/\1/p' "$tmp/output")"
  [ -z "$(old_volume)" ] || fail "the backup made an empty volume"
  pass "it is backed up, and no volume was made"
  scripts/restore-test.sh | tee "$tmp/output"
  said "Photos and PDFs checked: 0"
  [ -n "$(old_volume)" ] || fail "the restore test made no volume, so this no longer tests anything"
  scripts/deploy.sh
  printf '%s %s 4\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(git rev-parse HEAD)" >backup-status/files-restore-proof
  [ "$(car_texts car_notes body)" = "$old_texts" ] || fail "the update changed the notes of the cars"
  pass "after the update, the text of each car is a note, exactly as it was"
  add_made_up_data
  pass "after the update, the app takes photos"
  echo "== The release check"
  # Real ones from the scripts above, but no proof yet.
  rm -f backup-status/files-restore-proof
  status_files="$(cat backup-status/last-backup backup-status/last-restore-test)"
  log_in
  adding_is_off
  remember_all
  state_before="$(state)"
  snapshots_before="$(snapshots)"

  cp backup.env "$tmp/backup.env"
  sed -i 's|/backups/old-install$|/backups|' backup.env
  fails_with "have a folder behind the bucket" scripts/files-release-check.sh
  cp "$tmp/backup.env" backup.env
  echo change >>README.md
  fails_with "local changes" scripts/files-release-check.sh
  git checkout --quiet README.md
  mkdir "$tmp/fake-curl"
  cat >"$tmp/fake-curl/curl" <<'CURL'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  [ "$1" != --output ] || echo '{"detail":"The server is busy with other photos. Try again in a moment."}' >"$2"
  shift
done
printf 503
CURL
  chmod +x "$tmp/fake-curl/curl"
  # shellcheck disable=SC2329 # used by fails_with
  too_little_memory() {
    PATH="$tmp/fake-curl:$PATH" add_file "/api/cars/$car/photos" "$tmp/photo.jpg" photo.jpg
  }
  fails_with "too little free memory" too_little_memory
  ! grep -q '[0-9]' <<<"$output" || fail "it says how much memory there is: $output"

  scripts/files-release-check.sh | tee "$tmp/output"
  fit_to_paste
  [[ "$(cat backup-status/files-restore-proof)" =~ ^[0-9TZ:-]{20}\ $(git rev-parse HEAD)\ 4$ ]] ||
    fail "the proof is: $(cat backup-status/files-restore-proof)"
  [ -z "$(proof_leftovers)" ] || fail "the release check left behind: $(proof_leftovers)"
  pass "it removed everything it made"
  not_touched
  add_file "/api/cars/$car/photos" "$tmp/photo.jpg" "allowed.jpg"
  pass "the app takes photos now"

  remember_all
  echo "-- Killed halfway"
  pause_at 1 "compose down --volumes" scripts/files-release-check.sh
  kill_it
  adding_is_off
  [ -n "$(proof_leftovers)" ] || fail "nothing was left behind, so this tests nothing"
  not_touched
  stale_lock .files-proof/cft-files-proof-*/backup.env old-install-files-proof
  stale_lock backup.env old-install

  echo "-- With a damaged backup, after the run that was killed"
  pause_at 1 "compose down --volumes" scripts/files-release-check.sh
  # shellcheck disable=SC2016 # for the sh in the container
  s3 'for f in /tmp/backups/old-install-files-proof/data/*/*; do printf broken >"$f"; done'
  ! go_on || fail "the release check passed with a damaged backup"
  said "FAILED while: Restoring them into a new database and volume"
  fit_to_paste
  adding_is_off
  [ -z "$(proof_leftovers)" ] || fail "the release check left behind: $(proof_leftovers)"
  not_touched
  [ -n "$(s3 'ls /tmp/backups/old-install/locks')" ] || fail "it removed a lock from the real backups"
  pass "it only removed the lock in its own storage folder"
  s3 'rm /tmp/backups/old-install/locks/*'

  stored_files >"$tmp/files.before"
  replace_with_backup "$from_before"
  [ "$(sql carflip <<<"SELECT string_agg(email, ' ') FROM users")" = from-before@example.com ] ||
    fail "the backup from before the photos did not come back"
  [ "$(car_texts car_notes body)" = "$old_texts" ] || fail "the restored notes are not as they were"
  stored_files | cmp -s - "$tmp/files.before" || fail "restoring it changed the photos and PDFs"
  pass "a backup from before the photos restores, and touches none of them"
}

mkdir "$tmp/older"
sed 's|/backups/car-flip-tracker$|/backups/old-install|' backup.env >"$tmp/older/backup.env"
chmod 600 "$tmp/older/backup.env"
# In a process group of its own, for cleanup.
set -m
older_install </dev/null >"$tmp/older.log" 2>&1 &
older=$!
set +m

echo "== Start the app with some data"
docker compose up --detach --wait --quiet-pull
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
# backup_at <days ago> <time> [restic options...]: a small backup dated in the past. Prints its ID.
backup_at() {
  local day id
  day="$(python3 -c 'import datetime as d, sys
print(d.datetime.now(d.UTC).date() - d.timedelta(days=int(sys.argv[1])))' "$1")"
  id="$(
    # shellcheck source=scripts/backup-lib.sh
    source scripts/backup-lib.sh
    restic backup --host "$snapshot_host" --time "$day $2" "${@:3}" /etc/hostname |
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

echo "== Photos and PDFs: back up, delete everything, restore"
open_throwaway_gate
add_made_up_data
send POST "/api/cars/$car/notes" \
  "{\"key\": \"$(cat /proc/sys/kernel/random/uuid)\", \"body\": \"Two keys\\n\\n  and a fob 🚗\"}"
[ "$(sql carflip <<<"SELECT body = E'Two keys\n\n  and a fob 🚗' FROM car_notes")" = t ] ||
  fail "the note is not as it was sent"
pass "the app took 3 photos, a PDF and a note"
remember
in_files 'echo "as it was sent" >incoming/unfinished'
scripts/backup.sh
listed="$(
  # shellcheck source=scripts/backup-lib.sh
  source scripts/backup-lib.sh
  restic ls "$(find_snapshot latest)"
)"
grep -q "/files/stored/$(stored_name "$photo").small$" <<<"$listed" || fail "a small photo is not in the backup"
! grep -q incoming <<<"$listed" || fail "an unfinished upload is in the backup"
pass "an unfinished upload is not in the backup"
scripts/restore-test.sh | tee "$tmp/output"
said "Photos and PDFs checked: $file_total"
grep -Eqx '[0-9TZ:-]{20} [0-9a-f]{8}' backup-status/last-restore-test ||
  fail "last-restore-test has another form: $(cat backup-status/last-restore-test)"
wipe_throwaway
replace_with_backup "$(awk '{ print $2 }' backup-status/last-backup)"
came_back

echo "== A photo or PDF that is missing, changed or cut in the backup fails the restore test"
# damaged <ID> <"" or .small> <expected problem> <command for sh, with the file as $file>
damaged() {
  local name
  name="$(stored_name "$1")"
  in_files "file=stored/$name$2; cp -p \$file /tmp/kept; $4"
  scripts/backup.sh >/dev/null
  in_files "cp -p /tmp/kept stored/$name$2"
  fails_with "- file $1$3" scripts/restore-test.sh
  ! grep -qF -e "$name" -e "${proof_file_name%% *}" <<<"$output" || fail "the message has a name: $output"
}
# shellcheck disable=SC2016 # for the sh in the container
change='printf "something else" | dd of=$file bs=1 seek=500 conv=notrunc status=none'
damaged "$photo" "" ": missing" "rm \$file"
damaged "$receipt" "" ": wrong content" "$change"
damaged "$pdf" "" ": wrong size" "truncate -s -10 \$file"
damaged "$photo" .small ", small version: missing" "rm \$file"
damaged "$receipt" .small ", small version: wrong content" "$change"
stored_files | cmp -s - "$tmp/files.before" || fail "the photos were not put back"

echo "== An expense with photos deleted while a backup runs"
pause_at 1 "--no-cache backup --host" scripts/backup.sh
request 204 DELETE "/api/expenses/$expense?with_files=true"
stored_files | cmp -s - "$tmp/files.before" || fail "a file was removed during the backup"
pass "the files stay while the backup runs"
go_on || fail "the backup failed: $(cat "$tmp/output")"
scripts/restore-test.sh | tee "$tmp/output"
said "Photos and PDFs checked: $file_total"
pass "the backup is whole"
# The cleanup only removes what is older than an hour.
in_files 'touch -d "2 hours ago" stored/*'
docker compose exec -T api python -m app.cli clean-files | tee "$tmp/output"
said "Removed 3."
[ "$(stored_files | wc -l)" -eq 4 ] || fail "the files of the deleted expense are still there"

echo "== A backup that lost its lock does not count"
before_ids="$(snapshots)"
cp backup-status/last-backup "$tmp/last-backup"
pause_at 1 "--no-cache backup --host" scripts/backup.sh
end_lock_session
! go_on || fail "a backup without the lock passed"
said "the database session ended during the backup"
cmp -s backup-status/last-backup "$tmp/last-backup" || fail "it changed last-backup"
[ "$(snapshots)" = "$before_ids" ] || fail "its snapshot is still stored"
pass "it left no snapshot"

echo "== All photos and PDFs are lost"
scripts/backup.sh >/dev/null
good="$(snapshots | tail -n 1)"
cp backup-status/last-backup "$tmp/last-backup"
remember_all
docker compose rm --stop --force api
docker volume rm "${project}_files" >/dev/null
fails_with "none of them are there" scripts/backup.sh
! docker volume ls --quiet | grep -qx "${project}_files" || fail "the backup made an empty volume"
pass "the backup made no volume"
cmp -s backup-status/last-backup "$tmp/last-backup" || fail "it changed last-backup"
missing="$(snapshots --tag files-missing)"
[ "$(wc -w <<<"$missing")" -eq 1 ] || fail "expected one backup without files, found: $missing"
scripts/restore-test.sh | tee "$tmp/output"
said "Restore test passed: snapshot $good"
scripts/restore.sh | tee "$tmp/output"
said "Restored snapshot $good into"
scripts/restore.sh "$missing" 2>&1 | tee "$tmp/output"
said "this backup has only the database"
said "Restored snapshot $missing into"
replace_with_backup 2>&1 | tee "$tmp/output"
said "Replaced the live database with snapshot $good"
came_back
# Dated after a good one of the same day, whose place it must not take.
old_missing="$(backup_at 5 03:00:00 --tag files-missing)"
scripts/backup.sh >/dev/null
kept="$(snapshots)"
for id in "$good" "$later_old" "$oldest"; do
  grep -q "^${id:0:8}" <<<"$kept" || fail "the good backup $id was removed. Kept: $kept"
done
! grep -q "^${old_missing:0:8}" <<<"$kept" || fail "the old backup without files is still there"
[ -z "$(snapshots --tag files-missing)" ] || fail "a backup without files is still there"
pass "the next good backup removed those without files, and no good one"

echo "== Replace the live database and bring photos back"
# A second expense, since the first was deleted.
send POST "/api/cars/$car/expenses" '{"category": "parts", "amount_cents": 100}'
expense="$(answered_id)"
add_file "/api/expenses/$expense/files" "$tmp/receipt.jpg" "$proof_file_name.jpg"
receipt="$(answered_id)"
scripts/backup.sh >/dev/null
chosen="$(snapshots | tail -n 1)"
data carflip >"$tmp/rows.chosen"
stored_files >"$tmp/files.chosen"

# What differs from that backup: a photo is deleted, one is damaged, and one that is added after it
# is damaged too, and old enough for the cleanup.
photo_name="$(stored_name "$photo")"
receipt_name="$(stored_name "$receipt")"
request 204 DELETE "/api/files/$photo"
in_files "file=stored/$receipt_name; $change"
add_file "/api/cars/$car/photos" "$tmp/photo.jpg" "later.jpg"
later="$(answered_id)"
later_name="$(stored_name "$later")"
request 200 GET "/api/files/$later"
cp "$tmp/body" "$tmp/later.saved"
in_files "file=stored/$later_name; $change; touch -d '2 hours ago' stored/$later_name*"
in_files "[ ! -e stored/$photo_name ]" || fail "the deleted photo is still there"
remember_all
later_file="$(grep "$later_name$" "$tmp/files.before")"

# as_before: the live rows, photos and PDFs are as they were, and the app works.
as_before() {
  docker compose up --detach --wait
  data carflip | cmp -s - "$tmp/rows.before" || fail "the live rows changed"
  stored_files | cmp -s - "$tmp/files.before" || fail "the live photos and PDFs changed"
  pass "nothing changed"
}
# old_is_whole: the database from before the swap and all of its files are there.
old_is_whole() {
  data carflip_before_restore | cmp -s - "$tmp/rows.before" || fail "the old database is not whole"
  sed 's|.*  stored/||' "$tmp/files.before" >"$tmp/names.before"
  names_in_volume >"$tmp/names"
  [ -z "$(not_in "$tmp/names.before" "$tmp/names")" ] || fail "files of the old database are gone"
  pass "the old database and all of its files are there"
}
# go_back: exactly what the message says.
go_back() {
  grep '^  docker compose' <<<"$1" >"$tmp/go-back"
  [ "$(wc -l <"$tmp/go-back")" -eq 2 ] || fail "the message does not say how to go back: $1"
  bash -e "$tmp/go-back" </dev/null
  data carflip | cmp -s - "$tmp/rows.before" || fail "going back did not bring the old rows"
  request 200 GET "/api/files/$large"
  pass "going back works as the message says"
}

fails_with "not confirmed" scripts/restore.sh "$chosen" --replace-live <<<"yes"
as_before

mkdir "$tmp/fake-df"
printf '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "disk 9 9 2097152 99%% /"\n' >"$tmp/fake-df/df"
chmod +x "$tmp/fake-df/df"
fails_with "not enough room on the disk" env PATH="$tmp/fake-df:$PATH" scripts/restore.sh "$chosen" --replace-live
as_before

pause_at 1 "--no-cache backup --host" scripts/restore.sh "$chosen" --replace-live
[ -z "$(docker compose ps --status running --quiet api)" ] || fail "the api was not stopped before the backup"
end_lock_session
! go_on || fail "a restore went on without its backup"
said "The live database was not replaced."
[ -n "$(docker compose ps --status running --quiet api)" ] || fail "the api was not started again"
as_before

# run_api: the start of each command in a container of the app.
run_api="compose run --rm --no-deps -T api sh -c"
echo "-- Killed before the app is stopped"
pause_at 1 "compose stop api" scripts/restore.sh "$chosen" --replace-live
kill_it
as_before
echo "-- Killed after the backup"
pause_at 1 "$run_api" scripts/restore.sh "$chosen" --replace-live
kill_it
as_before
echo "-- Killed after the photos were copied"
pause_at 4 "$run_api" scripts/restore.sh "$chosen" --replace-live
kill_it
docker compose up --detach --wait
data carflip | cmp -s - "$tmp/rows.before" || fail "the live rows changed"
stored_files >"$tmp/files"
[ -z "$(not_in "$tmp/files.chosen" "$tmp/files")" ] || fail "not all photos were copied"
grep -qxF -- "$later_file" "$tmp/files" || fail "a file that no restored row names was touched"
pass "the missing and the damaged photo are whole, and no other file was touched"
stored_files >"$tmp/files.before"
echo "-- Killed after the databases were swapped"
pause_at 1 "compose up -d --wait" scripts/restore.sh "$chosen" --replace-live
kill_it
data carflip | cmp -s - "$tmp/rows.chosen" || fail "the live database does not hold the backup"
old_is_whole
fails_with "is still there, from a restore that was stopped" scripts/restore.sh "$chosen" --replace-live
go_back "$output"

echo "-- The app does not start with the restored data"
real_version="$(migration)"
# Whole for this backup, because a backup of a damaged photo is refused before that.
in_files "cat >stored/$later_name" <"$tmp/later.saved"
sql carflip <<<"UPDATE alembic_version SET version_num = 'ffffffffffff'"
scripts/backup.sh >/dev/null
broken="$(snapshots | tail -n 1)"
sql carflip <<<"UPDATE alembic_version SET version_num = '$real_version'"
fails_with "the app did not start with the restored data" \
  env RESTORE_WAIT_SECONDS=20 scripts/restore.sh "$broken" --replace-live <<<"replace carflip"
[ -z "$(docker compose ps --status running --quiet api)" ] || fail "the api was not stopped"
old_is_whole
go_back "$output"
(
  # shellcheck source=scripts/backup-lib.sh
  source scripts/backup-lib.sh
  restic forget "$broken"
)

echo "-- Not stopped"
request 200 GET "/api/files/$large"
in_files "rm stored/$photo_name; file=stored/$receipt_name; $change
  file=stored/$later_name; $change; touch -d '2 hours ago' stored/$later_name*"
replace_with_backup "$chosen" | tee "$tmp/output"
said "Replaced the live database with snapshot $chosen"
data carflip | cmp -s - "$tmp/rows.chosen" || fail "the live database does not hold the backup"
stored_files >"$tmp/files"
[ -z "$(not_in "$tmp/files.chosen" "$tmp/files")" ] || fail "not all photos came back"
grep -qxF -- "$later_file" "$tmp/files" || fail "a file that only the old database names is gone"
pass "the deleted and the damaged photo are back, and the app removed nothing as it started"
request 200 GET "/api/files/$photo"
[ -z "$(sql postgres <<<"SELECT 1 FROM pg_database WHERE datname = 'carflip_before_restore'")" ] ||
  fail "the old database is still there"

echo "-- Killed after the app started"
data carflip >"$tmp/rows.chosen"
pause_at 1 "dropdb" scripts/restore.sh "$chosen" --replace-live
kill_it
request 200 GET "/api/health"
fails_with "is still there, from a restore that was stopped" scripts/restore.sh --replace-live
docker compose exec -T db dropdb -U carflip carflip_before_restore
pass "the app runs with the restored data"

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

echo "== No update while all photos and PDFs are lost"
before="$(state)"
in_files 'mv stored lost'
fails_with "the backup failed" scripts/deploy.sh
in_files 'mv lost stored'
[ "$(state)" = "$before" ] || fail "the refused update changed the stack"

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

echo "== An install from before the photos and PDFs, and the release check"
if ! wait "$older"; then
  cat "$tmp/older.log"
  fail "these tests failed, see above"
fi
older=""
cat "$tmp/older.log"

echo "== Damage is found"
docker exec "$s3_container" sh -c \
  'for f in /tmp/backups/car-flip-tracker/data/*/*; do printf broken > "$f"; done'
fails_with "FAILED: restore test" scripts/restore-test.sh

if [ "${CI:-}" = true ]; then
  echo "== Timers"
  command -v systemctl >/dev/null || fail "the timers were not tested, because there is no systemd"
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
