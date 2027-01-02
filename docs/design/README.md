# The design guide

**For a new screen:** follow [system.md](system.md), build it from the shared parts on the component page (`/dev/components` in the development build), and check it as in [plan.md](plan.md), PR 8. [result.md](result.md) shows the screens as built.

## The cockpit look (#156)

Aziz chose it on January 1, 2027. The rules are in [system.md](system.md). The pages to aim for are in [mockups/cockpit/](mockups/cockpit/), with one stylesheet, and only made-up data. They show layout and order, and are not code to copy. Two of their colors were too weak and are different in the app: the line of a stage that is over, and the focus ring in the side menu.

The new shared parts on the component page, before any screen uses them (#158). Captured like the images below, with Liberation Sans:

| | Phone, 390px | Desk, 1,280px |
| --- | --- | --- |
| Light | [parts-390-light.webp](img/cockpit/parts-390-light.webp) | [parts-1280-light.webp](img/cockpit/parts-1280-light.webp) |
| Dark | [parts-390-dark.webp](img/cockpit/parts-390-dark.webp) | [parts-1280-dark.webp](img/cockpit/parts-1280-dark.webp) |

The frame around every page (#159). Each picture shows `main` at `9afc267` on the left and the new frame on the right:

| | Phone, 390px | Small desk, 1,024px | Desk, 1,280px |
| --- | --- | --- | --- |
| Home | [light](img/cockpit/frame-home-390-light.webp) and [dark](img/cockpit/frame-home-390-dark.webp) | [light](img/cockpit/frame-home-1024-light.webp) and [dark](img/cockpit/frame-home-1024-dark.webp) | [light](img/cockpit/frame-home-1280-light.webp) and [dark](img/cockpit/frame-home-1280-dark.webp) |
| Cars | [light](img/cockpit/frame-cars-390-light.webp) and [dark](img/cockpit/frame-cars-390-dark.webp) | [light](img/cockpit/frame-cars-1024-light.webp) and [dark](img/cockpit/frame-cars-1024-dark.webp) | [light](img/cockpit/frame-cars-1280-light.webp) and [dark](img/cockpit/frame-cars-1280-dark.webp) |
| A car | [light](img/cockpit/frame-car-390-light.webp) and [dark](img/cockpit/frame-car-390-dark.webp) | [light](img/cockpit/frame-car-1024-light.webp) and [dark](img/cockpit/frame-car-1024-dark.webp) | [light](img/cockpit/frame-car-1280-light.webp) and [dark](img/cockpit/frame-car-1280-dark.webp) |
| A loan | [light](img/cockpit/frame-loan-390-light.webp) and [dark](img/cockpit/frame-loan-390-dark.webp) |  | [light](img/cockpit/frame-loan-1280-light.webp) and [dark](img/cockpit/frame-loan-1280-dark.webp) |
| Overhead | [light](img/cockpit/frame-overhead-390-light.webp) and [dark](img/cockpit/frame-overhead-390-dark.webp) |  | [light](img/cockpit/frame-overhead-1280-light.webp) and [dark](img/cockpit/frame-overhead-1280-dark.webp) |
| Bid calculator | [light](img/cockpit/frame-bid-390-light.webp) and [dark](img/cockpit/frame-bid-390-dark.webp) |  | [light](img/cockpit/frame-bid-1280-light.webp) and [dark](img/cockpit/frame-bid-1280-dark.webp) |

Made-up data in the development stack, and production builds of both. Captured like the images below, except that the window was made as high as the page. So the tab bar is at the bottom and the side menu goes all the way down, without moving anything.

The bid calculator, More, log in and "Page not found" (#173). Each picture shows `main` at `b373697` on the left and the new page on the right:

| | Phone, 390px | Desk, 1,280px |
| --- | --- | --- |
| Bid calculator, over the max | [light](img/cockpit/bid-390-light.webp) and [dark](img/cockpit/bid-390-dark.webp) | [light](img/cockpit/bid-1280-light.webp) and [dark](img/cockpit/bid-1280-dark.webp) |
| Bid calculator, when it could not be worked out | [light](img/cockpit/bid-failed-390-light.webp) and [dark](img/cockpit/bid-failed-390-dark.webp) | [light](img/cockpit/bid-failed-1280-light.webp) and [dark](img/cockpit/bid-failed-1280-dark.webp) |
| The part "Bid" on a car's page, which did not change | [light](img/cockpit/car-bid-390-light.webp) and [dark](img/cockpit/car-bid-390-dark.webp) | [light](img/cockpit/car-bid-1280-light.webp) and [dark](img/cockpit/car-bid-1280-dark.webp) |
| More | [light](img/cockpit/more-390-light.webp) and [dark](img/cockpit/more-390-dark.webp) | [light](img/cockpit/more-1280-light.webp) and [dark](img/cockpit/more-1280-dark.webp) |
| Log in | [light](img/cockpit/login-390-light.webp) and [dark](img/cockpit/login-390-dark.webp) | [light](img/cockpit/login-1280-light.webp) and [dark](img/cockpit/login-1280-dark.webp) |
| Page not found | [light](img/cockpit/not-found-390-light.webp) and [dark](img/cockpit/not-found-390-dark.webp) | [light](img/cockpit/not-found-1280-light.webp) and [dark](img/cockpit/not-found-1280-dark.webp) |

The answer that stays in view, in a window of 1,024 by 640px scrolled down by 500px: [light](img/cockpit/bid-stays-1024-light.webp) and [dark](img/cockpit/bid-stays-1024-dark.webp).

Made-up data, and production builds of both. Captured in Chromium on a Mac with its own font, San Francisco, with the window as high as the page.

The list of cars (#162). Each picture shows `main` at `3176e3e` on the left and the new list on the right:

| | Cars in every stage | Long names and amounts over a million |
| --- | --- | --- |
| 320px | [light](img/cockpit/cars-list-320-light.webp) and [dark](img/cockpit/cars-list-320-dark.webp) |  |
| 390px | [light](img/cockpit/cars-list-390-light.webp) and [dark](img/cockpit/cars-list-390-dark.webp) | [light](img/cockpit/cars-list-large-390-light.webp) and [dark](img/cockpit/cars-list-large-390-dark.webp) |
| 1,024px | [light](img/cockpit/cars-list-1024-light.webp) and [dark](img/cockpit/cars-list-1024-dark.webp) |  |
| 1,280px | [light](img/cockpit/cars-list-1280-light.webp) and [dark](img/cockpit/cars-list-1280-dark.webp) | [light](img/cockpit/cars-list-large-1280-light.webp) and [dark](img/cockpit/cars-list-large-1280-dark.webp) |
| 1,440px | [light](img/cockpit/cars-list-1440-light.webp) and [dark](img/cockpit/cars-list-1440-dark.webp) |  |

Made-up data and drawn pictures, and production builds of both. Captured in Chromium on a Mac with its own font, San Francisco, with the window as high as the page.

## The redesign (#63)

The proposal of #64: what the app looked like, two directions for the new look, and a plan to build the chosen one. **Aziz chose A, Ledger** ([decision.md](decision.md)), and **it is built**: all eight steps of [plan.md](plan.md) are done. The pages below the result are kept as the record of how it was decided.

| Page | What is in it |
| --- | --- |
| [result.md](result.md) | The screens as built, at 390 and 1280px |
| [audit.md](audit.md) | 21 problems in the current app, with screenshots, and what must stay |
| [references.md](references.md) | What the products named in #63 do well that fits here |
| [directions.md](directions.md) | Home in two directions, and the recommendation: A, Ledger |
| [mockups.md](mockups.md) | Before and after for Home, Cars and the car page at 390 and 1280px, light and dark, plus a loss, a long name, an overdue loan, no cars yet and a failed load, and what is kept though not drawn |
| [system.md](system.md) | The rules: colors with contrast, type, money, spacing, icons, buttons and fields, focus, status without color |
| [plan.md](plan.md) | Eight small PRs to build it, with the files each one touches |
| [decision.md](decision.md) | Aziz's choice: A, Ledger |

## The mockups

The "after" screens are static HTML in [mockups/](mockups/), with one stylesheet per direction: [ledger.css](mockups/ledger.css) for A and [board.css](mockups/board.css) for B. Open them in a browser at any width. They follow the system's light or dark setting. They use only made-up data, the same as the screenshots, and only figures the API already gives.

They are not used by the app. The values of A moved into the app's own CSS, `frontend/src/index.css`, as described in [plan.md](plan.md).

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
