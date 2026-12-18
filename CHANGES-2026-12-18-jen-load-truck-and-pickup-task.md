# Changes 2026-12-18: Jen's two emails of 18 Dec (am-inv-v117)

The pickup task error on 26-20259, Hayley on the pickup task, Load your truck, waste over more than one trip, box quick buttons and the teardown order.

## Pickup task error (26-20259 Clark Jason)

- JobTread refuses any request for more than 100 records ("Expected size of 200 to be no more than 100"). The app asked for 200 users at once. A&M has about 190.
- Now it reads users and the job's tasks 100 at a time and follows the next page (`allPages` in netlify/functions/_wastepickup.mjs). No other JobTread call in the app asks for more than 100.

## The pickup task

- Name "Bin removal or garbage back to shop", task type Demobilization. An open task with garbage, bin removal or waste pick up in its name is filled in instead, if the job has one.
- Date: the Edmonton day the site lead finished teardown. A task that already has a date keeps it.
- Hayley (WASTE_DISPATCH_NAME, "Hayley" if not set) is assigned with notify on, so it is on her list and JobTread alerts her. She reassigns it to the driver. Anyone already on the task stays on.
- The task and email now say where it is on site.

## Load your truck (teardown)

- Teardown done is now Sorting done. It opens Load your truck: waste first, then equipment, then material.
- Each set aside line: In my truck or Leave for pickup. Tapping the other one switches it. Done stays grey until every line has an answer. All of it in my truck, and None of it, answer every line at once.
- Waste asks for a number: All, None or Type a number (WASTE_TRIP). The waste log keeps the full count. Each trip only says how much went on it.
- Anything left for pickup: Where is it on site? Inside, Garage, Porch, Backyard, Other (upload a picture to JobTread).
- What goes in his truck goes back on inventory then (RETURN, or REPAIR / CLEAN_NEEDED, marked fromAside).
- All of it in his truck: the job is fully torn down (TEARDOWN_DONE allTaken). No Equipment pickup entry, no pickup task, no email.
- Anything left: only that goes to Equipment pickup, the pickup task and Hayley's email.

## Equipment pickup

- The driver gets the same Load your truck: In my truck, Leave for next trip, or Missing, and the waste number.
- Something left: PICKUP_TRIP. The job stays on the pickup list, the task and Hayley's email show only what is left ("Still waiting for pickup").
- Nothing left: PICKUP_DONE as before. Missing works as before (emails Jen and the PM), on either.

## Teardown order and box quick buttons

- Site lead teardown: waste first, then Equipment, then Materials.
- A single that a box opens into (SUT-05, with SUT-06 at 25) gets quick buttons. Boxes went out: None, About half (10 a box), Unopened boxes: 1, 2..., Type a number. An unopened box with an open one too asks "Is an opened box coming back too?" (No, About half of one +10, or type it). Singles went out: None, all used, or Type a number. What is not coming back is used on the job.
- Mob sheet lines matched to SUT-04 now go to SUT-05.

## Files

- netlify/functions/_wastepickup.mjs, _pickupalert.mjs, sync.mjs
- public/app.js, jobcalc.js, crew.js, pickup.js, pull.js, styles.css, sw.js (am-inv-v117)
- test/jen-dec-18.test.mjs (new, 14 checks); test/jen-dec-17 and training-feedback updated for the paged user read

## Tested

- 40 of 41 test files pass. cashflow-api.test.mjs fails the same way on main.
- Headless Chrome, stand-in data: box buttons (1 unopened + about half = 35 suits aside, 15 used), Sorting done, Load your truck (50 of 100 bags, NegAir in truck, rest left, porch), pickup list, driver takes the rest. No script errors.
- Not run against the live site.
