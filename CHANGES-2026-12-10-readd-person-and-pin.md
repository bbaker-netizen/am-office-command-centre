# Adding a person back, and PINs that did not save (am-inv-v112)

2026-12-10

## What Jen saw
"I'm trying to add Nico to the inventory app and it won't save him and it won't allow his pin."

## Why
- Taking a person off the shop list writes a removal note so other phones do not put them back. The note was keyed on the spelling of the name and never expired.
- Anyone later added under that same spelling looked saved, then the next sync (within a minute) dropped them, and their PIN with them.
- Separate, smaller problem: somebody signed in with their own PIN who is not on OFFICE_USERS in Netlify can add a name, but the server throws away any PIN they set. The screen still said Saved.

## What changed
- public/office.js: Add clears any removal of that spelling and stamps the person with addedAt.
- public/app.js: a removal only takes out a row that existed before it. A row with a newer addedAt stays, even on a phone still holding the old removal.
- netlify/functions/sync.mjs: tells the phone when a PIN was not kept (pinsRefused). The phone says so plainly and does not show the PIN as issued.
- public/sw.js: am-inv-v112.
- test/readd-person.test.mjs: 8 checks. Fails on the old merge, passes now.

## Tests
- New test passes. All other test files pass except cashflow-api, which fails the same way before this change.

## After it is live
- Hard refresh office computers (Ctrl+Shift+R).
- Jen adds Nico again with the same spelling, then issues his PIN. If she gets "the PIN was not saved", she goes in through the command centre (Admin, then Shop) and issues it there.
