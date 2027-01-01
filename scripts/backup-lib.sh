# shellcheck shell=bash
# Shared by backup.sh, restore.sh and restore-test.sh. See "Backups" in docs/server-setup.md.
# A backup is one restic snapshot holding database.dump, manifest.tsv and files/stored, which has the
# photos and PDFs. The manifest lists the migration and, per table, the row count and a hash of the
# data, from the same moment as the dump.

restic_image="restic/restic:0.20.0"
# Copies to keep: every one from the last 3 days, so that a backup before an update or a restore
# never removes a good one from the same day, and before that the last one of each day, week and
# month.
keep=(--keep-within 3d --keep-daily 7 --keep-weekly 4 --keep-monthly 12)
# Fixed, so that restic sees every backup as coming from the same machine and folder.
snapshot_host="car-flip-tracker"
snapshot_dir="/car-flip-tracker"
# Other folders to back up, as "host folder:name in the backup". For example
# "/srv/car-flip-tracker/scans:scans". They are not restored by restore.sh. The photos and PDFs of the
# app are not one of them: they are always backed up.
backup_folders=()
# On a backup that has the rows of the photos and PDFs, but none of the files. It is only used by its
# ID, and never takes the place of a good one.
files_missing_tag="files-missing"
# Where the files are restored to first. In the checkout, because /tmp can be in memory.
restore_folder=".restore-work"
# The free space that must stay on the disk, as in backend/app/files.py. The database is on it too.
keep_free_bytes=$((2 * 1024 * 1024 * 1024))
lock_wait="${BACKUP_LOCK_WAIT_SECONDS:-3600}"

# The migration, then per table: name, row count and a hash of all rows.
manifest_sql="$(
  cat <<'SQL'
SELECT concat_ws(E'\t', 'migration', version_num) FROM alembic_version;
SELECT format(
  $$SELECT concat_ws(E'\t', 'table', %L, count(*),
    md5(coalesce(string_agg(t::text, E'\n' ORDER BY t::text), ''))) FROM public.%I AS t$$,
  table_name, table_name)
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name
\gexec
SQL
)"

# One line for each file that a row names: row ID, name, size and SHA-256.
files_sql="$(
  cat <<'SQL'
SELECT id, stored_name, size_bytes, sha256 FROM files
UNION ALL
SELECT id, stored_name || '.small', small_size_bytes, small_sha256 FROM files
WHERE media_type = 'image/jpeg'
ORDER BY 1, 2;
SQL
)"

# For sh, here and in the api container. Prints "<name> <size>" and "<name> <SHA-256>" for each file
# in the folder $1.
list_files_script="$(
  cat <<'SH'
[ -d "$1" ] || exit 0
cd "$1" || exit 1
find . -maxdepth 1 -type f -printf '%f %s\n'
find . -maxdepth 1 -type f -exec sha256sum {} + | sed 's|^\([0-9a-f]*\)  \./\(.*\)|\2 \1|'
SH
)"

fail() {
  echo "Error: $*" >&2
  exit 1
}

# Run from the checkout, next to .env and backup.env.
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

check_backup_env() {
  [ -f backup.env ] ||
    fail "backup.env is missing. See \"Backups\" in docs/server-setup.md."
  local exposed
  exposed="$(find -L backup.env \( -perm -040 -o -perm -020 -o -perm -004 -o -perm -002 \))"
  [ -z "$exposed" ] || fail "backup.env is open to other users of this machine. Run: chmod 600 backup.env"
  local name
  for name in RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
    grep -q "^$name=." backup.env || fail "$name is not set in backup.env."
  done
}

# Only one backup, restore or restore test at a time. Waits for the one that is running.
take_lock() {
  exec 9>>.backup.lock
  if ! flock -n 9; then
    echo "Waiting for another backup or restore to finish..."
    flock -w "$lock_wait" 9 || fail "another backup or restore is still running after ${lock_wait}s."
  fi
}

restic_volumes=()
restic() {
  # The label lets files-release-check.sh find what a run that was killed left behind.
  docker run --rm --label "car-flip-tracker.restic=${PWD##*/}" --network host \
    --user "$(id -u):$(id -g)" --env-file backup.env "${restic_volumes[@]}" "$restic_image" --no-cache "$@"
}

