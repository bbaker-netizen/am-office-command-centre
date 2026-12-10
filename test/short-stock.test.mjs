/* Jen, 10 Dec 2026: short stock alert with two choices, the inventory check
   email, a part load staying on Coming up, and the Shop / DOP "nothing
   scanned out" email. Loads the real public/pull.js against a small stand-in
   for the app, and the real server parts.
   Run: node --import ./test/support/use-fake-blobs.mjs test/short-stock.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getStore } from "@netlify/blobs";
import { stockCheckMessage, noScanMessage, alertRecipients, mailStockChecks } from "../netlify/functions/_stockalert.mjs";
import { doneShopTasks, wentOut, noScanAlerts, ALERTS } from "../netlify/functions/_mobsync.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let idn = 0;
const POLY = "GENERAL: Poly, 6 mil (rolls)";
const TAPE = "GENERAL: Duct tape (rolls)";
const job = { id: "J1", address: "1 Test St", mobDate: "2026-12-10", mobSheet: { lines: [
  { key: POLY, group: "GENERAL", name: "Poly, 6 mil", qty: 3, unit: "rolls" },
  { key: TAPE, group: "GENERAL", name: "Duct tape", qty: 30, unit: "rolls" }
], notes: [] } };
const other = { id: "J2", mobDate: "2026-12-11", mobSheet: { lines: [{ key: POLY, group: "GENERAL", name: "Poly, 6 mil", qty: 2, unit: "rolls" }], notes: [] } };
const stock = [
  { id: "POL-01", name: "Poly 6 mil", uom: "RL" },
  { id: "CON-09", name: "2in duct tape roll", uom: "RL" },
  { id: "SUP-08", name: "2in duct tape box", uom: "BX", packSize: 24, opensInto: "CON-09" }
];
const byId = new Map(stock.map(s => [s.id, s]));
const S = { events: [], me: "Max", role: "office", catalog: { jobs: [job, other], units: [], stock,
  settings: { mobMap: { [POLY]: { itemId: "POL-01" }, [TAPE]: { itemId: "CON-09" } } } } };
let onHand = new Map([["POL-01", 1], ["CON-09", 20]]);
const buttons = {};
let modalHtml = "", toastMsg = "", lookup = () => ({});
const asCounted = e => { const it = byId.get(e.itemId); return it && it.opensInto ? { ...e, itemId: it.opensInto, qty: e.qty * it.packSize } : e; };
const AM = {
  esc, qty: x => String(x), state: S, screens: {}, after: {},
  $: sel => lookup(sel), $$: sel => buttons[sel] || [],
  nowISO: () => new Date().toISOString(),
  jobLabel: id => id, dayShort: x => x, beep() {}, buzz() {}, beepDup() {},
  toast: m => { toastMsg = m; },
  modal: (html, cb) => { modalHtml = html; if (cb) cb({}); }, closeModal() {}, render() {},
  saveCatalog: async () => {},
  record: async e => { S.events.push({ id: "e" + (++idn), at: new Date().toISOString(), by: S.me, ...e }); },
  recordMany: async list => { for (const e of list) await AM.record(e); },
  asCounted,
  boxOpensInto: it => (it && it.opensInto ? byId.get(it.opensInto) : null),
  derive: () => ({ onHand }),
  findItem: code => { const s = byId.get(code); return s ? { kind: "stock", item: s } : null; }
};
globalThis.location = { hash: "#/pull?job=J1" };
const ctx = vm.createContext({ AM, location: globalThis.location, confirm: () => true, console, navigator: {}, setTimeout: () => 0, fetch: async () => ({ ok: true, json: async () => ({}) }) });
vm.runInContext(readFileSync(new URL("../public/pull.js", import.meta.url), "utf8"), ctx);

const screen = () => AM.screens["#/pull"]();
const press = (cls, key) => { const b = { dataset: { key } }; buttons[cls] = [b]; AM.after["#/pull"](); buttons[cls] = []; return b.onclick(); };
const clickable = () => (lookup = sel => (buttons[sel] = buttons[sel] || {}));

/* ---- 1. the check itself */
assert.equal(AM.shortStock("POL-01", 1, "J1"), null); ok("1 roll on the shelf covers 1: no alert");
let s1 = AM.shortStock("POL-01", 3, "J1");
assert.ok(s1); assert.equal(s1.have, 1); assert.equal(s1.need, 3); ok("3 wanted, the app shows 1: short");
onHand.set("POL-01", 0);
assert.ok(AM.shortStock("POL-01", 1, "J1")); ok("the app shows 0: short");
onHand.delete("POL-01");
assert.equal(AM.shortStock("POL-01", 5, "J1"), null); ok("never counted: no number to be short of, no alert");
onHand.set("POL-01", 3);
const box = AM.shortStock("SUP-08", 1, "J1");
assert.ok(box); assert.equal(box.base, "CON-09"); assert.equal(box.need, 24); assert.equal(box.have, 20); ok("one box of duct tape is 24 rolls against CON-09 (20 there): short");
assert.equal(AM.shortStock("CON-09", 5, "J1", { extraSingles: 15 }), null); assert.ok(AM.shortStock("CON-09", 5, "J1", { extraSingles: 16 })); ok("what is already on the same load counts against the shelf");

