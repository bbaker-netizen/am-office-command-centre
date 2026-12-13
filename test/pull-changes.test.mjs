/* Jen, 3 Dec 2026, after testing the mob sheet to pull list:
   change how many before it is pulled, scan to match, "Not in the app" asks
   and emails the office, Mobilize scans tick the list. Loads the real
   public/pull.js against a small stand-in for the app, and the real
   shop-ask function's pure parts.
   Run: node test/pull-changes.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { recipients, message } from "../netlify/functions/shop-ask.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let idn = 0;
const TAPE = "GENERAL: Blue tape 3\" per roll (18 come in a box)";
const BAGS = "GENERAL: Clear bags, 33x40 (rolls)";
const NEG = "EQUIPMENT: Large NegAir";
const ODD = "GENERAL: Something odd";
const job = { id: "J1", address: "1 Test St", mobSheet: { lines: [
  { key: TAPE, group: "GENERAL", name: "Blue tape 3\" per roll (18 come in a box)", qty: 36, unit: "" },
  { key: BAGS, group: "GENERAL", name: "Clear bags, 33x40", qty: 4, unit: "rolls" },
  { key: NEG, group: "EQUIPMENT", name: "Large NegAir", qty: 2, unit: "" },
  { key: ODD, group: "GENERAL", name: "Something odd", qty: 1, unit: "" }
], notes: [] } };
const stock = [
  { id: "CON-08", name: "Blue tape 3in roll", uom: "RL" },
  { id: "SUP-11", name: "Blue tape 3in box", uom: "BX", packSize: 18, opensInto: "CON-08" },
  { id: "BAG-01", name: "Clear bags 33x40", uom: "EA" }
];
const units = [{ id: "NEG-1", group: "Large NegAir" }, { id: "NEG-2", group: "Large NegAir" }];
const S = { events: [], me: "Max", catalog: { jobs: [job], units, stock,
  settings: { mobMap: { [TAPE]: { itemId: "CON-08" }, [BAGS]: { itemId: "BAG-01" }, [NEG]: { group: "Large NegAir" } } } } };
const buttons = {};
let modalHtml = "", toastMsg = "", lookup = () => ({}), scanner = null, fetched = null, fetchReply = { ok: true, body: { ok: true } };
const byId = new Map(stock.map(s => [s.id, s]));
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
  /* The same rule as app.js: a box that opens into singles counts as singles. */
  asCounted: e => { const it = byId.get(e.itemId); return it && it.opensInto ? { ...e, itemId: it.opensInto, qty: e.qty * it.packSize } : e; },
  findItem: code => { const u = units.find(x => x.id === code); if (u) return { kind: "unit", item: u }; const s = byId.get(code); return s ? { kind: "stock", item: s } : null; },
  openScanner: (fn, o) => { scanner = fn; }, closeScanner: cb => { if (cb) cb(); }
};
globalThis.location = { hash: "#/pull?job=J1" };
const ctx = vm.createContext({ AM, location: globalThis.location, confirm: () => true, console, navigator: {}, setTimeout: () => 0,
  fetch: async (url, init) => { fetched = { url, body: JSON.parse(init.body) }; return { ok: fetchReply.ok, json: async () => fetchReply.body }; } });
vm.runInContext(readFileSync(new URL("../public/pull.js", import.meta.url), "utf8"), ctx);

const screen = () => AM.screens["#/pull"]();
const press = (cls, key) => { const b = { dataset: { key } }; buttons[cls] = [b]; AM.after["#/pull"](); buttons[cls] = []; return b.onclick(); };
const inputs = vals => sel => {
  if (sel in vals) return { value: vals[sel], focus() {}, select() {} };
  return (buttons[sel] = buttons[sel] || {});
};

