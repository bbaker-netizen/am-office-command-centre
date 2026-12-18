/* Jen, 11 Dec 2026 training feedback: matches lost when several phones save at
   once, the waste log (edit, normal or heavy, the JobTread pickup task and the
   dispatch email), needs cleaning, the shelf count with pulled stock off it,
   and shop material costed to the job.
   Run: node --import ./test/support/use-fake-blobs.mjs test/training-feedback.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getStore } from "@netlify/blobs";
import "../public/jobcalc.js";
import { wastePickup, pickTask, dispatchMessage, TASK_NAME } from "../netlify/functions/_wastepickup.mjs";
import { deriveShop } from "../netlify/functions/_derive.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const C = globalThis.AMJobCalc;

/* ---- 1. two phones matching at once keep both matches */
const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const grab = re => { const m = re.exec(src); if (!m) throw new Error("not found " + re); return m[0]; };
const ctx = vm.createContext({});
vm.runInContext([
  "const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);",
  "const CATALOG_LISTS = [];",
  "function mergeTombstones() { return {}; }",
  grab(/function mergeCatalog[\s\S]*?\n}\n/),
  "this.mergeCatalog = mergeCatalog;"
].join("\n"), ctx);
const base = { settings: { mobMap: { A: { itemId: "X" } }, bagsPerBin: 600 } };
const server = { settings: { mobMap: { A: { itemId: "X" }, B: { itemId: "POL-01" } }, bagsPerBin: 600 } };   // Max saved B
const mine = { settings: { mobMap: { A: { itemId: "X" }, C: { group: "Large NegAir" } }, bagsPerBin: 600 } };   // Jake matched C
let m = ctx.mergeCatalog(mine, server, base);
assert.deepEqual(Object.keys(m.settings.mobMap).sort(), ["A", "B", "C"]); ok("Jake's match and Max's match both survive the merge");
m = ctx.mergeCatalog({ settings: { mobMap: {}, bagsPerBin: 600 } }, server, base);
assert.ok(!m.settings.mobMap.A && m.settings.mobMap.B); ok("a match cleared on this phone stays cleared, the other phone's stays");
m = ctx.mergeCatalog({ settings: { ...base.settings, bagsPerBin: 500 } }, server, base);
assert.equal(m.settings.bagsPerBin, 500); assert.ok(m.settings.mobMap.B); ok("one setting changed here wins without wiping the rest");
assert.deepEqual(ctx.mergeCatalog(mine, server, null).settings, server.settings); ok("no baseline: the office's settings stand, as before");

