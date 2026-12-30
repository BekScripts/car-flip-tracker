# Before and after: Home, Cars and the car page

**Before** is the real app with the made-up data from the audit. **After** is the recommended Ledger direction, as static HTML in [mockups/](mockups/) with the same data. Every figure in an "after" image is one the app already has for these cars: nothing is added to the API.

Open the HTML in a browser to see it at any width. It follows the system's light or dark setting.

## Home

Mockup: [home.html](mockups/home.html)

- Needs attention first: the overdue loan payment, which Home did not show before.
- The money tied up is the one large figure, with the count of cars in each stage under it.
- Add car and Bid calculator in the middle of the screen, within thumb reach.
- The cars in progress are rows in one list, with the stage as a mark and a word, not one heading per stage.
- This year's figures are grouped in one panel, and recent sales say "Profit" or "Loss" in words.
- At a desk: two columns.

**390px, light**

| Before | After |
| --- | --- |
| <img src="img/before/home-390-light.webp" width="260" alt="Home at 390px, light, before"> | <img src="img/after/home-390-light.webp" width="260" alt="Home at 390px, light, after"> |

**390px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/home-390-dark.webp" width="260" alt="Home at 390px, dark, before"> | <img src="img/after/home-390-dark.webp" width="260" alt="Home at 390px, dark, after"> |

**1280px, light**

| Before | After |
| --- | --- |
| <img src="img/before/home-1280-light.webp" width="420" alt="Home at 1280px, light, before"> | <img src="img/after/home-1280-light.webp" width="420" alt="Home at 1280px, light, after"> |

**1280px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/home-1280-dark.webp" width="420" alt="Home at 1280px, dark, before"> | <img src="img/after/home-1280-dark.webp" width="420" alt="Home at 1280px, dark, after"> |

## Cars

Mockup: [cars.html](mockups/cars.html)

- Search and square stage filters at the top: 44px tall, with an edge and a focus ring like any control. "Bid calculator" is a quiet link instead of a full-width button.
- Two groups, "In progress" and "Sold and lost", instead of a heading per stage.
- A long name keeps to two lines, so a row is about 65px, or 89px with a long name, and never taller. The full name is on the car page.
- At a desk: a table. The car's name is the link that opens the car. "Next step" is plain text, because the step is done on the car page. "Timing" holds the days in stage, or the auction, sale or loss date, each saying which.

**390px, light**

| Before | After |
| --- | --- |
| <img src="img/before/cars-390-light.webp" width="260" alt="Cars at 390px, light, before"> | <img src="img/after/cars-390-light.webp" width="260" alt="Cars at 390px, light, after"> |

**390px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/cars-390-dark.webp" width="260" alt="Cars at 390px, dark, before"> | <img src="img/after/cars-390-dark.webp" width="260" alt="Cars at 390px, dark, after"> |

**1280px, light**

| Before | After |
| --- | --- |
| <img src="img/before/cars-1280-light.webp" width="420" alt="Cars at 1280px, light, before"> | <img src="img/after/cars-1280-light.webp" width="420" alt="Cars at 1280px, light, after"> |

**1280px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/cars-1280-dark.webp" width="420" alt="Cars at 1280px, dark, before"> | <img src="img/after/cars-1280-dark.webp" width="420" alt="Cars at 1280px, dark, after"> |

## Car page

Mockup: [car.html](mockups/car.html)

- The overdue payment of the car's loan at the top.
- One next step as the main button, the two other moves as quiet buttons in the same row.
- "Cost so far" splits the total by group, using the cost groups the API already sends, with the total and break-even in the same right-aligned column.
- The loan shows the overdue amount, the payoff, the principal left and the daily interest, with the note that these are estimates.
- The stage track runs down the screen on a phone and across from 600px. Delete stays at the bottom, as an outlined button.
- Add expense, the spending bars per category (now neutral, so they do not look like buttons), Add loan and every stage change stay.
- At a desk: the money and the loan on the right, the work on the left.

**390px, light**

| Before | After |
| --- | --- |
| <img src="img/before/car-repair-390-light.webp" width="260" alt="Car page at 390px, light, before"> | <img src="img/after/car-390-light.webp" width="260" alt="Car page at 390px, light, after"> |

