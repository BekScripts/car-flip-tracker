# Business rules

The single source for how the business works. Every feature must match it. If an issue disagrees
with this file, stop and ask. If a rule changes, change this file in the same PR.

## Money and dates

- Money is integer cents, in USD. Column and API field names end in `_cents`.
- Percentages such as an APR are stored as integer basis points (7.25% is 725).
- Round half up to the cent, and only when an amount is stored or shown, never in between.
- When an amount is split, the parts must add up exactly to the whole. Give leftover cents to the
  parts with the largest remainders.
- "Today" is the date in `APP_TIMEZONE` (default `America/New_York`), never the server's own date.
- Dates typed for cars, expenses and sales are from January 1, 2000 to one year after today.

## Stages

`bidding`, `bought`, `shipping`, `repair`, `listed`, `sold`, `lost`

- A car starts in `bidding`, or in any later stage when an existing car is added.
- `lost` is only reachable from `bidding`, and can go back to it.
- `bought` and later need a purchase price and purchase date.
- Between `bought` and `listed`, a car can move forward, backward or skip stages.
- A car in `bought`, `shipping`, `repair` or `listed` can go back to `bidding` to undo a mistaken
  win. This clears the purchase price, the purchase date and the pickup deadline. It is refused
  while the car has expenses or is in a loan, because a car in bidding has neither.
- `sold` needs a sale price and sale date. Undoing a sale returns the car to `listed`.
- Every stage change is kept with its date.

## Costs of a car

- **Purchase price**: the winning bid, without fees.
- **Expenses**: dated amounts in one of these categories: `auction_fees`, `shipping`, `parts`,
  `labor`, `body_paint`, `tires`, `detailing`, `inspection_title`, `storage`, `fuel`,
  `insurance`, `advertising`, `selling_fees`, `other`.
- **Refunds**, including parts sold off the car, are expenses marked as a refund. They lower the cost.
- **Loan cost**: interest plus lender fees. **Loan principal is never a cost.**
- **Total cost** = purchase price + expenses - refunds + loan cost.
- **Cost groups** show where the total cost went. Each refund lowers the group of its category:
  - `purchase`: the purchase price
  - `auction_fees`: `auction_fees`
  - `shipping`: `shipping`
  - `repairs`: `parts`, `labor`, `body_paint`, `tires`, `detailing`
  - `selling`: `advertising`, `selling_fees`
  - `other`: `inspection_title`, `storage`, `fuel`, `insurance`, `other`
  - `loan`: the loan cost
- Costs not tied to one car, and costs of cars that were lost, are **overhead**, not car expenses.

## Files

- A **file** is a photo or a PDF of an expense, such as its receipt, or a photo of a car. An expense
  and a car keep them in any stage.
- **Photos** can be JPEG, PNG, WebP or HEIC. The server always makes a new JPEG of at most 2560 pixels
  on its longest side, and a small one of at most 480: upright, in sRGB, on white where it was
  transparent, and only the first picture. Nothing else of the photo is kept: no location, camera,
  time or comment. The photo as it was sent is deleted.
- **PDFs** are kept exactly as they are, since a changed one is no longer the vendor's document. So
  hidden details in one stay in it. They are only ever downloaded, never shown inside the app.
- What a file is comes from its content, never from its name. Anything else is refused.
- A file is only sent to its owner, after checking the login each time.

| Limit | Value |
| --- | --- |
| One upload | 20 MB |
| One photo | 50 megapixels, and 25 for WebP |
| Files of one expense | 10 |
| Photos of one car | 60 |
| All files of a user, with the small versions | 5 GB |
| Free space that must stay on the server's disk | 2 GB |

A MB is 1024 x 1024 bytes, and a GB 1024 MB.

- **Adding is off** until backups with files are proven to restore on this server. Reading and
  deleting always work.
- Sending a file again with the same key never adds it twice.
- Deleting a file cannot be undone. An expense with files is only deleted when the request says that
  they may go too. Deleting a car deletes its photos and the files of its expenses.
- The rows about the files are in "All data". The files themselves are not, so download those one by
  one.
- The name of a file never appears in a log.

## Results