/* ---- 2. waste: edit, normal or heavy, the task text */
const ev = [
  { id: "w1", type: "WASTE", jobId: "J1", bags: 20, trailers: 0, stream: "asbestos", at: "2026-12-11T10:00:00Z", by: "Nico" },
  { id: "w2", type: "WASTE", jobId: "J1", bags: 10, trailers: 0.5, stream: "clean", weight: "heavy", at: "2026-12-11T11:00:00Z", by: "Jerry" },
  { id: "w3", type: "WASTE", jobId: "J1", bags: 5, stream: "asbestos", at: "2026-12-11T11:30:00Z", by: "Nico" },
  { id: "x", type: "WASTE", jobId: "J2", bags: 99, at: "2026-12-11T11:00:00Z" }
];
let w = C.wasteOf(ev, "J1");
assert.equal(w.totals.asbestos.bags, 25); assert.equal(w.totals.clean.bags, 10); assert.equal(w.totals.clean.heavy, true); assert.equal(w.totals.asbestos.heavy, false);
ok("asbestos and clean demo counted apart, heavy only where it was marked");
ev.push({ id: "e1", type: "WASTE_EDIT", wasteId: "w1", jobId: "J1", bags: 18, trailers: 0, stream: "clean", weight: "normal", at: "2026-12-11T12:00:00Z", by: "Nico" });
ev.push({ id: "e2", type: "WASTE_EDIT", wasteId: "w3", jobId: "J1", remove: true, at: "2026-12-11T12:01:00Z", by: "Nico" });
w = C.wasteOf(ev, "J1");
assert.equal(w.totals.asbestos.bags, 0); assert.equal(w.totals.clean.bags, 28); assert.equal(w.loads.length, 2);
ok("an edit switches the type and the count, and a load logged by mistake comes off");
assert.equal(w.loads.find(l => l.id === "w1").edits[0].was.stream, "asbestos"); ok("the edit keeps what it was before");
const text = C.wasteTaskText(w, "Dec 11, 2026");
assert.match(text, /Clean demo: 28 bags, 0.5 trailer loads\. part HEAVY/); assert.doesNotMatch(text, /Asbestos:/);
assert.doesNotMatch(text, /Nico|Jerry|\$/); ok("the task says type, counts and heavy, with no names and no money (whole crew reads tasks)");
const merged = C.mergeTaskDescription("Shop by 9AM", text);
assert.match(merged, /^Shop by 9AM\n\n---/); ok("a person's words on the task are kept");
const again = C.mergeTaskDescription(merged, C.wasteTaskText(C.wasteOf([], "J1"), ""));
assert.match(again, /^Shop by 9AM/); assert.equal((again.match(/Waste on this job/g) || []).length, 1); assert.match(again, /No waste logged/);
ok("updating replaces the app's block, never stacks a second one");

/* ---- 3. the pickup task in JobTread and the email to dispatch */
assert.equal(pickTask([{ name: "Site Work" }, { name: "Garbage pick up", progress: 1 }, { name: "Bin removal or garbage back to shop", progress: 0 }]).name, TASK_NAME);
assert.equal(pickTask([{ name: "Pick up garbage" }]).name, "Pick up garbage"); assert.equal(pickTask([{ name: "Site Work" }]), null);
ok("finds the template's task first, then any garbage task, open ones first");

const s = getStore({ name: "am-inventory", consistency: "strong" });
await s.setJSON("catalog", { jobs: [{ id: "J1", jobtreadId: "JT1", number: "26-20105", name: "Karl Hager", address: "1 St" }, { id: "J9", name: "Night job" }] });
await s.setJSON("ev-index", { months: ["ev-2026-12"] });
/* Since 17 Dec dispatch hears from a load only once the site lead teardown is done. */
await s.setJSON("ev-2026-12", { events: ev.concat([{ id: "td1", type: "TEARDOWN_DONE", jobId: "J1", items: [] }, { id: "td9", type: "TEARDOWN_DONE", jobId: "J9", items: [] }]) });
const calls = [];
const members = [{ id: "M1", user: { name: "Hayley Smith" }, role: { name: "Office Administrator" } }, { id: "M2", user: { name: "Maxim" }, role: { name: "Shop" } }];
let tasks = [{ id: "T1", name: "Bin removal or garbage back to shop", description: "Day 5, with teardown.", progress: 0, assignedMemberships: { nodes: [{ id: "M2" }] } }];
const pave = async q => {
  calls.push(q);
  /* Since 18 Dec users are read on their own, 100 a page. */
  if (q.organization && q.organization.memberships) return { organization: { memberships: { nodes: members } } };
  if (q.job) return { job: { id: "JT1", number: "26-20105", tasks: { nodes: tasks } }, organization: { memberships: { nodes: members }, taskTypes: { nodes: [{ id: "TT9", name: "Demobilization" }] } } };
  if (q.createTask) return { createTask: { createdTask: { id: "NEW" } } };
  return {};
};
const mails = [];
let r = await wastePickup(s, [ev[4]], { pave, organizationId: "ORG", send: async x => mails.push(x), env: { WASTE_DISPATCH_EMAIL: "dispatch@amabatement.com" } });
const up = calls.find(q => q.updateTask).updateTask.$;
assert.equal(up.id, "T1"); assert.deepEqual(up.assignedMembershipIds.sort(), ["M1", "M2"]);
assert.match(up.description, /^Day 5, with teardown\.\n\n--- Waste on this job/); ok("the existing task is filled in, Maxim stays on it and Hayley is added");
assert.equal(mails.length, 1); assert.equal(mails[0].to, "dispatch@amabatement.com");
assert.match(mails[0].text, /Logged by: Nico/); assert.match(mails[0].text, /Clean demo: 28 bags, 0.5 trailer loads, HEAVY/); assert.match(mails[0].subject, /HEAVY/);
assert.match(mails[0].text, /changed in the inventory app/); ok("dispatch is emailed the type, counts, heavy and who logged it");

