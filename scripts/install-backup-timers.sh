#!/usr/bin/env bash
# Back up every night and run the restore test every week, with systemd timers. Runs as your user,
# and asks for your password for sudo. Safe to run again. See "Backups" in docs/server-setup.md.
set -euo pipefail

fail() {
  echo "Error: $*" >&2
  exit 1
}

cd "$(dirname "${BASH_SOURCE[0]}")/.."
dir="$(pwd)"
user="$(id -un)"
command -v systemctl >/dev/null || fail "this needs systemd."
[ "$(id -u)" -ne 0 ] || fail "run this as the user that runs the app, not as root."
[[ "$dir" != *[[:space:]]* ]] || fail "the path $dir has a space, which systemd cannot use here."

# unit <name> <description> <command> <when>
unit() {
  local name="$1" description="$2" command="$3" when="$4"
  sudo tee "/etc/systemd/system/$name.service" >/dev/null <<UNIT
[Unit]
Description=Car Flip Tracker: $description
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
User=$user
WorkingDirectory=$dir
ExecStart=$dir/$command
UNIT
  sudo tee "/etc/systemd/system/$name.timer" >/dev/null <<UNIT
[Unit]
Description=Car Flip Tracker: $description, on a schedule

[Timer]
OnCalendar=$when
# If the server was off at that time, run as soon as it is back on.
Persistent=true

[Install]
WantedBy=timers.target
UNIT
}

unit car-flip-tracker-backup "back up the database" "scripts/backup.sh nightly" "*-*-* 03:30"
unit car-flip-tracker-restore-test "test restoring the latest backup" "scripts/restore-test.sh" \
  "Sun *-*-* 05:00"
sudo systemctl daemon-reload
sudo systemctl enable --now car-flip-tracker-backup.timer car-flip-tracker-restore-test.timer
systemctl list-timers 'car-flip-tracker-*'
