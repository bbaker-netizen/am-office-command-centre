# Changes 2026-12-15: Jen's email of 14 Dec (am-inv-v114)

Asked for by Jen, 14 December 2026 (teardown waste log, counts, job costing and training glitches).

## Office

- **Job search works.** Typing in the Jobs search did nothing: the screen holds its redraw while a box has something typed in it, and the search box was caught by that rule. `AM.render({ force: true })` now skips the hold for a search box. The search also looks at client and JobTread status, and finds finished jobs as well as open ones.
- **Finished jobs are found.** A job counts as finished if it is closed, or if its last word in the log is a DEMOB (nothing sent out after). Gorman Willa was finalized on 11 Dec and could not be found; the closed mark on the job record can be lost when two phones save the same job. Jobs now merge field by field (`mergeList` with `merge3` for jobs), so a closed mark and an office or JobTread change to the same job both stay.
- **On site right now** on every job: machines by unit number with when they went, then materials still out.
- **Fix an entry.** Jobs, open a job, "Every entry on this job": Remove (with a reason) or Put back. Materials, Edit, "Recent entries" does the same for counts and returns on one item. Removing writes a VOID (who, when, why); every count, job line, waste total and cost reads without it (`AMJobCalc.effective`, used by derive, pull list, job cost, waste and the server). History shows it struck through.
- **Duplicate jobs.** "Same job as another one" on a job merges a copy into the job kept (`job.mergedInto`). Everything logged on the copy reads as the job kept. The crew's New job now offers a job already on the list with the same name or address before making another.
- **Price on Materials, Edit.** "Price paid for one (unit)", with a price log (who, from, to). Changing it offers "Also re-cost what already went out at the old price" (`item.priceFixes`), so BAG-11 at the case price can be corrected on the jobs it went to.
- **"Comes back, it is a tool"** on Materials, Edit. Brooms, dust pans, shovels and the like are read as tools by name too.
- **Box and single on one count** panel on Materials: the pairs that are linked, and box and single lines that look like a pair, with "Link them". Linking adds the two counts together, so count the single once after.

## Pull list and Mobilize

- **Stars on the mob sheet.** Field names starting with * or a star are keyed without the stars, so they keep their match. The pull list shows the stars.
- **Sheet units against shelf units.** A sheet line counting rolls, each or suits, matched to a box, pulls the single if the box opens into one, otherwise the right part of a box (6 rolls of a box of 16 is 0.375 box). The line still counts in the sheet's unit (`sheetQty`). A sheet counting boxes matched to a single pulls box times how many in one.
- **Mobilize and the pull list talk.** A box line counts the singles sent through Mobilize. An unmatched line, or a guess that found nothing, takes what went out under a name close to its own. "Sent through Mobilize, not on a line yet" lists the rest with a line picker that saves the match.
- **Ladders.** Pick it off the list shows where each machine is. On a pull list machine line it shows only that kind of machine, in the shop first, and the ones out on jobs or not available greyed and not pickable.

## Teardown

- A trailer load needs a bag count, on a new load and on an edit. Bags without a trailer are still fine.
- Finalize demob asks for the waste log first. "No waste came off this job" is recorded (WASTE_NONE).
- Finalize demob flags tools with fewer back than went out. "They really are gone" is recorded (TOOL_SHORT) and shows in the office history.
- "was typed in, not scanned" now reads "went out typed in (picked off the list, not scanned)".

## Data Jen fixes in the app after this ships

- BGIS RCMP Cafeteria (26-20003): Remove the knife blade and poly knife returns.
- BAG-11: Edit, price for one bag, keep re-cost ticked.
- SUP-08 and CON-09, SUP-11 and CON-08: Link them on Materials, then Count CON-09 and CON-08.
- SUT-05 and SUT-06: rename SUT-05 as a single suit, link SUT-06 to it (25), count SUT-05.
- 12732 116st, Jussila: merge the two copies into one.

## Files

- public/jobcalc.js (effective, voidState, mergeMap; price fixes in jobCost; wasteOf takes the catalog)
- public/app.js (liveEvents, derive reads live events, demobbed, isTool, render force, jobs merged field by field)
- public/office.js, public/crew.js, public/pull.js, public/styles.css, public/sw.js (am-inv-v114)
- netlify/functions/_derive.mjs, _mobsync.mjs (starsOf), _wastepickup.mjs, command.mjs
- test/jen-dec-14.test.mjs (new, 12 checks)

## Tested

- 35 of 36 test files pass. cashflow-api.test.mjs fails the same way on main.
- Headless Chrome against stand-in data: job search (Gorman, Sonier), On site right now, Remove an entry, the pairs panel, price edit with re-cost, pull list with stars, sheet units (6 rolls to 0.375 box), Sent through Mobilize, the ladder pick list, trailer with no bags refused, finalize asking for waste. No script errors.
- Not run against the live site.
