/* QuickBooks for Claude, and payroll accounts filled by number (2026-12-21).
   Intuit's own Claude connector does not work for Canadian companies, so
   Claude reads A&M's books through the command centre's connector. Stand-in
   QuickBooks; names are made up.
   Run: node --import ./test/support/use-fake-blobs.mjs test/books-for-claude.test.mjs */
import { strict as assert } from "node:assert";
import { getStore } from "@netlify/blobs";
import { ACCOUNTS } from "../netlify/functions/_accounts.mjs";
import { signToken } from "../netlify/functions/_auth.mjs";
import { autoAccounts, withDefaults, buildReport, buildJournal, periodFor } from "../netlify/functions/_payroll.mjs";
import { moneyTool, toolsFor } from "../netlify/functions/mcp.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };

/* ------------------------------------------- payroll accounts by number */
const qboAccounts = [
  { Id: "51", Name: "Demo Labour COS", AcctNum: "51100", AccountType: "Cost of Goods Sold" },
  { Id: "53", Name: "Asbestos Labour COS", AcctNum: "53100", AccountType: "Cost of Goods Sold" },
  { Id: "531", Name: "53100 old copy", AcctNum: "", AccountType: "Expense" },
  { Id: "54", Name: "54100 Lead Labour COS", AcctNum: "", AccountType: "Cost of Goods Sold" },
  { Id: "55", Name: "Mould Labour COS", AcctNum: "55100", AccountType: "Cost of Goods Sold" },
  { Id: "56", Name: "Sampling Labour COS", AcctNum: "56100", AccountType: "Cost of Goods Sold" },
  { Id: "59", Name: "Mitigation Labour COS", AcctNum: "59100", AccountType: "Cost of Goods Sold" },
  { Id: "67", Name: "Payroll Expenses", AcctNum: "67000", AccountType: "Expense" },
  { Id: "99", Name: "Old Asbestos", AcctNum: "53100", AccountType: "Cost of Goods Sold", Active: false }
];
const chosenByHand = withDefaults({ map: { "Asbestos Edmonton": { accountId: "777", accountName: "Picked by hand" } } });
const auto = autoAccounts(chosenByHand, qboAccounts);
assert.equal(auto.map["Asbestos Edmonton"].accountId, "777", "a choice made by hand wins");
assert.equal(auto.map["Asbestos Calgary"].accountId, "53", "by account number, cost of sales first, inactive ignored");
assert.equal(auto.map["Demolition Edmonton"].accountName, "51100 Demo Labour COS");
assert.equal(auto.map["Lead Edmonton"].accountId, "54", "an account named with its number also matches");
assert.equal(auto.map["Restoration Edmonton"].accountId, "59");
assert.equal(auto.map["Other Edmonton"], undefined, "Other has no labour account");
assert.equal(auto.credit.accountId, "67"); assert.equal(auto.credit.accountName, "67000 Payroll Expenses");
ok("labour accounts 51100 to 59100 and 67000 are picked from QuickBooks by number; a hand choice wins; Other stays empty");

const job = (number, type) => ({ number, name: "Job " + number, location: { city: "Edmonton" }, customFieldValues: { nodes: [{ customField: { name: "Job Type" }, value: type }] } });
const p = periodFor("2026-11-28", {});
const rep = buildReport([{ minutes: 600, type: "Regular", endedAt: "x", isApproved: true, user: { name: "Terry Hourly" }, job: job("26-20234", "Asbestos Abatement"), costItem: { costCode: { number: "53100" } } }], {}, p);
const j = buildJournal(rep, { "Terry Hourly": "250" }, autoAccounts(withDefaults({}), qboAccounts));
assert.equal(j.ok, true, j.errors.join(" ") + j.postNote);
assert.deepEqual(j.payload.Line.map(l => [l.JournalEntryLineDetail.PostingType, l.JournalEntryLineDetail.AccountRef.value, l.Amount]), [["Debit", "53", 250], ["Credit", "67", 250]]);
ok("with the accounts found by number, the entry can be posted from the app without setting anything up");

