/* Payroll split, 21 Dec 2026: matching the run Craig still does by hand in
   Claude for Danielle. Names here are made up, except the salaried staff
   names that are the defaults in the app.
   Run: node --import ./test/support/use-fake-blobs.mjs test/payroll-dec-21.test.mjs */
import { strict as assert } from "node:assert";
import { buildReport, buildJournal, periodFor, withDefaults, payDateOf, isTestJob, DEFAULT_ACCOUNTS } from "../netlify/functions/_payroll.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const job = (number, type, branch = "Edmonton") => ({ number, name: "Job " + number, location: { city: "Edmonton" }, customFieldValues: { nodes: [{ customField: { name: "Job Type" }, value: type }, { customField: { name: "Estimating branch" }, value: branch }] } });
const e = (name, mins, j, type = "Regular", code = "53100") => ({ minutes: mins, type, endedAt: "x", isApproved: true, user: { name }, job: j, costItem: { costCode: { number: code } } });
const p = periodFor("2026-11-28", {});
assert.equal(p.start, "2026-11-28"); assert.equal(p.end, "2026-12-11"); assert.equal(payDateOf(p.end), "2026-12-18");
ok("the period 28 Nov to 11 Dec is paid Friday 18 Dec");

const asb = job("26-20234", "Asbestos Abatement"), demo = job("26-20345", "Demolition Services"), market = job("26-00109", "Mitigation"), test = job("99-00009", "Asbestos Abatement");
const shop = { number: "26-00000", name: "General Shop (Overhead)", location: { city: "Edmonton" }, customFieldValues: { nodes: [] } };
const entries = [
  e("Terry Hourly", 60 * 60, asb), e("Terry Hourly", 10 * 60, asb, "Overtime"), e("Terry Hourly", 5 * 60, test), e("Terry Hourly", 5 * 60, shop, "Regular", "51100"),
  e("Dana Hourly", 40 * 60, demo, "Regular", "51100"), e("Dana Hourly", 20 * 60, market, "Regular", "53100"),
  e("Jen Office", 0, shop), e("Amir Faiz", 6 * 60, asb), e("Pat Temp (Aces)", 30 * 60, asb, "Abatement temp rate")
];
const r = buildReport(entries, {}, p);
assert.deepEqual(r.employees.map(x => x.name), ["Dana Hourly", "Jen Office", "Terry Hourly"]);
assert.deepEqual(r.testJobs, [{ person: "Terry Hourly", job: "99-00009", jobName: "Job 99-00009", hours: 5 }]);
assert.equal(r.totals.byBucket["Asbestos Edmonton"], 70, "TEST job hours are not asbestos labour");
assert.equal(r.totals.byBucket["Restoration Edmonton"], 20, "Alberta Farmers Market stays mitigation whatever cost code the crew booked");
assert.ok(r.leftOut.find(x => x.name === "Amir Faiz" && x.reason === "Salaried"));
assert.equal(r.tempHours, 30);
ok("TEST job hours are left out and listed; salaried Amir is left out; agency temps apart; the market job is mitigation");

const j = buildJournal(r, { "Terry Hourly": "2000", "Dana Hourly": "1500", "Byron Paid": "1200" }, {});
assert.equal(j.errors.length, 0, j.errors.join(" "));
assert.equal(j.keyable, true); assert.equal(j.ok, false, "no QuickBooks accounts chosen, so it cannot be posted from the app"); assert.equal(j.needsAccounts, true);
assert.ok(/key this entry into QuickBooks by hand/.test(j.postNote));
assert.ok(j.warnings.some(w => /Byron Paid was paid but has no hours/.test(w)));
assert.ok(!j.warnings.some(w => /Jen Office/.test(w)), "nobody is nagged about someone with no hours and no pay");
assert.ok(j.warnings.some(w => /TEST job 99-00009/.test(w)));
assert.ok(j.stays.find(x => x.name === "Byron Paid" && x.amount === 1200));
assert.ok(j.stays.find(x => x.name === "Terry Hourly" && x.why === "Shop and office time"));
assert.deepEqual(j.lines.map(l => [l.accountName, l.posting]), [[DEFAULT_ACCOUNTS.Demolition, "Debit"], [DEFAULT_ACCOUNTS.Asbestos, "Debit"], [DEFAULT_ACCOUNTS.Restoration, "Debit"], ["67000 Payroll Expenses", "Credit"]]);
const dr = j.lines.filter(l => l.posting === "Debit").reduce((s, l) => s + Math.round(l.amount * 100), 0);
assert.equal(dr, Math.round(j.lines.at(-1).amount * 100), "the entry balances");
assert.equal(j.payload.TxnDate, "2026-12-18"); assert.equal(j.payDate, "2026-12-18");
const shopPart = j.stays.filter(x => x.why === "Shop and office time").reduce((s, x) => s + x.amount, 0);
assert.equal(Math.round((j.moved + shopPart) * 100), 350000, "moved plus shop time adds back to the net pay of the people with hours");
ok("net pay typed for some people builds the entry anyway: Byron's pay and shop time stay in 67000, the entry shows A&M's labour accounts, balances, and is dated on the pay date");

const mapped = buildJournal(r, { "Terry Hourly": "2000", "Dana Hourly": "1500" }, { map: { "Asbestos Edmonton": { accountId: "53" }, "Demolition Edmonton": { accountId: "51" }, "Restoration Edmonton": { accountId: "59" } }, credit: { accountId: "67" } });
assert.equal(mapped.ok, true); assert.equal(mapped.postNote, "");
ok("with the accounts chosen it can be posted from the app as before");

const other = buildJournal(buildReport([e("Terry Hourly", 600, { number: "26-00001", name: "After Hours", customFieldValues: { nodes: [] } }, "Regular", "")], {}, p), { "Terry Hourly": "300" }, {});
assert.ok(other.errors[0].includes("no labour account"));
ok("hours on a job with no Job Type and no cost code are named, so the job can be fixed");

assert.ok(isTestJob("99-00001") && !isTestJob("26-00099"));
const old = withDefaults({ leaveOut: { "Ryan Mirandilla": "Salaried" } });
assert.equal(old.leaveOut["Amir Faiz"], "Salaried");
const chosen = withDefaults({ leaveOut: { "Ryan Mirandilla": "Salaried" }, leaveOutChecked: true });
assert.equal(chosen.leaveOut["Amir Faiz"], undefined);
ok("settings saved before 21 Dec get the salaried staff added once; after the office saves the list, it is exactly what they chose");

console.log(`\n${n} payroll checks for 21 Dec pass`);