- **Profit** = sale price - total cost. The sale price leaves out sales tax and tag or title money
  collected for the state.
- **Return** = profit / total cost. It is empty when the total cost is 0.
- **Days held** = purchase date to sale date, or to today while unsold.
- **Break-even price** = total cost so far.
- A car's profit belongs to the year and month of its sale date. Overhead belongs to its own date.
- **Business profit** for a period = profit of cars sold in it - overhead dated in it.
- **Money tied up** in an unsold car = purchase price + expenses - refunds + lender fees
  - loan principal received + loan payments made. It is the owner's own cash in the car.
- **Cash left** from a sale = sale price - expenses + refunds dated on or after the sale date
  (such as selling fees) - loan payments for the car on or after the sale date - what is still
  owed on its loans. Cash left minus the money tied up just before the sale is the profit.
- Cars in `bidding` or `lost` never count in cost, profit or money tied up.

## The list of cars

Each car in the list has one profit figure, and what it is. Every figure is the same cent as on the
page it comes from.

| Stage | Profit | Shown as |
| --- | --- | --- |
| `bidding` | the expected profit at the car's own max bid, as in "Bids" | `at_max_bid` |
| `bought`, `shipping`, `repair` | the expected profit while unsold, as in "Bids" | `expected` |
| `listed` with an asking price | asking price - total cost so far | `at_asking` |
| `listed` without an asking price | the expected profit while unsold, as in "Bids" | `expected` |
| `sold` | the profit, as in "Results" | `realized` |
| `lost` | none | none |

- **Nothing is guessed.** `at_max_bid` and `expected` need saved estimates with an expected sale price,
  and `at_max_bid` also a max bid. Without them there is no figure. The user's defaults never count.
- A price or a max bid of 0 is an amount, not a missing one.
- The profit at the asking price is before any selling fee and leaves the car's loans as they are, like
  a sale at that price today in "Offers".
- A car in `bidding` or `lost` has no total cost and no days held.
- A car shows its **most urgent alert** that is not snoozed, in the order of "Alerts". An overdue or
  due payment belongs to each unsold car with a share in that loan, paid off or not, and its amount is
  for the whole loan. A sold car only shows that its own share is still open. The alert about the
  backup belongs to no car.
- The picture of a car is its first photo, never a file of an expense.

## Overhead

- Overhead is a cost of the business that is not tied to one car. It has a date, a category, a
  description, a vendor and an amount.
- Categories: `license_bond`, `insurance`, `rent_lot`, `tools_equipment`, `advertising`,
  `software`, `fuel_travel`, `phone_internet`, `accounting_legal`, `lost_bids`, `other`.
- A cost can repeat **monthly** or **yearly** from its date, until an optional end date. The end
  date is the last day it can be paid on.
- A repeating cost is paid on the same day of the month, or on the last day of a shorter month.
  Each date counts from the first one, so a cost on the 31st is back on the 31st after February,
  and a yearly cost on February 29 is paid on February 28 in other years.
- Only dates up to today count. Later ones are planned, not spent yet.
- A repeating amount can change from a date on. Payments before that date keep the amount they had.
- Totals by category, month and year add up the payments dated in them.

## Loans

- A loan has a lender, start date, APR, term in months, monthly payment, first due date and fees.
- One loan can cover one or more cars. The principal is split between them, and each car's share
  keeps its own balance, as if it were its own small loan. Lender fees are split in proportion to
  the original principal.
- Interest is simple daily interest: remaining principal x APR / 365 x days. Unpaid interest does not
  earn interest.
- A payment covers unpaid interest first, then principal.
- A normal payment is split between the shares still open, in proportion to their payoff amounts.
  A payment can instead be made for one car, for example to pay off its share when it sells.
- **Payoff amount** on a date = remaining principal + unpaid interest up to that date.
- Anything paid above the payoff amount counts as loan cost.
- Interest keeps counting until a share is paid off, even after the car is sold. A share is paid off
  once less than half a cent is left, since only whole cents can be paid.
- A car's loan cost on a date counts the interest up to that date, paid or not. Once its share is
  paid off, the loan cost is exactly the cash put into it, since what is left under half a cent is
  not owed.
