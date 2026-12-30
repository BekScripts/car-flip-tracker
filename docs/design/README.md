# Design proposal for the redesign (#64, part of #63)

What the app looks like now, two directions for the new look, and a plan to build the chosen one. **Aziz chose A, Ledger** ([decision.md](decision.md)). Nothing in the app changes in this step.

| Page | What is in it |
| --- | --- |
| [audit.md](audit.md) | 21 problems in the current app, with screenshots, and what must stay |
| [references.md](references.md) | What the products named in #63 do well that fits here |
| [directions.md](directions.md) | Home in two directions, and the recommendation: A, Ledger |
| [mockups.md](mockups.md) | Before and after for Home, Cars and the car page at 390 and 1280px, light and dark, plus a loss, a long name, an overdue loan, no cars yet and a failed load, and what is kept though not drawn |
| [system.md](system.md) | The rules: colors with contrast, type, money, spacing, icons, buttons and fields, status without color |
| [plan.md](plan.md) | Eight small PRs to build it, with the files each one touches |
| [decision.md](decision.md) | Aziz's choice: A, Ledger |

## The mockups

The "after" screens are static HTML in [mockups/](mockups/), with one stylesheet per direction: [ledger.css](mockups/ledger.css) for A and [board.css](mockups/board.css) for B. Open them in a browser at any width. They follow the system's light or dark setting. They use only made-up data, the same as the screenshots, and only figures the API already gives.

They are not used by the app. When a direction is chosen, its values move into the app's own CSS as described in [plan.md](plan.md).

## How the images were made

**The data.** All made-up, in the development stack:
- seven cars, one per stage, including a long F-150 name and a car sold at a loss
- a floor-plan loan with two payments overdue
- three overhead costs
- a second user with no cars.

No real business data was used.

**The "before" screenshots.** The app at `208d5b4` was opened in headless Chromium, from the `mcr.microsoft.com/playwright:v1.49.1-noble` image, at exactly 390 and 1280px, light and dark. Only for these captures:
- A full-page phone capture would show the fixed tab bar in the middle of the page, so it was placed at the bottom of the page instead.
- The container has no font like the phone's system font, and its fallback has no bold. So every capture, before and after alike, uses Liberation Sans, a plain sans-serif with a real bold. On a phone the app uses San Francisco or Roboto, so lines may break a little differently there.

**The "after" images.** The HTML in `mockups/`, captured the same way. The empty and failed-load images show the first screen only.

**The size.** All images are WebP at quality 60, 1.3 MB together.

**Contrast.** Measured with [contrast.py](contrast.py).