check_repository() {
  local status=0
  restic cat config >/dev/null || status=$?
  [ "$status" -ne 10 ] || fail "the backup storage is not set up yet. Run: scripts/backup.sh init"
  [ "$status" -eq 0 ] || fail "cannot open the backup storage. See the message above."
}

# snapshot_ids [restic options...]: prints the short IDs, oldest first.
snapshot_ids() {
  restic snapshots --compact "$@" | awk '$1 ~ /^[0-9a-f]{8}$/ { print $1 }'
}

# find_snapshot <snapshot ID or latest>: prints the short ID of that backup. The latest one is never
# one without its files.
find_snapshot() {
  local all without found
  # restic refuses these filters together with a snapshot ID.
  if [ "$1" = latest ]; then
    all="$(snapshot_ids --host "$snapshot_host" --path "$snapshot_dir")" ||
      fail "could not list the backups."
    without="$(snapshot_ids --tag "$files_missing_tag")" || fail "could not list the backups."
    found="$(awk 'NR == FNR { skip[$1]; next } !($1 in skip) { id = $1 } END { print id }' \
      <(echo "$without") <(echo "$all"))"
  else
    found="$(snapshot_ids "$1" | tail -n 1)"
  fi
  [ -n "$found" ] || fail "there is no backup $1."
  echo "$found"
}

# has_no_files <short snapshot ID>: whether it is a backup without its files.
has_no_files() {
  local without
  without="$(snapshot_ids --tag "$files_missing_tag")" || fail "could not list the backups."
  grep -Fxq -- "$1" <<<"$without"
}

# psql [database]: runs SQL from stdin and prints bare values. Defaults to the live database.
psql() {
  docker compose exec -T db sh -c \
    'exec psql -v ON_ERROR_STOP=1 -qAtX -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}"' sh "$@"
}

# db_setting <name>: a setting of the database container, like POSTGRES_DB.
db_setting() {
  # Not reading from stdin, which restore.sh keeps for the confirmation.
  docker compose exec -T db printenv "$1" </dev/null
}

check_database_running() {
  [ -n "$(docker compose ps --status running --quiet db)" ] ||
    fail "the database is not running. Start it with: docker compose up -d db"
}

record_status() {
  local name="$1" snapshot="$2"
  mkdir -p backup-status
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$snapshot" >"backup-status/.$name"
  mv "backup-status/.$name" "backup-status/$name"
}

# Sets $files_volume to the volume with the photos and PDFs, or to nothing when there is none yet, as
# before the first update to a version with files. Mounting a volume that does not exist makes an
# empty one, so nothing here mounts it without asking first.
find_files_volume() {
  local config name volumes
  config="$(docker compose config)" || fail "Docker Compose could not read its files and .env."
  name="$(awk '
    /^[^ ]/ { volumes = ($0 == "volumes:") }
    /^  [^ ]/ { files = (volumes && $0 == "  files:") }
    files && /^    name: / { print $2 }' <<<"$config" | tr -d "\"'")"
  [ -n "$name" ] || fail "could not find the volume of the photos and PDFs in the Compose files."
  volumes="$(docker volume ls --quiet)" || fail "Docker did not say which volumes there are."
  files_volume=""
  ! grep -Fxq -- "$name" <<<"$volumes" || files_volume="$name"
}

# Removes what uploads and deletions left behind, so that it is not backed up. Not being able to, such
# as during an upload, is no reason to go without a backup.
clean_files() {
  [ -n "$(docker compose ps --status running --quiet api)" ] || return 0
  [ "$(psql <<<"SELECT to_regclass('public.files') IS NOT NULL")" = t ] || return 0
  docker compose exec -T api python -m app.cli clean-files </dev/null ||
    echo "Warning: not all leftover files were removed, see above. This does not harm the backup." >&2
}

# The session below is one psql that stays open. ask <SQL>: sends it something. In a subshell,
# because writing to a psql that has ended would end this script without a word.
ask() {
  (printf '%s\n' "$1" >&"$session_in") 2>/dev/null
}

