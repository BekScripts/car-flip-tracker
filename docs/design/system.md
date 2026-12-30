# The rules of the Ledger look

One page for building every screen. The mockups in [mockups/ledger.css](mockups/ledger.css) follow these rules exactly. When the app is rebuilt, the values move into `frontend/src/index.css` as the same custom properties ([plan.md](plan.md), PR 1).

## Color

One accent, petrol teal. It marks the one main action of a screen, the current tab, links, the focus ring and selected filters, and nothing else. Status colors appear only together with a word or a sign.

Contrast is WCAG 2.2, measured for each pair by [contrast.py](contrast.py) (run `python3 docs/design/contrast.py`). It reads the colors from `frontend/src/index.css`, where they live as custom properties. AA needs 4.5:1 for text and 3:1 for borders and graphics.

### Light

| Role | Color | On | Contrast |
| --- | --- | --- | --- |
| Text | `#16191d` | surface `#ffffff` / page `#f4f5f6` | 17.6 / 16.2 |
| Secondary text | `#545e69` | surface / page / raised `#eceef0` | 6.6 / 6.1 / 5.7 |
| Accent text, links | `#0d6470` | surface / page | 6.8 / 6.3 |
| Main button label, and the name, count and mark of a chosen filter | `#ffffff` | accent `#0d6470` | 6.8 |
| Delete button in a confirmation, and "over your max" label | `#ffffff` | loss fill `#b3261e` | 6.5 |
| Profit | `#17703a` | surface / profit band `#e8f5ec` | 6.2 / 5.5 |
| Loss | `#b3261e` | surface / loss band `#fdecea` | 6.5 / 5.7 |
| Overdue, warning | `#8f5200` | surface / warning band `#fff4e0` | 6.2 / 5.7 |
| Text on the warning band, and a total row | `#16191d` | warning band / raised | 16.2 / 15.2 |
| Edge of the warning band | `#8f5200` | page | 5.7 |
| Field and button borders | `#7d8792` | surface / page | 3.7 / 3.3 |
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

### Stage marks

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
| The one large figure of a screen | 34 / 39px, cents at 62% raised | 700 |
| Page title | 22px phone, 26px desk | 700 |
| Figures in a group, the bid verdict | 20px | 700 |
| Body, row titles, fields | 16px (never smaller in a field, or iOS zooms in) | 400, row titles 600 |
| Section headings, labels, row details | 14–15px | 600–700 headings, 400 details |
| Tab labels, small labels above an amount, dates in the stage track | 12px, the smallest size anywhere | 600, dates 400 |

Section headings are short sentences in sentence case ("In progress", "Cost so far"). No capitals for emphasis.

## Money

- Every amount uses tabular figures (`font-variant-numeric: tabular-nums`), so digits line up.
- In lists and ledgers, amounts are right-aligned in their own column, with the label on the left.
- Amounts always show their cents. The large figure of a screen shows the cents smaller, but never drops them.
- A result always has a sign and a word: "Profit +$2,835.00", "Loss −$650.00". The minus is the true minus sign (−, U+2212), which screen readers say as "minus". Zero shows "$0.00" without a sign.
- The label of an amount says what it is ("Paid", "Asking", "Max bid", "Sold for"), above the amount in rows and to the left in ledgers.
- A total row sits on the raised color, in bold. It is the last row of the parts it adds up.
- Only figures the API gives. No figure is shown while it is being worked out for new input, and none after a failed load.

### Overdue amounts

- The API's overdue amount (`overdue_cents`) is for the **whole loan**. On the car page, the payoff and the principal are only this car's share. So when a loan covers more than one car, the overdue line says so ("Overdue on the whole loan, for 2 cars") and does not sit in the car's share as if it were the car's own. On Home and on Loans it is labelled with the lender, which is already per loan.
- Home loads the loans on their own, next to the summary. When only the loans fail to load, Home says "Could not check for overdue payments" with "Try again", where the overdue band would be. Showing nothing would look like nothing is overdue.

## Spacing and shape

- A 4px grid: 4, 8, 12, 16, 24 and 32px. 16px is the side margin on a phone, and 24px between sections.
- Panels have a 1px hairline border and 8px corners. Controls have 6px corners. No pills.
- Rows are at least 60px tall, with 16px on each side. On a phone a row is about 65px, and about 89px when a long name takes its second line. A name never takes a third. Rows are separated by hairlines inside one panel, not boxed one by one.
- Cells that sit side by side, such as the stage counts on Home, wrap onto a second line on a narrow phone rather than squeeze a word into the next cell. The stage track runs down the screen on a phone and across from 600px.
- Two columns from 900px on: about 60% for the work and 40% for the money. The page is at most 1,200px wide.

## Icons

- Line icons on a 24px grid, drawn at 20px with a 1.75px stroke, round ends. The current tab's icon is drawn at 2.25px.
- An icon always comes with a word. The one exception is the sheet's close button, which has an accessible name.
- One set, in the same style as the current tab icons: home, car, banknote, briefcase, menu, plus, gavel (bids), warning, back, edit, undo, retry, search.

## Buttons and fields

| Kind | Look | Use |
| --- | --- | --- |
| Main | accent fill, white label | the one next step of a screen: "Add car", "List it", "Save" |
| Secondary | outline in the border color | other actions: "Bid calculator", "Add expense", "Edit sale" |
| Quiet | accent text, no border | moves and links: "Move to another stage", "All cars" |
| Danger | outline and label in the loss color | "Delete car". It always asks or offers Undo, as now |
| Danger, confirming | loss fill, white label | only the button that deletes in a confirmation, so it never looks like Cancel beside it |

- All are at least 44px tall, with the label in 15px, weight 600. An icon goes before the label.
- Filters (the stage toggles on Cars) are controls too: 44px tall, with an edge in the border color, the same focus ring, and the accent fill when selected. A hairline is never the only edge of something that can be pressed.
- Fields are 48px tall with 16px text, the label above and help or error below. An error is in the loss color with the word of the problem, and the field gets a 2px border. Fields keep what was typed when saving fails, as now.
- Focus: a 2px accent ring, 2px outside the control, on everything that can be reached with the keyboard.

## Status, profit and loss without color

Each signal has a non-color carrier, so it reads the same in grayscale or for color-blind people:

| Signal | Carried by | Color repeats it |
| --- | --- | --- |
| Stage | its name ("Repair") | stage mark |
| Profit | "Profit" and a plus sign | green |
| Loss | "Loss" and a minus sign | red |
| Overdue | "Overdue" and a warning icon | amber band |
| Over the max bid | "Over your max by $1.00. Stop." and ✕ | red band (as now) |
| Error | "Could not …" and a warning icon | red band |
| Selected filter | filled background and `aria-pressed` | accent |
| Current tab | heavier icon, underline on a desk, and `aria-current` | accent |

## States

- **Loading:** a short text ("Loading…") in place of the content. Never last time's figures labelled as today's.
- **Empty:** what will show here, and the button to start.
- **Failed:** what happened in plain words ("Could not reach the server"), what to do, and "Try again". No figures.
- **Saving:** the button says "Saving…" and is disabled, as now.
- **Motion:** only to show a change of state, such as a sheet sliding in, and none when the system asks for reduced motion.