/* ---- 1. change how many */
assert.match(screen(), /pl-qty[^>]*>Change how many</); ok("a waiting line has Change how many");
lookup = inputs({ "#pqN": "18" });
press(".pl-qty", TAPE); await buttons["#pqGo"].onclick();
let html = screen();
assert.match(html, /<strong>18<\/strong> going/); assert.match(html, /sheet says 36, changed by Max/); ok("18 going, the sheet's 36 still shown, with who changed it");
assert.equal(AM.pullTarget(job, job.mobSheet.lines[0]), 18); ok("the line now wants 18");
lookup = () => ({});
await press(".pl-go", TAPE);
assert.equal(S.events.filter(e => e.type === "PULL" && e.line === TAPE)[0].qty, 18); ok("Pulled and ready pulls the changed number");
job.mobSheet.lines[0].qty = 40;
assert.equal(AM.pullTarget(job, job.mobSheet.lines[0]), 40); ok("the PM changing the line in JobTread wins over the shop's number");
job.mobSheet.lines[0].qty = 36;

/* ---- 2. scan to match */
lookup = () => ({});
buttons["#mtScan"] = null;
lookup = sel => (buttons[sel] = buttons[sel] || {});
press(".pl-match", BAGS);
assert.match(modalHtml, /Scan its sticker/); ok("Change offers Scan its sticker");
buttons["#mtScan"].onclick();
await scanner("CON-08");
assert.equal(S.catalog.settings.mobMap[BAGS].itemId, "CON-08"); ok("scanning a shelf sticker sets the match");
await (buttons["#mtScan"].onclick(), scanner("BAG-01"));
press(".pl-match", NEG); buttons["#mtScan"].onclick(); await scanner("NEG-2");
assert.equal(S.catalog.settings.mobMap[NEG].group, "Large NegAir"); ok("scanning a machine matches its group, not that one unit");
/* Jen, 11 Dec: the scan that matches also counts, so nobody is asked again. */
assert.ok(S.events.some(e => e.type === "PULL" && e.line === BAGS && e.qty > 0)); ok("scanning a shelf sticker to match also pulls the line");
assert.ok(S.events.some(e => e.type === "PULL" && e.line === NEG && e.itemId === "NEG-2")); ok("scanning a machine to match also pulls that machine");
await press(".pl-undo", BAGS); await press(".pl-undo", NEG);
assert.ok(!AM.pullProgress(job).js.lines.get(BAGS) && !AM.pullProgress(job).js.lines.get(NEG)); ok("and Undo takes those pulls back");

/* ---- 3. not in the app */
lookup = inputs({ "#naWhat": "Orange marking paint", "#naFor": "marking cut lines" });
press(".pl-match", ODD);
assert.match(modalHtml, /Not in the app \(tick it off by hand\)/); ok("the button reads Not in the app");
buttons["#mtSkip"].onclick();
assert.match(modalHtml, /What is it\?/); assert.match(modalHtml, /What is it for\?/); ok("it asks what it is and what it is for");
await buttons["#naGo"].onclick();
assert.equal(fetched.url, "/api/shop-ask"); assert.equal(fetched.body.what, "Orange marking paint"); assert.equal(fetched.body.forWhat, "marking cut lines"); ok("sent to the office");
const m = S.catalog.settings.mobMap[ODD];
assert.equal(m.skip, true); assert.equal(m.asked.by, "Max"); ok("line set to tick off by hand, with the answer and who sent it kept on it");
assert.match(screen(), /Office asked to set it up: Orange marking paint/); ok("the line says the office was asked");
lookup = inputs({ "#naWhat": "", "#naFor": "x" });
press(".pl-match", "nothing"); // no line, nothing happens
fetchReply = { ok: false, body: { message: "the app's mailbox is not connected" } };
delete S.catalog.settings.mobMap[ODD];
lookup = inputs({ "#naWhat": "Paint", "#naFor": "lines" });
press(".pl-match", ODD); buttons["#mtSkip"].onclick(); await buttons["#naGo"].onclick();
assert.match(toastMsg, /email did not go .*Tell Jen/); assert.equal(S.catalog.settings.mobMap[ODD].skip, true); ok("if the email cannot go, the line is still saved and they are told to tell Jen");