- Recording a sale can also pay off the car's share of each of its loans, dated the sale date,
  after the payments already on that day. Undoing the sale deletes those payoffs. A new sale date
  moves them, at the payoff amount of the new date, again after the payments already on that day,
  or deletes one that other payments made unneeded.
- A payoff whose date or amount the owner changed, such as to the lender's real figure, keeps both
  when the sale date changes, because the lender's statement is the final word. Undoing the sale
  still deletes it.
- Payments are due monthly from the first due date, on the same day of the month, or on the last day
  of a shorter month. The last one is whatever is left. Normal payments above what was due count
  toward the next ones, but payments made for one car do not: paying off a sold car's share does not
  pay the next months in advance. Nothing is ever due beyond the payoff amount. Once the last due
  date has passed, all that is left is overdue.
- These are estimates. The lender's statement is the final word, and the app says so.

## Bids

- Before an auction, a car can have **estimates**: expected sale price, repairs, shipping, selling
  costs, other costs, auction fees as a percentage of the bid plus a fixed amount, and a target
  profit as an amount or as a percentage of the total cost.
- **Auction fees** at a bid = bid x percentage, rounded half up to the cent, + the fixed amount.
- **Estimated total cost** at a bid = bid + auction fees + repairs + shipping + selling costs + other
  costs. Loan cost is left out.
- **Expected profit** at a bid = expected sale price - estimated total cost.
- **Maximum bid** = the highest bid in whole dollars whose expected profit reaches the target: at
  least the amount, or at least the percentage of the estimated total cost, like Return.
- When even a bid of $0 misses the target, there is no room for profit and no maximum bid. It is
  never below $0.
- Each user has default auction fees and target profit. A car's estimates start from them, and keep
  their own values once saved.
- Estimates are kept after the car is bought, to compare with what happened.
- **Plan vs. actual** for a bought car compares its saved estimates with its cost groups so far:
  auction fees, shipping, repairs, selling and other each have an estimate, an actual cost and a
  difference (actual - estimate). The purchase price and the loan cost are actual amounts only.
- The actual costs are the cost groups from "Costs of a car". Only **saved** estimates count, never
  the user's defaults. Without saved ones there are only the actual amounts, and no differences.
- The estimated auction fees are the saved percentage and fixed amount at the price paid.
- A group is **over** when its actual cost is above its estimate. The same amount is not over, and
  neither is a group below 0 because of refunds.
- **Planned profit** = the expected profit at the price paid. Like every bid figure, it leaves out
  loan cost. Once sold, the comparison shows the sale price and the profit next to the expected
  sale price and the planned profit.
- **Expected profit** while unsold = expected sale price - purchase price - loan cost so far - for
  each group the larger of its estimate and its actual cost. Money spent over the plan lowers it,
  and money not spent yet still counts.
- Without an expected sale price, there is no planned or expected profit.
- **Repairs figure**: over the sold cars with saved estimates whose repair estimate is above 0, the
  average of actual - estimated repairs per car, and the total of those differences as a share of
  the total of those estimates. A repair estimate of 0 does not count, because it is also what an
  untouched field holds. Both figures are empty while fewer than 3 cars count.

## Offers

- An offer is what a buyer offered for a car: an amount, a date, the buyer's name, a phone number
  and a note. Only the amount is needed.
- The amount is 1 cent or more. The date is today when left out, and never after today. The name is
  at most 100 characters, the phone number at most 40 and the note at most 500, all kept without
  spaces around them, and blank means none. The phone number stays as typed.
- **A sale at a price** today, for a car from bought to listed, shows what the results would say
  after recording that sale today, before any selling fee: the break-even price, the profit, the
  return and the cash left, as in "Results", with the car's loans left as they are. It also shows
  what pays off the car's loans today, and the profit, return and cash left when the sale pays them
  off. Nothing is saved. Like cash left itself, it counts expenses dated on or after today as paid
  out of the sale.
- The form that records a sale asks the same for its own **date and selling fees**. The answer is
  what the results say right after recording that sale: costs dated on or after the sale date come
  off the cash left, a loan left open counts interest up to today, and one paid off with the sale
  only up to the sale date. A date the sale refuses is refused here too. There are no figures with
  the payoff for a date after today or before the start of a loan still owed, because the sale
  cannot pay off a loan then. Offers always show a sale today without selling fees.
