#!/usr/bin/env bash
# Back up the database, photos and PDFs to the storage set in backup.env. A timer runs this every
# night, and deploy.sh runs it before an update. See "Backups" in docs/server-setup.md.
set -euo pipefail

usage() {
  echo "Usage: scripts/backup.sh [init | <reason, like manual or nightly>]" >&2
  exit 2
}

# shellcheck source=scripts/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

[ $# -le 1 ] || usage
reason="${1:-manual}"
[[ "$reason" =~ ^[a-z][a-z-]*$ ]] || usage

if [ "$reason" = init ]; then
  start "setting up the backup storage"
  check_backup_env
  take_lock
  restic init
  echo "The backup storage is ready."
  exit
fi

start "backup"
check_backup_env
take_lock
check_repository
back_up "$reason"
echo "Backup done: snapshot $snapshot"
