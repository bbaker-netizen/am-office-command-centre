/* Jen, 16 Dec 2026: "Sent through Mobilize, not on a line yet" would not
   keep a pick (Aspen 26-20228), prices from a sheet with a date they take
   effect, and each job's share of the shop waste bin.
   Run: node test/jen-dec-16.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import "../public/jobcalc.js";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const C = globalThis.AMJobCalc;
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ------------------------------------------------ 1. Sent through Mobilize */
const TAPE = "GENERAL: Blue tape 3\" (box)";
const VAC = "EQUIPMENT: HEPA vacuum";
const GLOVE = "PPE: Nitrile gloves";
const job = { id: "ASP", address: "11059 154 St", mobSheet: { lines: [
  { key: TAPE, group: "GENERAL", name: "Blue tape 3\"", qty: 2, unit: "box" },
  { key: VAC, group: "EQUIPMENT", name: "HEPA vacuum", qty: 1, unit: "" },
  { key: GLOVE, group: "PPE", name: "Nitrile gloves", qty: 1, unit: "box" }
], notes: [] } };
const stock = [
  { id: "CON-08", name: "Blue tape 3in roll", uom: "RL" },
  { id: "SUP-11", name: "Blue tape 3in box", uom: "BX", packSize: 18, opensInto: "CON-08" },
  { id: "GLV-04", name: "Nitrile gloves box of 100", uom: "BX" },
  { id: "GLV-09", name: "Nitrile gloves XL box of 100", uom: "BX" }
];
const units = [{ id: "VAC-1", group: "HEPA vacuum" }];
const S = { events: [], me: "Jen", catalog: { jobs: [job], units, stock, settings: { mobMap: { [GLOVE]: { itemId: "GLV-04" } } } } };
const byId = new Map(stock.map(s => [s.id, s]));
let saved = 0, toastMsg = "";
const buttons = {};
const AM = {
  esc, qty: x => String(x), state: S, screens: {}, after: {},
  $: () => ({}), $$: sel => buttons[sel] || [],
  nowISO: () => "2026-12-16T18:00:00Z", jobLabel: id => id, dayShort: x => x,
  toast: m => { toastMsg = m; }, modal() {}, closeModal() {}, render() {},
  saveCatalog: async () => { saved++; return true; },
  record: async e => { S.events.push({ id: "e" + S.events.length, at: "2026-12-16T17:00:00Z", ...e }); },
  asCounted: e => { const it = byId.get(e.itemId); return it && it.opensInto ? { ...e, itemId: it.opensInto, qty: e.qty * it.packSize } : e; },
  boxOpensInto: it => (it && it.opensInto ? byId.get(it.opensInto) : null),
  packOf: it => (it && it.packSize > 1 ? { size: it.packSize } : null)
};
globalThis.location = { hash: "#/pull?job=ASP" };
vm.runInContext(readFileSync(new URL("../public/pull.js", import.meta.url), "utf8"),
  vm.createContext({ AM, location: globalThis.location, confirm: () => true, console, navigator: {}, setTimeout: () => 0 }));

/* The crew scanned in Mobilize: the vacuum, two boxes of tape (36 rolls),
   and two boxes of gloves, one more than the line wanted. */
S.events.push(
  { id: "i1", type: "ISSUE", itemId: "VAC-1", jobId: "ASP", qty: 1, at: "2026-12-15T10:00:00Z" },
  { id: "i2", type: "ISSUE", itemId: "SUP-11", jobId: "ASP", qty: 2, at: "2026-12-15T10:00:00Z" },
  { id: "i3", type: "ISSUE", itemId: "GLV-09", jobId: "ASP", qty: 1, at: "2026-12-15T10:00:00Z" },
  { id: "i4", type: "ISSUE", itemId: "GLV-04", jobId: "ASP", qty: 2, at: "2026-12-15T10:00:00Z" }
);
let p = AM.pullProgress(job);
const leftKeys = () => (AM.pullProgress(job).js.mob.left || []).map(x => x.key).sort();
assert.ok(p.js.mob.get(VAC) >= 1); ok("the vacuum counts on its line by its group");

/* Picking the tape line for CON-08: the line counts boxes, so 36 rolls is 2 boxes and none are left over. */
const pick = async (line, k) => { const sel = { value: line, dataset: { k } }; buttons[".pl-mobmatch"] = [sel]; AM.after["#/pull"](); buttons[".pl-mobmatch"] = []; await sel.onchange(); };
await pick(TAPE, "s:CON-08");
p = AM.pullProgress(job);
assert.equal(p.js.mob.get(TAPE), 2); ok("a box line matched to the roll reads 36 rolls as its 2 boxes");
assert.ok(!leftKeys().includes("s:CON-08")); ok("the tape leaves Sent through Mobilize once picked (it used to take 2 rolls and leave 34)");