- With a loan shared by several cars, the two can be a cent apart for each such loan: the results
  round what the cars still owe together, so that they add up to the loan, while a payoff is a real
  payment of the car's own share, rounded on its own. Both are shown as they are.
- A car's offers are listed the highest first, then the latest date, then the one added last. While
  the car is unsold, each shows a sale at its amount today, and the list shows the break-even price.
- Offers belong to cars from bought on. Undoing a win keeps them out of sight, and they are back
  when the car is bought again. Deleting the car deletes them.
- A sold car keeps its offers, without the figures. They can be read, corrected and deleted, but a
  new one cannot be added. Undoing the sale brings the figures back.
- An offer is only a note. It never counts in cost, profit, cash, a car count or a report, never
  changes the asking price or the stage, and accepting one is recording the sale.
- Offers are in "All data", and in none of the files for a year.
- Buyers' names and phone numbers never appear in a log or an error message.

## Notes

- A note is a text about a car in any stage, with the time it was added. A car has any number of
  them, shown with the newest first and the time in the time zone of the app.
- The text is 1 to 4,000 characters, kept as typed with its line breaks and without spaces around it.
  It is plain text, never HTML.
- Sending a note again with the same key never adds it twice.
- Changing the text keeps the time it was added, and the note then says that it was edited.
- Changing or deleting a note says which version it is about. It is refused when the note was changed
  meanwhile, so nobody replaces or deletes a text they have not seen.
- Deleting a note cannot be undone. Deleting a car deletes its notes.
- A note never counts in cost, profit, cash, a car count or a report, and never changes the stage.
- Notes are in "All data", and in none of the files for a year.
- The text of a note never appears in a log or an error message.
- **From before:** each car had one text, "Notes", without a time. The update made it a note like any
  other, dated when the car was added, exactly as it was and also when it is longer than 4,000
  characters. Changing such a long one means making it shorter. What was wrong with the car stays in
  "Damage".
- **Going back:** the version before this update does not run on the updated database.
  - While nobody has added a new note, the database can be downgraded first. It gives each car its text
    back: a changed one as it is now, and a deleted one not at all.
  - After that the downgrade is refused and changes nothing, because one text has no room for the
    others and their times. What is left is a fix in a newer version, or restoring the backup from
    before the update. That backup loses every note written or changed since, and brings back what was
    deleted since.
- Backups keep what was in them, so the text of a deleted note stays in older backups until they
  expire.

## Exports

- The files for a year use the same figures as the screens, so their totals match:
  - **Cars sold**: the cars sold in the year, with the sale price, each cost group, the total cost
    and the profit, and a last row of totals.
  - **Overhead**: each payment dated in the year up to today, and a last row with the total.
  - **Transactions**: every amount paid or received in the year: purchases, sales, expenses,
    refunds, loan principal received, lender fees on the loan's start date, loan payments and
    overhead up to today. Money in and money out are separate columns.
- **All data** holds every record of the user, but nothing about logging in: no password, session
  or failed login, and no other user's records.
- Amounts are in dollars with two decimals, such as `-1450.00`, and dates like `2026-05-15`. Text
  that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a `'` in front, so that a
  spreadsheet never runs it as a formula. Numbers are never changed.

## Dealer count

Florida Statute 320.27 presumes that someone who buys, sells or deals in three or more vehicles in
any 12 months is a dealer. The app counts the different cars bought or sold in the last 12 months.
It informs only. It never says whether a license is needed.

- **The last 12 months** run from the same day a year ago to today, both included. From February 29
  it is February 28 of the year before. Including that first day means the count is never too low.
- A car counts when it is now bought or later and its purchase date is in that time, or when it is
  sold and its sale date is. Both in that time count once.
- **Different cars** are told apart by VIN. A car sold and bought again later is two records with
  one VIN and counts once. Records without a VIN each count as their own car.
- Never counted: cars in `bidding` or `lost`, a win or a sale that was undone, and dates after today.
- The list has one entry per different car, with each of its records that has a date in that time,
  and which of its dates are. The latest date first.
