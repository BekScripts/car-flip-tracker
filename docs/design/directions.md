# Two directions for Home

The same Home, with the same made-up data, at 390px. The HTML is in [mockups/](mockups/): [Ledger](mockups/home.html) and [Lot board](mockups/home-board.html).

| A. Ledger (recommended) | B. Lot board |
| --- | --- |
| <img src="img/directions/a-ledger-390-light.webp" width="300" alt="Direction A, Ledger, light"> | <img src="img/directions/b-lot-board-390-light.webp" width="300" alt="Direction B, Lot board, light"> |
| <img src="img/directions/a-ledger-390-dark.webp" width="300" alt="Direction A, Ledger, dark"> | <img src="img/directions/b-lot-board-390-dark.webp" width="300" alt="Direction B, Lot board, dark"> |

## A. Ledger

Calm and exact, like a well-kept accounts book.
- Light or near-black surfaces, hairlines between rows instead of boxes, one petrol-teal accent kept for the main action and the current tab.
- Amounts sit in a right-aligned column everywhere.
- The stage is its name with a short colored mark.
- Home reads top to bottom:
  1. what needs attention
  2. the money tied up, with the stage counts under it
  3. the two main actions, within thumb reach
  4. the cars in progress
  5. this year's results
  6. the last sales.

**Strengths**
- Dense without being cramped: on the first phone screen are the overdue payment, the money with its stage counts, both main actions and three cars in progress.
- The same rows, ledgers and figures work on every screen, Loans and Business included, so the system stays small.
- At a desk it becomes two columns and a real table without changing its look.
- Every color pair passes AA in light and dark (see [system.md](system.md)).

**Weaknesses**
- Quiet. It looks like a tool, not a brand. Character comes from the type and the figures, not from color.

## B. Lot board

Bold, like the board at an auction.
- A dark band across the top with the money tied up in very large type, and a signal-amber main button.
- The cars are tiles in stage lanes that scroll sideways, with large amounts and large result figures.

**Strengths**
- The most readable at arm's length, and it looks the most "automotive".
- Stage lanes show the pipeline as a picture.

**Weaknesses**
- **Lanes scroll sideways.** On a phone only one and a half lanes show, so most cars in progress are off screen.
- **Large type everywhere means fewer facts per screen.** At a desk it would need its own, different layout.
- **The amber cannot be used on light surfaces.** Amber on white is 1.8:1, so links, borders and the focus ring would need a second, darker accent. That is two accents where #63 asks for one.
- **Tiles and big boxes are what #63 asks to avoid.** It warns against "decorative oversized cards" and "identical cards".

## Recommendation: A, Ledger

Most of the work in this app is reading money and status quickly, on a phone in the shop and at a desk. Ledger gives that the most room. It follows the restrained palette, single accent and modest borders that #63 asks for, and its parts carry over to Loans, Business and the forms without new ones.

One idea from B is worth keeping: very large figures where seconds count. The bid calculator keeps its large maximum bid and current-bid verdict, in the Ledger palette (see [plan.md](plan.md), PR 6).
