#!/usr/bin/env bash
# Deploy the last commit with scripts/deploy.sh into a throwaway production stack and check it from
# the outside, also adding photos, and that an update without a proven backup is refused and changes
# nothing. Uses its own clone, project name, port and database, and removes them at the end.
set -euo pipefail

email="owner@example.com"
password="$(openssl rand -hex 16)"
project="cft-stack-test-$$"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
url="http://localhost:$port"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Compose takes the shell's values over those in .env, so an exported one could reach another stack.
# shellcheck disable=SC2046 # one name per word
unset DEPLOY_WITHOUT_BACKUPS $(compgen -v COMPOSE_) \
  $(sed -n 's/^#\{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$repo/.env.example")
tmp="$(mktemp -d)"
server="$tmp/server"

cleanup() {
  local status=$?
  if [ -f "$server/.env" ]; then
    cd "$server"
    [ "$status" -eq 0 ] || docker compose -p "$project" logs --no-color || true
    docker compose -p "$project" down --volumes --rmi local >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
  [ "$status" -eq 0 ] || echo "FAILED" >&2
}
trap cleanup EXIT

pass() { echo "ok: $*"; }

fail() {
  echo "Error: $*" >&2
  exit 1
}

commit() {
  git -C "$1" -c user.name=test -c user.email=test@example.com commit --quiet --allow-empty -m "$2"
}

# refuses <expected message> [command...]: the deploy must stop with this message. Leaves what it
# said in $tmp/refusal.
refuses() {
  local expected="$1" output
  shift
  if output="$("$@" scripts/deploy.sh 2>&1)"; then
    fail "deploy.sh should have refused: $expected"
  fi
  echo "$output" >"$tmp/refusal"
  grep -qF -- "$expected" "$tmp/refusal" || fail "expected '$expected' but got: $output"
  pass "deploy refuses: $expected"
}

db_volume="${project}_db-data"
files_volume="${project}_files"

migration() {
  docker compose exec -T db sh -c \
    'exec psql -qAtX -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version_num FROM alembic_version"'
}

# The parts of the stack that exist without a container: the built images and the database volume.
images_and_volume() {
  docker image inspect --format '{{.Id}}' "$project-api" "$project-web" &&
    docker volume inspect --format '{{.Name}} {{.CreatedAt}}' "$db_volume"
}

# Everything that a refused update must leave alone.
state() {
  local containers
  containers="$(docker compose ps --all --quiet | sort)" || return 1
  [ -n "$containers" ] || return 1
  # shellcheck disable=SC2086 # one container ID per word
  images_and_volume &&
    docker inspect --format \
      '{{.Name}} {{.Id}} {{.Image}} {{.State.Status}} {{.State.StartedAt}} {{.RestartCount}}' $containers &&
    # Holds the migration too. Without the lines that differ on every dump.
    docker compose exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' |
    grep -v -e '^\\restrict' -e '^\\unrestrict' &&
    find . -maxdepth 2 \( -name '.deployed*' -o -name backup.env -o -path './backup-status/*' \) \
      -exec cksum {} + | sort
}

# refuses_update <missing parts> <expected message> [command...]: the update must stop with this
# message, list this many missing parts, and change nothing.
refuses_update() {
  local parts="$1" before after
  shift
  before="$(state)" || fail "could not read the state of the stack"
  refuses "$@"
  grep -qF "the running version was not touched" "$tmp/refusal" ||
    fail "the message does not say that nothing was touched: $(cat "$tmp/refusal")"
  [ "$(grep -c '^- ' "$tmp/refusal" || true)" -eq "$parts" ] ||
    fail "expected $parts missing parts but got: $(cat "$tmp/refusal")"
  after="$(state)" || fail "could not read the state of the stack"
  [ "$after" = "$before" ] || fail "the refused update changed: $(diff <(echo "$before") <(echo "$after"))"
}

# ago <seconds>: that long ago, in the format of the files in backup-status.
ago() {
  python3 -c 'import datetime as d, sys
print((d.datetime.now(d.timezone.utc) - d.timedelta(seconds=int(sys.argv[1]))).strftime("%Y-%m-%dT%H:%M:%SZ"))' "$1"
}

# Made-up files that say backups work. Nothing is ever sent to this address.
pretend_backups() {
  printf '%s\n' RESTIC_REPOSITORY=s3:http://127.0.0.1:1/none AWS_ACCESS_KEY_ID=test \
    AWS_SECRET_ACCESS_KEY=test RESTIC_PASSWORD=test >backup.env
  chmod 600 backup.env
  echo "$(ago 60) 1a2b3c4d" >backup-status/last-backup
  echo "$(ago 60) 1a2b3c4d" >backup-status/last-restore-test
}

no_backups() {
  rm -f backup.env backup-status/last-backup backup-status/last-restore-test
}

# Made-up files that say that backups with files work too, so that the app takes files.
open_files_gate() {
  echo "$(ago 60) 1a2b3c4d" >backup-status/last-backup
  echo "$(ago 60) 1a2b3c4d" >backup-status/last-restore-test
  echo "$(ago 60) $(git rev-parse HEAD) 3" >backup-status/files-restore-proof
}

close_files_gate() {
  rm -f backup-status/last-backup backup-status/last-restore-test backup-status/files-restore-proof
}

# request <expected status> <method> <path> [curl options...]: leaves the body in $tmp/body.
request() {
  local expected="$1" method="$2" path="$3" status
  shift 3
  status="$(curl --silent --show-error --noproxy '*' --max-time "${max_time:-10}" --output "$tmp/body" \
    --write-out '%{http_code}' --request "$method" "$@" "$url$path")"
  [ "$status" = "$expected" ] || fail "$method $path returned $status, expected $expected"
  pass "$method $path returns $status"
}

# add_file <expected status> <file> <path>: sends a file with a new key.
add_file() {
  local expected="$1" file="$2" path="$3"
  # As long as nginx waits for a photo.
  max_time=60 request "$expected" PUT "$path/$(python3 -c 'import uuid; print(uuid.uuid4())')" \
    --header "Origin: $url" --cookie "$tmp/cookies" --header "Content-Type: application/octet-stream" \
    --data-binary "@$file"
}

# says <text>: the last answer must have this text.
says() {
  grep -qF -- "$1" "$tmp/body" || fail "expected '$1' but got: $(head -c 500 "$tmp/body")"
  pass "it says: $1"
}

# field <name>: a field of the last answer.
field() {
  python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$tmp/body" "$1"
}

echo "== A server checkout, with a local repository in the place of GitHub"
git init --quiet --bare --initial-branch=main "$tmp/origin.git"
git -C "$repo" push --quiet "$tmp/origin.git" HEAD:refs/heads/main
git clone --quiet "$tmp/origin.git" "$server"
cd "$server"

echo "== Refusals"
mkdir "$tmp/no-docker" "$tmp/old-compose"
for tool in bash dirname; do ln -s "$(command -v "$tool")" "$tmp/no-docker/$tool"; done
printf '#!/bin/sh\necho v2.24.3\n' >"$tmp/old-compose/docker"
chmod +x "$tmp/old-compose/docker"
refuses "Docker is not installed" env PATH="$tmp/no-docker"
refuses "Docker Compose is 2.24.3" env PATH="$tmp/old-compose:$PATH"
refuses ".env is missing"

# Marks the database volume as a throwaway one, which DEPLOY_WITHOUT_BACKUPS needs. A volume can only
# get a label when it is created. Outside the checkout, which must have no local changes.
cat >"$tmp/throwaway.yml" <<YAML
volumes:
  db-data:
    labels:
      car-flip-tracker.throwaway: "$project"
YAML
cat >.env <<ENV
COMPOSE_PROJECT_NAME=$project
COMPOSE_FILE=docker-compose.yml:$tmp/throwaway.yml
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
WEB_PORT=$port
APP_ORIGIN=$url
ENV
chmod 640 .env
refuses ".env is open to other users"
chmod 600 .env
git switch --quiet -c other
refuses "not main"
git switch --quiet main
echo change >>README.md
refuses "local changes"
git checkout --quiet README.md
commit . "Only on the server"
refuses "commits that are not on GitHub"
git reset --quiet --hard origin/main

echo "== A volume for the files that was made by a version without them"
# As when Compose makes it for the running version, just before the update. It then belongs to root.
docker volume create --label "com.docker.compose.project=$project" \
  --label com.docker.compose.volume=files "$files_volume" >/dev/null
old_owner="$(docker run --rm --volume "$files_volume:/var/lib/car-flip-tracker/files" \
  postgres:18.7-alpine sh -c 'cd /var/lib/car-flip-tracker/files && stat -c %u . && ls -A')"
[ "$old_owner" = 0 ] || fail "the volume should be empty and belong to root, but: $old_owner"
pass "it is empty and belongs to root"

echo "== First install, without backups"
[ -z "$(docker compose ps --all --quiet)" ] || fail "there are containers before the first install"
sed -i.bak 's|^APP_ORIGIN=.*|APP_ORIGIN=not-an-address|' .env && rm .env.bak
refuses "APP_ORIGIN: Value error" env DEPLOY_WAIT_SECONDS=30
sed -i.bak "s|^APP_ORIGIN=.*|APP_ORIGIN=$url|" .env && rm .env.bak
scripts/deploy.sh
pass "after a mistake in .env, the first install works once it is fixed"
[ "$(cat .deployed)" = "$project $(git rev-parse HEAD)" ] || fail ".deployed is $(cat .deployed)"
pass ".deployed names the project and the commit"

echo "== Only web publishes a port, and only on 127.0.0.1"
containers="$(docker compose ps --all --quiet)"
# shellcheck disable=SC2086 # one container ID per word
published="$(docker inspect --format '{{$service := index .Config.Labels "com.docker.compose.service"}}{{range $port, $bindings := .NetworkSettings.Ports}}{{range $bindings}}{{$service}} {{.HostIp}}:{{.HostPort}}->{{$port}} {{end}}{{end}}' $containers | sed '/^$/d; s/ $//')"
[ "$published" = "web 127.0.0.1:$port->80/tcp" ] || fail "published ports are: $published"
pass "$published"

echo "== Create a user"
# create-user only reads the password from a terminal, so give it one and type when asked.
EMAIL="$email" PASSWORD="$password" python3 - <<'PYTHON'
import os
import pty
import signal

password = os.environ.pop("PASSWORD").encode()
command = ["docker", "compose", "exec", "api", "python", "-m", "app.cli", "create-user"]
signal.alarm(60)
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], [*command, os.environ["EMAIL"]])

