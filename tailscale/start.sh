#!/bin/sh
# Starts Tailscale in the tailscale container. See docker-compose.tailscale.yml.
#
# Tailscale's own start program, containerboot, stops when the auth key is refused. It is then run
# again after a wait, instead of letting the container stop, so that a refused key always ends the
# same way: the app runs, and scripts/deploy.sh warns with the messages below.
set -u

retry_seconds=60
child=

stop() {
  [ -z "$child" ] || kill -TERM "$child" 2>/dev/null
  [ -z "$child" ] || wait "$child"
  exit 0
}
trap stop TERM INT

say() {
  echo "start: $*" >&2
}

if [ ! -e "$TS_STATE_DIR/tailscaled.state" ] && [ -z "${TS_AUTHKEY:-}" ]; then
  say "Error: this machine has not joined the tailnet yet, and TS_AUTHKEY is empty."
  say "Set TS_AUTHKEY in .env to a new auth key and run scripts/deploy.sh again."
  say "See docs/server-setup.md. Until then, the app cannot be reached."
elif [ -n "${TS_AUTHKEY:-}" ]; then
  say "TS_AUTHKEY is set. It is only used while this machine has not joined the tailnet yet, and"
  say "can then be removed from .env. If Tailscale says the key is invalid, create a new one:"
  say "a one-time key works only once, and keys expire. See docs/server-setup.md."
fi

while :; do
  rm -f /tmp/waiting
  /usr/local/bin/containerboot &
  child=$!
  wait "$child"
  status=$?
  # Tells the healthcheck that this is a planned wait.
  touch /tmp/waiting
  say "Tailscale stopped with status $status. Starting it again in $retry_seconds seconds."
  sleep "$retry_seconds" &
  child=$!
  wait "$child"
done
