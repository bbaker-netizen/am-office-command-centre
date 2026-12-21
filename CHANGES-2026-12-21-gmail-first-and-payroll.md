# Changes 2026-12-21: Gmail decides, emails as a count, safer drafts, payroll split fixes (v118)

Why: Craig and Amir were not using My day. Craig's midday list kept showing
emails he had already dealt with in Gmail, and nothing cleared until he
clicked Resolved on each one. Amir wanted a count he could click through to
Gmail, not the full list, and found drafts with wrong facts and the wrong
signature. Craig also reported on 18 Dec that the hours to cost code split
on the Payroll page was not pulling properly, and shared the Claude chat
where he still does it by hand for Danielle.

## Gmail decides (My day)

- An email that needs someone now clears from My day by itself once, in
  Gmail, they reply to it, forward it, archive it, delete it, or give it one
  of their own Done labels (Done, Handled, Dealt with). Reading or starring
  it does not clear it.
- The reason shows under Done today ("Archived in Gmail", "You replied in
  Gmail"). Undo brings the line back, and Gmail leaves it alone after that.
- Gmail is checked before every half-hour sort and check-in, when My day
  opens (at most every two minutes), and with the new Check Gmail now
  button.
- It only reads. It works with the read permission the inboxes already have,
  so nobody has to connect their inbox again.

## Emails as a count, and the short version of My day

- New setting, Show emails as a count that opens Gmail. On by default for
  Executive (Craig and Amir). My day shows one number and a button that opens
  exactly those emails in Gmail, in the right inbox. Email lines stay off
  the hit list and out of the check-ins. Anyone can switch back to the list.
- New short version of My day, on by default for Executive: emails, money,
  the hit list, jobs waiting to bill, meetings. Check-ins, sticky notes and
  the whole inbox sort sit behind Show everything. Everyone else keeps the
  full page.

## Safer drafts

- Reply drafts are off by default for Craig and Amir as well as Jen. A switch
  turned on before today no longer counts; turning it on again does.
- A draft is written from the whole conversation, not just the last email,
  and may only use facts written in it. Anything else goes in a [square
  bracket] to fill in.
- Any amount, job number or long number in a draft that the conversation
  does not contain is put in a [check: ...] bracket by the app, so Approve and
  send refuses it until the person has looked.
- Claude's sign-off is removed and the person's real Gmail signature goes on.

## Payroll split (Payroll page)

Compared with Craig's "Payroll hours by cost code" chat (Nov 4 to 18) and
the live JobTread timesheets for 28 Nov to 11 Dec (paid 18 Dec):

- Hours on TEST jobs (numbers starting 99-) are left out and listed. Tyler
  had 5 hours on TEST job 99-00009 that were counted as asbestos labour.
- The pay stubs decide who is on the hourly payroll. Someone with hours but
  no net pay typed, or someone paid with no hours (Byron), no longer stops
  the journal entry. Their pay stays in 67000 and is listed.
- When no QuickBooks accounts are chosen, or QuickBooks is not connected,
  the entry still shows, with A&M's labour accounts (51100, 53100, 54100,
  55100, 56100, 59100 and 67000), ready to key by hand. Posting from the app
  still needs the accounts chosen.
- The entry is dated on the pay date, as Craig does, not the period end.
- Salaried staff Craig named are left out by default: Amir Faiz, Patrick
  Brost, Edgar Brichaux, Do Hyun Kang, Dennis Vries, Brenda Williams.
  Settings saved before today get them added once.

Not changed, needs a decision: the app spreads net pay with overtime hours
weighted at 1.5 (Craig, 15 Nov). Craig's chat divides net pay by plain hours.
The two give slightly different splits when someone works overtime.

## Also

- test/cashflow-api.test.mjs had failed since 30 Nov because it used the real
  date and its stand-in invoice fell out of the week. The clock in the test
  is now pinned to 16 Nov. The cash flow page itself was not broken.

## Files

- netlify/functions/_gmail.mjs, _assist.mjs, assistant.mjs, _payroll.mjs, payroll.mjs
- public/command.html, public/sw.js, public/app.js (am-inv-v118)
- test/gmail-first.test.mjs (new, 14 checks), test/payroll-dec-21.test.mjs (new, 6 checks)
- test/assistant.test.mjs, test/estimator-mail.test.mjs (stand-in Gmail now returns labels, as Gmail does), test/cashflow-api.test.mjs (clock pinned)