# answers <text>: whether the next line from the session is this, within 90 seconds.
answers() {
  local line=""
  IFS= read -r -t 90 line <&"$session_out" && [ "$line" = "$1" ]
}

# hold_files: from here on, the app removes no photo or PDF from the disk, and still takes new ones.
# It holds the lock that the app needs for that, in a database session of its own: until release_files,
# or until that session ends for any reason, such as this script being killed.
hold_files() {
  files_lock="$(sed -n 's/^BACKUP_LOCK = \([0-9_]*\)$/\1/p' backend/app/files.py | tr -d _)"
  [[ "$files_lock" =~ ^[0-9]+$ ]] ||
    fail "could not find the number of the lock in backend/app/files.py."
  coproc LIVE { psql; }
  # Copies, because bash clears LIVE as soon as psql exits.
  session_pid="$LIVE_PID"
  exec {session_in}>&"${LIVE[1]}" {session_out}<&"${LIVE[0]}"
  if ! ask "SET lock_timeout = '60s'; SELECT 'held' FROM pg_advisory_lock_shared($files_lock);" ||
    ! answers held || ! ask "RESET lock_timeout;"; then
    fail "could not make sure that no photo or PDF is removed meanwhile."
  fi
}

# Whether the session is still there. If so, it held the lock all the time, because Postgres only
# takes it away when the session ends.
still_holds_files() {
  ask "SELECT 'here';" && answers here
}

# release_files: lets go of the lock. Fails when it was not held all the time until now.
release_files() {
  local held=""
  if ask "SELECT pg_advisory_unlock_shared($files_lock);" && answers t; then
    held=1
  fi
  ask '\q' || true
  exec {session_in}>&- {session_out}<&-
  # Without an answer, psql may never end by itself.
  [ -n "$held" ] || kill "$session_pid" 2>/dev/null || true
  wait "$session_pid" 2>/dev/null || true
  [ -n "$held" ]
}

# dump_database <folder>: writes database.dump and manifest.tsv from one snapshot of the database.
# After hold_files, in the same session. The transaction only starts once the lock is held, so no row
# in the dump can name a file that is already gone.
dump_database() {
  local folder="$1" snapshot="" line finished=""
  if ! ask "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" ||
    ! IFS= read -r snapshot <&"$session_out"; then
    fail "could not start reading the database."
  fi
  docker compose exec -T db sh -c \
    'exec pg_dump --format=custom --snapshot="$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    sh "$snapshot" </dev/null >"$folder/database.dump"
  ask "$manifest_sql"$'\n'"SELECT 'end';" ||
    fail "could not count the rows of the database."
  while IFS= read -r line <&"$session_out"; do
    if [ "$line" = end ]; then
      finished=1
      break
    fi
    echo "$line"
  done >"$folder/manifest.tsv"
  [ -n "$finished" ] || fail "could not count the rows of the database."
  # Without an open transaction while restic runs, which can take long.
  ask "COMMIT;" || fail "the database stopped answering."
}

# file_rows <manifest>: how many photos and PDFs the database had. 0 before the files too.
file_rows() {
  awk -F '\t' '$1 == "table" && $2 == "files" { rows = $3 } END { print rows + 0 }' "$1"
}

# all_files_lost <manifest>: whether there are rows of photos and PDFs, but no file at all.
all_files_lost() {
  local found
  [ "$(file_rows "$1")" -gt 0 ] || return 1
  [ -n "$files_volume" ] || return 0
  found="$(docker run --rm --network none --user "$(id -u):$(id -g)" --entrypoint sh \
    -v "$files_volume:/files:ro,nocopy" "$restic_image" -c \
    'if [ -d /files/stored ]; then find /files/stored -type f | head -n 1; fi')" ||
    fail "could not look into the volume of the photos and PDFs."
  [ -z "$found" ]
}

