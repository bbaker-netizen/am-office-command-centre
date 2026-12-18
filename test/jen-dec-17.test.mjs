/* Jen, 17 Dec 2026: lay flat counted in feet, site lead teardown and
   equipment pickup, and the check-in emails turned off (Craig).
   Run: node --import ./test/support/use-fake-blobs.mjs test/jen-dec-17.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getStore } from "@netlify/blobs";
import "../public/jobcalc.js";
import { wastePickup } from "../netlify/functions/_wastepickup.mjs";
import { pickupMissing, pmEmail, missingMessage } from "../netlify/functions/_pickupalert.mjs";
import { checkinEmailsOn } from "../netlify/functions/assistant.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const C = globalThis.AMJobCalc;

/* ---------------------------------------------------- 1. lay flat in feet */
const LAY = [
  { id: "LAY-FT", name: "Lay flat 19in 4mil, by the foot", uom: "FT", price: 0.12 },
  { id: "CON-05", name: "LAY FLAT 19\"X3000\" 4MIL 15FT", uom: "EA", packSize: 15, opensInto: "LAY-FT", price: 9.99 },
  { id: "CON-06", name: "LAY FLAT 19\"X3000\" 4MIL 20FT", uom: "EA", packSize: 20, opensInto: "LAY-FT" },
  { id: "LAY-RL", name: "Lay flat roll", uom: "RL", packSize: 1500, opensInto: "LAY-FT" },
  { id: "CON-08", name: "Blue tape roll", uom: "RL", price: 7 },
  { id: "SUP-11", name: "Blue tape box of 18", uom: "BX", packSize: 18, opensInto: "CON-08", price: 110 }
];
const LC = { stock: LAY };
assert.equal(C.unitCostNow(LAY[2], "2026-12-17", LC), 2.4); ok("a 20 ft piece costs the job 20 times the foot price");
assert.equal(C.unitCostNow(LAY[1], "2026-12-17", LC), 1.8); ok("a 15 ft piece is priced from the foot, even with an old price of its own");
assert.equal(C.unitCostNow(LAY[3], "2026-12-17", LC), 180); ok("a full roll is the foot price times the roll length");
assert.equal(C.unitCostNow(LAY[5], "2026-12-17", LC), 110); ok("a box of tape keeps its own box price (not by the foot)");
assert.equal(C.unitCostNow({ id: "B", packSize: 10, opensInto: "CON-08" }, null, { stock: LAY.concat([{ id: "B", packSize: 10, opensInto: "CON-08" }]) }), 70); ok("a box with no price falls back to its singles");
assert.equal(C.unitCostNow(LAY[2], "2026-12-17"), null); ok("without the catalog it behaves as before");
const jc = C.jobCost({ stock: LAY }, [{ type: "ISSUE", itemId: "CON-06", jobId: "J", qty: 2, at: "2026-12-17T15:00:00Z" }], "J");
assert.equal(Math.round(jc.lines.reduce((t, l) => t + (l.issuedCost || 0), 0) * 100) / 100, 4.8); ok("an older pull with no cost stamped is costed by the foot too");

/* ------------------------------- 2. the phone's count, read from app.js */
const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const grab = re => { const m = re.exec(src); if (!m) throw new Error("not found " + re); return m[0]; };
const ctx = vm.createContext({ AMJobCalc: C, window: { AMJobCalc: C } });
vm.runInContext([
  "var S = { catalog: null, events: [] };",
  "const dayISO = () => '2026-12-17';",
  "function liveEvents() { return S.events; }",
  grab(/function boxOpensInto[\s\S]*?\n}\n/),
  grab(/function asCounted[\s\S]*?\n}\n/),
  grab(/function derive\(\) \{[\s\S]*?\n  return S.derived;\n}\n/),
  "this.run = (cat, ev) => { S.catalog = cat; S.events = ev; return derive(); };"
].join("\n"), ctx);
const cat = { units: [{ id: "NEG-1", name: "NegAir" }, { id: "VAC-2", name: "HEPA vac" }], stock: LAY.concat([{ id: "POL-01", name: "Poly", uom: "RL" }]), jobs: [{ id: "J1" }] };
let d = ctx.run(cat, [
  { type: "COUNT", itemId: "LAY-FT", qty: 1500, at: "1" },
  { type: "ISSUE", itemId: "CON-05", jobId: "J1", qty: 1, at: "2" },
  { type: "ISSUE", itemId: "CON-06", jobId: "J1", qty: 2, at: "3" },
  { type: "RECEIVE", itemId: "LAY-RL", qty: 1, at: "4" }
]);
assert.equal(d.onHand.get("LAY-FT"), 1500 - 15 - 40 + 1500); ok("15 ft and 20 ft pulls come off one count in feet, and Arrived adds a roll in feet");

