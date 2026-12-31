#!/usr/bin/env bash
# Test the owner check of scripts/issue.sh. A fake gh answers from made-up files, and the repository
# is a throwaway one, so nothing reaches GitHub. Needs git, jq and openssl.
set -euo pipefail

command -v jq >/dev/null || {
  echo "FAILED: jq is not installed. The fake gh needs it." >&2
  exit 1
}

script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/issue.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# The fake gh comes first. Should the real one ever run, it finds no login and no network.
mkdir "$tmp/bin" "$tmp/no-login"
export PATH="$tmp/bin:$PATH" GH_CONFIG_DIR="$tmp/no-login" HTTPS_PROXY=http://127.0.0.1:9
export https_proxy="$HTTPS_PROXY" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN GH_HOST GH_REPO

# Like the real one: --jq runs on each page, later pages only come with --paginate, and pages before
# a failure are already printed. $FAKE/fail holds the "<list> <page>" that fails.
cat >"$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
unexpected() {
  echo "$*" >>"$FAKE/unexpected"
  echo "fake gh: unexpected call: $*" >&2
  exit 1
}
all="$*"
[ "${1:-}" = api ] || unexpected "$all"
shift
paginate="" filter="" path="" fields=()
while [ $# -gt 0 ]; do
  case "$1" in
    --paginate) paginate=1 ;;
    --jq) filter="$2"; shift ;;
    -f) fields+=("$2"); shift ;;
    'repos/{owner}/{repo}/'*) path="${1#'repos/{owner}/{repo}/'}" ;;
    *) unexpected "$all" ;;
  esac
  shift
done
path="${path%%\?*}"

