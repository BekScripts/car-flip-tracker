# Plan: build it in small PRs

Each PR leaves the whole app in one consistent look. The first two change the shared parts, so every screen takes the new colors, type and controls at once. The rest change one area each.

Rules for every PR:
- **No backend changes.** Every figure in the mockups is one the API already gives.
- **Behavior and copy stay** unless the PR says otherwise: money rules, warnings, confirmations, Undo, kept input on failure.
- **Tests.** Existing tests are updated, and each new component gets one.
- **The component page** (`frontend/src/dev/ComponentsPage.tsx`) shows each new or changed part.
- **Checked in the browser** at 320, 360, 390, 768 and 1280px, light and dark: no clipped text, no sideways scroll, 44px targets, visible focus.
- **No other open issue may change the same screens** while one of these is open (see the order in #63).

Before PR 1: #60 and #61 are finished, as #63 says, because they change the loan and sale screens.

## PR 1: Tokens

The colors, type, spacing and shapes of [system.md](system.md) as CSS custom properties. Existing classes use them, so every screen changes color and type at once, but not layout.

- `frontend/src/index.css`: light and dark tokens, the type scale, tabular figures, the focus ring, the 900px two-column breakpoint.
- `frontend/src/AppShell.css`: tab bar colors, the heavier current icon, the desk underline.
- `frontend/src/components/*.css`: replace hard-coded colors with tokens (`Button`, `Form`, `List`, `Sheet`, `States`, `Stat`, `Toast`, `Bars`, `Profit`, `PageHeader`, `StageBadge`).
- `frontend/src/dev/ComponentsPage.tsx`: a "Tokens" section with the colors and type sizes.
- `docs/design/contrast.py` stays the check for the colors.

## PR 2: Shared components

The parts every screen is built from. Each keeps its props where it can, so screens change little.

- `components/Button.tsx/.css`: the main, secondary, quiet and danger kinds, with an icon slot. `link-button` in `index.css` becomes the quiet kind.
- `components/List.tsx/.css`: rows of the same height, a two-line title limit, the label above the amount, hairlines inside one panel.
- `components/StageBadge.tsx/.css`: becomes a stage mark (bar and name). The name stays the accessible text.
- `components/Stat.tsx/.css`: `StatGroup` becomes one panel with dividers. A new `Figure` shows the one large amount, with smaller cents.
- New `components/Ledger.tsx/.css`: label and right-aligned amount rows, with a total row. It replaces `cars/Facts.tsx` where amounts are listed.
- New `components/AlertRow.tsx`: icon, word and amount on the warning band, as a link.
- `components/Profit.tsx` and `format/money.ts`: the word ("Profit", "Loss") and the true minus sign. Tests in `format/format.test.ts` follow.
- `components/States.tsx`: plain error wording ("Could not reach the server") in `api/client.ts` `describeError`, an icon, "Try again".
- `components/fields.tsx`, `Form.css`, `Sheet.css`, `Toast.css`: field and sheet styles from the tokens. No change to behavior.
- `components/Bars.css`: neutral bars, so they do not look like buttons.
- Icons: one `components/Icon.tsx` with the set in system.md. `screens.ts` keeps the tab paths.

## PR 3: Home

- `HomePage.tsx`, `HomePage.css`, `HomePage.test.tsx`.
- Needs attention: overdue loan payments from the existing `GET /api/loans` (`api/loans.ts`).
- The money tied up as the one figure, with stage counts from the summary's cars in progress.
- Add car and Bid calculator in reach. Cars in progress as rows. The year in one panel. Recent sales with "Profit" or "Loss".
- Two columns from 900px.

## PR 4: Cars list

- `cars/CarsPage.tsx`, `cars/CarRow.tsx`, `cars/cars.css`, `cars/cars.test.tsx`.
- Square filters, search, "Bid calculator" as a quiet link.
- Groups "In progress" and "Sold and lost". At a desk, a table with the next step.
- The next step of each stage moves from `cars/sections/NextStep.tsx` to `domain/stages.ts`, so the list and the car page share it.

## PR 5: Car page

- `cars/CarPage.tsx` and `cars/sections/*`, `cars/cars.css`, `cars/cars.test.tsx`.
- **New order:** attention, next step, cost so far, expenses, loan, progress, details, delete. Two columns at a desk.
- **Sections:**
  - `NextStep`: one main button, the other moves as quiet buttons.
  - `CarResults`: cost by group for an unsold car too, from the `cost_groups` the results API already sends.
  - `CarLoans`: the overdue amount.
  - `StageTracker`: a horizontal track.
  - `CarSummary` and `CarDetails`: no amount shown twice.
- The sheets (`ExpenseSheet`, `MoveSheet`, `SaleSheet`) only take the new field and button styles.

## PR 6: Loans and the bid calculator

- `loans/*`, `bids/*`, `cars/sections/CarBid.tsx`, their CSS and tests.
- Loans:
  - overdue loans first, with the band
  - each loan as a ledger
  - the estimate note kept word for word.
- Bid calculator:
  - the large maximum and the verdict stay large, in the Ledger palette
  - the fees and target fold into one line ("Fees 10% + $100 · Target 25%") that opens to edit
  - every "Working it out…", warning and save rule stays as it is.

## PR 7: Business, overhead and More

- `business/*`, `MorePage.tsx`, `HealthStatus.tsx`, their CSS and tests.
- Overhead: the year total as the figure, categories as a ledger, months as a compact list, repeating and upcoming costs, then the payments, which open to the full year.
- More: account, bidding defaults and system status as ledgers and rows.
- The Business reports of #24 are built after this PR, on these parts.

## PR 8: Final check

- Every screen and sheet at 320, 360, 390, 768 and 1280px, light and dark, with large and negative amounts, errors, retries and empty states. Fix what is found.
- Screenshots of the result in `docs/design/`, and the design guidance in `README.md` and the component page brought up to date.
