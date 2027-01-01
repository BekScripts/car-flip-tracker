#!/usr/bin/env bash
# Restore a backup. By default into a separate scratch database, which the app does not use, and only
# checking the photos and PDFs. See "Restore a backup" in docs/server-setup.md.
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
Usage: scripts/restore.sh --list                         List the backups.
       scripts/restore.sh [<snapshot>]                   Restore into a scratch database.
       scripts/restore.sh [<snapshot>] --replace-live    Replace the live database, and bring back
                                                         its photos and PDFs.
Without a snapshot ID, the latest backup is used.
USAGE
  exit 2
}

# shellcheck source=scripts/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

# How long the app may take to start again.
wait_seconds="${RESTORE_WAIT_SECONDS:-180}"
# Where the volume with the photos and PDFs is in the api container. See backend/app/files.py.
files_dir="/var/lib/car-flip-tracker/files"

chosen="latest" list="" replace=""
for arg in "$@"; do
  case "$arg" in
    --list) list=1 ;;
    --replace-live) replace=1 ;;
    -*) usage ;;
    *)
      [ "$chosen" = latest ] || usage
      [[ "$arg" =~ ^[0-9a-f]{8,64}$ ]] || usage
      chosen="$arg"
      ;;
  esac
done
[ -z "$list" ] || [ $# -eq 1 ] || usage

# database_exists <name>. No answer is not "no".
database_exists() {
  local count
  count="$(psql postgres <<<"SELECT count(*) FROM pg_database WHERE datname = '$1'")" ||
    fail "the database server did not answer."
  [ "$count" = 1 ]
}

# in_files_volume <script for sh>: runs it in a container of the app, with its user and its volume.
in_files_volume() {
  docker compose run --rm --no-deps -T api sh -c "$1" sh "$files_dir"
}

# What to do with the database from before the swap.
explain_old_database() {
  cat >&2 <<TEXT

The database from before is still there, as $old. To go back to it, run this
before the app starts again, because until then all of its photos and PDFs are there too:

  docker compose exec -T db psql -U $user -d postgres -c 'ALTER DATABASE "$live" RENAME TO "$scratch"' -c 'ALTER DATABASE "$old" RENAME TO "$live"'
  docker compose up -d --wait api

To stay with the restored data, start the app with only the second command. When it works and shows the
right data, delete the database from before:
docker compose exec db dropdb -U $user $old

TEXT
}

# How far replacing the live database is: "stopped" is the app, with everything else as it was,
# "swapping" while Postgres swaps the databases, and "swapped" once that is done.
stage=""

# Whatever stops a restore, the app is not left on half of it.
on_failure() {
  local swapped
  if [ "$stage" = swapping ]; then
    # The answer can be lost after the swap was done.
    swapped="$(psql postgres <<<"SELECT count(*) FROM pg_database WHERE datname = '$old'")" ||
      swapped=""
    [ "$swapped" != 0 ] || stage=stopped
  fi
  case "$stage" in
    stopped)
      echo "The live database was not replaced." >&2
      [ -n "$api_running" ] || return 0
      docker compose start api ||
        echo "Start the app again with: docker compose up -d --wait api" >&2
      ;;
    swapping | swapped)
      # Off before this script lets go of the photos and PDFs. When the app starts, it removes the
      # ones that its database does not name, and some may only be named by the old one.
      docker compose stop api || true
      printf '\nThe app is stopped.' >&2
      explain_old_database
      ;;
  esac
}