# back_up <tag> [go-on]: backs up the live database with its photos and PDFs, removes copies that are
# no longer kept, and checks the stored backups. Sets $snapshot to the new snapshot ID.
# When all files are lost, the database is still saved, but it does not count as a backup. That fails,
# or with go-on it only warns, for the restore that brings them back.
back_up() {
  local tag="$1" go_on="${2:-}" folder="$work/backup" entry status=0 lost="" problem="" ids=()
  check_database_running
  find_files_volume
  clean_files
  mkdir "$folder"
  hold_files
  dump_database "$folder"

  local restic_volumes=(-v "$folder:$snapshot_dir:ro") tags=(--tag "$tag")
  if [ -n "$files_volume" ]; then
    # Docker cannot make this folder itself inside a read-only one.
    mkdir "$folder/files"
    restic_volumes+=(-v "$files_volume:$snapshot_dir/files:ro,nocopy")
  fi
  for entry in "${backup_folders[@]}"; do
    restic_volumes+=(-v "${entry%%:*}:$snapshot_dir/${entry#*:}:ro")
  done
  if all_files_lost "$folder/manifest.tsv"; then
    lost=1
    tags+=(--tag "$files_missing_tag")
  fi
  # incoming/ holds photos as they were sent, with their location.
  restic backup --host "$snapshot_host" "${tags[@]}" --exclude "$snapshot_dir/files/incoming" \
    "$snapshot_dir" | tee "$work/backup.log" || status=$?
  snapshot="$(sed -n 's/^snapshot \([0-9a-f]*\) saved$/\1/p' "$work/backup.log")"
  if [ "$status" -ne 0 ]; then
    problem="restic could not save everything (exit status $status)."
  elif [ -z "$snapshot" ]; then
    problem="restic did not save a snapshot."
  fi
  release_files || problem="${problem:-the database session ended during the backup, so photos or \
PDFs may be missing in it.}"
  if [ -n "$problem" ]; then
    # Not left there, where it could be taken for a good one.
    [ -z "$snapshot" ] || restic forget "$snapshot" ||
      echo "Warning: snapshot $snapshot is not a good backup, but could not be removed." >&2
    fail "$problem"
  fi
  if [ -n "$lost" ]; then
    # Removes no older backup, since one of them still has the files.
    problem="the database names photos and PDFs, but none of them are there. Only the database was \
saved, as snapshot $snapshot. The older backups were all kept."
    [ -n "$go_on" ] || fail "$problem Bring the files back with scripts/restore.sh. See \
docs/server-setup.md."
    echo "Warning: $problem" >&2
    return 0
  fi

  # Now that there is a good one. The rules below do not look at tags, so one without files could
  # otherwise be kept as the last one of its day, instead of a good one.
  mapfile -t ids < <(snapshot_ids --tag "$files_missing_tag" || echo failed)
  [[ " ${ids[*]} " != *" failed "* ]] || fail "could not list the backups."
  [ "${#ids[@]}" -eq 0 ] || restic forget "${ids[@]}"
  restic forget --group-by host "${keep[@]}" --prune
  restic check
  record_status last-backup "$snapshot"
}

# check_room <bytes needed> <output of df -Pk>
check_room() {
  local free
  free="$(awk 'NR == 2 { print $4 }' <<<"$2")"
  [[ "$1" =~ ^[0-9]+$ && "$free" =~ ^[0-9]+$ ]] || fail "could not find out how much room there is."
  [ $((free * 1024)) -ge $(($1 + keep_free_bytes)) ] ||
    fail "there is not enough room on the disk to restore the photos and PDFs: this needs \
$(($1 / 1048576 + 1)) MB, and 2 GB must stay free. Nothing was restored."
}

# find_wrong_files <rows, as from files_sql> <files, as from list_files_script>: prints
# "<row ID>|<name>|<what is wrong>" for each file that is not exactly as its row says.
find_wrong_files() {
  awk -F '[ |]' '
    reading == "files" { there[$1]; seen[$1, $2]; next }
    !($2 in there) { print $1 "|" $2 "|missing"; next }
    !(($2, $3) in seen) { print $1 "|" $2 "|wrong size"; next }
    !(($2, $4) in seen) { print $1 "|" $2 "|wrong content" }' \
    reading=files "$2" reading=rows "$1"
}

# show_wrong_files <file with the output of find_wrong_files>: without the names.
show_wrong_files() {
  awk -F '|' '
    NR <= 20 { print "- file " $1 ($2 ~ /small$/ ? ", small version" : "") ": " $3 }
    END { if (NR > 20) print "- and " NR - 20 " more" }' "$1" >&2
}