**390px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/car-repair-390-dark.webp" width="260" alt="Car page at 390px, dark, before"> | <img src="img/after/car-390-dark.webp" width="260" alt="Car page at 390px, dark, after"> |

**1280px, light**

| Before | After |
| --- | --- |
| <img src="img/before/car-repair-1280-light.webp" width="420" alt="Car page at 1280px, light, before"> | <img src="img/after/car-1280-light.webp" width="420" alt="Car page at 1280px, light, after"> |

**1280px, dark**

| Before | After |
| --- | --- |
| <img src="img/before/car-repair-1280-dark.webp" width="420" alt="Car page at 1280px, dark, before"> | <img src="img/after/car-1280-dark.webp" width="420" alt="Car page at 1280px, dark, after"> |

## Real cases

### A loss

Mockup: [car-loss.html](mockups/car-loss.html). "Loss" in words and a true minus sign (−), so the result reads the same without color. The cost breakdown is in a right-aligned column. "Undo sale" has its own icon, so it is not a copy of "Edit sale".

| Before | After, light | After, dark |
| --- | --- | --- |
| <img src="img/before/car-loss-390-light.webp" width="240" alt="Sold at a loss, before"> | <img src="img/after/car-loss-390-light.webp" width="240" alt="Sold at a loss, after, light"> | <img src="img/after/car-loss-390-dark.webp" width="240" alt="Sold at a loss, after, dark"> |

<img src="img/after/car-loss-1280-light.webp" width="640" alt="Sold at a loss, after, 1280px">

### A long car name

The F-150 above: in the lists it keeps to two lines and ends with "…", so its row grows to about 89px and no more, and the amounts stay in one column. On the car page the full name is the title. At a desk it fits on one line in the table.

### An overdue loan

On Home and at the top of the car page, as a band with a warning icon, the words "Overdue loan payment" and the amount. Tapping it opens the loan, where the payment is recorded. The amber repeats what the icon and the words say. See the Home and car page images above.

### No cars yet

Mockup: [home-empty.html](mockups/home-empty.html). It says what will show up, with "Add your first car" and a second way in through the bid calculator.

| Before | After, light | After, dark |
| --- | --- | --- |
| <img src="img/before/empty-390-light.webp" width="240" alt="No cars, before"> | <img src="img/after/home-empty-390-light.webp" width="240" alt="No cars, after, light"> | <img src="img/after/home-empty-390-dark.webp" width="240" alt="No cars, after, dark"> |

### A failed load

Mockup: [home-failed.html](mockups/home-failed.html). No figure at all, because an old one would look like today's. It says what happened in plain words, what to do, and offers "Try again".

| Before | After, light | After, dark |
| --- | --- | --- |
| <img src="img/before/failed-390-light.webp" width="240" alt="Failed load, before"> | <img src="img/after/home-failed-390-light.webp" width="240" alt="Failed load, after, light"> | <img src="img/after/home-failed-390-dark.webp" width="240" alt="Failed load, after, dark"> |

## Kept, though not drawn

The images show the main state of each screen. Everything the owner can do or see on these screens today stays. Nothing is removed. These are kept but not drawn:

- **Car page, every stage:**
  - the Edit button and the full edit form
  - the sheets to add or edit an expense, move a stage, and record or edit a sale
  - Add loan, which opens the add-loan page with this car filled in
  - deleting an expense with Undo
  - the list of every stage change
  - the confirmation before deleting a car, which says what goes with it and when the car is in a loan.
- **Car page, the facts shown when they are filled in:** mileage, title, color, location, body, lot, auction date, link, listed date and place, buyer, damage notes and notes. They go in Details, as ledger rows. An amount already shown in "Cost so far" or the result is not repeated there.
- **A car in bidding:** the Bid section with the maximum bid, the current bid, Save estimates and "Use … as the car's max bid", and "Didn't get it".
- **A sold car:**
  - Edit sale and Undo sale, with the confirmation that lists the loan payoffs it deletes
  - "Cash left" after loan payoffs
  - Return and Days held. The return is shown under the result.
- **A lost car:** "Went for" and "Bid on it again".
- **Coming before the build** ([plan.md](plan.md)): "Undo the win" from #45 on the car page, and the downloads from #25 under Business.

