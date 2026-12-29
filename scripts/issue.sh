#!/usr/bin/env bash
# Pick, claim and clean up GitHub issues, so several agents can work side by side.
# See docs/agents.md. Works with the bash 3.2 that ships with macOS.
set -euo pipefail

usage() {
  echo "Usage: scripts/issue.sh next | start <issue number> | clean <issue number>" >&2
  exit 2
}

fail() {
  echo "Error: $*" >&2
  exit 1
}

# The main checkout, even when run from inside a worktree.
root="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)"
cd "$root"

# Open issues that nothing blocks, that nobody has claimed and that need no decision.
# Skips database changes while another one is being worked on.
next() {
  gh api --paginate 'repos/{owner}/{repo}/issues?state=open&sort=created&direction=asc&per_page=100' \
    --jq '.[] | select(.pull_request == null)
      | [.number, .issue_dependencies_summary.blocked_by, ([.labels[].name] | join(",")), .title] | @tsv' |
    awk -F '\t' '
      { labels = "," $3 ","; rows[NR] = $0; has[NR] = labels
        if (labels ~ /,migration,/ && labels ~ /,in-progress,/) busy = 1 }
      END {
        for (i = 1; i <= NR; i++) {
          split(rows[i], f, "\t")
          if (f[2] > 0 || has[i] ~ /,(in-progress|needs-decision),/) continue
          if (busy && has[i] ~ /,migration,/) continue
          print "#" f[1] "\t" f[4] "\t[" f[3] "]"; found = 1
        }
        if (!found) print "No issue is ready."
      }'
}

start() {
  local n="$1" branch="issue-$1" dir="$root/.claude/worktrees/issue-$1"
  if [ -d "$dir" ]; then
    echo "Already started here. Continue in: $dir"
    return
  fi
  git fetch --quiet --prune origin

  # Someone's claim, unless it comes with a PR that was sent back for fixes.
  if git show-ref --quiet --verify "refs/remotes/origin/$branch"; then
    local open_pr
    open_pr="$(gh api 'repos/{owner}/{repo}/pulls?state=open&per_page=100' \
      --jq ".[] | select(.head.ref == \"$branch\") | .number")"
    [ -n "$open_pr" ] || fail "issue $n is already taken: branch $branch exists on GitHub"
    echo "Continuing PR #$open_pr."
  else
    grep -q "^#${n}[^0-9]" <<<"$(next)" || fail "issue $n is not ready: closed, blocked, taken or waiting for a decision. See: scripts/issue.sh next"
    # GitHub refuses to create a branch twice, so only one agent can win the claim.
    gh api 'repos/{owner}/{repo}/git/refs' -f "ref=refs/heads/$branch" \
      -f "sha=$(git rev-parse origin/main)" >/dev/null || fail "issue $n was just taken by someone else"
    gh api "repos/{owner}/{repo}/issues/$n/labels" -f 'labels[]=in-progress' >/dev/null
    git fetch --quiet origin
  fi

  git worktree add --quiet -B "$branch" "$dir" "origin/$branch"
  # Own project name, database and ports, so parallel stacks do not touch each other.
  (
    umask 077
    cat >"$dir/.env" <<ENV
COMPOSE_PROJECT_NAME=cft-issue-$n
POSTGRES_USER=carflip
POSTGRES_DB=carflip
POSTGRES_PASSWORD=$(openssl rand -hex 32)
WEB_PORT=$((18000 + n))
WEB_DEV_PORT=$((15000 + n))
APP_ORIGIN=http://localhost:$((18000 + n))
ENV
  )
  echo "Work in: $dir"
  echo "Normal run: http://localhost:$((18000 + n))  Dev run: http://localhost:$((15000 + n))"
}

clean() {
  local branch="issue-$1" dir="$root/.claude/worktrees/issue-$1"
  [ -d "$dir" ] || fail "there is no worktree for issue $1"
  [ -z "$(git -C "$dir" status --porcelain)" ] || fail "$dir has uncommitted changes"
  git fetch --quiet origin
  [ -z "$(git log --oneline "$branch" --not --remotes=origin)" ] || fail "$branch has commits that are not on GitHub"
  (
    cd "$dir"
    docker compose -p "cft-issue-$1" -f docker-compose.yml -f docker-compose.dev.yml down --volumes --remove-orphans
  )
  # --force because of the ignored .env. Uncommitted work was ruled out above.
  git worktree remove --force "$dir"
  git branch --quiet -D "$branch"
  echo "Cleaned up issue $1."
}

case "${1:-}" in
  next)
    [ $# -eq 1 ] || usage
    next
    ;;
  start | clean)
    [ $# -eq 2 ] || usage
    case "$2" in '' | 0* | *[!0-9]*) usage ;; esac
    "$1" "$2"
    ;;
  *) usage ;;
esac
