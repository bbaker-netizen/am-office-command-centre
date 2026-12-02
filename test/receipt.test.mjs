/* Jen, 2 Dec 2026: stock in from a photo of the receipt, and her own label
   sizes. Loads the real public/receipt.js and the server's cleaning step.
   Run: node test/receipt.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { cleanRead, shelfHints } from "../netlify/functions/receipt.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };

const stock = [
  { id: "GLV-01", name: "Nitrile Gloves L", group: "PPE", uom: "BX" },
  { id: "GLV-02", name: "Nitrile Gloves XL", group: "PPE", uom: "BX", receiptNames: ["NITRILE GLV XL 100/BX"] },
  { id: "PLY-01", name: "Poly 6 mil", group: "Containment", uom: "RL" }
];

/* ---- server side: Claude's answer made safe */
const raw = { vendor: "Acklands", date: "2026-12-01", number: "INV 5531", total: "$212.10", gst: 10.1,
  lines: [
    { text: "NITRILE GLOVE L 100/BX", qty: "4", unitPrice: "18.50", match: "GLV-01", sure: "high" },
    { text: "POLY 6MIL 20X100", qty: 2, lineTotal: 165, match: "NOT-A-REAL-ID" },
    { text: "DELIVERY", qty: 1, unitPrice: 12, notStock: true },
    { text: "" }
  ] };
const read = cleanRead(raw, { stock });
assert.equal(read.lines.length, 3); ok("empty lines dropped");
assert.equal(read.lines[0].qty, 4); assert.equal(read.lines[0].unitPrice, 18.5); ok("numbers read from text");
assert.equal(read.lines[1].match, null); ok("a guessed id not on the shelf is dropped");
assert.equal(read.total, 212.1); ok("total with $ read");
assert.equal(cleanRead({ date: "Dec 1" }, { stock }).date, ""); ok("a date not in YYYY-MM-DD is left empty");
assert.deepEqual(shelfHints({ stock }).find(x => x.id === "GLV-02").sold, ["NITRILE GLV XL 100/BX"]); ok("earlier receipt wording goes to Claude as a hint");

/* ---- the screen's rules */
const S = { events: [], me: "Jen", catalog: { stock: JSON.parse(JSON.stringify(stock)), settings: {} } };
const AM = { esc: s => String(s ?? ""), qty: x => String(x), state: S, screens: {}, after: {}, $: () => null, $$: () => [] };
const ctx = vm.createContext({ AM, console, URL, Image: function () {}, document: {}, navigator: {} });
vm.runInContext(readFileSync(new URL("../public/receipt.js", import.meta.url), "utf8"), ctx);
const R = AM.receipt;

read.lines.push({ text: "Nitrile glv XL 100/bx", qty: 3, unitPrice: 19, match: null });
const rows = R.prepareRows(read, S.catalog.stock);
assert.equal(rows[0].choice, "GLV-01"); assert.equal(rows[0].how, "sure"); ok("Claude's sure match is used");
assert.equal(rows[1].choice, ""); assert.equal(rows[1].price, 82.5); ok("unmatched line waits for a person; price from line total");
assert.equal(rows[2].choice, "skip"); ok("delivery set to not for the shelf");
assert.equal(rows[3].choice, "GLV-02"); assert.equal(rows[3].how, "learned"); ok("matched the way it was matched last time, case and spacing ignored");

assert.equal(R.problems(rows).length, 1); ok("one line still to sort blocks saving");
rows[1].choice = "new"; rows[1].how = "hand"; rows[1].newName = "Poly 6 mil 20 x 100"; rows[1].newGroup = "";
assert.ok(R.problems(rows)[0].includes("group")); ok("new material needs a group");
rows[1].newGroup = "Containment"; rows[1].newUom = "RL";
assert.equal(R.problems(rows).length, 0); ok("all sorted, nothing in the way");
rows[0].qty = 0;
assert.ok(R.problems(rows)[0].includes("how many")); ok("zero quantity blocks saving");
rows[0].qty = 4;

const head = { vendor: "Acklands", number: "INV 5531", date: "2026-12-01", total: 212.1 };
const plan = R.buildSave(rows, head, S.catalog.stock, { nextTag: (g, k, o) => { let i = 2; while (o.taken.has("PLY-0" + i)) i++; return "PLY-0" + i; } });
assert.equal(plan.events.length, 3); ok("three lines go on the shelf, delivery does not");
assert.equal(plan.newItems.length, 1); assert.equal(plan.newItems[0].id, "PLY-02"); assert.equal(plan.newItems[0].price, 82.5); ok("new material gets the next tag and the price paid");
assert.deepEqual(JSON.parse(JSON.stringify(plan.events.map(e => [e.type, e.itemId, e.qty, e.unitCost]))), [["RECEIVE", "GLV-01", 4, 18.5], ["RECEIVE", "PLY-02", 2, 82.5], ["RECEIVE", "GLV-02", 3, 19]]); ok("ordinary RECEIVE movements with what was paid");
assert.deepEqual(JSON.parse(JSON.stringify(plan.learn.map(l => l.id))), ["GLV-01"]); ok("a new receipt wording is learned, an already learned one is not repeated");

S.events.push({ type: "RECEIVE", itemId: "GLV-01", qty: 4, at: "2026-12-02T15:00:00Z", receipt: plan.receipt });
assert.ok(R.alreadySaved(head, S.events)); ok("the same receipt again is caught");
assert.equal(R.alreadySaved({ ...head, number: "INV 5532" }, S.events), null); ok("a different receipt is not");

/* ---- label sizes: the check that a sheet fits the page */
const office = readFileSync(new URL("../public/office.js", import.meta.url), "utf8");
assert.ok(/\['5395', \{[^}]*cols: 2, rows: 4, w: 3\.375, h: 2\.333/.test(office)); ok("Avery 5395 is on the sheet list, 2 across 4 down");
const fn = office.match(/function sheetProblem\(o\) \{[\s\S]*?\n  \}/)[0];
const sheetProblem = vm.runInNewContext("(" + fn + ")");
assert.equal(sheetProblem({ cols: 2, rows: 4, w: 3.375, h: 2.333, top: 0.5833, left: 0.6875, pitchX: 3.75, pitchY: 2.5 }), ""); ok("5395 numbers fit a letter page");
assert.ok(sheetProblem({ cols: 3, rows: 4, w: 3.375, h: 2.333, top: 0.5, left: 0.5, pitchX: 3.75, pitchY: 2.5 }).includes("wider")); ok("too many across is caught");
assert.ok(sheetProblem({ cols: 2, rows: 4, w: 3.375, h: 2.333, top: 0.5, left: 0.5, pitchX: 3, pitchY: 2.5 }).includes("pitch")); ok("pitch smaller than the label is caught");

console.log(`\n${n} checks passed`);