- Only what is recorded, and never a verdict: no limit, and no judgment about the license. The count
  is the same with and without a license.
- Each user can keep one **dealer license**: its number, as typed without spaces around it and at
  most 50 characters, and its expiry date, from the year 2000 to 10 years after today. A past one
  is allowed.

## Reports

- A report covers the cars sold in a year, or all time. Every car figure is the car's own result,
  and every overhead payment is counted as in Overhead, so the totals match the other screens and
  the downloads.
- **Totals**: revenue (the sale prices), total cost, profit, overhead, business profit, cars sold,
  average profit, return and average days held.
- **Over time**: each month of the year, or each year of all time, with its cars sold, their
  profit, the overhead and the business profit, also when they are all 0.
- **Cars**: each car sold, the best profit first. On a tie the later sale comes first.
- **By make** and **by auction source**: cars sold, profit, average profit, return and average days
  held, most cars first, then by name. Names that differ only in capitals or spaces around them are
  one group, written as on the car sold last. Cars without an auction source are a group with an
  empty name.
- **Where the money goes**: each cost group added up over the cars sold.
- The **return of a group** is its total profit / its total cost, not the average of percentages.
  It is empty when the total cost is 0. Averages are empty without cars. Round only at the end.
- Overhead counts up to today. A sold car with an open loan uses today's loan cost.
- **Bids**: a **won bid** is a car that was in `bidding` and is now `bought` or later, dated its
  purchase date. A **lost bid** is a car now in `lost`, dated when it moved there. A car added as
  already bought, or still in `bidding`, is neither. **Win rate** = won / (won + lost), empty
  without any.
- For lost bids, the average of what the car went for minus our maximum bid, over the lost cars
  that have both, and how many cars that is.
- The **years** to choose from run from the first year with a sale, an overhead payment or a bid
  result to this year, or to a later year with a sale or bid result dated in it, so that all time
  adds up.

## Alerts

An alert points out what needs attention before it costs money. "Unsold" is from `bought` to
`listed`. The order is the order of the list, and within a kind the earliest date first, then the id.

| Kind | When | About, and its date |
| --- | --- | --- |
| `loan_overdue` | the loan's overdue amount is above 0 | loan, no date |
| `auction_soon` | in `bidding`, auction today or tomorrow | car, the auction date |
| `pickup` | in `bought`, the pickup deadline is at most 3 days away, today, or past | car, the deadline |
| `loan_due` | the next payment is due from today to 7 days from now, and nothing is overdue on the loan | loan, the due date |
| `auction_passed` | in `bidding`, the auction date is before today | car, the auction date |
| `sold_loan_open` | sold, and its share of a loan is not paid off | car and loan, the sale date |
| `backup` | the last good backup is more than 48 hours old, or there is none | nothing, no date |
| `title` | unsold, bought 30 days ago or more, and "Title received" is missing on its paperwork | car, the purchase date |
| `repairs_over` | unsold, saved repair estimate above 0, and the repairs are above it | car, no date |
| `listed_long` | `listed` for more than 45 days | car, the listed date |

- **Facts only, as in "Paperwork".** Nothing says that something is illegal, required or late by law.
  The 30 and 45 days are reminders of the app, not rules of the state.
- The **pickup deadline** is an optional date on a car, in any stage. Undoing a win clears it.
- A date that is not filled in gives no alert, such as a listed car without a listed date.
- The amount is what is overdue, due, still owed on the car's share, or how far the repairs are over
  their estimate, the same as on the screens of the loan and the car. The other kinds have none.
- An alert can be **snoozed** until a date from tomorrow to one year after today. It comes back on
  that date.
- **A snooze belongs to the alert's date.** When the date changes, such as a new auction date or the
  next loan payment, the alert is back at once. An alert without a date stays snoozed until its day.
- `loan_overdue` cannot be snoozed, because it costs money every day.
- There is at most one snooze per alert. Deleting the car, the loan or the user deletes it.
- Snoozes are in "All data", and in none of the files for a year.

## Paperwork

Each bought car has a paperwork checklist. The items it gets depend on its stage, its title type and
its loans. The API sends the keys only, in this order. The names are for the screen.

