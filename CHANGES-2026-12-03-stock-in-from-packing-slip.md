# Changes 2026-12-03: stock in from a packing slip on the shop side (am-inv-v108)

Asked for by Jen, 3 December 2026: put stock in from a receipt on the Shop side under Stock arrived, with a button to add from a packing slip or a receipt. The guys usually only get a packing slip, with quantities and no prices. Jake, Max, Zach, Carlos, Ryan and Pat all need to stock in. Before it saves, a pop-up where they confirm: "I confirm the items on this slip are on the shelf and the counts are correct." Wanted before company training with the safety meeting on the 9th or 10th.

## 1. On the shop side
- Stock arrived has a new button: **Add from a packing slip or receipt** (route #/slip, a shop screen with the shop tabs).
- Same screen as the office one under Materials (#/receipt), which is now called Stock in from a packing slip or receipt. Back goes to wherever you came from.
- Laid out for a phone: each line stacks into a card, pick list and count full width.

## 2. Packing slips with no prices
- The reader says whether it is a slip or a receipt. No prices on any line counts as a slip. A drop-down lets the person change it.
- On a slip the price column and the totals line are left off. Saving moves the counts only and leaves every price alone.
- The reader is told to use the shipped quantity, never ordered or back ordered.
- A receipt with prices works as before and still keeps the price paid.

## 3. Who can use it
- On the office People screen each person's Actions list has **Can stock in from a slip** (and Stop). A tag shows on their line.
- Jen ticks Jake, Max, Zach, Carlos, Ryan and Pat. The office always can.
- Somebody not ticked sees no button, and the screen tells them to ask Jen. /api/receipt refuses them too (403).
- A crew phone cannot tick itself or untick anyone: the server keeps the office's setting.
- Before anybody has a PIN the app is open, as it always was.

## 4. Confirm before it saves
- Save opens a pop-up listing what will be added, with a tick box: "I confirm the items on this slip are on the shelf and the counts are correct."
- The Save button in the pop-up stays off until the box is ticked. "Go back and check" closes it with nothing saved.
- The name of the person who confirmed and the time go on every line it adds (receipt.confirmedBy, receipt.confirmedAt).

## Not changed
- Does not enter the bill in QuickBooks or JobTread.
- New materials added from the shop side get their tag as before. Stickers for them are printed from the office.

## Files
- public/receipt.js, public/crew.js, public/office.js, public/styles.css, public/sw.js (VERSION am-inv-v108)
- netlify/functions/_auth.mjs (canStockIn, requireStockIn, tick kept in the sign-in summary, crew phones cannot change it)
- netlify/functions/receipt.mjs (allowed for ticked people, reads slips, returns kind)
- test/stock-in-slip.test.mjs (new, 32 checks)

## Tested
- test/stock-in-slip.test.mjs 32 checks, test/receipt.test.mjs 24 checks.
- 30 of 31 test files pass with the fake blobs. cashflow-api.test.mjs fails the same way on main.
- Browser run of shop.html at phone width with the real seed and a stand-in reader: button on Stock arrived, slip read with no price column, unmatched line blocks Save, confirm pop-up stays off until ticked, count moved 0 to 6, no price set, confirmedBy kept.
- Not run against the live site. The reader has still not read a real slip or receipt.