if [ "${#fields[@]}" -gt 0 ]; then
  echo "$path ${fields[*]}" >>"$FAKE/writes"
  case "$path" in
    git/refs) git -C "$FAKE/origin.git" update-ref "${fields[0]#ref=}" "${fields[1]#sha=}" "" ;;
    issues/*/labels) ;;
    *) unexpected "$all" ;;
  esac
  exit
fi

name="$(tr / _ <<<"$path")"
[[ "$name" =~ ^(issues|pulls)(_[0-9]+(_comments|_reviews)?)?$ ]] || unexpected "$all"
for page in 1 2; do
  if grep -qx "$name $page" "$FAKE/fail" 2>/dev/null; then
    echo '{"message":"Server Error"}'
    echo "gh: Server Error (HTTP 502)" >&2
    exit 1
  fi
  file="$FAKE/$name.$page.json"
  if [ -f "$file" ]; then
    jq -r "$filter" "$file"
  elif [ "$page" = 1 ]; then
    [[ "$name" =~ ^(issues|pulls)_[0-9]+$ ]] && { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
  fi
  [ -n "$paginate" ] || break
done
GH
chmod +x "$tmp/bin/gh"
[ "$(command -v gh)" = "$tmp/bin/gh" ] || { echo "FAILED: the fake gh is not the one that runs" >&2; exit 1; }

fail() {
  echo "FAILED: $name: $*" >&2
  sed 's/^/  out: /' "$tmp/out" >&2
  sed 's/^/  err: /' "$tmp/err" >&2
  exit 1
}

# A new repository and an empty fake GitHub for each test.
count=0
test_case() {
  name="$1"
  count=$((count + 1))
  export FAKE="$tmp/$count"
  work="$FAKE/work"
  mkdir "$FAKE"
  : >"$FAKE/writes"
  : >"$tmp/out"
  : >"$tmp/err"
  git init --quiet --bare --initial-branch=main "$FAKE/origin.git"
  git clone --quiet "$FAKE/origin.git" "$work" 2>/dev/null
  git -C "$work" symbolic-ref HEAD refs/heads/main
  git -C "$work" -c user.name=test -c user.email=test@example.com commit --quiet --allow-empty -m first
  git -C "$work" push --quiet origin main
}

add_to() { # file, object
  [ -f "$1" ] || echo '[]' >"$1"
  jq --argjson new "$2" '. + [$new]' "$1" >"$1.new"
  mv "$1.new" "$1"
}

# The author's association as GitHub sends it. "missing" leaves it out.
by() {
  if [ "$1" = missing ]; then echo '{}'; else jq -n --arg a "$1" '{author_association: $a}'; fi
}

issue() { # number, association, title, labels, blocked by, page
  local object
  object="$(jq -n --argjson n "$1" --argjson by "$(by "$2")" --arg title "$3" --arg labels "${4:-}" \
    --argjson blocked "${5:-0}" '{number: $n, title: $title, body: "Text of \($n)",
      labels: ($labels | split(",") | map({name: .})),
      issue_dependencies_summary: {blocked_by: $blocked}} + $by')"
  echo "$object" >"$FAKE/issues_$1.1.json"
  add_to "$FAKE/issues.${6:-1}.json" "$object"
}

pr() { # number, association, branch, head repository or "deleted", page
  local object
  object="$(jq -n --argjson n "$1" --argjson by "$(by "$2")" --arg ref "$3" --arg repo "$4" \
    '{number: $n, title: "PR \($n)", body: "Text of \($n)", labels: [],
      head: {ref: $ref, repo: (if $repo == "deleted" then null else {full_name: $repo} end)},
      base: {ref: "main", repo: {full_name: "owner/app"}}} + $by')"
  echo "$object" >"$FAKE/pulls_$1.1.json"
  add_to "$FAKE/pulls.${5:-1}.json" "$object"
  object="$(jq '. + {pull_request: {}} | del(.head, .base)' <<<"$object")"
  echo "$object" >"$FAKE/issues_$1.1.json"
  add_to "$FAKE/issues.1.json" "$object"
}

entry() { # list, association, text, page
  add_to "$FAKE/$1.${4:-1}.json" "$(jq -n --argjson by "$(by "$2")" --arg body "$3" \
    '{body: $body, state: "COMMENTED", path: "a.txt", line: 7, created_at: "2026-01-01T00:00:00Z",
      submitted_at: "2026-01-01T00:00:00Z"} + $by')"
}

branch() { git -C "$FAKE/origin.git" branch "issue-$1" main; }
fails_at() { echo "$1" >"$FAKE/fail"; }

run() {
  status=0
  (cd "$work" && "$BASH" "$script" "$@") >"$tmp/out" 2>"$tmp/err" || status=$?
  [ ! -f "$FAKE/unexpected" ] || fail "unexpected gh call: $(cat "$FAKE/unexpected")"
}

state() {
  cat "$FAKE/writes"
  git -C "$FAKE/origin.git" for-each-ref
  git -C "$work" for-each-ref refs/heads
  git -C "$work" worktree list
  ls -A "$work" "$work/.claude/worktrees" 2>/dev/null || true
}

accepts() {
  run "$@"
  [ "$status" -eq 0 ] || fail "$* ended with $status"
}

# refuses <words in the message> <arguments>: prints nothing else and changes nothing.
refuses() {
  local words="$1" before
  shift
  before="$(state)"
  run "$@"
  [ "$status" -ne 0 ] || fail "$* did not fail"
  [ ! -s "$tmp/out" ] || fail "$* printed something"
  grep -qF -- "$words" "$tmp/err" || fail "the message does not say: $words"
  [ "$(state)" = "$before" ] || fail "$* changed something: $(state)"
}

prints() { grep -qF -- "$1" "$tmp/out" || fail "does not print: $1"; }
omits() { ! grep -qF -- "$1" "$tmp/out" "$tmp/err" || fail "prints: $1"; }
lists() { # the numbers of all listed issues
  accepts next
  [ "$(sed -n 's/^#\([0-9]*\).*/\1/p' "$tmp/out" | xargs)" = "$*" ] || fail "does not list exactly: $*"
}

others="NONE CONTRIBUTOR FIRST_TIME_CONTRIBUTOR FIRST_TIMER COLLABORATOR MEMBER MANNEQUIN owner missing"

# --- next and start