output = b""


def read() -> bool:
    global output
    try:
        chunk = os.read(terminal, 1024)
    except OSError:  # Linux reports the end this way
        chunk = b""
    output += chunk
    return bool(chunk)


for prompt in (b"New password: ", b"Repeat password: "):
    while prompt not in output:
        if not read():
            raise SystemExit(f"create-user stopped early: {output.decode()}")
    os.write(terminal, password + b"\n")
while read():
    pass
_, status = os.waitpid(pid, 0)
if status != 0:
    raise SystemExit(f"create-user failed: {output.decode()}")
if password in output:
    raise SystemExit("create-user showed the password")
PYTHON
pass "created $email"

echo "== Log in and out through the web port"
login="{\"email\": \"$email\", \"password\": \"$password\"}"
request 200 GET /
request 401 GET /api/auth/me
request 200 POST /api/auth/login --header "Origin: $url" --json "$login" --cookie-jar "$tmp/cookies"
request 200 GET /api/auth/me --cookie "$tmp/cookies"
grep -qF "\"$email\"" "$tmp/body" || fail "/api/auth/me returned $(cat "$tmp/body")"

echo "== Photos and PDFs"
request 201 POST /api/cars --header "Origin: $url" --cookie "$tmp/cookies" \
  --json '{"year": 2018, "make": "Toyota", "model": "Camry", "stage": "repair", "purchase_price_cents": 850000, "purchase_date": "2026-03-03"}'
