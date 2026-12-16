# Changes 2026-12-16: Jen's email of 16 Dec (am-inv-v115)

Mobilize glitch, prices from a sheet, and disposal cost from the waste log.

## Sent through Mobilize, not on a line yet (Aspen 26-20228)

Picking a line said saved and the item stayed on the list. Three causes, all fixed in public/pull.js:

- A line that counts boxes, matched to the single (or found by name), took 2 rolls out of 36 instead of 2 boxes, and left the rest unplaced. The line's own unit is now read the same way the pull is (sheetToShelf), on matched and name-matched lines.
- A line already full (pulled by hand, then also scanned in Mobilize) had no room, so nothing moved. What goes over a line matched by hand now shows on that line as "N more went through Mobilize than this line asked for", not under not on a line yet.
- Picking a line that already had its own match replaced it, which pushed the old item onto the list. The pick is now added beside it (mobMap entry `also`).
- The toast only says Matched when the save worked.

## Prices from a sheet (new: Materials, Prices from a sheet, and Settings)

- Download the current prices: Item ID, Name, Unit, Price paid for one, Takes effect. Same layout comes back in (CSV file or rows pasted from Excel or Google Sheets).
- Read it first: what changes, by how much (increases in orange), rows to look at. Nothing changes until Save.
- A row whose Unit does not match how the app pulls it is held back (the BAG-11 case price trap).
- Takes effect: a date already gone can re-cost what went out at the old price from that day (tick box, `priceFixes.since`). A date still to come waits (`pricePending`), costs scans from that day, and becomes the price on the day (office phones, after sync).
- A sheet price is held (`priceHeld`). A delivery entered at more than it does not move it; it shows under Charged more than our price, with Credit asked.

## Disposal share from the waste log

- Settings, Waste bins: for asbestos and clean demo, what a full bin costs to haul (before GST), bags in a full bin, and how much a heavy bag counts as (1 until set).
- Each job's share: shop bags / bags in a full bin x bin cost, by waste type (jobcalc.js `disposalOf`). On the job cost report beside the material, final at teardown with it, and in the CSV and /api/jobcost.
- Waste log: "Back to the shop bin" or "Bin on site, not coming back" on each load (and on Edit). Site bin loads are logged but left out of the share.
- True-up: enter the real bill when the shop bin is hauled. Shows what it came to per bag (bags since the last pickup, or a counted number) next to the setting, with "Use it as the bin cost".

## Files

- public/pull.js, public/prices.js (new), public/jobcalc.js, public/app.js, public/office.js, public/crew.js, public/receipt.js, public/shop.html, public/sw.js (am-inv-v115)
- netlify/functions/command.mjs (note on /api/jobcost)
- test/jen-dec-16.test.mjs (new, 25 checks)

## Tested

- 36 of 37 test files pass. cashflow-api.test.mjs fails the same way on main.
- Headless Chrome against stand-in data: price sheet read and saved (unit held back, a dated price waiting), bins screen, Aspen pull list counting 36 rolls as 2 boxes, job cost disposal share ($100 on 5 bags of a 40 bag $800 bin, site bin left out). No script errors.
- Not run against the live site.

## For Jen after it ships

- Settings, Waste bins: put in both bins.
- Aspen: open the pull list again. Items picked before should now count; pick any still listed.
