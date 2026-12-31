# Plan: build it in small PRs

**All eight steps are done.** The last one, PR 8, is #105. The screens as built are in [result.md](result.md).

Each PR leaves the whole app in one consistent look. The first two change the shared parts, so every screen takes the new colors, type and controls at once. The rest change one area each.

Rules for every PR:
- **No backend changes.** Every figure in the mockups is one the API already gives.
- **Behavior and copy stay** unless the PR says otherwise: money rules, warnings, confirmations, Undo, kept input on failure.
- **Tests.** Existing tests are updated, and each new component gets one.
- **The component page** (`frontend/src/dev/ComponentsPage.tsx`) shows each new or changed part.
- **Checked in the browser** at 320, 360, 390, 768 and 1280px, light and dark: no clipped text, no sideways scroll, 44px targets, visible focus.
- **No other open issue may change the same screens** while one of these is open (see the order in #63).

Before PR 1, these are finished, because they change screens this plan redraws:
- #60 and #61, as #63 says: the loan and sale screens.
- #45: "Undo the win" on the car page. PR 5 draws it.
- #25: the CSV and JSON downloads under Business. PR 7 draws them.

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
- `components/List.tsx/.css`: a two-line title limit, so a row is about 65px, or 89px with a long name, and never taller. The label goes above the amount, with hairlines inside one panel.
- `components/StageBadge.tsx/.css`: becomes a stage mark (bar and name). The name stays the accessible text.
- `components/Stat.tsx/.css`: `StatGroup` becomes one panel with dividers. A new `Figure` shows the one large amount, with smaller cents.
- New `components/Ledger.tsx/.css`: label and right-aligned amount rows, with a total row. It replaces `cars/Facts.tsx` where amounts are listed.
- New `components/AlertRow.tsx`: icon, word and amount on the warning band, as a link.
- `components/Profit.tsx` and `format/money.ts`: the word ("Profit", "Loss") and the true minus sign. Tests in `format/format.test.ts` follow.
- `components/States.tsx`: plain error wording ("Could not reach the server") in `api/client.ts` `describeError`, an icon, "Try again".
- `components/fields.tsx`, `Form.css`, `Sheet.css`, `Toast.css`: field and sheet styles from the tokens. No change to behavior.
- `components/Bars.css`: neutral bars, so they do not look like buttons.
- Icons: one `components/Icon.tsx` with the set in system.md. `screens.ts` keeps the tab paths.

## PR 3: Home and login

- `HomePage.tsx`, `HomePage.css`, `HomePage.test.tsx`, `LoginPage.tsx`, `App.test.tsx`.
- Needs attention: overdue loan payments from the existing `GET /api/loans` (`api/loans.ts`), loaded on their own next to the summary. Each is labelled with its lender, because the overdue amount is for the whole loan. When only the loans fail to load, Home says "Could not check for overdue payments" with "Try again", never nothing. A test covers that.
- The money tied up as the one figure, with stage counts from the summary's cars in progress.
- Add car and Bid calculator in reach. Cars in progress as rows. The year in one panel. Recent sales with "Profit" or "Loss".
- Two columns from 900px.
- The login page: the same fields, buttons and error band. It keeps the names that password managers rely on (`autocomplete="username"` and `current-password`).

## PR 4: Cars list, adding and editing a car

- `cars/CarsPage.tsx`, `cars/CarRow.tsx`, `cars/AddCarPage.tsx`, `cars/EditCarPage.tsx`, `cars/carFields.tsx`, `cars/cars.css`, `cars/cars.test.tsx`.
- Square filters, 44px tall, with a control edge and a focus ring. Search, and "Bid calculator" as a quiet link.
- Groups "In progress" and "Sold and lost". At a desk, a table:
  - The car's name is the link that opens the car.
  - "Next step" is plain text, done on the car page.
  - "Timing" holds "48 days in stage", "Auction Jan 6" or "Sold Nov 18, 2026", each saying what it is.
- Add and edit car: the stage choice and the fields in the new style, with the same stages, fields and rules.
- The next step of each stage moves from `cars/sections/NextStep.tsx` to `domain/stages.ts`, so the list and the car page share it.

## PR 5: Car page

- `cars/CarPage.tsx` and `cars/sections/*`, `cars/cars.css`, `cars/cars.test.tsx`.
- **New order:** attention, next step, cost so far, expenses, loan, progress, details, delete. Two columns at a desk.
- **Sections:**
  - `NextStep`: one main button, the other moves as quiet buttons. "Undo the win" from #45 sits with the other moves, out of the way of the main button, with its confirmation.
  - `CarResults`: cost by group for an unsold car too, from the `cost_groups` the results API already sends.
  - `CarLoans`: the overdue amount. When the loan covers more than one car, it says "Overdue on the whole loan, for 2 cars", apart from this car's share. "Add loan" stays.
  - `StageTracker`: a horizontal track.
  - `CarCosts`: Add expense, the bars per category (neutral) and the list.
  - `CarSummary` and `CarDetails`: no amount shown twice. Every fact the car page shows today stays: see "Kept, though not drawn" in [mockups.md](mockups.md).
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
- Business: the downloads of #25 as rows with a download button each (the year's cars sold, the year's overhead, every transaction, all data). Each says what is in the file, and the year picker sits above them.
- More: account, bidding defaults and system status as ledgers and rows.
- The Business reports of #24 are built after this PR, on these parts.

## PR 8: Final check

- Every screen and sheet at 320, 360, 390, 768, 900 and 1280px, and a phone on its side (844 by 390px), light and dark, with large and negative amounts, errors, retries and empty states. Fix what is found.
- The focus never goes away with its control: the rules are in [system.md](system.md), under "Focus".
- Screenshots of the result in [result.md](result.md), and the design guidance in `README.md` and the component page brought up to date.

The same check is the one for every new screen: no sideways scroll, no cut or broken amount or date, targets at least 44px, whole focus rings, enough contrast, no text under 12px, no meaning by color alone, no motion when the system asks for less, and the focus kept when a control goes away.