const ev = [
  { type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, at: "01" },
  { type: "ISSUE", itemId: "VAC-2", jobId: "J1", qty: 1, at: "02" },
  { type: "ISSUE", itemId: "POL-01", jobId: "J1", qty: 4, at: "03" },
  { type: "CONSUME", itemId: "POL-01", jobId: "J1", qty: 3, at: "04" },
  { type: "ASIDE", itemId: "POL-01", jobId: "J1", qty: 1, at: "05" },
  { type: "ASIDE", itemId: "NEG-1", jobId: "J1", qty: 1, condition: "repair", at: "06" }
];
d = ctx.run(cat, ev);
let rows = d.outstanding.get("J1");
assert.equal(rows.find(r => r.id === "POL-01").toSort, 0); assert.equal(rows.find(r => r.id === "VAC-2").toSort, 1);
assert.equal(d.aside.get("J1").get("NEG-1").condition, "repair"); ok("set aside is still on the job but no longer to sort, and broken is kept");
assert.equal(d.movedSince.get("POL-01"), 4, "set aside is not back on the shelf");
ok("set aside stays off the shop count until pickup");
d = ctx.run(cat, ev.concat([{ type: "ASIDE", itemId: "POL-01", jobId: "J1", qty: -1, at: "07" }]));
assert.ok(!d.aside.get("J1").has("POL-01")); ok("Undo takes it off the pickup pile");

const ev2 = ev.concat([
  { type: "ASIDE", itemId: "VAC-2", jobId: "J1", qty: 1, at: "07" },
  { type: "TEARDOWN_DONE", jobId: "J1", at: "08" }
]);
d = ctx.run(cat, ev2);
assert.ok(d.teardown.has("J1")); ok("teardown done puts the job on the pickup list");
d = ctx.run(cat, ev2.concat([
  { type: "RETURN", itemId: "POL-01", jobId: "J1", qty: 1, at: "09" },
  { type: "REPAIR", itemId: "NEG-1", jobId: "J1", qty: 1, at: "09" },
  { type: "PICKUP_DONE", jobId: "J1", missing: [{ itemId: "VAC-2", qty: 1 }], at: "10" }
]));
assert.ok(!d.teardown.has("J1")); assert.equal(d.unitAt.get("NEG-1").where, "repair");
rows = d.outstanding.get("J1");
assert.equal(rows.length, 1); assert.equal(rows[0].id, "VAC-2"); assert.ok(rows[0].missingAtPickup); assert.equal(d.unitAt.get("VAC-2").where, "job");
ok("verified: what was there is back (broken goes out of service), the missing one stays on the job and is flagged");

/* ------------------------------ 3. Hayley hears at teardown done, with the list */
const s = getStore({ name: "am-inventory", consistency: "strong" });
await s.setJSON("catalog", { jobs: [{ id: "J1", jobtreadId: "JT1", number: "26-20332", name: "Sonier", address: "9516 147 Ave" }] });
const stored = [{ id: "w1", type: "WASTE", jobId: "J1", bags: 12, stream: "asbestos", weight: "heavy", at: "2026-12-17T16:00:00Z", by: "Nico" }];
await s.setJSON("ev-index", { months: ["ev-2026-12"] });
await s.setJSON("ev-2026-12", { events: stored });
const calls = [], mails = [];
const pave = async q => { calls.push(q); if (q.organization && q.organization.memberships) return { organization: { memberships: { nodes: [{ id: "M1", user: { name: "Hayley Smith" } }] } } }; if (q.job) return { job: { id: "JT1", tasks: { nodes: [] } }, organization: { memberships: { nodes: [{ id: "M1", user: { name: "Hayley Smith" } }] }, taskTypes: { nodes: [] } } }; if (q.createTask) return { createTask: { createdTask: { id: "T" } } }; return {}; };
const env = { WASTE_DISPATCH_EMAIL: "hayley@amabatement.com" };
let r = await wastePickup(s, stored, { pave, organizationId: "O", send: async m => mails.push(m), env });
assert.equal(r.jobs.length, 0); assert.equal(mails.length, 0); ok("a load of waste on its own no longer emails Hayley");
const td = { id: "td", type: "TEARDOWN_DONE", jobId: "J1", by: "Nico", at: "2026-12-17T17:00:00Z", items: [
  { itemId: "NEG-1", name: "NegAir", qty: 1, machine: true, condition: "repair" },
  { itemId: "POL-01", name: "Poly", qty: 1, unit: "roll" }] };
