/* Jen, 18 Dec 2026: the pickup task error on 26-20259 (JobTread allows 100
   records a request), Hayley on the pickup task with a date, Load your truck,
   and waste over more than one trip.
   Run: node --import ./test/support/use-fake-blobs.mjs test/jen-dec-18.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getStore } from "@netlify/blobs";
import "../public/jobcalc.js";
import { wastePickup, allPages, edmontonDay } from "../netlify/functions/_wastepickup.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const C = globalThis.AMJobCalc;

/* ---------------------------------------------- 1. 100 a page, never more */
const seen = [];
const pages = { null: { nodes: [{ id: 1 }, { id: 2 }], nextPage: "p2" }, p2: { nodes: [{ id: 3 }], nextPage: null } };
const got = await allPages(async q => { seen.push(q.x.$); return { x: pages[q.x.$.page || null] }; }, args => ({ x: { $: args } }), r => r.x);
assert.deepEqual(got.nodes.map(x => x.id), [1, 2, 3]); assert.ok(seen.every(a => a.size === 100)); assert.equal(seen[1].page, "p2");
ok("asks 100 at a time and follows nextPage to the end");
assert.equal(edmontonDay("2026-12-18T05:30:00Z"), "2026-12-17"); ok("the task day is the Edmonton day of the teardown");

/* ------------------------------------------------- 2. waste over trips */
const W = [
  { id: "w1", type: "WASTE", jobId: "J1", bags: 100, stream: "asbestos", weight: "heavy", at: "2026-12-18T15:00:00Z" },
  { id: "t1", type: "WASTE_TRIP", jobId: "J1", stream: "asbestos", bags: 50, at: "2026-12-18T16:00:00Z" }
];
const w = C.wasteOf(W, "J1");
assert.equal(w.totals.asbestos.bags, 100); assert.equal(w.left.asbestos.bags, 50); assert.ok(w.leftAny);
ok("the waste log keeps the full 100 bags; 50 are left after Ryan's trip");
assert.match(C.wasteTaskText(C.wasteLeftOf(w), "", [], "porch"), /Asbestos: 50 bags\. HEAVY[\s\S]*Where it is on site: Porch/);
ok("the pickup task shows only what is left, and where it is on site");
const w2 = C.wasteOf(W.concat([{ id: "t2", type: "WASTE_TRIP", jobId: "J1", stream: "asbestos", bags: 50, at: "2" }]), "J1");
assert.ok(!w2.leftAny); assert.match(C.wasteTaskText(C.wasteLeftOf(w2), ""), /No waste left on site/); ok("every bag back: nothing left");