car="$(field id)"
request 201 POST "/api/cars/$car/expenses" --header "Origin: $url" --cookie "$tmp/cookies" \
  --json '{"category": "parts", "amount_cents": 100}'
expense="$(field id)"
# Noise, because it hardly gets smaller, so this is a photo of about 5 MB.
docker compose exec -T api python -c '
import sys
from PIL import Image
image = Image.merge("RGB", [Image.effect_noise((2400, 1600), 90) for _ in range(3)])
image.save(sys.stdout.buffer, "JPEG", quality=94, comment=b"made up")' >"$tmp/photo.jpg"
size="$(wc -c <"$tmp/photo.jpg")"
[ "$size" -gt 4500000 ] && [ "$size" -lt 9000000 ] || fail "the made-up photo has $size bytes"
printf '%%PDF-1.7\n%%%%EOF\n' >"$tmp/receipt.pdf"
head -c 2000000 /dev/zero >"$tmp/2mb"
head -c 21000000 /dev/zero >"$tmp/over-the-api"
head -c 23000000 /dev/zero >"$tmp/over-nginx"

# The API answers before it has read the photo, while nginx is still sending it.
off="Adding files is off until backups with files are proven to restore."
for path in "/api/cars/$car/photos" "/api/expenses/$expense/files"; do
  add_file 409 "$tmp/photo.jpg" "$path"
  says "$off"