calls.length = 0; tasks = [];
r = await wastePickup(s, [ev[0]], { pave, organizationId: "ORG", send: async () => {}, env: { WASTE_DISPATCH_NAME: "Hayley", WASTE_DISPATCH_EMAIL: "d@x.com" } });
const cr = calls.find(q => q.createTask).createTask.$;
assert.equal(cr.name, TASK_NAME); assert.equal(cr.taskTypeId, "TT9"); assert.deepEqual(cr.assignedMembershipIds, ["M1"]); assert.equal(r.jobs[0].action, "created");
ok("no garbage task on the job: one is made, Demobilization, Hayley on it");

calls.length = 0; mails.length = 0;
r = await wastePickup(s, [ev[0]], { pave, organizationId: "ORG", send: async x => mails.push(x), env: { WASTE_DISPATCH_NAME: "Nobody Here", WASTE_DISPATCH_EMAIL: "d@x.com" } });
assert.deepEqual(calls.find(q => q.createTask).createTask.$.assignedMembershipIds, []); assert.match(mails[0].text, /Nobody called "Nobody Here" is a JobTread user/);
ok("dispatcher not in JobTread: the task is still filled in and the email says so");

mails.length = 0;
r = await wastePickup(s, [{ id: "z", type: "WASTE", jobId: "J9", bags: 3 }], { pave, organizationId: "ORG", send: async x => mails.push(x), env: { WASTE_DISPATCH_EMAIL: "d@x.com" } });
assert.equal(r.jobs[0].skipped, "not linked"); assert.match(mails[0].text, /not linked to JobTread/); ok("a job not in JobTread yet still gets dispatch an email");

r = await wastePickup(s, [ev[0]], { pave: async () => { throw new Error("JobTread said: down"); }, organizationId: "ORG", send: async x => mails.push(x), env: { WASTE_DISPATCH_EMAIL: "d@x.com" } });
assert.match(r.jobs[0].error, /down/); assert.match(mails[mails.length - 1].text, /Book it from this email/); ok("JobTread down: nothing throws, dispatch is emailed to book it");
assert.ok((await s.get("waste-pickup", { type: "json" })).J1); ok("what it did is kept for Settings, Problems phones hit");

/* ---- 4. needs cleaning, and a count that leaves pulled stock off the shelf */
const cat = { units: [{ id: "NEG-1", name: "NegAir" }], stock: [{ id: "POL-01", name: "Poly", price: 80, budgetLine: "Poly, 6 mil, roll" }, { id: "GLV", name: "Gloves" }] };
let d = deriveShop(cat, [
  { type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "1" },
  { type: "CLEAN_NEEDED", itemId: "NEG-1", jobId: "J1", at: "2" }
]);
assert.equal(d.unitAt.get("NEG-1").where, "cleaning"); assert.equal(d.jobLoad.get("J1").get("NEG-1").back, 1); ok("needs cleaning tags it out and settles the job's line");
d = deriveShop(cat, [{ type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "1" }, { type: "CLEAN_NEEDED", itemId: "NEG-1", at: "2" }, { type: "CLEANED", itemId: "NEG-1", at: "3" }]);
assert.equal(d.unitAt.get("NEG-1").where, "shop"); ok("cleaned puts it back in the shop");
d = deriveShop(cat, [{ type: "COUNT", itemId: "POL-01", qty: 10, heldAtCount: 2, at: "1" }]);
assert.equal(d.onHand.get("POL-01"), 12); ok("10 counted on the shelf with 2 pulled for a mob: the total is 12");
d = deriveShop(cat, [{ type: "COUNT", itemId: "POL-01", qty: 10, at: "1" }, { type: "RECEIVE", itemId: "POL-01", qty: 2, at: "2" }]);
assert.equal(d.onHand.get("POL-01"), 12); ok("an older count reads as before, and Arrived adds to it");

