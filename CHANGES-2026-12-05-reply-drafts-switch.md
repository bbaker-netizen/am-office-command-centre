# Reply drafts switch - 2026-12-05 (am-inv-v110)

Jen asked for the half-hour sort to stop saving reply drafts into jen@amabatement.com.
Her JobTread replies never reach her Gmail thread, so the sort thought she had not
answered and drafted a reply anyway.

What changed
- My day has a new switch beside "Email me each check-in": "Save reply drafts in my Gmail".
- Off: the sort still runs every half hour, the My day list and email to-dos still fill,
  and nothing is written into the person's Gmail drafts. Drafting one reply by hand
  (the Draft button) still works.
- Everyone else stays on. Anyone listed in NO_AUTO_DRAFTS starts with it off.
  NO_AUTO_DRAFTS is optional in Netlify (comma separated emails). When it is not set,
  it is jen@amabatement.com. Set it to blank to start nobody off.
- The person's own switch wins once they touch it.
- Existing drafts are not touched.

Files: netlify/functions/assistant.mjs, public/command.html, public/sw.js, test/assistant.test.mjs.
Checks: 26 assistant checks pass (1 new). test/cashflow-api.test.mjs fails the same way on main before this change.

Deploy: merge, Netlify publishes. No new Netlify variable needed.