/* ------------------------------------------- QuickBooks tools for Claude */
const s = getStore({ name: "am-inventory", consistency: "strong" });
const base = { pw: "x", pwv: "1", active: true, level: "admin", claude: true };
await s.setJSON(ACCOUNTS, { accounts: {
  o1: { ...base, id: "o1", name: "Owen Owner", email: "owner@example.test", areas: ["office", "money", "field", "assistants"], assistant: "exec" },
  e1: { ...base, id: "e1", name: "Esti Mator", email: "est@example.test", areas: ["office", "assistants"], level: "edit", assistant: "estimator" } }, settings: { idleHours: 8 } });
await s.setJSON("qbo-tokens", { access_token: "q", refresh_token: "r", realmId: "1", expires_at: Date.now() + 3600000, savedAt: new Date().toISOString() });
process.env.QBO_CLIENT_ID = "id"; process.env.QBO_CLIENT_SECRET = "secret"; process.env.QBO_REDIRECT_URI = "https://am.test/api/qbo?action=callback";

const cols = titles => ({ Column: titles.map(t => ({ ColTitle: t })) });
const row = (...v) => ({ ColData: v.map(x => ({ value: String(x) })) });
const section = (group, label, rows, total) => ({ type: "Section", group, Header: { ColData: [{ value: label }, { value: "" }] }, Rows: { Row: rows }, Summary: { ColData: [{ value: "Total " + label }, { value: String(total) }] } });
const agingCols = cols(["", "Current", "1 - 30", "31 - 60", "61 - 90", "91 and over", "Total"]);
const reports = {
  AgedReceivables: { Columns: agingCols, Rows: { Row: [row("Northwind Builders", 1000, 2000, 0, 0, 500, 3500), row("Southgate Reno", 800, 0, 0, 0, 0, 800), { group: "GrandTotal", Summary: { ColData: [] } }] } },
  AgedPayables: { Columns: agingCols, Rows: { Row: [row("Air Testing Co", 0, 1500, 1500, 0, 3000, 6000), row("Bin Rentals", 400, 0, 0, 0, 0, 400)] } },
  AgedReceivableDetail: { Columns: cols(["Date", "Transaction Type", "Num", "Customer", "Due Date", "Amount", "Open Balance"]), Rows: { Row: [
    row("2026-10-01", "Invoice", "PRO-26-00109P1", "Northwind Builders", "2026-10-31", 2500, 2000),
    row("2026-11-30", "Invoice", "PRO-26-00109HB", "Northwind Builders", "2026-12-30", 500, 500),
    row("2026-12-01", "Invoice", "PRO-26-00200", "Southgate Reno", "2026-12-31", 800, 800)] } },
  AgedPayableDetail: { Columns: cols(["Date", "Transaction Type", "Num", "Vendor", "Due Date", "Amount", "Open Balance"]), Rows: { Row: [
    row("2026-08-01", "Bill", "AT-1", "Air Testing Co", "2026-08-31", 3000, 3000), row("2026-12-10", "Bill", "BR-9", "Bin Rentals", "2027-01-09", 400, 400)] } },
  ProfitAndLoss: { Columns: cols(["", "Total"]), Rows: { Row: [
    section("Income", "Income", [row("40000 Sales", 10000)], 10000),
    section("COGS", "Cost of Goods Sold", [row("53100 Asbestos Labour COS", 1000), row("52000 Subcontractors", 3000)], 4000),
    { group: "GrossProfit", Summary: { ColData: [{ value: "Gross Profit" }, { value: "6000" }] } },
    section("Expenses", "Expenses", [section(null, "67000 Payroll Expenses", [row("67000 Payroll Expenses", 2500)], 2500)], 2500)] } },
  BalanceSheet: { Columns: cols(["", "Total"]), Rows: { Row: [
    section("CurrentAssets", "Current Assets", [section("BankAccounts", "Bank Accounts", [row("BMO Chequing", -5000)], -5000), section("AR", "Accounts Receivable", [row("Accounts Receivable (A/R)", 4300)], 4300)], 20000),
    section("CurrentLiabilities", "Current Liabilities", [section("AP", "Accounts Payable", [row("Accounts Payable (A/P)", 6400)], 6400)], 16000)] } }
};
let asked = [];
globalThis.fetch = async (url) => {
  const u = String(url), j = b => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
  if (u.includes("quickbooks.api.intuit.com")) {
    asked.push(u);
    const m = u.match(/reports\/(\w+)/); if (m) return j(reports[m[1]] || {});
    if (u.includes("/query")) return j({ QueryResponse: {} });
  }
  throw new Error("unexpected " + u);
};
const tok = async a => signToken(s, { k: "acct", a, v: "1", t: Date.now(), m: 0 });
const T = await tok("o1");