await s.setJSON("ev-2026-12", { events: stored.concat([td]) });
r = await wastePickup(s, [td], { pave, organizationId: "O", send: async m => mails.push(m), env });
const desc = calls.find(q => q.createTask).createTask.$.description;
assert.match(desc, /Asbestos: 12 bags\. HEAVY/); assert.match(desc, /Waiting for pickup/); assert.match(desc, /NegAir NEG-1 \(broken\)/); assert.match(desc, /Poly, 1 roll/);
assert.doesNotMatch(desc, /\$|Nico/); ok("teardown done fills in the pickup task with the waste and the pickup list, no money, no names");
assert.equal(mails.length, 1); assert.match(mails[0].subject, /^Pickup ready \(HEAVY\)/); assert.match(mails[0].text, /Coming back to the shop:\n- NegAir NEG-1 \(broken\)/);
ok("Hayley's email says what is going back");
mails.length = 0;
r = await wastePickup(s, [{ id: "w2", type: "WASTE", jobId: "J1", bags: 2, at: "2026-12-17T17:30:00Z" }], { pave, organizationId: "O", send: async m => mails.push(m), env });
assert.equal(mails.length, 1); ok("a load logged after teardown done still updates Hayley");

/* ------------------------------------- 4. missing at pickup: Jen and the PM */
const accounts = { accounts: { a: { name: "Ryan Mirandilla", email: "ryan@amabatement.com" }, b: { name: "Patrick Brost", email: "patrick@amabatement.com" } } };
assert.equal(pmEmail("Pat", accounts), "patrick@amabatement.com"); assert.equal(pmEmail("Ryan", accounts), "ryan@amabatement.com"); assert.equal(pmEmail("", accounts), null);
ok("the PM on the JobTread job is matched to their app account");
await s.setJSON("app-accounts", accounts);
const sent = [];
const pdone = { id: "p", type: "PICKUP_DONE", jobId: "J1", by: "Zach", at: "2026-12-17T20:00:00Z", missing: [{ itemId: "VAC-2", name: "HEPA vac", qty: 1, machine: true }] };
await pickupMissing(s, [pdone], { pave: async () => ({ job: { customFieldValues: { nodes: [{ value: "Pat" }] } } }), send: async m => sent.push(m), env: {} });
assert.equal(sent.length, 1); assert.equal(sent[0].to, "jen@amabatement.com, patrick@amabatement.com"); assert.match(sent[0].subject, /Missing at pickup: 26-20332 Sonier/);
assert.match(sent[0].text, /HEPA vac \(VAC-2\)/); assert.match(sent[0].text, /Picked up by: Zach/); ok("missing at pickup emails Jen and the PM with who picked up");
sent.length = 0;
await pickupMissing(s, [{ ...pdone, missing: [] }], { pave: null, send: async m => sent.push(m), env: {} });
assert.equal(sent.length, 0); ok("nothing missing, no email");
assert.match(missingMessage({ number: "1", job: "X", missing: [], pm: "George", pmFound: false }).text, /no app account matched/); ok("a PM with no account is named in the email");

/* ---------------------------------------------------- 5. check-in emails */
assert.equal(checkinEmailsOn({}), false); assert.equal(checkinEmailsOn({ CHECKIN_EMAILS: "on" }), true); ok("check-in emails are off unless CHECKIN_EMAILS=on");

console.log(`\n${n} checks passed.`);