# copy_missing_files: puts the photos and PDFs that the restored rows name into the live volume, when
# they are missing there or are not as their row says. It touches no other file.
copy_missing_files() {
  local needed
  # shellcheck disable=SC2016 # for the sh in the container
  local list='set -- "$1/stored"; '"$list_files_script"
  in_files_volume "$list" </dev/null >"$work/files.live"
  find_wrong_files "$work/files.rows" "$work/files.live" >"$work/files.wrong"
  if [ ! -s "$work/files.wrong" ]; then
    echo "Every photo and PDF of the backup is still there."
    return 0
  fi

  cut -d '|' -f 2 "$work/files.wrong" >"$work/files.needed"
  needed="$(awk -F '|' 'reading == "needed" { needed[$1]; next } $2 in needed { sum += $3 }
    END { printf "%.0f\n", sum }' reading=needed "$work/files.needed" reading=rows "$work/files.rows")"
  # shellcheck disable=SC2016 # for the sh in the container
  check_room "$needed" "$(in_files_volume 'df -Pk "$1"' </dev/null)"

  # Through stdin, because the app's user may not read the folder that they were restored to. Each one
  # is whole and on the disk before it moves to its place in one step. What is left in incoming/ when
  # this is stopped is removed by the app's cleanup, which only knows files there, not folders.
  # shellcheck disable=SC2016 # for the sh in the container
  tar -C "$restored_files" --create --transform 's|^|restore-|' --files-from "$work/files.needed" |
    in_files_volume '
      set -e
      cd "$1"
      umask 022
      mkdir -p incoming stored
      rm -f incoming/restore-*
      tar -C incoming --extract --touch --no-same-owner
      for file in incoming/restore-*; do
        chmod 644 "$file"
        sync "$file"
      done
      for file in incoming/restore-*; do
        mv -f "$file" "stored/${file#incoming/restore-}"
      done
      sync stored'

  in_files_volume "$list" </dev/null >"$work/files.live"
  find_wrong_files "$work/files.rows" "$work/files.live" >"$work/files.wrong"
  if [ -s "$work/files.wrong" ]; then
    show_wrong_files "$work/files.wrong"
    fail "these photos and PDFs could not be brought back, by their ID in the table files."
  fi
  echo "Photos and PDFs brought back, with their small versions: $(wc -l <"$work/files.needed") files."
}

start "restore"
check_backup_env
take_lock
check_repository
if [ -n "$list" ]; then
  restic snapshots
  exit
fi
check_database_running

live="$(db_setting POSTGRES_DB)"
user="$(db_setting POSTGRES_USER)"
scratch="${live}_restore"
old="${live}_before_restore"
if [ -n "$replace" ] && database_exists "$old"; then
  explain_old_database
  fail "the database $old is still there, from a restore that was stopped halfway. Nothing was changed. \
To restore again after that, give the ID of the backup, because the latest one can be from just before."
fi

snapshot="$(find_snapshot "$chosen")"
restic snapshots "$snapshot"
# Replacing needs the files twice for a moment: here, and in the volume.
restore_into "$snapshot" "$scratch" "$([ -z "$replace" ] && echo 1 || echo 2)"

if [ -z "$replace" ]; then
  echo "Restored snapshot $snapshot into the database $scratch. The app still uses $live."
  echo "Photos and PDFs checked: $file_count. The live ones were not touched."
  echo "Look at it with:  docker compose exec db psql -U $user -d $scratch"
  echo "Delete it with:   docker compose exec db dropdb -U $user $scratch"
  exit
fi

echo
echo "This replaces the live database $live with snapshot $snapshot, shown above."
if [ -n "$without_files" ]; then
  echo "THIS BACKUP HAS NO PHOTOS AND PDFS. The app will list them, but only show those that are still there."
else
  echo "Its $file_count photos and PDFs come back too, where they are missing or damaged."
fi
echo "Changes made after that backup are lost. The app stops now, and a fresh backup is taken first."
printf 'To go ahead, type: replace %s\n> ' "$live"
read -r answer || answer=""
[ "$answer" = "replace $live" ] || fail "not confirmed. The live database was not touched."

restored="$snapshot"
api_running="$(docker compose ps --status running --quiet api)"
stage=stopped
# Before the backup, so that nothing is entered after it that would then be lost.
docker compose stop api
back_up before-restore go-on

if [ "$file_count" -gt 0 ]; then
  copy_missing_files
fi

# All or nothing, so there is a live database at every moment.
stage=swapping
psql postgres <<SQL || fail "could not swap the databases."
DO 'BEGIN PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN (''$live'', ''$scratch''); END';
BEGIN;
ALTER DATABASE "$live" RENAME TO "$old";
ALTER DATABASE "$scratch" RENAME TO "$live";
COMMIT;
SQL
stage=swapped

# While the app starts, it removes files that its database does not name. Not before it is certain
# that nobody has to go back to the old database, which may name them.
hold_files
# The api brings the database up to date with the migrations as it starts.
docker compose up -d --wait --wait-timeout "$wait_seconds" --no-deps api ||
  fail "the app did not start with the restored data."
# From here on the app works, so it is not stopped again.
stage=""
still_holds_files || fail "the app runs with the restored data, but photos and PDFs that only the \
database from before names may be gone. That database is still there. Delete it with:
docker compose exec db dropdb -U $user $old"
docker compose exec -T db dropdb --force -U "$user" "$old" </dev/null ||
  fail "the app runs with the restored data, but the database from before could not be deleted. Run:
docker compose exec db dropdb -U $user $old"
release_files || true
echo "Replaced the live database with snapshot $restored."
echo "The backup taken just before is snapshot $snapshot."