| Item | Shown as | When it belongs to the car |
| --- | --- | --- |
| `purchase_bill_of_sale` | Bill of sale from the auction or seller | from bought |
| `title_received` | Title received | from bought |
| `damage_photos` | Photos of the damage, before repairs | from bought, title type salvage |
| `parts_receipts` | Receipts for major parts | from bought, title type salvage |
| `rebuilt_inspection` | Rebuilt inspection passed | from bought, title type salvage |
| `rebuilt_title` | Rebuilt title received | from bought, title type salvage |
| `lien_release` | Lien released by the lender | from bought, while the car is in a loan |
| `title_ready` | Title ready to sign over | listed and sold |
| `sale_bill_of_sale` | Bill of sale to the buyer | sold |
| `title_signed_over` | Title signed over, with price and odometer | sold |
| `plate_removed` | License plate removed | sold |
| `notice_of_sale` | Notice of sale filed (HSMV 82050) | sold |

- "From bought" is `bought`, `shipping`, `repair`, `listed` and `sold`. A car is in a loan while it
  has a share in one, paid off or not.
- The owner can add **own items** with a name of 1 to 100 characters. Two may have the same name.
  Own items always belong to the car. They come after the items of the table, in the order they
  were added.
- Each item is `missing`, `done` on a date, or `not_needed`, with an optional note of at most 500
  characters. Name and note are kept without spaces around them.
- A done item has a date, today when left out, and not after today. The other states have none.
- **Missing** = it belongs to the car now, and is neither done nor marked as not needed.
- An item of the table with neither state nor note is as if it was never touched. Only touched and
  own items are saved, so cars already there need nothing filled in.
- **An item that was touched stays on the list** when it no longer belongs, such as after the title
  type changes to rebuilt, a sale is undone or the loan is removed. It says that it does not belong
  now, and never counts as missing. It belongs again when the car does.
- A car in `bidding` or `lost` has no checklist. Undoing a win keeps its items out of sight, and they
  are back when the car is bought again. Deleting the car deletes them.
- **Facts only, never a verdict.** Nothing says that a car can or cannot be sold, that something is
  illegal, late or required, or that the paperwork is complete. "Missing" only means that it is not
  ticked off here. There are no deadlines.

### Why the items are there

Checked on December 30, 2026. This is information, not legal advice. The bill of sale from the
auction, "Title received" and "Title ready" are the owner's own steps, not a rule of the state.

| Item | Fact | Source |
| --- | --- | --- |
| Title signed over | The seller fills in the price, signs, and hands over the title at the sale. The rule about the price does not apply to a transfer by a licensed dealer. For most cars both also sign the odometer reading | [FLHSMV procedure TL-11](https://www.flhsmv.gov/pdf/proc/tl/tl-11.pdf) |
| Title ready | With an electronic title, seller and buyer go to a service center together, or a paper title is requested first | [FLHSMV procedure TL-11](https://www.flhsmv.gov/pdf/proc/tl/tl-11.pdf) |
| Lien released | FLHSMV says a lien must be satisfied before a private sale | [FLHSMV, Selling a Vehicle](https://www.flhsmv.gov/safety-center/consumer-education/selling-vehicle-florida/) |
| Notice of sale | The seller files it within 30 days of the sale. This does not apply to a sale to or by a licensed dealer | [Section 319.22(2)(b)](https://www.flsenate.gov/Laws/Statutes/2026/319.22), [form HSMV 82050](https://www.flhsmv.gov/pdf/forms/82050.pdf) |
| Bill of sale to the buyer | The same form can be the bill of sale, signed by both | [form HSMV 82050](https://www.flhsmv.gov/pdf/forms/82050.pdf) |
| License plate removed | The plate stays with the seller | [FLHSMV, Selling a Vehicle](https://www.flhsmv.gov/safety-center/consumer-education/selling-vehicle-florida/) |
| The four salvage items | The inspection asks for photos of the whole wrecked car from at least two angles, and original receipts for major parts. The rebuilt title follows it | [FLHSMV procedure TL-37](https://www.flhsmv.gov/pdf/proc/tl/tl-37.pdf) |
