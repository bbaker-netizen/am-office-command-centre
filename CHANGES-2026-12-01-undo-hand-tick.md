# Changes 2026-12-01: undo a hand tick on the pull list (am-inv-v106)

Asked for by Jen, 1 December 2026 (reply to v105): "When an item isn't in the app and I tick it off by hand, I need to be able to undo it and set it back to not pulled if I made a mistake."

## 1. Undo is a real button now
- A ticked line shows a plain **Undo** button, not the small underlined link it had in v105.
- On a line not kept in the app it reads **Undo, not pulled**, and the line says **Ticked off by hand** (the button before it reads **Tick off by hand**).
- Undo also shows on a machine line part way through being scanned, so one wrong scan can be taken back.
- Undo only works until the job is sent. After Send to job the line is out on the job and comes back through Tear down, as before.
- The message after Undo only says to put it back on the shelf when it was a shop item.

## 2. Clear a wrong "tick it off by hand" match
- Change on a matched line now has **Clear the match (back to not matched)**. The line goes back to the app's guess, or to not matched.
- Guesses are unchanged (Jen: they help check box vs single SKU).

## Files
- public/pull.js, public/sw.js (VERSION am-inv-v106), test/pull-undo.test.mjs (new).

## Tested
- New test/pull-undo.test.mjs, 7 checks, runs the real pull.js: tick by hand, Undo back to not pulled, tick again, shop item undo message, Clear the match.
- 28 of 30 test files pass. assistant.test.mjs and cashflow-api.test.mjs fail the same way on main without this change.
- Not run against the live site.
