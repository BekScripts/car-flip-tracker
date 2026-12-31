# shellcheck shell=bash
# Shared by files-release-check.sh and test-backup.sh: a throwaway stack with a made-up user, car,
# expense, photos and PDF, and comparing all of it before and after a restore.
# Whoever uses it runs in the checkout of that stack, sets $tmp to a folder for its own files, and
# defines pass and fail.

: "${tmp:?}"
# Only a stack with such a name is ever wiped.
throwaway_project='^cft-(files-proof|backup-test)-[0-9a-f]{8}$'
# Any address does, as long as each request names the same one.
proof_origin="http://localhost"
proof_email="made-up@example.com"
# Found in a log or in the terminal, it came from there.
proof_file_name="Wintergreen receipt"

# clear_environment <.env.example>: Compose takes the shell's values over those in .env, so an
# exported one could reach another stack.
clear_environment() {
  # shellcheck disable=SC2046 # one name per word
  unset DEPLOY_WITHOUT_BACKUPS $(compgen -v COMPOSE_) \
    $(sed -n 's/^#\{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$1")
}

# write_env <file> <project> <web port, or 0 for any free one>
write_env() {
  (
    umask 077
    cat >"$1" <<ENV
COMPOSE_PROJECT_NAME=$2
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
WEB_PORT=$3
APP_ORIGIN=$proof_origin
ENV
  )
}

# sql <database>: runs SQL from stdin and prints bare values.
sql() {
  docker compose exec -T db sh -c 'exec psql -v ON_ERROR_STOP=1 -qAtX -U "$POSTGRES_USER" -d "$1"' \
    sh "$1"
}

# All rows and sequence values of a database, without the lines that differ on every dump.
data() {
  docker compose exec -T db sh -c 'exec pg_dump --data-only -U "$POSTGRES_USER" -d "$1"' sh "$1" |
    grep -v -e '^\\restrict' -e '^\\unrestrict' -e '^--'
}

# in_files <command for sh>: runs it in the volume with the photos and PDFs, as the app's user.
in_files() {
  docker compose exec -T api sh -c "cd /var/lib/car-flip-tracker/files && $1"
}

# The name and SHA-256 of every photo and PDF on the disk, which is the same as every byte.
stored_files() {
  in_files 'if [ -d stored ]; then find stored -type f -exec sha256sum {} + | sort -k 2; fi' </dev/null
}

# call <method> <path> [curl options...]: prints the status, and leaves the body in $tmp/body.
call() {
  local method="$1" path="$2" address
  shift 2
  address="$(docker compose port web 80)" || return 1
  # As long as nginx waits for a photo.
  curl --silent --show-error --noproxy '*' --max-time 60 --output "$tmp/body" \
    --write-out '%{http_code}' --request "$method" --header "Origin: $proof_origin" \
    --cookie "$tmp/cookies" --cookie-jar "$tmp/cookies" "$@" "http://$address$path"
}

# request <expected status> <method> <path> [curl options...]
request() {
  local expected="$1" status
  shift
  status="$(call "$@")" || fail "$1 $2 got no answer"
  [ "$status" = "$expected" ] || fail "$1 $2 returned $status, expected $expected"
}

# send <method> <path> <JSON>: must return 201, or 200.
send() {
  local status
  status="$(call "$1" "$2" --header "Content-Type: application/json" --data "$3")" ||
    fail "$1 $2 got no answer"
  [[ "$status" = 20[01] ]] || fail "$1 $2 returned $status"
}

# The ID in the last answer.
answered_id() {
  local id
  id="$(sed -n 's/^{"id":\([0-9]*\),.*/\1/p' "$tmp/body")"
  [ -n "$id" ] || fail "the app answered without an ID"
  echo "$id"
}

# add_file <path, without the key> <file> <name>: adds a photo or PDF.
add_file() {
  local status key
  key="$(cat /proc/sys/kernel/random/uuid)"
  status="$(call PUT "$1/$key" --header "Content-Type: application/octet-stream" \
    --header "X-File-Name: ${3// /%20}" --data-binary "@$2")" || fail "PUT $1 got no answer"
  # The only one that sends photos to this stack, so "busy" can only be the memory.
  if [ "$status" = 503 ] && grep -qF "busy with other photos" "$tmp/body"; then
    fail "this server has too little free memory to convert a large photo. Close other programs on \
it, or add memory, and try again."
  fi
  if [ "$status" = 409 ] && grep -qF "disk of the server is almost full" "$tmp/body"; then
    fail "the disk of this server is almost full. Free some space and try again."
  fi
  [ "$status" = 201 ] || fail "PUT $1 returned $status, expected 201"
}

# Says in the status files of a throwaway checkout that backups work, so that its app takes files.
open_throwaway_gate() {
  local now
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "$now 1a2b3c4d" >backup-status/last-backup
  echo "$now 1a2b3c4d" >backup-status/last-restore-test
  echo "$now $(git rev-parse HEAD) 1" >backup-status/files-restore-proof
}

# make_picture <file> <Python>: runs it with Pillow in the api container. It must write to out.
make_picture() {
  docker compose exec -T api python -c "
import sys
from PIL import Image
out = sys.stdout.buffer
$2" </dev/null >"$1"
}

log_in() {
  rm -f "$tmp/cookies"
  send POST /api/auth/login "{\"email\": \"$proof_email\", \"password\": \"$proof_password\"}"
}

# Adds the made-up user, car, expense, 3 photos and a PDF. Sets $car, $expense, and the IDs $large and
# $photo of the car's photos, and $receipt and $pdf of the expense's files.
# shellcheck disable=SC2034 # used by the scripts
add_made_up_data() {
  proof_password="$(openssl rand -hex 16)"
  docker compose exec -T api python - >/dev/null <<PYTHON
from app import auth
from app.db import get_sessionmaker

with get_sessionmaker()() as db:
    auth.create_user(db, "$proof_email", "$proof_password")
PYTHON
  log_in
  send POST /api/cars '{"year": 2018, "make": "Toyota", "model": "Camry", "stage": "repair", "purchase_price_cents": 850000, "purchase_date": "2026-03-03"}'
  car="$(answered_id)"
  send POST "/api/cars/$car/expenses" '{"category": "parts", "amount_cents": 12345}'
  expense="$(answered_id)"

  # Of 49.2 megapixels, just below the limit of 50. A PNG, because it needs about the most memory of
  # all kinds, and making one needs little.
  make_picture "$tmp/large.png" '
image = Image.new("RGB", (8200, 6000), (40, 90, 160))
noise = Image.effect_noise((500, 400), 90)
for x in range(0, 8000, 1000):
    image.paste(noise, (x, x // 2))
image.save(out, "PNG", compress_level=1)'
  make_picture "$tmp/photo.jpg" '
image = Image.merge("RGB", [Image.effect_noise((1600, 1200), 90) for _ in range(3)])
image.save(out, "JPEG", quality=85)'
  make_picture "$tmp/receipt.jpg" '
image = Image.merge("RGB", [Image.effect_noise((900, 1400), 60) for _ in range(3)])
image.save(out, "JPEG", quality=85)'
  {
    printf '%%PDF-1.7\n%% made up: '
    head -c 200000 /dev/urandom | base64 | tr -d '\n'
    printf '\n%%%%EOF\n'
  } >"$tmp/receipt.pdf"

  add_file "/api/cars/$car/photos" "$tmp/large.png" "$proof_file_name large.png"
  large="$(answered_id)"
  add_file "/api/cars/$car/photos" "$tmp/photo.jpg" "$proof_file_name photo.jpg"
  photo="$(answered_id)"
  add_file "/api/expenses/$expense/files" "$tmp/receipt.jpg" "$proof_file_name.jpg"
  receipt="$(answered_id)"
  add_file "/api/expenses/$expense/files" "$tmp/receipt.pdf" "$proof_file_name.pdf"
  pdf="$(answered_id)"
  request 200 GET "/api/files/$large"
  cp "$tmp/body" "$tmp/large.saved"
}

# remember: keeps every row and every byte, for came_back.
remember() {
  data carflip >"$tmp/rows.before"
  stored_files >"$tmp/files.before"
  file_total="$(sql carflip <<<"SELECT count(*) FROM files")"
  # 3 photos with a small version each, and a PDF. Nothing would also be equal to nothing.
  [ "$file_total" -ge 4 ] && [ "$(wc -l <"$tmp/files.before")" -ge 7 ] ||
    fail "the made-up photos and PDF are not all there"
}

# came_back: every row and every byte is as it was at remember, and the app sends a photo.
came_back() {
  data carflip >"$tmp/rows.after"
  stored_files >"$tmp/files.after"
  cmp -s "$tmp/rows.before" "$tmp/rows.after" || fail "the restored rows are not the same"
  cmp -s "$tmp/files.before" "$tmp/files.after" || fail "the restored photos and PDFs are not the same"
  pass "every row, and every byte of $file_total photos and PDFs, is the same"
  log_in
  request 200 GET "/api/files/$large"
  cmp -s "$tmp/body" "$tmp/large.saved" || fail "the app sends another photo than before"
  pass "the app shows a photo"
}

# wipe_throwaway: deletes the database and the volume with the files, and starts with new, empty ones.
wipe_throwaway() {
  local project volumes
  project="$(docker compose config | sed -n 's/^name: //p' | tr -d "\"'")"
  [[ "$project" =~ $throwaway_project ]] || fail "this is not a throwaway stack"
  docker compose down --volumes
  volumes="$(docker volume ls --quiet --filter "label=com.docker.compose.project=$project")" ||
    fail "Docker did not say whether the volumes are gone"
  [ -z "$volumes" ] || fail "the database or the photos and PDFs were not deleted"
  docker compose up --detach --wait
  [ "$(sql carflip <<<"SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM files)")" = 0 ] &&
    [ -z "$(stored_files)" ] || fail "the new database or volume is not empty"
  pass "the database, photos and PDFs were deleted"
}

# replace_with_backup [snapshot]
replace_with_backup() {
  scripts/restore.sh "$@" --replace-live <<<"replace carflip"
}