/* ------------------------------------------------ 3. the phone's count */
const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const grab = re => { const m = re.exec(src); if (!m) throw new Error("not found " + re); return m[0]; };
const ctx = vm.createContext({ AMJobCalc: C, window: { AMJobCalc: C } });
vm.runInContext([
  "var S = { catalog: null, events: [] };",
  "const dayISO = () => '2026-12-18';",
  "function liveEvents() { return S.events; }",
  grab(/function boxOpensInto[\s\S]*?\n}\n/),
  grab(/function asCounted[\s\S]*?\n}\n/),
  grab(/function derive\(\) \{[\s\S]*?\n  return S.derived;\n}\n/),
  "this.run = (cat, ev) => { S.catalog = cat; S.events = ev; return derive(); };"
].join("\n"), ctx);
const cat = { units: [{ id: "NEG-1", name: "NegAir" }, { id: "VAC-2", name: "HEPA vac" }], stock: [{ id: "POL-01", name: "Poly", uom: "RL" }], jobs: [{ id: "J1" }] };
const base = [
  { type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "01" },
  { type: "ISSUE", itemId: "VAC-2", jobId: "J1", qty: 1, at: "02" },
  { type: "ISSUE", itemId: "POL-01", jobId: "J1", qty: 3, at: "03" },
  { type: "ASIDE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "04" },
  { type: "ASIDE", itemId: "VAC-2", jobId: "J1", qty: 1, at: "05" },
  { type: "ASIDE", itemId: "POL-01", jobId: "J1", qty: 3, at: "06" }
];
let d = ctx.run(cat, base.concat([
  { type: "RETURN", itemId: "NEG-1", jobId: "J1", qty: 1, fromAside: true, at: "07" },
  { type: "RETURN", itemId: "POL-01", jobId: "J1", qty: 3, fromAside: true, at: "07" },
  { type: "TEARDOWN_DONE", jobId: "J1", items: [{ itemId: "VAC-2", qty: 1, machine: true }], where: "garage", at: "08" }
]));
assert.deepEqual([...d.aside.get("J1").keys()], ["VAC-2"]); assert.equal(d.unitAt.get("NEG-1").where, "shop");
assert.equal(d.teardown.get("J1").where, "garage"); ok("In my truck goes back now; only what was left waits, with where it is");

d = ctx.run(cat, base.concat([
  { type: "RETURN", itemId: "NEG-1", jobId: "J1", qty: 1, fromAside: true, at: "07" },
  { type: "RETURN", itemId: "VAC-2", jobId: "J1", qty: 1, fromAside: true, at: "07" },
  { type: "RETURN", itemId: "POL-01", jobId: "J1", qty: 3, fromAside: true, at: "07" },
  { type: "TEARDOWN_DONE", jobId: "J1", items: [], allTaken: true, at: "08" }
]));
assert.ok(!d.teardown.has("J1")); assert.ok(!d.outstanding.has("J1")); ok("all of it in his truck: fully torn down, never on Equipment pickup");

d = ctx.run(cat, base.concat([
  { type: "TEARDOWN_DONE", jobId: "J1", items: [], where: "porch", at: "08" },
  { type: "RETURN", itemId: "POL-01", jobId: "J1", qty: 3, fromAside: true, at: "09" },
  { type: "PICKUP_TRIP", jobId: "J1", missing: [{ itemId: "VAC-2", qty: 1 }], left: [{ itemId: "NEG-1" }], at: "09" }
]));
assert.ok(d.teardown.has("J1")); assert.deepEqual([...d.aside.get("J1").keys()], ["NEG-1"]); assert.ok(d.pickupMissing.get("J1").has("VAC-2"));
ok("a pickup trip that cannot take it all: the rest waits, the job stays on the list, missing is flagged");

/* ------------------------- 4. the pickup task and Hayley (26-20259 case) */
const s = getStore({ name: "am-inventory", consistency: "strong" });
await s.setJSON("catalog", { jobs: [{ id: "J1", jobtreadId: "JT1", number: "26-20259", name: "12311 107 St Clark Jason" }] });
await s.setJSON("ev-index", { months: ["ev-2026-12"] });
await s.setJSON("ev-2026-12", { events: W.slice(0, 1) });
const calls = [], mails = [];
const members = Array.from({ length: 192 }, (_, i) => ({ id: "M" + i, user: { name: "Person " + i }, role: { name: "Site Worker" } }));
members[150] = { id: "HAY", user: { name: "Hayley McCormick" }, role: { name: "Office Administrator" } };
let tasks = Array.from({ length: 9 }, (_, i) => ({ id: "T" + i, name: "Task " + i, startDate: "2026-12-1" + i }));
const pave = async q => {
  calls.push(q);
  for (const conn of [q.organization && q.organization.memberships, q.job && q.job.tasks]) if (conn && conn.$ && conn.$.size > 100) throw new Error(`Expected size of ${conn.$.size} to be no more than 100`);
  if (q.organization && q.organization.memberships) {
    const at = q.organization.memberships.$.page ? 100 : 0;
    return { organization: { memberships: { nodes: members.slice(at, at + 100), nextPage: at ? null : "m2" } } };
  }
  if (q.job) return { job: { id: "JT1", tasks: { nodes: tasks } }, organization: { taskTypes: { nodes: [{ id: "DEMOB", name: "Demobilization" }] } } };
  if (q.createTask) return { createTask: { createdTask: { id: "NEW" } } };
  return {};
};
const env = { WASTE_DISPATCH_EMAIL: "hayley@amabatement.com" };
const td = { id: "td", type: "TEARDOWN_DONE", jobId: "J1", by: "Nico", at: "2026-12-17T22:59:00Z", where: "porch", items: [{ itemId: "NEG-1", name: "NegAir", qty: 1, machine: true }] };
await s.setJSON("ev-2026-12", { events: W.slice(0, 1).concat([td]) });
let r = await wastePickup(s, [td], { pave, organizationId: "O", send: async m => mails.push(m), env });
assert.ok(!r.jobs[0].error, r.jobs[0].error); ok("192 users and a job with 9 tasks: no more 'no more than 100' refusal");
const cr = calls.find(q => q.createTask).createTask.$;
assert.equal(cr.name, "Bin removal or garbage back to shop"); assert.equal(cr.taskTypeId, "DEMOB");
assert.deepEqual(cr.assignedMembershipIds, ["HAY"]); assert.equal(cr.notify, true);
assert.equal(cr.startDate, "2026-12-17"); assert.equal(cr.endDate, "2026-12-17");
ok("no garbage task: one is made, Demobilization, Hayley assigned with an alert, on the teardown day");
assert.match(cr.description, /Asbestos: 100 bags\. HEAVY[\s\S]*Where it is on site: Porch/); assert.match(mails[0].text, /Where on site: Porch/);
assert.match(mails[0].text, /on the schedule for 2026-12-17\) and Hayley McCormick is on it/); ok("the email says where, the day, and that Hayley is on it");

calls.length = 0; mails.length = 0;
tasks = [{ id: "BIN", name: "Bin removal or garbage back to shop", description: "", assignedMemberships: { nodes: [] } }];
const trip = { id: "tr", type: "PICKUP_TRIP", jobId: "J1", by: "Ryan", at: "2026-12-18T17:00:00Z", left: [], missing: [] };
const wt = { id: "wt", type: "WASTE_TRIP", jobId: "J1", stream: "asbestos", bags: 50, at: "2026-12-18T17:00:00Z" };
await s.setJSON("ev-2026-12", { events: W.slice(0, 1).concat([td, wt, trip]) });
r = await wastePickup(s, [wt, trip], { pave, organizationId: "O", send: async m => mails.push(m), env });
const up = calls.find(q => q.updateTask).updateTask.$;
assert.match(up.description, /Asbestos: 50 bags/); assert.match(up.description, /nothing but the waste/);
assert.deepEqual(up.assignedMembershipIds, ["HAY"]); assert.equal(up.notify, true); assert.equal(up.startDate, "2026-12-17");
ok("after a trip the task shows only the 50 bags left; an undated task gets the teardown day; Hayley added with an alert");
assert.equal(mails.length, 1); assert.match(mails[0].subject, /^Still waiting for pickup/); ok("Hayley is told a second trip is needed");

calls.length = 0; mails.length = 0;
const all = { id: "all", type: "TEARDOWN_DONE", jobId: "J1", allTaken: true, items: [], at: "2026-12-18T18:00:00Z" };
await s.setJSON("ev-2026-12", { events: [W[0], all] });
r = await wastePickup(s, [all], { pave, organizationId: "O", send: async m => mails.push(m), env });
assert.equal(calls.length, 0); assert.equal(mails.length, 0); ok("everything in the site lead's truck: no pickup task, no email");

console.log(`\n${n} checks passed.`);