/* ---- 2. held for another job */
await AM.record({ type: "PULL", jobId: "J2", line: POLY, itemId: "POL-01", qty: 2 });
const held = AM.shortStock("POL-01", 2, "J1");
assert.ok(held); assert.equal(held.heldOthers, 2); assert.equal(held.others[0].jobId, "J2"); ok("3 on the shelf, 2 held for J2, 2 wanted: short, and it says J2");
AM.shortStockModal(held, { go() {}, skip() {} });
assert.match(modalHtml, /pulled and set aside for J2/); assert.match(modalHtml, /I'm seeing some on the shelf/); assert.match(modalHtml, /there's none on the shelf/); ok("the alert names the other job and gives Jen's two choices");

/* ---- 3. pull list, override */
clickable();
press(".pl-go", POLY);
assert.match(modalHtml, /doesn't appear to be enough stock/); ok("Pulled and ready on a short line asks first");
await buttons["#ssGo"].onclick();
await new Promise(r => setImmediate(r));
const pulled = S.events.filter(e => e.type === "PULL" && e.jobId === "J1" && e.line === POLY);
const chk = S.events.filter(e => e.type === "STOCK_CHECK");
assert.equal(pulled.length, 1); assert.equal(pulled[0].qty, 3); assert.equal(chk.length, 1);
assert.equal(chk[0].qty, 3); assert.equal(chk[0].appShowed, 3); assert.equal(chk[0].via, "pull list"); assert.equal(chk[0].heldForOthers[0].job, "J2");
ok("override pulls the 3 and records an inventory check with what the app showed");

/* ---- 4. pull list, none on the shelf */
onHand.set("CON-09", 0);
clickable();
press(".pl-go", TAPE);
await buttons["#ssSkip"].onclick();
const q = S.events.filter(e => e.type === "PULLQTY" && e.line === TAPE).pop();
assert.equal(q.qty, 0); assert.equal(q.reason, "none on the shelf");
assert.equal(S.events.filter(e => e.type === "PULL" && e.line === TAPE).length, 0);
let html = screen();
assert.match(html, /changed by Max: none on the shelf/); assert.match(html, /Not going/); ok("Don't mobilize: nothing pulled, the line reads 0 going, none on the shelf");
assert.equal(AM.pullProgress(job).waiting, 0); assert.match(html, /Mobilize, send to job/); ok("the rest of the list can still go");

/* ---- 5. part send stays on, full send comes off */
const j3 = { id: "J3", mobDate: "2026-12-09", mobSheet: { lines: [
  { key: POLY, group: "GENERAL", name: "Poly, 6 mil", qty: 1, unit: "rolls" },
  { key: TAPE, group: "GENERAL", name: "Duct tape", qty: 2, unit: "rolls" }] } };
S.catalog.jobs.push(j3);
onHand.set("POL-01", 50); onHand.set("CON-09", 50);
await AM.record({ type: "PULL", jobId: "J3", line: POLY, itemId: "POL-01", qty: 1 });
await AM.record({ type: "SEND", jobId: "J3", partial: true });
let p3 = AM.pullProgress(j3);
assert.equal(p3.sent, false); assert.equal(p3.partSent, true); assert.equal(p3.waiting, 1);
assert.ok(AM.jobsWaitingToPull().some(x => x.j.id === "J3")); ok("a part load is not 'sent': it stays red with 1 line waiting");
location.hash = "#/pull?job=J3";
html = screen();
assert.match(html, /Part of this load has already gone/); assert.match(html, /Sent to the job/); assert.doesNotMatch(html, /plSendPart/); ok("the screen says part went, and there is nothing pulled to send yet");
await AM.record({ type: "ISSUE", itemId: "CON-09", jobId: "J3", qty: 2, scanned: true });
p3 = AM.pullProgress(j3);
assert.equal(p3.sent, true); assert.equal(p3.waiting, 0); assert.ok(!AM.jobsWaitingToPull().some(x => x.j.id === "J3")); ok("the rest going through Mobilize finishes it: sent, off the red list");
j3.comingUpOff = { why: "cancelled", mobDate: "2026-12-09" };
const j4 = { id: "J4", mobDate: "2026-12-09", comingUpOff: { why: "delayed", mobDate: "2026-12-09" }, mobSheet: { lines: [{ key: POLY, group: "GENERAL", name: "Poly", qty: 1 }] } };
S.catalog.jobs.push(j4);
assert.ok(!AM.jobsWaitingToPull().some(x => x.j.id === "J4")); ok("a job taken off Coming up does not turn the tile red");
j4.mobDate = "2026-12-15";
assert.ok(AM.jobsWaitingToPull().some(x => x.j.id === "J4")); ok("when the Shop / DOP date changes, it is back");

/* ---- 6. the inventory check email */
const m = stockCheckMessage({ itemId: "SUP-08", itemName: "2in duct tape box", countedOn: "CON-09", countedName: "2in duct tape roll", countedUnit: "RL",
  qty: 1, singles: 24, appShowed: 20, jobId: "J1", jobName: "26-20205 Karl Hager", by: "Max", via: "Mobilize", at: "2026-12-10T15:00:00Z",
  heldForOthers: [{ jobId: "J2", job: "26-20189 Alder Court", qty: 4 }] });
assert.match(m.subject, /Inventory check: 2in duct tape box/);
for (const re of [/Scanned by: Max/, /Job: 26-20205 Karl Hager/, /How many they sent: 1 \(24 RL\)/, /What the app was showing: 20 RL of 2in duct tape roll/, /Set aside for other jobs: 4 RL for 26-20189 Alder Court/, /count after this: -4 RL/, /Where: Mobilize/])
  assert.match(m.text, re);
ok("the email has who, the job, the item, how many and what the app showed");
assert.deepEqual(alertRecipients({ STOCK_ALERT_EMAIL: "jen@amabatement.com" }, null), ["jen@amabatement.com"]);
assert.deepEqual(alertRecipients({ SHOP_SETUP_EMAIL: "a@b.com" }, null), ["a@b.com"]); ok("STOCK_ALERT_EMAIL first, then the Not in the app people");
const s = getStore({ name: "am-inventory", consistency: "strong" });
const sent = [];
const r = await mailStockChecks(s, [{ type: "STOCK_CHECK", itemId: "POL-01", qty: 3, appShowed: 1 }, { type: "ISSUE" }], async x => sent.push(x), { STOCK_ALERT_EMAIL: "jen@amabatement.com" });
assert.equal(r.sent, 1); assert.equal(sent[0].to, "jen@amabatement.com"); ok("only STOCK_CHECK movements are emailed");
const r2 = await mailStockChecks(s, [{ type: "STOCK_CHECK", itemId: "X" }], async () => { throw new Error("down"); }, { STOCK_ALERT_EMAIL: "j@x.com" });
assert.equal(r2.sent, 0); ok("a failed email does not throw (the phone's movements still count as saved)");

/* ---- 7. Shop / DOP done, nothing scanned out */
const T = (d, p) => ({ startDate: d + "T00:00:00Z", progress: p, name: "Shop prep and DOP test", assignedMemberships: { nodes: [{ user: { name: "Max" } }] } });
assert.equal(doneShopTasks([T("2026-12-11", 0.5)], "2026-12-10"), null); ok("not finished: no alert");
assert.equal(doneShopTasks([T("2026-12-02", 1)], "2026-12-10"), null); ok("finished before 10 Dec (Karl Hager): left alone");
assert.ok(doneShopTasks([T("2026-12-11", 1)], "2026-12-10")); ok("finished, dated from 10 Dec: a candidate");
assert.ok(wentOut([{ type: "ISSUE", jobId: "S1" }], "S1")); assert.ok(!wentOut([{ type: "ISSUE", jobId: "S2" }], "S1")); ok("anything signed out to the job counts as tracked");

await s.setJSON("ev-index", { months: ["ev-2026-12"] });
await s.setJSON("ev-2026-12", { events: [{ type: "ISSUE", jobId: "JT-b", itemId: "POL-01", qty: 1 }] });
const jt = { jobs: [{ id: "a", number: "26-30001", name: "Test A", address: "2 St" }, { id: "b", number: "26-30002", name: "Test B" }],
  tasksByJob: { a: [T("2026-12-11", 1)], b: [T("2026-12-11", 1)] }, live: new Set(["a", "b"]) };
const cat = [{ id: "JT-a", jobtreadId: "a" }, { id: "JT-b", jobtreadId: "b" }];
const mails = [];
const send = async x => mails.push(x);
let out = await noScanAlerts(s, jt, cat, { send, to: ["jen@amabatement.com"], now: "2026-12-11T15:00:00Z" });
assert.equal(out.length, 0); assert.equal(mails.length, 0); ok("first sighting waits (crew may be scanning the van now)");
out = await noScanAlerts(s, jt, cat, { send, to: ["jen@amabatement.com"], now: "2026-12-11T15:15:00Z" });
assert.equal(mails.length, 0); ok("15 minutes later, still waiting");
out = await noScanAlerts(s, jt, cat, { send, to: ["jen@amabatement.com"], now: "2026-12-11T15:31:00Z" });
assert.deepEqual(out, ["a"]); assert.equal(mails.length, 1);
assert.match(mails[0].subject, /nothing out of inventory: 26-30001 Test A/); assert.match(mails[0].text, /Assigned to: Max/); ok("30 minutes on with nothing out: one email, for the job with nothing scanned only");
await noScanAlerts(s, jt, cat, { send, to: ["jen@amabatement.com"], now: "2026-12-11T17:00:00Z" });
assert.equal(mails.length, 1); ok("never emailed twice for the same job");
const st = await s.get(ALERTS, { type: "json" });
assert.ok(st.jobs.b.fine); ok("the job with gear signed out is marked fine and not checked again");
assert.match(noScanMessage({ job: "X", number: "1" }).text, /Shop \/ DOP task on this job is checked off/); ok("the alert says the job seems to be moving forward with nothing out");

console.log(`\n${n} checks passed`);
