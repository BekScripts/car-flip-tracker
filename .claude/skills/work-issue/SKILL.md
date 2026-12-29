---
name: work-issue
description: Work on GitHub issues for this project, from claiming one to opening its PR
argument-hint: "[issue number]"
disable-model-invocation: true
---

Issue number, if given: $ARGUMENTS

Read `docs/agents.md` and `docs/domain.md` first.

**With a number:** do that issue, then stop.
**Without a number:** repeat until there is nothing left to do:
1. If an open PR has the `changes-requested` label, fix it first (see "Fixing a PR").
2. If 4 or more open PRs have the `needs-review` or `approved` label, stop and say they need review
   or merging. More would mostly create conflicts.
3. Otherwise run `scripts/issue.sh next` and take the first issue listed.

## Doing an issue

1. Run `scripts/issue.sh start <number>` from the main checkout. If it says the issue is taken or
   blocked, do not work around it. Pick another, or stop if you were given this number.
2. Work only inside the worktree it prints. Never edit the main checkout.
3. Read the whole issue and its comments, and look at how the merged code already does similar things.
4. Do what the issue asks and nothing more. If you find a separate problem, open a new issue for it.
5. If a business rule or product choice is missing and a wrong guess would be costly, comment the
   question on the issue, add the `needs-decision` label, remove `in-progress`, and stop that issue.
   For small choices, pick the simplest option and list it in the PR.
6. Run every check in the README's Test section, and try the feature in the running app. For
   frontend work, check it at 390px wide.
7. Merge the latest `origin/main` into the branch and run the checks again. If main gained a
   migration, point yours at the new latest one, so there is a single line of migrations.
8. Push, and open a PR to `main` whose body starts with `Closes #<number>`. Wait for CI and fix what
   fails. Then add the `needs-review` label to the PR.
9. Run `scripts/issue.sh clean <number>` from the main checkout. Everything is on GitHub by then.

## Fixing a PR

1. Replace `changes-requested` with `in-progress` on the PR, so no other agent picks it up.
2. Run `scripts/issue.sh start <number>` for its issue. It brings back the branch.
3. Read the review comment and fix every point. If you disagree with one, say why in a reply.
4. Merge `origin/main`, run the checks, push, and wait for CI.
5. Comment what changed for each point. Replace `in-progress` with `needs-review`, then clean up.

## Never

- Merge a PR, push to `main`, force-push, or close an issue by hand.
- Touch another issue's branch, worktree or containers.
- Use real business data, or connect to the home server.