assert.deepEqual(toolsFor({ areas: ["office", "assistants"], level: "edit" }).filter(t => ["money_summary", "receivables", "payables", "profit_and_loss"].includes(t.name)), []);
assert.equal(toolsFor({ areas: ["money"], level: "edit" }).filter(t => ["money_summary", "receivables", "payables", "profit_and_loss"].includes(t.name)).length, 4);
ok("only people who see Money are offered the QuickBooks tools");
await assert.rejects(moneyTool("money_summary", {}, await tok("e1")), /not in your section/);
ok("and the command centre refuses them to anyone else even if asked directly");

const sum = await moneyTool("money_summary", {}, T);
assert.equal(sum.receivables.total, 4300); assert.equal(sum.receivables.late, 2500); assert.equal(sum.receivables.worstLate[0].customer, "Northwind Builders");
assert.equal(sum.payables.total, 6400); assert.equal(sum.payables.late, 6000); assert.equal(sum.payables.worstLate[0].over90, 3000);
assert.equal(sum.profitAndLossYearToDate.income, 10000); assert.equal(sum.profitAndLossYearToDate.grossMarginPercent, 60);
assert.match(sum.profitAndLossYearToDate.warning, /overstated/);
assert.equal(sum.cash.amount, -5000); assert.equal(sum.cash.from, "QuickBooks");
assert.equal(sum.balanceSheet.workingCapital, 4000);
ok("money summary: who owes us and who we owe by lateness, the year so far, cash and working capital, with the overstated margin warning");

const inv = await moneyTool("receivables", { invoice: "26-00109" }, T);
assert.equal(inv.count, 2); assert.equal(inv.totalOpen, 2500);
assert.equal(inv.invoices.find(x => x.number === "PRO-26-00109HB").holdback, true);
assert.ok(inv.invoices[0].daysLate > 40, "oldest first, with days late");
const late = await moneyTool("receivables", { customer: "southgate", late_only: true }, T);
assert.equal(late.count, 0);
const cust = await moneyTool("receivables", {}, T);
assert.deepEqual(cust.customers.map(x => x.name), ["Northwind Builders", "Southgate Reno"]);
ok("receivables: by customer, or each open invoice for a job number with days late and holdback marked");

const bills = await moneyTool("payables", { supplier: "air testing" }, T);
assert.equal(bills.count, 1); assert.equal(bills.bills[0].number, "AT-1"); assert.ok(bills.bills[0].daysLate > 100);
ok("payables: each open bill for a supplier, with days late");

const pl = await moneyTool("profit_and_loss", { start: "2026-04-01", end: "2026-12-21", account: "53100" }, T);
assert.equal(pl.start, "2026-04-01"); assert.equal(pl.end, "2026-12-21"); assert.equal(pl.grossProfit, 6000);
assert.deepEqual(pl.lines, [{ account: "53100 Asbestos Labour COS", amount: 1000 }]);
assert.ok(asked.some(u => u.includes("start_date=2026-04-01") && u.includes("end_date=2026-12-21")));
ok("profit and loss for any dates, with each account line, narrowed to one account when asked");

assert.ok(asked.every(u => !/journalentry|\/bill\b|payment/i.test(u)), "nothing was posted");
ok("all of it only reads QuickBooks");

console.log(`\n${n} QuickBooks-for-Claude checks pass`);
