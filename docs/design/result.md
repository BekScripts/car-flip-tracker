# The result

The Ledger look as built, after the last step of the plan ([plan.md](plan.md), PR 8). The rules it follows are in [system.md](system.md). The proposal it came from is in [mockups.md](mockups.md).

Each screen is shown on a phone (390px, light) and at a desk (1280px, dark). Every name and amount is made up, as described under "How the images were made" below.

## Home

The overdue loan first, then the money tied up as the one large figure, Add car and Bid calculator, the cars in progress, and the year. Two columns at a desk.

<img src="img/result/home-390-light.webp" width="260" alt="Home at 390px, light"> <img src="img/result/home-1280-dark.webp" width="520" alt="Home at 1280px, dark">

## Cars

The cars in progress, then the sold and lost ones, with search and the stage filters. A table at a desk.

<img src="img/result/cars-390-light.webp" width="260" alt="Cars at 390px, light"> <img src="img/result/cars-1280-dark.webp" width="520" alt="Cars at 1280px, dark">

## A car

The F-150 in repair, with its long name: the overdue loan, the next step, the cost so far, the plan against what happened, the expenses with a refund, the loan, the paperwork, the stage track and the details.

<img src="img/result/car-390-light.webp" width="260" alt="A car in repair at 390px, light"> <img src="img/result/car-1280-dark.webp" width="520" alt="A car in repair at 1280px, dark">

## Loans

The totals, then each loan as a panel that opens it, the overdue floor plan first.

<img src="img/result/loans-390-light.webp" width="260" alt="Loans at 390px, light"> <img src="img/result/loans-1280-dark.webp" width="520" alt="Loans at 1280px, dark">

## The bid calculator

A worked example: the large maximum, a bid below it, and the estimates.

<img src="img/result/bid-390-light.webp" width="260" alt="The bid calculator at 390px, light"> <img src="img/result/bid-1280-dark.webp" width="520" alt="The bid calculator at 1280px, dark">

## Overhead

The year's total, the categories, the months, the repeating costs and the payments.

<img src="img/result/overhead-390-light.webp" width="260" alt="Overhead at 390px, light"> <img src="img/result/overhead-1280-dark.webp" width="520" alt="Overhead at 1280px, dark">

## How the images were made

**The data.** All made up, in the development stack:
- nine cars: one in each stage, a long F-150 name, a car bought for $1,234,567.89, and one sold at a loss
- expenses with a refund, and saved estimates on two cars
- a floor-plan loan for two cars with payments overdue, and a loan with two payments
- four overhead costs, two of them repeating, and a dealer license
- a second user with no data, for the empty screens.

No real business data was used.

**The captures.** The app at the commit of this page, in headless Chromium from the `mcr.microsoft.com/playwright:v1.49.1-noble` image, as for the earlier images. Only for these captures:
- A full-page phone capture would show the fixed tab bar in the middle of the page, so it is placed at the bottom of the page instead.
- Every capture uses Liberation Sans, a plain sans-serif with a real bold. On a phone the app uses San Francisco or Roboto, so lines may break a little differently there.

**The size.** WebP at quality 60, each under 100 KB, 0.6 MB together.
