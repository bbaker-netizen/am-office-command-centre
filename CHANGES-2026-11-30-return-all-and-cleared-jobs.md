# Changes 2026-11-30: Return all, cleared jobs off the main page (am-inv-v104)

Asked for by Jen, 30 November 2026 (two emails to Bruce, "Inventory app").

## 1. Return all on a mobilization
- Tear down, open a job: a **Return all N to the shelf** button sits above the list whenever anything is out.
- One plain question first ("Put everything back on the shelf?"), then every line goes back in one batch: machines back to the shop, materials back on the shelf in full, nothing charged to the job.
- Saved as ordinary RETURN movements marked "return all", so the history reads the same as tapping each one.
- For a job that was subcontracted or called off. Anything used or broken is still done line by line.
- Files: public/crew.js, public/styles.css

## 2. Cleared jobs come off Out right now
- The main page list now shows only jobs with gear still out. A job drops off the moment everything on it is back.
- The count reads "jobs with gear out" instead of "jobs open".
- A cleared job is not lost. Tear down still lists it, so the demob can be finalized.
- **Mobilize again to the same address:** the Mobilize job search always shows, and typing finds cleared and closed jobs too ("cleared, tap to mobilize again"). Picking a closed job opens it again and keeps a note of when it was closed and who reopened it.
- Files: public/crew.js

## Version
- public/sw.js VERSION am-inv-v104.

## Tested
- 26 of 27 test files pass (run with `--import ./test/support/use-fake-blobs.mjs`). cashflow-api.test.mjs fails the same way before and after this change.
- Headless browser at phone width with stand-in data: the cleared job is off the home list, the live job stays, Mobilize search finds a closed job and reopens it, Return all empties a job with a machine and three rolls of poly and the home list then reads "Nothing is out". No script errors.
- Not run against the live site.
