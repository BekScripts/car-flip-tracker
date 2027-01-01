#!/usr/bin/env bash
# Check that the latest backup is undamaged and can be restored with its photos and PDFs, without
# touching the live ones.
# A timer runs this every week. See "Backups" in docs/server-setup.md.
set -euo pipefail

# shellcheck source=scripts/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

[ $# -eq 0 ] || {
  echo "Usage: scripts/restore-test.sh" >&2
  exit 2
}

start "restore test"
check_backup_env
take_lock
check_repository
check_database_running

# Reads back a tenth of the stored data each time, to find damage. Over the weeks that is all of it.
restic check --read-data-subset=10%
snapshot="$(find_snapshot latest)"
scratch="$(db_setting POSTGRES_DB)_restore_test"
restore_into "$snapshot" "$scratch"
# The current code must be able to bring the restored database up to date.
docker compose run --rm --no-deps -T -e POSTGRES_DB="$scratch" api alembic upgrade head </dev/null
docker compose run --rm --no-deps -T -e POSTGRES_DB="$scratch" api alembic check </dev/null
drop_database "$scratch"
record_status last-restore-test "$snapshot"
echo "Restore test passed: snapshot $snapshot"
echo "Photos and PDFs checked: $file_count"