/* ---- 4. Mobilize ticks the list */
const before = AM.pullProgress(job).js.mob.get(NEG) || 0;
assert.equal(before, 0);
await AM.record({ type: "ISSUE", itemId: "NEG-1", jobId: "J1", qty: 1, scanned: true });
assert.equal(AM.pullProgress(job).js.mob.get(NEG), 1); ok("a NegAir scanned out through Mobilize counts against the NegAir line");
await AM.record({ type: "ISSUE", itemId: "SUP-11", jobId: "J1", qty: 1, scanned: true });
assert.equal(AM.pullProgress(job).js.mob.get(BAGS) || 0, 0);
S.catalog.settings.mobMap[BAGS] = { itemId: "BAG-01" };
await AM.record({ type: "ISSUE", itemId: "BAG-01", jobId: "J1", qty: 4, scanned: true });
html = screen();
assert.match(html, /4 already sent through Mobilize/); assert.match(html, /Sent through Mobilize/); ok("bags scanned in Mobilize tick the bag line off");
await AM.record({ type: "ISSUE", itemId: "BAG-01", jobId: "OTHER", qty: 4, scanned: true });
assert.equal(AM.pullProgress(job).js.mob.get(BAGS), 4); ok("Mobilize to a different job does not count");
/* Undo the 18 pulled, set it back to 36: one box through Mobilize (18) plus 18 still to go. */
await press(".pl-undo", TAPE);
lookup = inputs({}); press(".pl-qty", TAPE); await buttons["#pqBack"].onclick();
assert.equal(AM.pullTarget(job, job.mobSheet.lines[0]), 36); ok("Back to what the sheet says");
assert.equal(AM.pullProgress(job).js.mob.get(TAPE), 18); ok("one box of tape through Mobilize is 18 rolls against the roll line");
lookup = () => ({});
await press(".pl-go", TAPE);
assert.equal(S.events.filter(e => e.type === "PULL" && e.line === TAPE).slice(-1)[0].qty, 18); ok("Pulled and ready then pulls only the 18 still to go");
const pr = AM.pullProgress(job);
await AM.record({ type: "SEND", jobId: "J1" });
/* Changed 10 Dec (Jen: a part load stays on Coming up): what went through
   Mobilize keeps counting after a send, and what was sent counts on its line. */
const after = AM.pullProgress(job);
assert.equal(after.js.mob.get(TAPE), 18); assert.match(screen(), /Sent to the job|Pulled and ready|Sent through Mobilize/);
assert.equal(after.sent, false); assert.equal(after.partSent, true); ok("after a part send, Mobilize still counts and the job is not called sent while a line waits");

/* ---- the email itself */
assert.deepEqual(recipients({ SHOP_SETUP_EMAIL: "jen@example.com, bad" }, null), ["jen@example.com"]); ok("SHOP_SETUP_EMAIL wins");
assert.deepEqual(recipients({ OFFICE_USERS: "Jen" }, { accounts: { a: { name: "Jen Garrison", email: "j@x.com" }, b: { name: "Craig", email: "c@x.com" }, c: { name: "Jenny Off", email: "o@x.com", active: false } } }), ["j@x.com"]); ok("otherwise the office's command centre accounts");
assert.deepEqual(recipients({}, null), []); ok("nobody set up, nobody emailed");
const msg = message({ what: "Paint <b>", forWhat: "lines", sheetLine: ODD, job: "26-1", who: "Max", when: "now" });
assert.match(msg.subject, /Set up in the shop app: Paint/); assert.match(msg.text, /Sent by: Max/); assert.doesNotMatch(msg.html, /<b>"/); assert.match(msg.html, /Paint &lt;b&gt;/); ok("the email says what, what for, the line, the job and who sent it, safely");

console.log(`\n${n} checks passed`);
