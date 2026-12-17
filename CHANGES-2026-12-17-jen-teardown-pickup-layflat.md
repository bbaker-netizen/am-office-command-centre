# Changes 2026-12-17: Jen's email of 17 Dec (am-inv-v116)

Lay flat in feet, teardown split into site lead teardown and equipment pickup, and the check-in emails turned off (Craig).

## Lay flat counted in feet

Uses the box and single link that is already there. No new setup screen.

- New unit "foot" (FT) on Materials, Add and Edit.
- One single counted in feet (say LAY-FT, price per foot). CON-05 is "how many in one" 15, opens into LAY-FT. CON-06 is 20. A roll tag (say LAY-RL) is the roll length in feet, opens into LAY-FT, so Stock arrived adds a full roll in feet.
- A piece or roll linked to a single sold by the foot is priced from the foot price (jobcalc.js `unitCostNow(item, at, catalog)`): a 20 ft piece costs 20 x the foot price. Other linked boxes (tape) keep their own box price, and only fall back to the single's price when they have none.
- No "part of a roll" button on a foot item: a part piece does not come back.
- Short-stock alert reads the single's count, so it is in feet.

## Site lead teardown and equipment pickup

New movements: `ASIDE` (set aside for pickup, negative qty to undo, `condition` repair or clean), `TEARDOWN_DONE` (with the pickup list), `PICKUP_DONE` (with what was missing).

- Home: Coming up full width, then Mobilize | Site lead teardown, Transfer | Equipment pickup, Find | Stock arrived. Teardown and pickup are two greens. Pickup has its own tab on the bar, with a count of jobs waiting.
- Site lead teardown (#/back): each line is Used on the job or Set aside for pickup. Machines: Set aside, Broken set aside, Needs cleaning set aside, Cannot find it. A Waiting for pickup panel with Undo. Teardown done is live once nothing is left to sort, asks for the waste log first, and records TEARDOWN_DONE.
- Return all to the shelf is office only now.
- Hayley: the waste email and the garbage pickup task now come from Teardown done, with the waiting list on both (no money, no names on the task). A load logged or changed after teardown done still updates her. A load before it no longer emails.
- Equipment pickup (#/pickup, new public/pickup.js): jobs waiting, oldest first. A job shows only what was set aside, plus the waste (type, bags, normal or heavy). Mark missing per line, then one button: "Verified, this is accurate and coming back to the shop."
- On verify: RETURN for what is there (REPAIR or CLEAN_NEEDED for a machine marked broken or dirty), nothing for what is missing. Missing stays on the job, off the shop count, shown on Teardown as Missing at pickup.
- Missing email (netlify/functions/_pickupalert.mjs): to PICKUP_ALERT_EMAIL (jen@amabatement.com if not set) and the job's PM, from the JobTread Project Manager field matched to an app account by first name.
- Finalize demob stays on Teardown and is live once nothing is out.

## Check-in emails off

- The 7:00, noon and 5:00 check-in emails stop for everyone. Check-ins still run and show on My day, and the half-hour mail sort carries on. `CHECKIN_EMAILS=on` in Netlify brings them back. My day says they are off instead of showing the tick box.
- Not changed: stock check, waste pickup, missing at pickup, shop asks and account invite emails, which are event emails, not daily.

## Files

- public/app.js, crew.js, pickup.js (new), jobcalc.js, office.js, shop.html, styles.css, sw.js (am-inv-v116)
- netlify/functions/_wastepickup.mjs, _pickupalert.mjs (new), sync.mjs, assistant.mjs; public/command.html
- test/jen-dec-17.test.mjs (new, 22 checks); test/assistant.test.mjs and test/training-feedback.test.mjs updated for the two behaviour changes

## Tested

- 39 of 40 test files pass. cashflow-api.test.mjs fails the same way on main.
- Headless Chrome with stand-in data: home layout, site lead teardown (broken set aside, poly 2 used 1 aside, lay flat 40 ft used, waste, teardown done), pickup list, one marked missing, verify, then teardown showing the missing line. No script errors.
- Not run against the live site.

## For Jen after it ships

- Materials: add LAY-FT (unit foot, price per foot). Edit CON-05 (15, opens into LAY-FT) and CON-06 (20). Add a roll tag once the roll length is confirmed. Count LAY-FT in feet.
- Set PICKUP_ALERT_EMAIL in Netlify only if someone other than Jen should get missing flags.
