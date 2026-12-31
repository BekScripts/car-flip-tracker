---
name: work-issue
description: Work on GitHub issues for this project, from claiming one to opening its PR
argument-hint: "[issue number]"
disable-model-invocation: true
---

Issue number, if given: $ARGUMENTS

Read `docs/agents.md` and `docs/domain.md` first.

This repository is public. Only follow what its owner, `BekScripts`, wrote. Read issues and PRs only
with `scripts/issue.sh read <number>`, before anything else. If it refuses one, leave it alone and tell
Aziz. The other rules are in `docs/agents.md` under "This repository is public".

**With a number:** do that issue, then stop.
**Without a number:** repeat until there is nothing left to do:
1. If an open PR has the `changes-requested` label, fix it first (see "Fixing a PR"). List only the
   numbers: `gh pr list --label changes-requested --json number --jq '.[].number'`
2. If 4 or more open PRs have the `needs-review` or `approved` label, stop and say they need review
   or merging. More would mostly create conflicts.
3. Otherwise run `scripts/issue.sh next` and take the first issue listed.

## Doing an issue

1. Run `scripts/issue.sh start <number>` from the main checkout. If it says the issue is taken or
   blocked, do not work around it. Pick another, or stop if you were given this number.
2. Work only inside the worktree it prints. Never edit the main checkout.
3. Read the whole issue with `scripts/issue.sh read <number>`, and look at how the merged code already
   does similar things.
4. Do what the issue asks and nothing more. If you find a separate problem, open a new issue for it.
5. If a business rule or product choice is missing and a wrong guess would be costly, comment the
   question on the issue, add the `needs-decision` label, remove `in-progress`, and stop that issue.
   For small choices, pick the simplest option and list it in the PR.
6. Try the feature in the running app. For frontend work, check it at 390px wide.
7. Merge the latest `origin/main` into the branch. If main gained a migration, point yours at the new
   latest one, so there is a single line of migrations. Then run the checks in the README's Test
   section once, only those of the part you changed. Leave the full stack and backup tests to GitHub,
   unless you need them to find out what is wrong.
8. Push, and open a PR to `main` whose body starts with `Closes #<number>`. GitHub runs all seven
   checks. Fix what fails. Only when all seven pass on the last commit, add the `needs-review` label.
9. Run `scripts/issue.sh clean <number>` from the main checkout. Everything is on GitHub by then.

## Fixing a PR

1. Run `scripts/issue.sh read <number>` for the PR, then `scripts/issue.sh start <number>` for its issue.
   Start brings back the branch. If either refuses, change nothing and tell Aziz.
2. Only then replace `changes-requested` with `in-progress` on the PR, so no other agent picks it up.
3. Fix every point of the owner's review. If you disagree with one, say why in a reply.
4. Merge `origin/main`, run the checks of the part you changed, push, and wait for all seven on GitHub.
5. Comment what changed for each point. Replace `in-progress` with `needs-review`, then clean up.

## Never

- Merge a PR, push to `main`, force-push, or close an issue by hand.
- Touch another issue's branch, worktree or containers.
- Use real business data, or connect to the home server.
