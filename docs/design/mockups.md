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

- Search and square stage filters at the top, with "Bid calculator" as a quiet link instead of a full-width button.
- Two groups, "In progress" and "Sold and lost", instead of a heading per stage.
- Rows of the same height. A long name keeps to two lines, and the full name is on the car page.
- At a desk: a table with the next step for each car.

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
- A horizontal stage track. Delete stays at the bottom, as an outlined button.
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

The F-150 above: in the lists it keeps to two lines and ends with "…", so every row has the same height and the amounts stay in one column. On the car page the full name is the title. At a desk it fits on one line in the table.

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
