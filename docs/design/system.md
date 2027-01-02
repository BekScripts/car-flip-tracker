# The rules of the look

One page for building every screen. It says what the app does: the values live in `frontend/src/index.css` as custom properties, and every shared part, in each of its states, is on the component page (`/dev/components` in the development build). The mockups in [mockups/ledger.css](mockups/ledger.css) were the first draft of these rules. What was built is in [result.md](result.md).

**The app is moving to the cockpit look (#156).** The rules and the shared parts below are ready. Every screen has the new menu, page band and ground (#159). What is inside the screens follows, and a new or changed screen uses the new parts. The pages to aim for are in [mockups/cockpit/](mockups/cockpit/): open them in a browser at 1,366px (desk) or 390px (phone). They show layout and order. They are not code to copy, and where their words differ from the app's, the app's win. Until its issue is done, a screen keeps the old part:

| Old | New | Changes in |
| --- | --- | --- |
| `StageBadge`, a bar before the name | `StageChip` at the top of a car, `StageMark` elsewhere | the top of a car (#160), the list of cars (#162) and Home (#163) have it, the rest in #161 and #164 |
| `Figure` with smaller cents, `StatGroup` | `FigureStrip`, cents in full size | the top of a car (#160) and Home (#163) have it, the rest in #164 |
| One long car page | `SectionLinks` | #161 |
| `EmptyState`, a dashed box | `EmptyLine` in a `Panel` | #161 to #164 |
| Stage marks `--stage-*` | `--stage-mark-*` | with the screen |

## What goes where

- **Order on every page:** what it is, where it stands, the money, what is open, everything else. What can be empty never comes before what is filled.
- **Once.** A figure or a list stands in one place on a page. Another section may sum it up in one line with a link.
- **One main button** for a page. Other ways to add are under "Add". Changes that are rare or hard to take back are under "More".
- **A panel is for a list or a table.** A single figure does not get its own box. A label with a value beside it is only for real details, such as the VIN.
- **Tables at a desk** for anything with the same columns. On a phone the same content is a row of two to four lines, in the same order. Rows of a table are 40 to 56px tall, its amounts are on the right, and its heading row is 13px.
- **Empty is one line of text**, with its button in the heading row.
- **The side menu** is dark in both themes.

## The frame

`AppShell` is around every screen: the menu, and the page beside it or above it.

- **Up to 1,023px** the menu is a tab bar with five tabs: at the bottom on a phone, at the top from 768px.
- **From 1,024px** it is the side menu, 196px wide, with Bid calculator as a sixth entry. The page beside it starts at the left and is at most 1,440px wide, with 24px on each side.
- **One entry is marked:** the one of the screen that shows (`entryOf` in `screens.ts`). An address without a screen marks none. The tab bar has no Bid calculator, so it marks Cars there. A new screen needs an entry, and a test says so.
- **`PageHeader`** comes first on every screen. It draws the `PageBand` across the whole page and names the browser tab. It has one `action`, which stays beside the title, or several `actions`, and takes the other parts of the band as they are.
- **The side menu scrolls by itself** in a short window, and then the page stays where it is. Where the whole menu fits, the page scrolls under the mouse there as anywhere.
- **Larger text:** with the browser's zoom or font size the breakpoints move along, so the tab bar comes back. Where only the text is larger, the side menu takes at most a quarter of the window, and under 45rem of content the two columns go under each other.
- **Nothing in `main` is fixed to the window.** From 1,024px `main` is a container, and a browser can take its edges for those of the window. Sheets are in the browser's top layer, and toasts are outside of `main`.

## Home

- **The stages** come first: five links to Cars, each with the stage's color on top, how many cars, and the one date or age that matters (`domain/stageDates.ts`). Five in a row, three and two at 320px, and one under the other with larger text. Their dates are short (`formatShortDate`): with the year only more than 180 days from today.
- **To do** is one panel with every alert, and the count of those that are not snoozed. Overdue loans come first, on the warning band, and always show. Of the others the first 5 do. A row is one link, with its buttons beside it.
- **"How to fix"** opens what to do about the backup under its row.
- **"Nothing to do right now."** is only said when the alerts have loaded, none is snoozed and there are cars.
- **The cash** is the one large figure, in a box of its own.

## Color

One accent, petrol teal. It marks the one main action of a screen, the current tab, links, the focus ring and selected filters, and nothing else. Status colors appear only together with a word or a sign. Warning is for what is late or over, never for a normal next step. Green and red are only for profit and loss, for errors, and for deleting.

Contrast is WCAG 2.2, measured for each pair by [contrast.py](contrast.py) (run `python3 docs/design/contrast.py`). It reads the colors from `frontend/src/index.css`, where they live as custom properties. AA needs 4.5:1 for text and 3:1 for borders and graphics.

### Light

| Role | Color | On | Contrast |
| --- | --- | --- | --- |
| Text | `#16191d` | surface `#ffffff` / page `#eef0f2` | 17.6 / 15.4 |
| Secondary text | `#545e69` | surface / page / raised `#eceef0` | 6.6 / 5.8 / 5.7 |
| Accent text, links | `#0d6470` | surface / page | 6.8 / 6.0 |
| Main button label, and the name, count and mark of a chosen filter | `#ffffff` | accent `#0d6470` | 6.8 |
| Delete button in a confirmation, and "over your max" label | `#ffffff` | loss fill `#b3261e` | 6.5 |
| Profit | `#17703a` | surface / profit band `#e8f5ec` | 6.2 / 5.5 |
| Loss | `#b3261e` | surface / loss band `#fdecea` | 6.5 / 5.7 |
| Overdue, warning | `#8f5200` | surface / warning band `#fff4e0` | 6.2 / 5.7 |
| Text on the warning band, and a total row | `#16191d` | warning band / raised | 16.2 / 15.2 |
| Edge of the warning band | `#8f5200` | page | 5.4 |
| Field and button borders | `#7d8792` | surface / page | 3.7 / 3.2 |
| Focus ring | `#0d6470` | surface | 6.8 |
| Hairlines between rows | `#dfe3e7` | surface | decoration only, never the only edge of a control |

### Dark

| Role | Color | On | Contrast |
| --- | --- | --- | --- |
| Text | `#ebeef1` | surface `#171a1e` / page `#0f1114` | 15.0 / 16.2 |
| Secondary text | `#a1aab4` | surface / page / raised `#20252a` | 7.4 / 8.0 / 6.6 |
| Accent text, links | `#6fcfd9` | surface / page | 9.7 / 10.5 |
| Main button label, and the name, count and mark of a chosen filter | `#ffffff` | accent `#137d8a` | 4.9 |
| Delete button in a confirmation, and "over your max" label | `#ffffff` | loss fill `#b3261e` | 6.5 |
| Profit | `#5fd08b` | surface / profit band `#10301d` | 9.1 / 7.4 |
| Loss | `#ff8f86` | surface / loss band `#3a1715` | 7.9 / 7.3 |
| Overdue, warning | `#f0b44c` | surface / warning band `#33270f` | 9.4 / 7.9 |
| Text on the warning band, and a total row | `#ebeef1` | warning band / raised | 12.5 / 13.3 |
| Edge of the warning band | `#f0b44c` | page | 10.2 |
| Field and button borders | `#77818c` | surface / page | 4.4 / 4.8 |
| Focus ring | `#137d8a` | surface | 3.6 |

### The cockpit colors

| Role | Light | Dark | On | Contrast, light / dark |
| --- | --- | --- | --- | --- |
| Page, `--page` | `#eef0f2` | `#0f1114` | | |
| Text, secondary text, links | as above | as above | page | 15.4, 5.8, 6.0 / 16.2, 8.0, 10.5 |
| Field and button borders | as above | as above | page | 3.2 / 4.8 |
| Side menu, `--rail` | `#131b22` | `#0a0d10` | | |
| Words in the menu, `--rail-text` | `#c3ccd5` | the same | menu | 10.7 / 12.0 |
| The current entry: white words on `--rail-current` | `#22303b` | the same | | 13.5 |
| Its mark, and the focus ring in the menu, `--rail-mark` | `#6fcfd9` | the same | menu / current entry | 9.6, 10.8 / 7.5 |

The accent is not used on the menu: as a focus ring it has only 2.55:1 there in the light theme.

**A stage has two colors.** A fill under white text, the same in both themes, only for the chip at the top of a car. And a mark, a 10px square before the stage's name everywhere else. In the light theme the mark is the color of the fill.

| Stage | Fill, and light mark | White on it | Light mark on `#ffffff` / page | Dark mark on `#171a1e` / page |
| --- | --- | --- | --- | --- |
| Bidding | `#6d44a6` | 6.9 | 6.9 / 6.1 | `#b28be8` 6.4 / 7.0 |
| Bought | `#2f64c2` | 5.6 | 5.6 / 4.9 | `#7fa7f0` 7.2 / 7.8 |
| Shipping | `#0f6f86` | 5.8 | 5.8 / 5.1 | `#5cc3d6` 8.5 / 9.2 |
| Repair | `#9a5806` | 5.6 | 5.6 / 4.9 | `#e9a24f` 8.1 / 8.8 |
| Listed | `#4f6d0d` | 6.0 | 6.0 / 5.2 | `#a7c95a` 9.3 / 10.0 |
| Sold | `#17703a` | 6.2 | 6.2 / 5.4 | `#5fd08b` 9.1 / 9.8 |
| Lost | `#5f6973` | 5.6 | 5.6 / 4.9 | `#8b95a0` 5.7 / 6.2 |

### Stage marks of the screens that have not moved

A 3px bar before the stage's name. The name always says the stage, so the bar only helps the eye. Each one is at least 3:1 on the surface.

| Stage | Light (on `#ffffff`) | Dark (on `#171a1e`) |
| --- | --- | --- |
| Bidding | `#7a4fb5` 5.8 | `#b28be8` 6.4 |
| Bought | `#2f64c2` 5.6 | `#7fa7f0` 7.2 |
| Shipping | `#13809a` 4.6 | `#5cc3d6` 8.5 |
| Repair | `#b86a0e` 4.1 | `#e9a24f` 8.1 |
| Listed | `#5d7f12` 4.7 | `#a7c95a` 9.3 |
| Sold | `#17703a` 6.2 | `#5fd08b` 9.1 |
| Lost | `#7d8792` 3.7 | `#8b95a0` 5.7 |

No gradients, no glass, no shadows beyond the hairline, no decorative color.

## Type

The system font: San Francisco on an iPhone, Roboto on Android, Segoe UI on Windows. Nothing to download. A small scale:

| Use | Size / line height | Weight |
| --- | --- | --- |
| The one large figure of a screen | 34 / 39px, cents at 62% raised until its screen moves | 700 |
| Page title | 22px phone, 26px desk | 700 |
| Figures in a group, the bid verdict | 20px | 700 |
| Heading row of a table, the line under a cell | 13px | 600, lines 400 |
| Body, row titles, fields | 16px (never smaller in a field, or iOS zooms in) | 400, row titles 600 |
| Section headings, labels, row details | 14–15px | 600–700 headings, 400 details |
| Tab labels, small labels above an amount, dates in the stage track | 12px, the smallest size anywhere | 600, dates 400 |

Section headings are short sentences in sentence case ("In progress", "Cost so far"). No capitals for emphasis.

## Money

- Every amount uses tabular figures (`font-variant-numeric: tabular-nums`), so digits line up.
- In lists and ledgers, amounts are right-aligned in their own column, with the label on the left.
- An amount or a date is never broken over two lines. Amounts have no spaces to break at, and a date in running text sits in a `Day` (`components/Details.tsx`), which keeps it whole.
- Amounts always show their cents. They are as large as the dollars. Only the old `Figure` still shows them smaller.
- A result always has a sign and a word: "Profit +$2,835.00", "Loss −$650.00". The minus is the true minus sign (−, U+2212), which screen readers say as "minus". Zero shows "$0.00" without a sign.
- The label of an amount says what it is ("Paid", "Asking", "Max bid", "Sold for"), above the amount in rows and to the left in ledgers.
- A total row sits on the raised color, in bold. It is the last row of the parts it adds up.
- Only figures the API gives. No figure is shown while it is being worked out for new input, and none after a failed load.

### Overdue amounts

- The API's overdue amount (`overdue_cents`) is for the **whole loan**. On the car page, the payoff and the principal are only this car's share. So when a loan covers more than one car, the overdue line says so ("Overdue on the whole loan, for 2 cars") and does not sit in the car's share as if it were the car's own. On Home and on Loans it is labelled with the lender, which is already per loan.
- Home gets the overdue amount with the alerts, and loads the loans only to name their cars. When only the loans fail to load, the row still shows the lender and the amount. When the alerts fail, Home says "Could not check what needs attention" with "Try again". Showing nothing would look like nothing is overdue.

## Spacing and shape

- A 4px grid: 4, 8, 12, 16, 24 and 32px. 16px is the side margin on a phone, and 24px between sections.
- Panels have a 1px hairline border and 8px corners. Controls have 6px corners. No pills.
- Rows are at least 60px tall, with 16px on each side. On a phone a row is about 65px, and about 89px when a long name takes its second line. A name never takes a third. Rows are separated by hairlines inside one panel, not boxed one by one.
- Cells that sit side by side, such as the stage counts on Home, wrap onto a second line on a narrow phone rather than squeeze a word into the next cell. The stage track runs down its panel, and across once the panel is at least 544px wide. So it runs down in the right column at a desk too.
- Two short amounts or facts under a row title, such as "Estimate $500.00 · So far $620.00", wrap between them, and the dot between them goes with the wrap: no line ends with a dot.
- Two columns from 900px on: about 60% for the work and 40% for the money. Beside the side menu they are 436 and 320px at 1,024px.
- The page of the bid calculator has its two columns from 1,024px: the maximum, the current bid and its answer on the left, which stay in view, and the plan on the right. In a window under 640px high, or where larger text leaves no room, they do not stay. On a car's page the calculator has one column.

## Icons

- Line icons on a 24px grid, drawn at 20px with a 1.75px stroke, round ends. The current tab's icon is drawn at 2.25px.
- An icon always comes with a word. The one exception is the sheet's close button, which has an accessible name.
- One set, in the same style as the current tab icons: home, car, banknote, briefcase, menu, plus, gavel (bids), warning, back, edit, undo, retry, search, camera, file.

## The parts of the cockpit look

Each is in `frontend/src/components/`, and on the component page in every state. They only show what they are given: none of them loads or works out anything.

- **`PageBand`:** the band across the top of a page. Back link, picture, title with what stands beside it, facts, buttons, and below them what belongs to the whole page. No picture, no empty place for one. On a phone the buttons fill a row of their own, or stay beside the title with `actionsBeside`, as long as both fit. The band of a screen runs from edge to edge, and its words line up with the page. It does not name the browser tab: `PageHeader` does.
- **`FigureStrip`:** three to five figures, each with a label, a value and one line under it. In one row at a desk, and two beside each other on a phone. An amount never breaks. What there is none of is said in words, such as "No plan yet", never as $0.00. Give it the labels while it loads, so that loading and a failed load take the same room. Try again is in the strip. When only some figures failed, those say "Could not load", the others stay, and `partly` has the reason and Try again in one line under them.
- **`StageChip`, `StageMark`:** see Color. Always with the name.
- **`StageStrip`:** the stages from Bought to Sold with their days, across at every width. With larger text the steps wrap to another row. On a phone it leaves out the dates, so they also have to be somewhere else: at the top of a car they are under "Every stage change". Bidding and lost have none.
- **`SectionLinks`:** links with their own address, not tabs. The line under one says which is open. They wrap when they do not fit.
- **`MenuButton`:** for "Add" and "More". A button with `aria-expanded`, and right after it a list of ordinary buttons and links, not a `role="menu"`.
  - Enter and Space open and close it, and the focus stays on the button. Down opens it and goes to the first entry.
  - Tab and Shift+Tab go through the entries. The list closes when the focus leaves it and the button, or with a press outside.
  - Up, Down, Home and End move too. Escape closes only the list, never the sheet around it, and the focus goes to the button.
  - Deleting is the last entry, apart, in the loss color. Without entries there is no button.
- **`Panel`:** a list or a table under a heading row: the heading on the left, with a count, and its one quiet button on the right. The button goes under a long heading.
- **`EmptyLine`:** the one line of a panel without content.
- **`DataTable`:** a plain table with a name, a heading row, the first column as the name of each row, amounts on the right, and a total row under the amounts it adds up. It stays a table at every width. Where it does not fit, only the table scrolls sideways, and then Tab reaches it and the arrow keys scroll it. A screen that wants rows on a phone builds those with `List`. With `to`, each row opens a screen: its name is the one link, for Tab, screen readers and a new tab, and a plain click or tap elsewhere in the row does the same, unless text is selected. The ring goes around the row. With `picture`, there is one before each name.

## The list of cars

`CarsPage`, with `InventoryTable` and `InventoryRow`. Every figure is as `GET /api/inventory` sends it, and only the days from a date are counted on the screen.

- **From 1,280px** seven columns: car, stage with the time in it, days held, cost, price, profit, next. **From 900px** six: the days held go under the cost. Both were measured with amounts over a million. Where they do not fit, only the table scrolls. **Below** each car is a row, and the whole row is one link.
- **The profit says what it is:** "expected", "at asking" or "at max bid", from the `profit_kind` of the API. A sold car has only the sign and its color, and on a phone also the word. A car that can still bring a profit says "Not known yet" when there is none: the API does not say why, and the page of the car does.
- **Next** is the alert of the car, in words in the warning color. Otherwise it is the next step, in normal text. An amount about a loan says "for the whole loan", or "for this car" once it is sold.
- **The small picture** has the same room in every row: empty while it loads, "Failed", or the car icon when that car has none. No room at all while no car of the answer has one.

## Buttons and fields

| Kind | Look | Use |
| --- | --- | --- |
| Main | accent fill, white label | the one next step of a screen: "Add car", "List it", "Save" |
| Secondary | outline in the border color | other actions: "Bid calculator", "Add expense", "Edit sale" |
| Quiet | accent text, no border | moves and links: "Move to another stage", "All cars" |
| Danger | outline and label in the loss color | "Delete car". It always asks or offers Undo, as now |
| Danger, confirming | loss fill, white label | only the button that deletes in a confirmation, so it never looks like Cancel beside it |

- All are at least 44px tall, with the label in 15px, weight 600. An icon goes before the label. The main, secondary and danger kinds are 48px.
- A link inside a ledger, such as the car's link in Details, is in the accent text color and at least 44px tall, the height of its row. A long one that wraps keeps the room of the row above and below its text, level with its label.
- **Off or busy.** A button that is off until something is ready, such as "Mark as sold" before the car's loans are checked, is `disabled`. Pressing Enter in a field of its form sends nothing either. A button that is busy, such as "Saving…", is `aria-disabled="true"` instead, never `disabled`: it keeps the focus while it waits and when it fails, and a second press sends nothing. Both are drawn faded.
- Filters (the stage toggles on Cars) are controls too: 44px tall, with an edge in the border color, the same focus ring, and the accent fill when selected. A hairline is never the only edge of something that can be pressed.
- Fields are 48px tall with 16px text, the label above and help or error below. An error is in the loss color with the word of the problem, and the field gets a 2px border. Fields keep what was typed when saving fails, as now.
- Focus: a 2px accent ring, 2px outside the control, on everything that can be reached with the keyboard. Chrome's calendar button in a date field gets the same ring instead of its own. Where a panel cuts off what is outside it, the ring goes inside the control, or around the whole panel when the panel is what is pressed, as a loan on Loans.

## Photos and PDFs

The parts are in `frontend/src/files/`, for the receipts of an expense and for whatever else takes files. `uploads.ts` sends them, `shrink.ts` makes photos smaller, and `FilePicker`, `FileRows` and `PhotoSheet` show them.

- **Adding.** One button, "Add photo or PDF". The phone asks for the camera, the photo library or its files. The camera is never forced.
- **A row** is at least 60px tall: a picture of 48px, or an icon in the same room, then the name on at most two lines, and the size. A PDF says "PDF" and "Download". Its buttons ("Try again", "Remove", "Delete") go under it when it is narrow.
- **When it is saved** stands above the rows: "Added when you save." in a new expense, "Added and deleted right away." in a saved one.
- **Sending** is outside of `save()`, so no form waits for it, and it goes on when the sheet closes or another screen opens. One file at a time: "Sending 2 of 5…" is read out. Everything loads again once, after the last one.
- **A new expense** is saved first. Then its form goes, with its Save button, and its receipts stand in its place until they are sent. So nothing there can add the expense twice.
- **Failed:** "Not added." with the reason at that file, in the loss color, and "Try again" for that file only. When there was no clear answer, it says that the file may be saved already and that trying again does not add it twice. While a failed file is still there, the row of its expense says "1 not added".
- **How it ended** is said in the open sheet that shows the files, or else in a toast. The toast stays when something failed.
- **Opening** shows a photo whole, in a sheet, with its room kept while it loads. A PDF only downloads.
- **Deleting** a file asks first, and so does an expense with receipts, with how many go. Neither has Undo, because the files are gone.
- **Adding is off:** no button, and without files no part "Receipts" or "Photos" at all.

### The photos of a car

The part "Photos" on the car page, in every stage: `sections/CarPhotos.tsx`, with `PhotoGrid` and `PhotoViewer` beside it in `cars/`. Paperwork is still ticked off by hand, whatever photos there are.

- **The grid** has square pictures, three beside each other on a phone and as many as fit where there is more room. Each has its room before it loads. Those near the window load, at most six at a time, and the others later: over HTTPS a browser would ask for all 60 at once and keep the server busy. One that fails says "Could not load" in its place, still opens, and is tried again when the list loads again.
- **Adding:** "Add photos" is under the grid. What was chosen gets its room in the grid at once, with "Waiting", "Sending…" or "Not added" on it. What failed also has a row under the button, with the reason. When two or more can be tried again, "Try all again" sends them, still one at a time.
- **How it ended** is always said in a toast, also while the part is on the screen, because it can be far out of the window. The part itself only reads out "Sending 2 of 5…".
- **The button** is only there when the last load worked and the API said that adding is on. While the list loads again, it and the photos stay.
- **The viewer** is `PhotoSheet` with `steady`: every photo gets the same height and its name one line, so no button moves from one photo to the next. Previous and Next are right under the photo, and the left and right arrow keys do the same. They stop at the first and the last one.
- **Deleting** one shows the next one, or the one before it at the end. After no clear answer, the list that loads again decides whether it is gone.

**The top of a car (#160)** uses most of them. Made-up data, a production build in Chromium on a Mac:

| | Phone, 390px | Desk, 1,280px |
| --- | --- | --- |
| A car in repair, main at `598d950` on the left | [light](img/cockpit/car-top-repair-390-light.webp) and [dark](img/cockpit/car-top-repair-390-dark.webp) | [light](img/cockpit/car-top-repair-1280-light.webp) and [dark](img/cockpit/car-top-repair-1280-dark.webp) |
| The same at 760px high | [light](img/cockpit/car-top-repair-390x760-light.webp) and [dark](img/cockpit/car-top-repair-390x760-dark.webp) | |
| Every stage | [light](img/cockpit/car-top-stages-390-light.webp) and [dark](img/cockpit/car-top-stages-390-dark.webp) | [light](img/cockpit/car-top-stages-1280-light.webp) and [dark](img/cockpit/car-top-stages-1280-dark.webp) |

## Focus

When the control that has the focus goes away, the browser puts the focus back at the top of the page. Someone on a keyboard or a screen reader then has to find their place again. So the focus never goes away with its control: it stays, or moves to a place nearby. `frontend/src/components/focus.ts` has the helpers.

| What happens | The focus goes to |
| --- | --- |
| Saving fails, with a field to fix | that field, as before |
| Saving fails without a field to fix, or a question's button fails, such as Delete car | stays on the button, which is `aria-disabled` while it waits |
| Try again fails again | the new Try again, in the part where it was pressed |
| Try again loads | the heading of the part that loaded, or the title of the screen when that part is gone |
| A sheet closes after its row was deleted, such as Delete expense or Delete payment | the button that adds one: Add expense, Record payment |
| A car changes stage and the button that did it goes, such as Undo sale or Undo the win | the main button of the next step, or the title of the screen for a sold car |
| Undo or Close in a toast | the title of the screen |
| A new expense is saved and its receipts are being sent, so its form goes | the heading "Receipts" |
| The button of a file goes, because it was sent, removed or deleted | "Add photo or PDF" or "Add photos", or the heading of the part when there is no such button |
| A photo is deleted in the viewer, and the next one shows | stays on "Delete photo", which asks again |
| The viewer of the car's photos closes | the photo that showed last, or the heading of the part when there is none left, or the title of the screen when the part is gone too |
| An entry of a menu is chosen | the button of the menu, before its action runs. So a sheet that it opens gives the focus back there |
| An action takes the button of its menu away, such as Undo sale under "More" | as when a car changes stage: the main button, or the title of the screen |
| A sheet closes otherwise | the control that opened it, by the browser |
| A sheet closes and what opened it went meanwhile, such as with a list that failed to load again | the heading of the part the sheet belongs to |
| Everything loads again because the app came back, and the control that had the focus goes | the heading of its part, or the title of the screen |

While Try again loads, its place says so ("Loading…" or "Working it out…", marked `data-loading`), so the focus waits for the answer. Only such a loading status holds it back, not another status such as the answer itself.

A focus that moves never moves the page by itself after a tap or a click: what was tapped stays where it was. Only when the focus shows, as after a key (`:focus-visible`), does the page scroll, as little as it takes to bring it into view (`focusOn` in `focus.ts`).

Moving the focus when another screen opens is not done yet.

## Status, profit and loss without color

Each signal has a non-color carrier, so it reads the same in grayscale or for color-blind people:

| Signal | Carried by | Color repeats it |
| --- | --- | --- |
| Stage | its name ("Repair") | stage mark or chip |
| A stage that is over | its days, or "Skipped" | darker line |
| The section that is open | the line under its link, and `aria-current` | accent |
| Profit | "Profit" and a plus sign | green |
| Loss | "Loss" and a minus sign | red |
| Overdue | "Overdue" and a warning icon | amber band |
| Over the max bid | "Over your max by $1.00. Stop." and ✕ | red band (as now) |
| Error | "Could not …" and a warning icon | red band |
| Selected filter | filled background and `aria-pressed` | accent |
| Current tab or entry of the menu | heavier icon, a line (above it on a phone, under it on a tablet, left of it in the side menu), and `aria-current` | accent, or `--rail-mark` in the side menu |

## States

- **Loading:** a short text ("Loading…") with a spinner in place of the content. The spinner stands still when the system asks for less motion. Never last time's figures labelled as today's. A screen that loads in parts asks for all of them at once.
- **Coming back:** the phone keeps the app open for days. Back in view after 5 minutes or more, or on another day, everything on screen loads again, once (`frontend/src/api/data.ts`). The figures from before stay in their place meanwhile, and "Loading the latest figures…" at the bottom says what they are. When it fails, the part says so in its place, and the bottom says "Could not load the latest figures." with "Try again", because that part can be out of the window. What is in the window stays there when something above it changes size (`keepPlace` in `focus.ts`). There is no timer, and nothing loads in the background. What is typed, open, chosen or focused stays.
- **A form that waits:** a form that changes something saved never starts from values that are loading again or that a save on its way is about to change. Opened then, it says "Loading the latest values…" in its place and starts once they are there. When they cannot be loaded, it says so with "Try again". `SheetForm` does this in a sheet and `LoadedForm` on a page. Once a form has started, loading again never changes it. A sheet for something new opens at once, unless it starts from something saved, such as what is due on a loan.
- **Empty:** one line in the panel, such as "No offers yet.", with the button in its heading row. A screen that has not moved yet says what will show here, in a dashed box with the button to start.
- **Failed:** what happened in plain words ("Could not reach the server"), what to do, and "Try again". No figures. While it tries again, "Loading…" is in its place.
- **Saving:** the button says "Saving…" and is `aria-disabled`, so it keeps the focus. What was typed stays when saving fails.
- **Motion:** only to show a change of state, such as a sheet sliding in, and none when the system asks for reduced motion.
