# Car Flip Tracker

Private web app that tracks each car from auction bid to sale: costs, loans, profit.
It runs on a home Linux server with Docker Compose and is used mostly from a phone.
See README.md for setup, run and test commands.

## Rules

- One task per PR. Never push to main. Never merge.
- Store money as integer cents, never floats.
- Store dates without a time as DATE, and timestamps in UTC.
- Every schema change goes through an Alembic migration.
- Every business record belongs to a user.
- Loan principal is never a cost. Only interest and lender fees are.
- Never commit secrets or real business data.
- New behavior needs tests.
- Pin dependency versions and commit lockfiles.
- Use dependency versions released at least 7 days ago, unless it is a security fix.
