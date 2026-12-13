# Changes 2026-12-13: training feedback (am-inv-v113)

Asked for by Jen, 11 December 2026 (email to Bruce after the company training on 10 Dec).

## 1. Glitches from the training

- **Scan to match asked them to match again.** Every pull list match is saved in the catalog's settings (mobMap). When two phones saved at once, the merge kept the whole settings object from one phone and threw the other phone's matches away. Settings are now merged one setting at a time, and each match inside mobMap on its own (`merge3` inside `mergeCatalog`, public/app.js). A catalog save that clashes now retries 3 times with a short random wait instead of once.
- **Scanning to match now also pulls.** A shelf sticker scanned to match pulls what the line still needs (with the short stock check). A machine scanned to match is that machine pulled, and the scanner stays open until the line has all it needs ("2 more to scan"). Fixes "when they match two of the same item, it only matches one".
- **Pull list would not open.** The likely cause is a phone that had not picked up the latest job list, which showed a dead end. It now says so and has a "Check for it now" button that syncs and tries again. A job with a pull list still waiting now shows "Open the pull list" on the Mobilize load too, which is where the crew went instead.
- **Problems phones hit.** A screen that fails on a phone now sends the error, the screen, who and the app version to the server. An office sync turned away as busy is written down too. The office reads both on Settings, "Problems phones hit". This is how the next mob test answers "did a lot of people at once overload it".
- **Busy lock held shorter.** The duplicate check on every sync read each month of history one after another while every other phone waited. They are read side by side now.
- **Saved count showing the old number.** Not reproduced from the code. The Materials count is now its own Count button with a confirm step (section 4), so a typed number can no longer be lost or saved by accident. If it happens again, the error report above will show the screen.
- **Not changed:** landing in the builder (customer) view. Need to know which screen they were on. Nico's access request and Thursday morning's server logs need checking in Netlify and on the People screen.

## 2. Teardown waste log

- **Normal or heavy** on every load, asbestos and clean demo. Starts on normal each time.
- **Edit** on every load: switch the type, change the counts, normal or heavy, or take a load off that was logged by mistake. Recorded as WASTE_EDIT with who and when; the history keeps what it was.
- **JobTread pickup task and dispatch** (netlify/functions/_wastepickup.mjs, run by sync.mjs when a WASTE or WASTE_EDIT movement is stored):
  - Finds the job's garbage task: the template's "Bin removal or garbage back to shop" first, then any task with garbage, bin removal or waste pick up in its name, open ones first.
  - Writes the waste block into the description between two marker lines, keeping what a person wrote. Updates replace the block, never stack a second one.
  - No such task: makes "Bin removal or garbage back to shop", task type Demobilization.
  - Adds the dispatcher to the task (nobody already on it is taken off), which is what makes JobTread tell her. Name from `WASTE_DISPATCH_NAME`, default "Hayley". **There is no JobTread user called Hayley today (checked 13 Dec)**, so until she is added, or the setting names someone who is, the task is filled in with nobody added, and the email says so.
  - Emails dispatch: `WASTE_DISPATCH_EMAIL`, else the inventory check people. The email has who logged it.
  - **The task has no names and no money**, because every person on the job reads tasks, temps included (A&M JobTread rules). Who logged it is in the email instead of the task. Jen asked for it on the task; this is the one place it differs.
  - Never holds up a phone. A JobTread error is caught, logged, kept on Settings, and the email says to book it from the email.

## 3. Needs cleaning

- Its own button, separate from Broken: on Tear down for a machine, and on Find for a machine in the shop ("Broken" or "Needs cleaning").
- CLEAN_NEEDED tags it out (settles the job's line, like Broken). Mobilize and the pull list refuse it until CLEANED. Find has a "Needs cleaning" chip, the home screen a count, Equipment and the command centre show "Needs cleaning".

## 4. Inventory counts

- **Pulled and ready now takes stock off the shelf.** It used to come off only at Send to job. The app's total still includes it until it is sent. Undo puts it back on the shelf; returned to shelf puts it back as before.
- **Materials shows three numbers:** On the shelf, Pulled for mobs, Total. Find shows the shelf number.
- **Count** is a button, not a box you type into. It asks what is on the shelf, says what the shelf and total become and the difference, and saves only on Save. The count records how much was pulled for mobs at that moment (`heldAtCount`), so the total is shelf plus that. Counts from before read exactly as they did.
- **Arrived** says to type only what came in, and shows the new shelf number after.
- A box on the screen explains the two buttons with Jen's own example (10 on the shelf, 2 arrive: press Arrived, type 2).

## 5. Job costing from teardown

- Every ISSUE now carries the unit cost when it went out (last price paid). No price: the movement is marked and the report flags it.
- A TRANSFER carries what it cost on the job it left, so the cost moves with it.
- Office, Jobs, any job: "Shop material cost for the budget". Per JobTread budget line: issued, returned (credited at the cost it went out at), net used. "Final" with the date and who once the demob is finalized; "Not final, so far" before that (for progress billing). Gear going out again after teardown reopens it. Flags no cost loaded and not matched to a budget line. Download as a spreadsheet file.
- Materials, Edit: new "JobTread budget line" field.
- Machines are listed, not costed.
- Connector tool **job_material_cost** (the job costing skill reads it), served by `/api/command?part=jobcost&job=`.
- **Not pushed into JobTread or QuickBooks.** Shop stock was paid for when it was bought. Jen said a report is enough if the app cannot write; it can write tasks, but A&M's JobTread rules stop Claude approving bills or expenses, and a shop expense is money on the job, so this stays a report until Jen decides otherwise.

## Settings to add in Netlify

- `WASTE_DISPATCH_NAME`: the dispatcher's name exactly as in JobTread (default "Hayley").
- `WASTE_DISPATCH_EMAIL`: optional, where the waste emails go.

## Files

- public/jobcalc.js (new: waste totals and job cost, shared by the phone and the server)
- public/app.js, public/crew.js, public/pull.js, public/office.js, public/styles.css, public/shop.html, public/sw.js (VERSION am-inv-v113)
- netlify/functions/_wastepickup.mjs (new), sync.mjs, command.mjs, mcp.mjs, _derive.mjs
- test/training-feedback.test.mjs (new, 31 checks), test/pull-changes.test.mjs (scan to match now pulls), test/mcp.test.mjs (new tool)

## Tested

- 34 of 35 test files pass. cashflow-api.test.mjs fails the same way on main.
- Headless Chrome against stand-in data: Materials three numbers and Count (shelf 5 to 7, total 9, COUNT saved with heldAtCount 2), pull list, the missing-job screen, waste heavy and clean demo, editing a load, Needs cleaning on Tear down and Find, the job cost section, Problems phones hit. No script errors.
- Not run against the live site or live JobTread. The JobTread task calls use the same updateTask / createTask the command centre already uses; the schema was checked on 13 Dec.
