# Changes 2026-12-10: short stock alert, Coming up clean up, nothing-scanned alert (am-inv-v111)

Asked for by Jen, 10 December 2026 (two emails to Bruce, the night before training):
"Inventory app - alert when there isn't enough stock" and "clearing jobs off the Coming up list, plus negative counts".

## 1. Not enough on the shelf: an alert with two choices
- Fires when the app's count, less anything pulled and set aside for another job, does not cover what is being taken.
- Mobilize: after the quantity is answered for a material. What is already on the same load counts too (a box of duct tape and loose rolls both come off CON-09).
- Pull list: on Pulled and ready. The job's own held stock counts as spoken for.
- Says what the app shows ("none", "1 roll", or "below zero, so the count is already off"), and names any other job the stock is set aside for.
- Choice 1, "I'm seeing some on the shelf. Mobilize the units I'm scanning and send an email for an inventory check." It goes out as normal.
- Choice 2, "You're right, there's none on the shelf. Don't mobilize this item." Mobilize: left off the load. Pull list: the line is set to what is already pulled (usually 0), reading "0 going (sheet says 3, changed by Max: none on the shelf)", and the rest of the list can still be sent.
- A line nobody has ever counted has no number to be short of, so it never asks.
- Machines are unchanged (already out on a job, held for another job, out of service all still ask or block as before).

## 2. The email for choice 1
- Recorded as a STOCK_CHECK movement. Mobilize records it with the load when it is sent, so a load that was cancelled sends nothing.
- The server emails it when the movement reaches it (sync.mjs), so a phone in a basement still gets it out once it has signal, and a replay is never emailed twice.
- Email: item, how many sent, what the app was showing, already on the same load, set aside for other jobs, the app's count after it, job, who scanned it, Mobilize or pull list, when.
- Goes to STOCK_ALERT_EMAIL in Netlify (new, optional). If not set, the same people as the "Not in the app" emails (SHOP_SETUP_EMAIL, then OFFICE_USERS).
- Shows in the office history: "sent 3 Poly to job when the app showed 1 on the shelf (inventory check emailed)".

## 3. Coming up
- A job whose pull list has fully gone (sent, or covered through Mobilize) comes off Coming up straight away, not when the shop prep date passes.
- A part load stays on. "Send what is pulled" no longer counts as sent: the lines still waiting keep the job red until they go, or are set to 0 with Change how many.
- What went through Mobilize keeps counting against the list after a part send (it used to start fresh).
- Office only: **Take off Coming up** on each job, with a reason: Cancelled, Delayed (no new date yet), Already went out without the pull list. It stays off, and off the red tile, until the Shop / DOP date changes in JobTread, then it comes back by itself. A "Taken off Coming up" list at the bottom has **Put it back**.

## 4. Shop / DOP checked off with nothing scanned out
- The 15 minute JobTread check now looks for jobs whose Shop / DOP tasks are all 100% done, dated on or after 10 Dec (MOB_ALERT_FROM in Netlify to change), with nothing signed out to the job in the app (no ISSUE, TRANSFER in or pull list SEND).
- Seen that way on two checks at least 30 minutes apart, then one email, once per job, to the same people as above.
- Only the scheduled check sends it, not "Check JobTread now". Kept in the "mob-alerts" store.

## Not changed
- Still read only on JobTread.
- Negative counts are not reset by this. Counting the item on Materials (a COUNT) sets it right, as before.

## Files
- public/pull.js, public/crew.js, public/office.js, public/sw.js (VERSION am-inv-v111)
- netlify/functions/_stockalert.mjs (new), netlify/functions/sync.mjs, netlify/functions/_mobsync.mjs, netlify/functions/mob-sync.mjs
- test/short-stock.test.mjs (new, 31 checks), test/pull-changes.test.mjs (one check changed to the new part send rule)

## Tested
- test/short-stock.test.mjs 31 checks, runs the real pull.js and the real server parts against the fake blob store.
- 32 of 33 test files pass. cashflow-api.test.mjs fails the same way on main.
- Not run in a browser and not run against the live site. The Mobilize alert in crew.js is checked by reading only. The emails have not been sent for real.