done
for name in last-backup last-restore-test files-restore-proof; do
  open_files_gate
  rm "backup-status/$name"
  add_file 409 "$tmp/photo.jpg" "/api/cars/$car/photos"
  says "$off"
done

open_files_gate
add_file 201 "$tmp/photo.jpg" "/api/cars/$car/photos"
photo="$(field id)"
photo_size="$(field size_bytes)"
pass "the app can write to the volume that belonged to root"
request 200 GET "/api/files/$photo" --cookie "$tmp/cookies"
cp "$tmp/body" "$tmp/saved-photo"
[ "$(wc -c <"$tmp/saved-photo" | tr -d ' ')" = "$photo_size" ] || fail "the photo is not whole"
for _ in $(seq 10); do add_file 201 "$tmp/receipt.pdf" "/api/expenses/$expense/files"; done
add_file 409 "$tmp/photo.jpg" "/api/expenses/$expense/files"
says "An expense has at most 10 files."
add_file 413 "$tmp/over-the-api" "/api/cars/$car/photos"
says "This file is larger than 20 MB."
add_file 413 "$tmp/over-nginx" "/api/cars/$car/photos"
request 413 POST "/api/cars/$car/expenses" --header "Origin: $url" --cookie "$tmp/cookies" \
  --header "Content-Type: application/json" --data-binary "@$tmp/2mb"
modes="$(docker compose exec -T api sh -c 'cd /var/lib/car-flip-tracker/files &&
  find . -type d -exec stat -c %a {} + | sort -u && find . -type f -exec stat -c %a {} + | sort -u')"