/* GLV-09 picked onto the glove line, which already has GLV-04 and is already full. */
await pick(GLOVE, "s:GLV-09");
const m = S.catalog.settings.mobMap[GLOVE];
assert.equal(m.itemId, "GLV-04"); assert.equal(JSON.stringify(m.also), JSON.stringify([{ itemId: "GLV-09" }])); ok("the line keeps its own match, the pick is added beside it");
assert.equal(leftKeys().length, 0); ok("nothing is left under not on a line yet");
p = AM.pullProgress(job);
assert.equal(p.js.mob.over.get(GLOVE), 2); ok("what went over the line's number shows on the line as extra");
assert.match(AM.screens["#/pull"](), /2 more went through Mobilize than this line asked for/); ok("the line says so");
assert.equal(toastMsg, "Matched. The list counts it now.");

/* ------------------------------------------------ 2. prices from a sheet */
const S2 = { me: "Jen", events: [], catalog: { stock: [
  { id: "BAG-11", name: "Glove bags 10in", uom: "EA", price: 273.06 },
  { id: "POLY-01", name: "Orange poly", uom: "RL", price: 40 },
  { id: "TAPE-02", name: "Duct tape 2in", uom: "RL", price: 5.6 },
  { id: "SUT-05", name: "Tyvek suit", uom: "EA", price: null }
], settings: {} } };
const AM2 = { esc, qty: x => String(x), state: S2, screens: {}, after: {}, $: () => ({}), $$: () => [],
  nowISO: () => "2026-12-16T18:00:00Z", dayISO: () => "2026-12-16", uomWord: u => ({ EA: "each", RL: "roll", BX: "box", CS: "case" })[u] || u,
  calc: C, fmtWhen: x => x, why: () => "" };
vm.runInContext(readFileSync(new URL("../public/prices.js", import.meta.url), "utf8"),
  vm.createContext({ AM: AM2, console, Blob: class {}, URL: {}, document: {}, FileReader: class {} }));
const sheet = [
  "Item ID,Name,Unit,Price paid for one,Takes effect",
  "BAG-11,Glove bags 10in,case,273.06,",
  "POLY-01,Orange poly,roll,$41.25,",
  "TAPE-02,Duct tape 2in,each,5.80,",
  "TAPE-02,Duct tape 2in,roll,5.90,2027-01-01",
  "SUT-05,Tyvek suit,each,9.50,Jan 1 2027",
  "NOPE-1,Nothing,each,3,",
  "BAG-11,,,,",
].join("\n");
let plan = AM2.pricePlan(S2.catalog, sheet, { since: "2026-12-01" });
const st = id => plan.rows.filter(r => r.id === id).map(r => r.status);
assert.equal(st("BAG-11").join(), "unit,twice"); ok("a case price on an each line is held back (BAG-11)");
assert.equal(st("TAPE-02").join(), "unit,twice"); ok("each is not roll; a second row for one item is not used");
assert.equal(st("NOPE-1").join(), "notFound"); ok("an ID the app does not have is left alone");
const poly = plan.rows.find(r => r.id === "POLY-01");
assert.equal(poly.status, "change"); assert.equal(poly.price, 41.25); assert.equal(poly.since, "2026-12-01"); assert.ok(poly.up); assert.equal(poly.pct, 3.1);
ok("$41.25 read, flagged up 3.1%, from the date on the screen");
const suit = plan.rows.find(r => r.id === "SUT-05");
assert.equal(suit.status, "first"); assert.equal(suit.since, "2027-01-01"); assert.ok(suit.future); ok("Jan 1 2027 is read and waits");

/* Jobs: poly went out on 5 Dec at $40 (re-costed from 1 Dec), and on 20 Nov (not). */
const ev = [
  { id: "a", type: "ISSUE", itemId: "POLY-01", jobId: "J", qty: 1, unitCost: 40, at: "2026-11-20T10:00:00Z" },
  { id: "b", type: "ISSUE", itemId: "POLY-01", jobId: "J", qty: 1, unitCost: 40, at: "2026-12-05T10:00:00Z" }
];
const res = AM2.applyPricePlan(plan, { recost: true });
assert.equal(res.changed, 1); assert.equal(res.waiting, 1); assert.equal(res.recosted, 1);
const P = S2.catalog.stock.find(s => s.id === "POLY-01");
assert.equal(P.price, 41.25); assert.equal(P.priceHeld.price, 41.25); assert.equal(P.priceLog[0].how, "price sheet"); ok("saved, held, and logged with who and how");
assert.equal(C.jobCost(S2.catalog, ev, "J").totals.issuedCost, 81.25); ok("only what went out from the day it took effect is re-costed");
const SU = S2.catalog.stock.find(s => s.id === "SUT-05");
assert.equal(SU.price, null); assert.equal(SU.pricePending.price, 9.5);
assert.equal(C.unitCostNow(SU, "2026-12-31T20:00:00Z"), null); assert.equal(C.unitCostNow(SU, "2027-01-01T15:00:00Z"), 9.5); ok("a waiting price costs scans from its day on, not before");
assert.equal(AM2.promotePrices({ today: "2026-12-31" }), false);
assert.equal(AM2.promotePrices({ today: "2027-01-01" }), true); assert.equal(SU.price, 9.5); assert.ok(!SU.pricePending); ok("on the day it becomes the price");

