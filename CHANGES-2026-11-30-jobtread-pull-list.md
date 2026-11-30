# Changes 2026-11-30: JobTread into the shop, pull lists (am-inv-v105)

Asked for by Jen, 30 November 2026 ("Inventory app", answers to Bruce's questions).

## 1. Jobs and statuses come from JobTread
- New check every 15 minutes, 7:00 to 5:30 weekdays (netlify/functions/mob-sync.mjs), plus "Check JobTread now" on Coming up for the office.
- A job comes into the shop at **Estimate Awarded - Assign PM** (through Loose Ends), with its number, name, address and job type. Nothing before awarded.
- Its JobTread status rides on the job and keeps updating through every later status, using the same list as the "JobTread job stages - who moves the status" sheet (Nov 2026).
- Coming up drops a job once JobTread says Job Complete by A&M or later. Out right now flags a job JobTread says is done but still has gear out.
- Matching: the shop's link first, then the Inventory Job ID field, then the job number. Never by address (Victorian Arms and Frost share one).
- Read only on JobTread. Only the JobTread fields of a shop job are written; nothing a phone owns (closed, strike, preMob).
- Files: netlify/functions/_mobsync.mjs, netlify/functions/mob-sync.mjs, netlify/functions/jobtread.mjs

## 2. Shop / DOP task gives the pull date and who pulls
- Watched by task type "Shop / DOP", not by name, so a split into two tasks still feeds the app.
- Pull date = the next unfinished Shop / DOP task. Who pulls = the people assigned to it (both, if split).

## 3. Mob sheets load as a pull list
- Every form named "Mob sheet..." on the job (Standard 1 to 3, Mitigation 1 to 2, Extras). Newest of each form counts.
- Each line: item, count and unit from the sheet. The write-in box shows as "Also asked for".
- Each line is matched to a shop item once (remembered for every job in settings.mobMap). Until then the app shows a careful guess, marked "a guess, check it". Tools not kept in the app can be marked "tick it off by hand".
- Equipment is a count: "Scan it" picks the actual unit at the shelf, and it must be in the matched group.

## 4. Coming up turns red, Pulled and ready, Send to job
- The Coming up tile and the job card go red while lines are waiting to be pulled. A job whose prep day has passed and is still waiting stays on, marked late.
- "Pulled and ready" holds the item for the job (PULL event). Undo puts it back to waiting.
- Scanning a held machine for another job asks first: take it for this job, or leave it (Jen: warn, not block). Materials held for another job get a warning when the shelf would run short.
- "Mobilize, send to job" signs everything pulled out to the job as ordinary ISSUE movements. "Send what is pulled" for a partial load, after one question.
- Files: public/pull.js (new), public/crew.js, public/shop.html, public/styles.css, public/sw.js

## Version
- public/sw.js VERSION am-inv-v105.

## Tested
- New test/mobsync.test.mjs (10 checks), using the real Oliver Ridge sheet (26-20006).
- 27 of 28 test files pass. cashflow-api.test.mjs fails the same way before this change.
- The JobTread queries were run against the live account (Request Entity Too Large sorted with small pages).
- Headless phone check with stand-in data: red tile, pull list, guessed matches, tick off by hand, scan a NegAir, hold warning on Mobilize, Send to job (3 lines out, hold cleared, no longer red). No script errors.
- Not run against the live site.

## After deploy
- The first check brings in every job from Estimate Awarded to Loose Ends (about 60 today), so the Mobilize job list grows.
- A job started in the shop by hand with no job number on it is not matched. Link it the usual way in the office.