[ "$modes" = "755
644" ] || fail "the folders and files are not readable by a backup: $modes"
[ -z "$(docker compose exec -T api ls -A /var/lib/car-flip-tracker/files/incoming)" ] ||
  fail "something was left in incoming"
pass "nothing is left behind"
close_files_gate

request 204 POST /api/auth/logout --header "Origin: $url" --cookie "$tmp/cookies"
request 401 GET /api/auth/me --cookie "$tmp/cookies"

echo "== The same version again, with a changed .env and no backups"
echo "APP_TIMEZONE=America/Chicago" >>.env
scripts/deploy.sh
[ "$(docker compose exec -T api printenv APP_TIMEZONE)" = America/Chicago ] ||
  fail "the change in .env was not applied"
pass "the change was applied"

echo "== An update without a proven backup is refused, also when an old deploy.sh pulls the new one"
old_migration="$(migration)"
new_migration="cf0000000140"
git clone --quiet "$tmp/origin.git" "$tmp/laptop"
# deploy.sh as it was before it checked for backups.
git -C "$repo" show 1e2ad54856513fa301e1fedcef0ae2295bf49f3d:scripts/deploy.sh >"$tmp/laptop/scripts/deploy.sh"
git -C "$tmp/laptop" add scripts/deploy.sh
commit "$tmp/laptop" "The old deploy.sh"
git -C "$tmp/laptop" push --quiet origin main
git pull --quiet --ff-only origin main
! grep -q check_backups scripts/deploy.sh || fail "the server does not have the old deploy.sh"
cp "$repo/scripts/deploy.sh" "$tmp/laptop/scripts/deploy.sh"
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
git -C "$tmp/laptop" add scripts/deploy.sh backend/alembic/versions
commit "$tmp/laptop" "A new version"
git -C "$tmp/laptop" push --quiet origin main
refuses_update 3 "backup.env is missing"
[ "$(git rev-parse HEAD)" = "$(git -C "$tmp/laptop" rev-parse HEAD)" ] ||
  fail "the old deploy.sh did not pull the new version"
grep -q check_backups scripts/deploy.sh || fail "the new deploy.sh was not pulled"
refuses_update 3 "backup.env is missing"
pass "refused again on the second run"
request 200 GET /api/health

echo "== Each part of a proven backup is needed"
pretend_backups
rm backup.env
refuses_update 1 "- backup.env is missing"
for name in last-backup last-restore-test; do
  pretend_backups
  rm "backup-status/$name"
  refuses_update 1 "- backup-status/$name does not show"
done
# Both at the same time, to save time. The message must list both.
for content in "" broken "$(ago 60)" "2026-13-01T00:00:00Z 1a2b3c4d" "$(ago -3600) 1a2b3c4d"; do
  echo "$content" >backup-status/last-backup
  echo "$content" >backup-status/last-restore-test
  refuses_update 2 "- backup-status/last-backup does not show"
  grep -qF -- "- backup-status/last-restore-test does not show" "$tmp/refusal" ||
    fail "the restore test is not listed: $(cat "$tmp/refusal")"
done
pretend_backups
echo "$(ago $((14 * 86400 + 60))) 1a2b3c4d" >backup-status/last-restore-test
refuses_update 1 "- backup-status/last-restore-test is older than 14 days"

echo "== DEPLOY_WITHOUT_BACKUPS is refused outside a throwaway stack"
refuses_update 0 "there is a backup.env" env DEPLOY_WITHOUT_BACKUPS=throwaway
no_backups
refuses_update 0 'its value is not "throwaway"' env DEPLOY_WITHOUT_BACKUPS=1
echo "DEPLOY_WITHOUT_BACKUPS=throwaway" >>.env
refuses_update 3 "backup.env is missing"
sed -i.bak '/^DEPLOY_WITHOUT_BACKUPS=/d' .env && rm .env.bak

# A docker that only answers the questions deploy.sh may ask before it goes ahead. Anything else
# would change something, so it is noted and fails. FAKE_PROJECT is the project name that it
# reports, and FAKE_FAILURE the question it does not answer.
# The default name is only ever reported, never used: a real stack may have it on this machine.
mkdir "$tmp/fake-docker"
cat >"$tmp/fake-docker/docker" <<SH
#!/bin/sh
docker="$(command -v docker)"
if [ -n "\$FAKE_FAILURE" ]; then
  case "\$*" in "\$FAKE_FAILURE"*) echo "Cannot connect to the Docker daemon" >&2; exit 1 ;; esac
fi
case "\$*" in
  "compose config")
    config="\$("\$docker" compose config)" || exit 1
    echo "\$config" | sed "s/^name: .*/name: \${FAKE_PROJECT:-$project}/"
    ;;
  info | "version "* | "compose version "* | "compose config --services" | "compose ps "* | \\
    "volume ls "* | "volume inspect "*) exec "\$docker" "\$@" ;;
  *) echo "docker \$*" >>"$tmp/forbidden"; exit 1 ;;
