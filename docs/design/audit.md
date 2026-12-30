# Audit of the current app

The app as merged on `main` at `208d5b4`, in a browser at 390px (a phone) and 1280px (a desk), light and dark, with made-up data:

- seven cars, one in each stage, with a long F-150 name
- one car sold at a loss
- a floor-plan loan with two payments overdue
- three overhead costs.

How the screenshots were made is in [README.md](README.md#how-the-images-were-made).

Each problem says where it slows someone down:
- **at the auction**: one hand, glare, seconds to decide
- **in the shop**: logging a cost between jobs
- **at a desk**: reviewing the business.

## What already works, and must stay

- The words are plain and the money is honest. Profit and loss carry a sign and a word ("Loss", "+$2,835.00"), not only a color. No figure is invented, and an old figure is never shown for new input. The bid calculator, loans and past payments all warn before anything changes.
- Every control is at least 44px tall, focus is visible, and errors keep what was typed.
- Undo after deleting, and toasts that say what happened.
- The five tabs, in the same place on every screen.

The redesign keeps all of this. The problems are about hierarchy, density and layout, not about what the app says.

## Problems

### Home

<img src="img/before/home-390-light.webp" width="260" alt="Home at 390px, light, before"> <img src="img/before/home-1280-dark.webp" width="520" alt="Home at 1280px, dark, before">

1. **Every figure weighs the same.** Money tied up, profit, cars sold, average profit and average days held sit in five identical boxes. On a phone the fifth box sits alone in its row. *At a desk*, the number that matters most, the owner's own cash in the cars, does not stand out from "64 days".
2. **An overdue loan payment is not on Home.** The F-150's floor plan is $2,132.38 overdue, and Home does not mention it. It only shows on the Loans tab, in red text inside a row ([loans](img/before/loans-390-light.webp)). *At a desk*, a late payment is found only by going to look for it.
3. **One heading per stage, one box per car.** Four cars in progress take four headings ("Bidding 1", "Bought 1", …) and four boxes. A phone screen shows about three cars. *In the shop*, finding the car to work on means scrolling past headings that say "1".
4. **The main action is out of reach.** "Add car" is the only button, in the top right corner, the hardest place to reach with a thumb. The bid calculator, the tool used at the auction, is not on Home at all.

### Cars

<img src="img/before/cars-390-light.webp" width="260" alt="Cars at 390px, light, before"> <img src="img/before/cars-390-dark.webp" width="260" alt="Cars at 390px, dark, before">

5. **Three full-width controls before the first car.** "Bid calculator" (a full-width button), the search field and the filter chips take about 230px. *At the auction*, the first car starts below the middle of the screen.
6. **A long name pushes everything around.** "2016 Ford F-150 SuperCrew Lariat 4x4 5.5 ft Box FX4 Off-Road" takes three lines, and its price floats in the middle of the row. Rows have different heights, so the eye cannot run down a column.
7. **Pills everywhere.** Stage badges, filter chips and buttons are all rounded pills in pastel colors, so nothing reads as more important than anything else. In dark mode the "Bought" and "Sold" badges are dark-on-dark and hard to tell apart.
8. **The next step is hidden.** Each car has an obvious next step ("List it", "It's on its way"), but the list does not show it. *At a desk*, seeing what needs doing means opening each car.
9. **Inconsistent wording and wrapping.** "less than a day in this stage" wraps onto its own line under the badge, while "10 days in this stage" fits beside it.

### Car page

<img src="img/before/car-repair-390-light.webp" width="260" alt="Car page at 390px, light, before"> <img src="img/before/car-repair-1280-light.webp" width="520" alt="Car page at 1280px, light, before">

10. **Three actions in three styles.** The next step is a blue button, followed by two underlined links ("Move to another stage", "Mark as sold"). On a desk the button sits on the left and the links in the middle, so they do not line up.
11. **The money is spread over four places.** "Paid" is in the summary. Total cost, break-even and days held are under "Cost so far". Expenses are a card, bars and a list under "Costs". "Details" repeats Paid and Bought on. The API already splits the total cost by group (purchase, auction fees, shipping, repairs, loan). A sold car shows that split, but a car not yet sold, the one still being worked on, does not. *At a desk*, "where did the money go" means adding things up by hand.
12. **Amounts do not line up.** Label-value lists put the value right after a label of any width, so $16,900.00 and $20,057.57 start in different places. Comparing them takes reading, not glancing.
13. **The desk layout wastes the screen.** At 1280px the car page is one narrow column about 2,100px tall, with most of the width empty. *At a desk*, the loan and the costs are never on screen together.
14. **The expense bars look like progress.** They use the same blue as buttons and links, so they read as something to press or to fill up.

### A car sold at a loss

<img src="img/before/car-loss-390-light.webp" width="260" alt="Sold car at a loss, 390px, light, before"> <img src="img/before/car-loss-390-dark.webp" width="260" alt="Sold car at a loss, 390px, dark, before">

15. **The loss is clear, but its parts are not.** "Loss" and "-$650.00" are right. But the breakdown is a left-aligned list, and "Edit sale" and "Undo sale" are two identical full-width buttons, though undoing a sale changes much more. The minus is a hyphen (-), which is thin next to a plus.

### Other screens

<img src="img/before/bid-390-light.webp" width="200" alt="Bid calculator at 390px, before"> <img src="img/before/overhead-390-light.webp" width="200" alt="Overhead at 390px, before"> <img src="img/before/failed-390-light.webp" width="200" alt="Home when loading failed, before"> <img src="img/before/empty-390-light.webp" width="200" alt="Home with no cars, before">

16. **The bid calculator asks for everything every time.** The large maximum is right for the auction. But fees, the fixed fee and the target, which rarely change, take as much room as the expected price and repairs. *At the auction*, the fields that change are mixed with the ones that do not.
17. **Overhead is 3,400px tall on a phone.** Twelve month bars and every payment of the year are listed one under another.
18. **A failed load says "API".** "Could not reach the API" is a developer's word. It should say what to do: check the connection, then try again. The empty state is fine. Its dashed box is the only dashed border in the app.

### Across the app

19. **No type scale.** Page titles are large, but section headings, group headings and row titles are all about 16px and bold, so the levels of a screen look alike.
20. **One blue for everything.** The same strong blue marks primary buttons, links, the current tab, selected filters and the expense bars. Nothing is left to mark the one thing that matters on a screen.
21. **Stage is shown by a colored pill only.** The pill has the stage's name in it, which is good. But its pastel background carries most of the weight, and in dark mode some pairs are close.

## What this means for the design

- One clear figure and one clear action per screen. Everything else is quieter.
- Rows instead of boxes, grouped by what someone is doing ("In progress", "Sold and lost"), not one heading per stage.
- Amounts in a right-aligned column, everywhere.
- Things that need doing, such as an overdue payment, show on Home.
- Use the width of a desk: two columns, and the Cars list as a table.