/* A delivery at more than our price: price stays, listed for a credit. */
const r1 = AM2.setPaidPrice(P, 44);
assert.ok(r1.over); assert.equal(P.price, 41.25); ok("a delivery at a higher price does not move a held price");
const more = AM2.chargedMore(S2.catalog, [{ id: "rc1", type: "RECEIVE", itemId: "POLY-01", qty: 10, unitCost: 44, at: "2026-12-16T12:00:00Z" },
  { id: "rc0", type: "RECEIVE", itemId: "POLY-01", qty: 10, unitCost: 44, at: "2026-11-01T12:00:00Z" }]);
assert.equal(more.length, 1); assert.equal(more[0].total, 27.5); ok("charged more lists it from the day it took effect, $2.75 x 10");
const csv = AM2.priceCSV();
assert.match(csv.split("\r\n")[0], /^Item ID,Name,Unit,Price paid for one,Takes effect$/);
assert.ok(csv.includes("POLY-01,Orange poly,roll,41.25,")); ok("the download is the same layout as the upload");

/* ------------------------------------------------ 3. disposal share */
const cat3 = { jobs: [], stock: [], units: [], settings: { bins: {
  asbestos: { cost: 800, bagsPerBin: 40, heavyAs: 1.5, pickups: [{ date: "2026-12-14", cost: 840, by: "Jen" }] },
  clean: { cost: 0, bagsPerBin: 30 } } } };
const wev = [
  { id: "w1", type: "WASTE", jobId: "A", bags: 5, stream: "asbestos", weight: "normal", at: "2026-12-10T10:00:00Z" },
  { id: "w2", type: "WASTE", jobId: "L", bags: 12, trailers: 1, stream: "asbestos", weight: "normal", bin: "site", at: "2026-12-11T10:00:00Z" },
  { id: "w3", type: "WASTE", jobId: "L", bags: 4, stream: "asbestos", weight: "heavy", at: "2026-12-12T10:00:00Z" },
  { id: "w4", type: "WASTE", jobId: "A", bags: 3, stream: "clean", at: "2026-12-12T10:00:00Z" },
  { id: "w5", type: "WASTE", jobId: "B", bags: 31, stream: "asbestos", at: "2026-12-13T10:00:00Z" },
  { id: "w6", type: "WASTE", jobId: "B", bags: 2, stream: "asbestos", at: "2026-12-15T10:00:00Z" }
];
let d = C.disposalOf(cat3, wev, "A");
assert.equal(d.streams.asbestos.share, 100); ok("5 bags of a 40 bag, $800 bin carries $100 (Jen's example)");
assert.deepEqual(d.missing, ["clean"]); assert.equal(d.streams.clean.share, null); ok("a bin not set shows the bags and says so, no made-up share");
d = C.disposalOf(cat3, wev, "L");
assert.equal(d.streams.asbestos.siteBags, 12); assert.equal(d.streams.asbestos.countedBags, 6); assert.equal(d.streams.asbestos.share, 120);
ok("bin on site is left out; 4 heavy bags count as 6");
assert.equal(C.jobCost(cat3, wev, "A").disposal.total, 100); ok("the job cost report carries the disposal share");
C.wasteOf(wev.concat([{ id: "we", type: "WASTE_EDIT", wasteId: "w1", jobId: "A", bin: "site", at: "2026-12-16T10:00:00Z" }]), "A", cat3);
assert.equal(C.disposalOf(cat3, wev.concat([{ id: "we", type: "WASTE_EDIT", wasteId: "w1", jobId: "A", bin: "site", at: "2026-12-16T10:00:00Z" }]), "A").streams.asbestos.share, 0);
ok("changing a load to bin on site takes it out of the share");
const t = C.binPickups(cat3, wev, "asbestos");
assert.equal(t.rows[0].bags, 42); assert.equal(t.rows[0].jobs, 3); assert.equal(t.rows[0].perBag, 20); assert.equal(t.sinceLast, 2);
ok("true-up: $840 over the 42 shop bags since the start is $20 a bag, 2 bags in the bin since");

console.log(`\n${n} checks passed`);