esac
SH
chmod +x "$tmp/fake-docker/docker"
only_asks() {
  [ ! -e "$tmp/forbidden" ] || fail "a refused deploy ran: $(cat "$tmp/forbidden")"
  pass "it only asked Docker questions"
}
refuses_update 0 "the project is car-flip-tracker" \
  env DEPLOY_WITHOUT_BACKUPS=throwaway FAKE_PROJECT=car-flip-tracker PATH="$tmp/fake-docker:$PATH"
only_asks

echo "== No answer from Docker is not a first install"
for question in "compose ps" "volume ls"; do
  refuses "Docker did not say" env FAKE_FAILURE="$question" PATH="$tmp/fake-docker:$PATH"
  only_asks
done

echo "== Update to a new commit, keeping the data"
[ "$(migration)" = "$old_migration" ] || fail "the migrations ran in a refused update"
DEPLOY_WITHOUT_BACKUPS=throwaway scripts/deploy.sh | tee "$tmp/output"
[ "$(migration)" = "$new_migration" ] || fail "the update did not run the new migration"
pass "the new migration only ran now"
grep -qF "Deployed $(git -C "$tmp/laptop" rev-parse --short HEAD) A new version" "$tmp/output" ||
  fail "the new commit was not deployed"
# still_there: the photo is the same as before the update, and adding is off again.
still_there() {
  request 200 POST /api/auth/login --header "Origin: $url" --json "$login" --cookie-jar "$tmp/cookies"
  request 200 GET "/api/files/$photo" --cookie "$tmp/cookies"
  cmp "$tmp/body" "$tmp/saved-photo" || fail "the photo changed"
  add_file 409 "$tmp/photo.jpg" "/api/cars/$car/photos"
  pass "the photo is still there, and adding is off"
}
still_there

echo "== Only the version and project in .deployed may start again without backups"
cp .deployed "$tmp/deployed"
rm .deployed
refuses_update 3 "backup.env is missing"
for content in "" broken "$project $(git rev-parse --short HEAD)" \
  "$project $(git rev-parse HEAD^)" "car-flip-tracker $(git rev-parse HEAD)" \
  "$(cat "$tmp/deployed") more"; do
  echo "$content" >.deployed
  refuses_update 3 "backup.env is missing"
done
cp "$tmp/deployed" .deployed

echo "== A database without containers is an existing install"
commit "$tmp/laptop" "Another version"
git -C "$tmp/laptop" push --quiet origin main
docker compose -p "$project" down
before="$(images_and_volume)"
refuses "backup.env is missing"
[ -z "$(docker compose ps --all --quiet)" ] || fail "the refused update started containers"
[ "$(images_and_volume)" = "$before" ] || fail "the refused update changed the images or the volume"
cmp -s .deployed "$tmp/deployed" || fail "the refused update changed .deployed"
pass "nothing was started"
DEPLOY_WITHOUT_BACKUPS=throwaway scripts/deploy.sh
still_there

echo "== Containers starting in the wrong order, which can happen after a reboot"
docker compose stop
docker start "$project-web-1" "$project-api-1"
for _ in $(seq 30); do
  restarts="$(docker inspect --format '{{.RestartCount}}' "$project-api-1")"
  [ "$restarts" -eq 0 ] || break
  sleep 1
done
[ "$restarts" -gt 0 ] || fail "api should have failed without its database and been restarted"
docker start "$project-db-1"
curl --fail --silent --show-error --noproxy '*' --output /dev/null --max-time 10 \
  --retry 30 --retry-delay 2 "$url/api/health" || fail "the app did not come back"
pass "the app came back by itself"

echo "== A broken app fails the deploy and shows why"
sed -i.bak 's|^APP_ORIGIN=.*|APP_ORIGIN=not-an-address|' .env && rm .env.bak
# It can never become healthy, so there is no need for the normal, longer wait.
refuses "APP_ORIGIN: Value error" env DEPLOY_WAIT_SECONDS=30

echo "All checks passed."
