# What the reference products do well

The products named in #63, read from their public pages in December 2026. These are notes on what fits a one-person car flipping business, not templates. No screenshot, logo or other asset of theirs is in this repository.

**[DealerCenter inventory](https://get.dealercenter.com/inventory/) and [mobile app](https://get.dealercenter.com/dc-mobile-app/)**
- Their redesign puts "everything you need in one place" on the vehicle page, instead of tabs, and moves from appraisal to purchase without re-entering details.
- The mobile app is built around a few jobs done on the spot: scan a VIN, check the auction run list, take photos.
- *For us:* the car page should hold the car's whole story, with the next step on top. The phone screens should serve the jobs done standing up: the bid at the auction, the expense in the shop.

**[AutoManager inventory list](https://support.automanager.com/hc/en-us/articles/9468555380507-WebManager-Inventory-List)**
- One list for all inventory, with the search always at the top, views for subsets (live, sold, holding), filters by year, make and model, and actions on each vehicle from a menu on its row.
- *For us:* the Cars list keeps search and stage filters on top. It becomes a real table on a desk, and each row shows what the car needs next. We have no batch actions, so none are added.

**[QuickBooks mobile](https://quickbooks.intuit.com/global/mobile-accounting-app/)**
- Its dashboard shows "business health at a glance": profit, expenses and balance together, with detailed reports behind them.
- *For us:* Home leads with the owner's own money in the cars and this year's profit, as figures in one group rather than five equal boxes. Detailed reports stay on Business (#24).

**[Ramp mobile](https://ramp.com/mobile-app)**
- Asks for the receipt or memo right at the purchase. Shows only the details needed to act, and links each step to the next ("seamless handoffs"). Alerts come with the fix next to them.
- *For us:* "Add expense" stays one tap from the car, with the amount first. An alert on Home, such as an overdue payment, goes straight to where it is fixed.

**[Stripe Dashboard home](https://support.stripe.com/questions/dashboard-home-charts-overview)**
- Figures over a chosen period, with a comparison period, and a clear note that the charts are estimates and the financial reports are exact.
- *For us:* figures always say their period ("2026 so far", "Cars sold this year"). The loan estimates keep their note. Comparing with last year needs figures the app does not have yet, so it is left for #24 rather than invented.

**[Apple HIG: tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars) and [typography](https://developer.apple.com/design/human-interface-guidelines/typography)**
- Tabs are for navigation, not actions. About five at most, one-word labels, always visible, never changing order. Text follows a small scale of sizes and weights, with body text around 17pt.
- *For us:* the five tabs stay as they are, at the bottom on a phone and the top on a desk. Actions move out of the corners into the content. A five-step type scale replaces "everything 16px and bold".

**[WCAG 2.2](https://www.w3.org/TR/WCAG22/)**
- AA contrast (4.5:1 for text, 3:1 for controls and graphics), visible focus, and target size. 2.5.8 asks for 24px; this app keeps its own 44px.
- *For us:* every color pair in [system.md](system.md) is checked, and status, profit and loss always have a word or sign as well as a color.
