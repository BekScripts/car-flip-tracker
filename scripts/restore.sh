#!/usr/bin/env bash
# Restore a backup. By default into a separate scratch database, which the app does not use.
# See "Restore a backup" in docs/server-setup.md.
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
Usage: scripts/restore.sh --list                         List the backups.
       scripts/restore.sh [<snapshot>]                   Restore into a scratch database.
       scripts/restore.sh [<snapshot>] --replace-live    Replace the live database.
Without a snapshot ID, the latest backup is used.
USAGE
  exit 2
}

# shellcheck source=scripts/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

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

start "restore"
check_backup_env
take_lock
check_repository
if [ -n "$list" ]; then
  restic snapshots
  exit
fi
check_database_running

snapshot="$(find_snapshot "$chosen")"
restic snapshots "$snapshot"
live="$(db_setting POSTGRES_DB)"
user="$(db_setting POSTGRES_USER)"
scratch="${live}_restore"
restore_into "$snapshot" "$scratch"

if [ -z "$replace" ]; then
  echo "Restored snapshot $snapshot into the database $scratch. The app still uses $live."
  echo "Look at it with:  docker compose exec db psql -U $user -d $scratch"
  echo "Delete it with:   docker compose exec db dropdb -U $user $scratch"
  exit
fi

echo
echo "This replaces the live database $live with snapshot $snapshot, shown above."
echo "Changes made after that backup are lost. A fresh backup of the live database is taken first."
printf 'To go ahead, type: replace %s\n> ' "$live"
read -r answer || answer=""
[ "$answer" = "replace $live" ] || fail "not confirmed. The live database was not touched."

restored="$snapshot"
back_up before-restore
docker compose stop api
psql postgres <<SQL ||
DROP DATABASE "$live" WITH (FORCE);
ALTER DATABASE "$scratch" RENAME TO "$live";
SQL
  fail "could not swap the databases. If $live is gone, rename $scratch to $live by hand."
# The api brings the database up to date with the migrations as it starts.
docker compose up -d --wait api
echo "Replaced the live database with snapshot $restored."
echo "The backup taken just before is snapshot $snapshot."
