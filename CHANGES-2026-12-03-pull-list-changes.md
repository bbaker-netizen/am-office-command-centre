# Changes 2026-12-03: pull list changes after Jen's test (am-inv-v109)

Asked for by Jen, 3 December 2026, after testing mob sheet to pull list. Training is live for everyone on 10 December.

## 1. Change how many before it is pulled
- Each waiting line has **Change how many**. Type the number going now (not enough on the shelf, or only half going now). "Back to what the sheet says" undoes it.
- The line shows "18 going (sheet says 36, changed by Max)". Pulled and ready pulls the changed number.
- Saved as a PULLQTY movement, with name and time.
- If the PM then changes that line in JobTread, the PM's new number wins.

## 2. Scan to match
- Change on a line has **Scan its sticker** first, then Pick it off the list.
- A shelf sticker matches that material. A machine sticker matches its group (any Large NegAir), as picking from the list did.

## 3. "Not in the app" asks, and emails the office
- The button is called **Not in the app (tick it off by hand)**. It now asks "What is it?" and "What is it for?".
- The answer, who sent it and when are kept on the line. The line says "Office asked to set it up: ...". It can be ticked off by hand straight away.
- An email goes from automation@ with what it is, what it is for, the sheet line, the job and who sent it (new /api/shop-ask). It goes to SHOP_SETUP_EMAIL in Netlify if set, otherwise to the command centre accounts of the people in OFFICE_USERS.
- If the email cannot go, the line is still saved and the person is told to tell Jen.

## 4. A box and its rolls on one count
- A material can **open into** another. On SUP-11 (box of 3" blue tape): How many in one 18, Opens into CON-08. On SUP-08 (box of 2" duct tape): 24, CON-09.
- Every movement on the box counts as that many singles on the single's count: stocking in a box, scanning a box out, returns. Scanning one roll moves 1.
- The box has no count of its own. On Materials its count box is replaced by "1 full + 17 loose, counted on CON-08". A spreadsheet import never counts a box.
- Price paid on a box is shared down to the single ($54 a box of 18 is $3 a roll).
- Checks: the single must exist, cannot itself be a box, and How many in one must be filled in.

## 5. Mobilize and the pull list talk to each other
- Anything scanned out through Mobilize to the same job counts against the pull list line it matches: the same material, a box against its singles' line, a machine against its group's line. The line says "4 already sent through Mobilize" and ticks off when it is covered.
- Each scan counts once. Mobilize to a different job does not count. After Send to job it starts fresh.

## Not changed
- Still read only on JobTread. Nothing is written back.
- New 33x40 bag lines need matching once (scan the BAG-01 or BAG-02 sticker). Renamed lines on a mob sheet are new wording, so they need matching once too.

## Files
- public/pull.js, public/app.js, public/office.js, public/crew.js, public/sw.js (VERSION am-inv-v109)
- netlify/functions/shop-ask.mjs (new), test/pull-changes.test.mjs (new, 25 checks)

## Tested
- test/pull-changes.test.mjs, 25 checks, runs the real pull.js.
- 31 of 32 test files pass. cashflow-api.test.mjs fails the same way on main.
- Browser run of shop.html at phone width with the real seed: count CON-08 at 20, stock in 2 boxes of SUP-11 (56), scan 1 box out (38), 3 rolls out (35), box has no count of its own, $54 box shows $3 a roll, pull list Change how many, Mobilize box ticks the tape line, Not in the app asks and sends, Materials shows "counted on CON-08". No script errors.
- Not run against the live site. The email has not been sent for real.