# restore_files <snapshot> <database>: restores the photos and PDFs next to the checkout, and compares
# them with the rows of the restored database. Sets $file_count to how many it checked, and leaves
# what the rows say in $work/files.rows.
restore_files() {
  local snapshot="$1" database="$2"
  local restic_volumes=(-v "$PWD/$restore_folder:/restore")
  psql "$database" <<<"$files_sql" >"$work/files.rows"
  rm -rf "$restore_folder"
  mkdir -m 700 "$restore_folder"
  made_restore_folder=1
  restic restore "$snapshot" --target /restore --include "$snapshot_dir/files/stored"
  restored_files="$restore_folder$snapshot_dir/files/stored"
  sh -c "$list_files_script" sh "$restored_files" >"$work/files.restored"
  find_wrong_files "$work/files.rows" "$work/files.restored" >"$work/files.wrong"
  if [ -s "$work/files.wrong" ]; then
    show_wrong_files "$work/files.wrong"
    fail "the backup does not have every photo and PDF as its database says. These are wrong, by \
their ID in the table files."
  fi
  file_count="$(file_rows "$work/restore/manifest.tsv")"
}

# restore_into <snapshot> <database> [copies]: restores the backup into a new database, replacing one
# of that name, and checks it against the manifest. Then restores the photos and PDFs and checks them.
# The live ones are not touched. copies is how many times the files must fit on the disk.
restore_into() {
  local snapshot="$1" database="$2" copies="${3:-1}" folder="$work/restore" size
  mkdir -p "$folder"
  # shellcheck disable=SC2034 # used by the scripts
  file_count=0
  [[ "$database" =~ ^[a-z_][a-z0-9_]*$ ]] || fail "not a valid database name: $database"
  restic dump "$snapshot" "$snapshot_dir/manifest.tsv" >"$folder/manifest.tsv"
  without_files=""
  if has_no_files "$snapshot"; then
    without_files=1
    echo "Warning: this backup has only the database, without its photos and PDFs." >&2
  fi
  if [ -z "$without_files" ] && [ "$(file_rows "$folder/manifest.tsv")" -gt 0 ]; then
    size="$(restic stats --json --mode restore-size "$snapshot" |
      sed -n 's/.*"total_size":\([0-9]*\).*/\1/p')"
    [ -n "$size" ] || fail "could not find out how large the backup is."
    check_room "$((size * copies))" "$(df -Pk .)"
  fi
  restic dump "$snapshot" "$snapshot_dir/database.dump" >"$folder/database.dump"
  psql postgres <<SQL
DROP DATABASE IF EXISTS "$database" WITH (FORCE);
CREATE DATABASE "$database";
SQL
  docker compose exec -T db sh -c \
    'exec pg_restore --exit-on-error --no-owner -U "$POSTGRES_USER" -d "$1"' \
    sh "$database" <"$folder/database.dump"
  psql "$database" <<<"$manifest_sql" >"$folder/restored.tsv"
  diff "$folder/manifest.tsv" "$folder/restored.tsv" ||
    fail "the restored database does not match the backup. The differences are shown above."
  if [ -z "$without_files" ] && [ "$(file_rows "$folder/manifest.tsv")" -gt 0 ]; then
    restore_files "$snapshot" "$database"
  fi
}

drop_database() {
  psql postgres <<<"DROP DATABASE IF EXISTS \"$1\" WITH (FORCE);"
}

# start <what>: makes the work folder $work, removed at the end, and makes sure that a failure
# always ends with a clear line in the log. A script can define on_failure to clean up more.
start() {
  what="$1"
  made_restore_folder=""
  work="$(mktemp -d)"
  trap finish EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

finish() {
  local status=$?
  if [ "$status" -ne 0 ] && declare -F on_failure >/dev/null; then
    on_failure || true
  fi
  rm -rf "$work"
  # Only by the script that made it, not by one that could not get its turn.
  [ -z "$made_restore_folder" ] || rm -rf "$restore_folder"
  [ "$status" -eq 0 ] || echo "FAILED: $what (exit status $status). See the messages above." >&2
}