/* ---- 5. shop material costed to the job */
const cev = [
  { type: "ISSUE", itemId: "POL-01", jobId: "J1", qty: 10, unitCost: 75, at: "2026-12-01T10:00:00Z" },
  { type: "ISSUE", itemId: "GLV", jobId: "J1", qty: 2, at: "2026-12-01T10:00:00Z" },
  { type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "2026-12-01T10:00:00Z" },
  { type: "RETURN", itemId: "POL-01", jobId: "J1", qty: 3, at: "2026-12-05T10:00:00Z" }
];
let c = C.jobCost(cat, cev, "J1");
let pol = c.lines.find(l => l.itemId === "POL-01");
assert.equal(pol.issuedCost, 750); assert.equal(pol.returnedCost, 225); assert.equal(pol.netCost, 525); assert.equal(pol.net, 7);
ok("costed at 75 when it went out, 3 back credited at 75 (not today's 80): 7 used, $525");
assert.equal(c.final, false); assert.equal(c.status, "not final"); ok("before teardown: so far, not final");
assert.deepEqual(c.flags.noCost.map(x => x.itemId), ["GLV"]); assert.deepEqual(c.flags.notMatched.map(x => x.itemId), ["GLV"]); ok("no cost loaded and no budget line are flagged");
assert.equal(c.budgetLines.find(g => g.budgetLine === "Poly, 6 mil, roll").netCost, 525); assert.equal(c.machinesOut.length, 1); ok("net used per budget line; machines listed, not costed");
c = C.jobCost(cat, [...cev, { type: "TRANSFER", itemId: "POL-01", fromJobId: "J1", toJobId: "J2", qty: 2, at: "2026-12-06T10:00:00Z" }], "J1");
assert.equal(c.lines.find(l => l.itemId === "POL-01").netCost, 375);
const c2 = C.jobCost(cat, [...cev, { type: "TRANSFER", itemId: "POL-01", fromJobId: "J1", toJobId: "J2", qty: 2, unitCost: 75, at: "2026-12-06T10:00:00Z" }], "J2");
assert.equal(c2.lines[0].issuedCost, 150); ok("a transfer moves its cost: off J1 at 75 each, onto J2 at 75 each");
c = C.jobCost(cat, [...cev, { type: "DEMOB", jobId: "J1", at: "2026-12-07T10:00:00Z", by: "Max" }], "J1");
assert.equal(c.final, true); assert.equal(c.finalBy, "Max"); assert.equal(c.finalAt, "2026-12-07T10:00:00Z"); ok("final at teardown, with the date and who");
c = C.jobCost(cat, [...cev, { type: "DEMOB", jobId: "J1", at: "2026-12-07T10:00:00Z" }, { type: "ISSUE", itemId: "POL-01", jobId: "J1", qty: 1, unitCost: 80, at: "2026-12-09T10:00:00Z" }], "J1");
assert.equal(c.final, false); ok("gear going out again after teardown reopens it");
assert.equal(C.unitCostNow({ price: 80 }), 80); assert.equal(C.unitCostNow({}), null); ok("the cost stamped at scan-out is the last price paid, none if never priced");

assert.match(dispatchMessage({ job: "X", waste: C.wasteOf([], "J"), by: "" }).subject, /^Waste pickup: X$/); ok("a plain load is not marked heavy in the subject");

console.log(`\n${n} checks passed`);
