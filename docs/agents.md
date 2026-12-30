# How work gets done

- Every task is a GitHub issue. Milestones are the phases.
- An issue is **ready** when it is open, nothing open blocks it, and nobody has claimed it.
- One issue, one agent, one branch (`issue-<number>`), one worktree, one PR.
- Claude in the "Business Record Keeper" project reviews every PR. The owner merges. Merging closes
  the issue, which unblocks the issues that were waiting for it.
- The README intro says what the app is, not what is built so far. Do not add features to it.

## Commands

| Command | What it does |
| --- | --- |
| `scripts/issue.sh next` | List the ready issues |
| `scripts/issue.sh start 12` | Claim issue 12 and create its worktree in `.claude/worktrees/issue-12` |
| `scripts/issue.sh clean 12` | Delete that worktree, its containers and its throwaway database |

In Claude Code, `/work-issue 12` does one issue. `/work-issue` alone keeps going: it fixes PRs that
were sent back, then takes ready issues until none are left. Run it in two or three sessions at once
to work in parallel.

Each worktree has its own `.env`, containers, database and ports, so agents do not affect each other.

## Labels

| Label | Meaning |
| --- | --- |
| `in-progress` | Claimed. Set by `issue.sh start` |
| `migration` | Changes the database. Only one of these is worked on at a time |
| `needs-decision` | Waiting for the owner to answer a question. Agents skip it |
| `needs-review` | On a PR: ready for review |
| `changes-requested` | On a PR: sent back, with the reasons in a comment |
| `approved` | On a PR: the owner can merge it |
| `backend`, `frontend`, `infra` | Area |

## If an agent stops halfway

Run `/work-issue 12` again on the same machine to resume. To hand the issue to a fresh start instead,
run `scripts/issue.sh clean 12`, then delete the `issue-12` branch and the `in-progress` label on GitHub.
