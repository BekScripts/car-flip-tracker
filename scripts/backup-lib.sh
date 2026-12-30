# shellcheck shell=bash
# Shared by backup.sh, restore.sh and restore-test.sh. See "Backups" in docs/server-setup.md.
# A backup is one restic snapshot holding database.dump and manifest.tsv. The manifest lists the
# migration and, per table, the row count and a hash of the data, from the same moment as the dump.

restic_image="restic/restic:0.20.0"
# Copies to keep: every one from the last 3 days, so that a backup before an update or a restore
# never removes a good one from the same day, and before that the last one of each day, week and
# month.
keep=(--keep-within 3d --keep-daily 7 --keep-weekly 4 --keep-monthly 12)
# Fixed, so that restic sees every backup as coming from the same machine and folder.
snapshot_host="car-flip-tracker"
snapshot_dir="/car-flip-tracker"
# Folders to back up along with the database, as "host folder:name in the backup". For example
# "/srv/car-flip-tracker/uploads:uploads". They are not restored by restore.sh.
backup_folders=()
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
  docker run --rm --network host --user "$(id -u):$(id -g)" --env-file backup.env \
    "${restic_volumes[@]}" "$restic_image" --no-cache "$@"
}

check_repository() {
  local status=0
  restic cat config >/dev/null || status=$?
  [ "$status" -ne 10 ] || fail "the backup storage is not set up yet. Run: scripts/backup.sh init"
  [ "$status" -eq 0 ] || fail "cannot open the backup storage. See the message above."
}

# find_snapshot <snapshot ID or latest>: prints the short ID of that backup.
find_snapshot() {
  local args=(--compact) found
  # restic refuses these filters together with a snapshot ID.
  if [ "$1" = latest ]; then
    args+=(--latest 1 --host "$snapshot_host" --path "$snapshot_dir")
  else
    args+=("$1")
  fi
  found="$(restic snapshots "${args[@]}" | awk '$1 ~ /^[0-9a-f]{8}$/ { id = $1 } END { print id }')"
  [ -n "$found" ] || fail "there is no backup $1."
  echo "$found"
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

# dump_database <folder>: writes database.dump and manifest.tsv from one snapshot of the database.
dump_database() {
  local folder="$1" snapshot line finished="" psql_pid
  coproc LIVE { psql; }
  # Bash clears LIVE_PID as soon as psql exits, which can be before the wait below.
  psql_pid="$LIVE_PID"
  echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" >&"${LIVE[1]}"
  IFS= read -r snapshot <&"${LIVE[0]}" || fail "could not start reading the database."
  docker compose exec -T db sh -c \
    'exec pg_dump --format=custom --snapshot="$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    sh "$snapshot" </dev/null >"$folder/database.dump"
  printf '%s\nSELECT %s;\n' "$manifest_sql" "'end'" >&"${LIVE[1]}"
  while IFS= read -r line <&"${LIVE[0]}"; do
    if [ "$line" = end ]; then
      finished=1
      break
    fi
    echo "$line"
  done >"$folder/manifest.tsv"
  [ -n "$finished" ] || fail "could not count the rows of the database."
  printf 'COMMIT;\n\\q\n' >&"${LIVE[1]}"
  wait "$psql_pid"
}

# back_up <tag>: backs up the live database, removes copies that are no longer kept, and checks
# the stored backups. Sets $snapshot to the new snapshot ID.
back_up() {
  local tag="$1" folder="$work/backup" entry
  check_database_running
  mkdir "$folder"
  dump_database "$folder"

  local restic_volumes=(-v "$folder:$snapshot_dir:ro")
  for entry in "${backup_folders[@]}"; do
    restic_volumes+=(-v "${entry%%:*}:$snapshot_dir/${entry#*:}:ro")
  done
  restic backup --host "$snapshot_host" --tag "$tag" "$snapshot_dir" | tee "$work/backup.log"
  snapshot="$(sed -n 's/^snapshot \([0-9a-f]*\) saved$/\1/p' "$work/backup.log")"
  [ -n "$snapshot" ] || fail "restic did not save a snapshot."
  restic forget --group-by host "${keep[@]}" --prune
  restic check
  record_status last-backup "$snapshot"
}

# restore_into <snapshot> <database>: restores the backup into a new database, replacing one of
# that name, and checks it against the manifest.
restore_into() {
  local snapshot="$1" database="$2" folder="$work/restore"
  mkdir -p "$folder"
  [[ "$database" =~ ^[a-z_][a-z0-9_]*$ ]] || fail "not a valid database name: $database"
  restic dump "$snapshot" "$snapshot_dir/database.dump" >"$folder/database.dump"
  restic dump "$snapshot" "$snapshot_dir/manifest.tsv" >"$folder/manifest.tsv"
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
}

drop_database() {
  psql postgres <<<"DROP DATABASE IF EXISTS \"$1\" WITH (FORCE);"
}

# start <what>: makes the work folder $work, removed at the end, and makes sure that a failure
# always ends with a clear line in the log.
start() {
  what="$1"
  work="$(mktemp -d)"
  trap finish EXIT
}

finish() {
  local status=$?
  rm -rf "$work"
  [ "$status" -eq 0 ] || echo "FAILED: $what (exit status $status). See the messages above." >&2
}
