# Changes 2026-12-21: QuickBooks for Claude, payroll accounts by number (v119)

Why: Intuit's own Claude connector does not work for Canadian companies, so
Claude chats and skills lost QuickBooks. The command centre's own Intuit link
works (Bruce confirmed 21 Dec). Bruce also asked for the payroll accounts to
be set up for him.

## QuickBooks in the command centre's Claude connector

Four new read-only tools, offered only to people who see Money:

- money_summary: cash (QuickBooks or Craig's typed figure, whichever is newer),
  who owes us and who we owe by how late, profit and loss for the fiscal year
  to date, and working capital. It warns when the gross margin is overstated
  because wages sit in 67000.
- receivables: every customer with a balance, or each open invoice for a
  customer or a job or invoice number, with days late and holdback marked.
- payables: every supplier with a balance, or each open bill for a supplier,
  with days late.
- profit_and_loss: any dates (default fiscal year to date), every account
  line, or just the lines for one account.

They read through a new command centre part, /api/command?part=books
(view=invoices, bills or pl), Money access only, cached five minutes. Nothing
is posted, paid or changed. The sign-in page now lists this.

To use it in claude.ai: an Owner adds the custom connector once,
https://am-office-command-centre.netlify.app/mcp. Each person ticks Can ask
Claude on People and access and signs in with their command centre password.

## Payroll accounts found by number

Any labour account not chosen under Payroll settings is now found in
QuickBooks by its number: 51100 Demo, 53100 Asbestos, 54100 Lead, 55100
Mould, 56100 Sampling, 59100 Mitigation, and 67000 for the money coming out.
A choice made by hand still wins. With this, the journal entry can be
posted from the Payroll page without setting anything up first. The account
list is kept six hours. If QuickBooks cannot be read, the entry still shows
with the numbers, to key by hand.

## Files

- netlify/functions/command.mjs (books part), mcp.mjs (four tools), _payroll.mjs (autoAccounts), payroll.mjs
- public/command.html (Payroll settings wording), public/sw.js, public/app.js (am-inv-v119)
- test/books-for-claude.test.mjs (new, 9 checks). 42 of 42 test files pass.
