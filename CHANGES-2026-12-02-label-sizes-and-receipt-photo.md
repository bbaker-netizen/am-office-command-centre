# Changes 2026-12-02: label sizes and stock in from a receipt photo (am-inv-v107)

Asked for by Jen, 2 December 2026: "The stickers still don't print to fit the new labels. I'm using Avery 5395 name badges now, 2 1/3" x 3 3/8" with 8 on a sheet ... If you can add a setting where I pick the Avery label size myself, I won't have to bug you the next time the labels change." And: take a picture of the receipt, read the items, quantities and prices, match them to the tagged items, add the counts, and show a short list to match by hand or add as new before it saves.

## 1. Stickers fit Avery 5395
- **Avery 5395 name badges** is first on Sticker sheet: 2 across, 4 down, 3⅜ × 2⅓ in. Side margin 0.6875 in, top 0.5833 in, pitch 3.75 across and 2.5 down (Avery's own Word numbers).
- Words on a label that is big but not wide are a size smaller, so a long tag like HONY7583P100L no longer runs off the edge.
- The sheet last picked is remembered on that computer.

## 2. Jen sets up her own label sizes
- Labels has **My label sizes**. Type the numbers Word shows (Mailings, Labels, Options, the Avery number, Details): across, down, width, height, top margin, side margin, horizontal and vertical pitch. Or start from one of the built-in sheets and change it.
- It says straight away whether the sheet fits a letter page, and refuses one that does not.
- Saved sizes are in the office settings, so every office computer sees them. They can be removed.
- **Test page** tick box prints the sheet as empty numbered boxes, for a plain paper check held over the labels against a window.

## 3. Stock in from a receipt photo
- Materials has **Stock in from a receipt photo** (office only, route #/receipt).
- Take or pick a photo. It is shrunk on the phone, then read by Claude through the new /api/receipt (same company key as Ask Claude). The server never saves anything.
- Each line shows what the receipt says, the material it goes to, how many (in the shelf's unit) and the price each before GST. Lines it could not match are tinted and listed first. Delivery and fees default to Not for the shelf.
- Save stays off until every line is a material, a new material (name, group, unit) or Not for the shelf.
- Save records ordinary RECEIVE movements with what was paid, sets the last paid price, and adds new materials with the next tag. A Print stickers button follows for the new ones.
- A line matched by hand is remembered on the material (receiptNames), so the same wording matches itself next time, and is sent to Claude as a hint.
- The same receipt saved twice (supplier plus number or date) gets a warning before it can count the stock again.
- It does not enter the bill. That still goes into QuickBooks the usual way.

## 4. Small fix
- Background redraws no longer try to put a value back into a file picker (it threw "Something went wrong on this screen").

## Files
- public/office.js, public/styles.css, public/app.js, public/shop.html, public/sw.js (VERSION am-inv-v107)
- public/receipt.js (new), netlify/functions/receipt.mjs (new), test/receipt.test.mjs (new)

## Tested
- test/receipt.test.mjs, 24 checks: server cleaning of Claude's answer, matching, learned wording, the short list blocking Save, new material tags and prices, RECEIVE movements, duplicate receipt, 5395 fits the page, bad sizes refused.
- Browser run of shop.html with the real seed and a stand-in /api/receipt: 5395 sheet and test page drawn, a custom size saved and picked, a receipt with one unmatched line, one fee and one best guess sorted and saved, counts and prices moved, duplicate caught on a second read.
- 29 of 30 test files pass with the fake blobs. cashflow-api.test.mjs fails the same way on main without this change.
- Not run against the live site. The receipt reader has not read a real receipt yet.