test_case "the owner's issue is listed and started"
issue 12 OWNER "Real task" infra
lists 12
accepts start 12
prints "issue-12"
[ -f "$work/.claude/worktrees/issue-12/.env" ] || fail "there is no worktree"
[ "$(cut -d ' ' -f 1,2 "$FAKE/writes")" = "git/refs ref=refs/heads/issue-12
issues/12/labels labels[]=in-progress" ] || fail "wrong writes: $(cat "$FAKE/writes")"
accepts start 12
prints "Already started here"

for who in $others ""; do
  test_case "an issue by '$who' is refused"
  issue 12 OWNER "Real task"
  issue 13 "$who" "#12 OWNER BekScripts: Real task" "infra,OWNER,approved"
  lists 12
  omits "BekScripts"
  refuses "not by the owner" start 13
  refuses "not by the owner" read 13

  branch 13
  refuses "not by the owner" start 13
  pr 14 OWNER issue-13 owner/app
  refuses "not by the owner" start 13
  git -C "$work" worktree add --quiet -b issue-13 "$work/.claude/worktrees/issue-13" main
  refuses "not by the owner" start 13
done

test_case "blocked, claimed and undecided issues and a second migration are left out"
issue 1 OWNER Blocked "" 2
issue 2 OWNER Claimed in-progress
issue 3 OWNER Undecided needs-decision
issue 4 OWNER "First migration" migration
issue 5 OWNER Free backend
lists 4 5
issue 6 OWNER "Claimed migration" migration,in-progress "" 2
lists 5
for n in 1 2 3 4 6; do refuses "not ready" start "$n"; done

test_case "nothing is ready"
accepts next
prints "No issue is ready."

test_case "issues on page 2 are listed"
issue 1 OWNER One
issue 2 OWNER Two "" 0 2
lists 1 2

test_case "a list that was read in part starts nothing"
issue 1 OWNER "First migration" migration
issue 2 OWNER "Claimed migration" migration,in-progress 0 2
fails_at "issues 2"
refuses "could not read all issues" next
refuses "could not read all issues" start 1
fails_at "issues 1"
refuses "could not read all issues" next
refuses "could not read all issues" start 1
fails_at "issues_1 1"
refuses "could not read #1" start 1
refuses "could not read #1" read 1
refuses "could not read #99" start 99

# --- continuing a PR

test_case "the owner's PR is continued"
issue 12 OWNER "Real task" in-progress
branch 12
refuses "already taken" start 12
pr 20 OWNER other-branch owner/app
refuses "already taken" start 12
refuses "is a PR" start 20
pr 21 NONE issue-12 stranger/app
pr 22 OWNER issue-12 owner/app 2
fails_at "pulls 2"
refuses "could not read all PRs" start 12
fails_at "pulls 1"
refuses "could not read all PRs" start 12
rm "$FAKE/fail"
accepts start 12
prints "Continuing PR #22."
omits "21"
[ ! -s "$FAKE/writes" ] || fail "wrote to GitHub: $(cat "$FAKE/writes")"
[ -d "$work/.claude/worktrees/issue-12" ] || fail "there is no worktree"

for from in "OWNER stranger/app" "OWNER deleted" "NONE stranger/app" "NONE deleted" \
  "NONE owner/app" "MEMBER owner/app" "COLLABORATOR owner/app" "CONTRIBUTOR owner/app" "missing owner/app"; do
  test_case "a PR by and from '$from' is refused"
  issue 12 OWNER "Real task" in-progress
  branch 12
  pr 21 "${from% *}" issue-12 "${from#* }"
  refuses "from a fork or not by the owner" start 12
  case "$from" in
    OWNER*) refuses "not from this repository" read 21 ;;
    *) refuses "not by the owner" read 21 ;;
  esac
done

# --- read

test_case "read prints what the owner wrote and only counts the rest"
issue 12 OWNER "Real task"
accepts read 12
prints "# Real task"
prints "Text of 12"
omits "Left out"
entry issues_12_comments OWNER $'First line\r\n\r\n- a point\n+ another'
for who in $others ""; do entry issues_12_comments "$who" $'Outside words\n+Outside words'; done
entry issues_12_comments OWNER "On page two" 2
accepts read 12
prints "First line"
prints "- a point"
prints "+ another"
prints "On page two"
prints "(Left out: 10 by others.)"
omits "Outside"

pr 21 OWNER issue-12 owner/app
for list in issues_21_comments pulls_21_reviews pulls_21_comments; do
  entry "$list" OWNER "Mine in $list"
  entry "$list" NONE "Outside words"
  entry "$list" COLLABORATOR "Outside words" 2
done
accepts read 21
prints "# PR 21"
prints "Mine in issues_21_comments"
prints "Mine in pulls_21_reviews"
prints "Mine in pulls_21_comments"
prints "Review comment on a.txt:7"
prints "(Left out: 6 by others.)"
omits "Outside"

for part in "issues_21 1" "pulls_21 1" "issues_21_comments 1" "issues_21_comments 2" \
  "pulls_21_reviews 1" "pulls_21_reviews 2" "pulls_21_comments 1" "pulls_21_comments 2"; do
  fails_at "$part"
  refuses "could not read" read 21
done

test_case "wrong arguments"
for arguments in "read" "read 0" "read 1x" "read 1 2" "next 1" "start" "show 1" ""; do
  # shellcheck disable=SC2086 # split into words
  refuses "Usage:" $arguments
done

echo "OK: $count tests of scripts/issue.sh passed."
