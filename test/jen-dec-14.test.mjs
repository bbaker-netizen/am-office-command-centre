/* Jen, 14 Dec 2026: fixing entries (VOID), merging duplicate jobs, a price
   correction re-costing what went out, stars on mob sheet field names, jobs
   merged field by field, and a finished demob found from the log.
   Run: node --import ./test/support/use-fake-blobs.mjs test/jen-dec-14.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import "../public/jobcalc.js";
import { deriveShop } from "../netlify/functions/_derive.mjs";
import { parseValues, starsOf } from "../netlify/functions/_mobsync.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const C = globalThis.AMJobCalc;

/* ---- 1. removing an entry: BGIS returns that were never scanned out */
const cat = { stock: [{ id: "BLD-01", name: "knife blades", uom: "PK", price: 5 }, { id: "POLY-07", name: "poly knife", uom: "EA", price: 3 }],
  units: [], jobs: [{ id: "BGIS", name: "BGIS RCMP Cafeteria", number: "26-20003" }] };
const ev = [
  { id: "c1", type: "COUNT", itemId: "BLD-01", qty: 10, at: "2026-12-01T10:00:00Z" },
  { id: "c2", type: "COUNT", itemId: "POLY-07", qty: 20, at: "2026-12-01T10:00:00Z" },
  { id: "r1", type: "RETURN", itemId: "BLD-01", jobId: "BGIS", qty: 1, at: "2026-12-12T10:00:00Z" },
  { id: "r2", type: "RETURN", itemId: "POLY-07", jobId: "BGIS", qty: 4, at: "2026-12-12T10:00:00Z" }
];
let d = deriveShop(cat, ev);
assert.equal(d.onHand.get("BLD-01"), 11);
const voids = [
  { id: "v1", type: "VOID", targetId: "r1", reason: "went out before the app", at: "2026-12-15T09:00:00Z", by: "Jen" },
  { id: "v2", type: "VOID", targetId: "r2", reason: "went out before the app", at: "2026-12-15T09:00:00Z", by: "Jen" }
];
d = deriveShop(cat, ev.concat(voids));
assert.equal(d.onHand.get("BLD-01"), 10); assert.equal(d.onHand.get("POLY-07"), 20); ok("removed returns no longer add stock that was never taken off");
assert.equal(C.effective(cat, ev.concat(voids)).filter(e => e.type === "RETURN").length, 0); ok("effective leaves the voided entries out");
d = deriveShop(cat, ev.concat(voids, [{ id: "u1", type: "UNVOID", targetId: "r1", at: "2026-12-15T09:05:00Z" }]));
assert.equal(d.onHand.get("BLD-01"), 11); ok("put back brings an entry back");

/* ---- 2. three copies of Jussila merged into one */
const cat2 = { stock: [{ id: "SUP-08", name: "tape", uom: "BX", price: 100 }], units: [{ id: "NEG-1", name: "Neg air" }],
  jobs: [{ id: "A", name: "12732 116st, Jussila" }, { id: "B", name: "12732 116st, Jussila", mergedInto: "A" }, { id: "C", name: "12732 116st, Jussila", mergedInto: "B" }] };
const ev2 = [
  { id: "i1", type: "ISSUE", itemId: "NEG-1", jobId: "C", qty: 1, at: "2026-12-10T10:00:00Z" },
  { id: "i2", type: "ISSUE", itemId: "SUP-08", jobId: "B", qty: 2, unitCost: 100, at: "2026-12-10T10:00:00Z" },
  { id: "w1", type: "WASTE", jobId: "C", bags: 30, at: "2026-12-11T10:00:00Z" }
];
const eff = C.effective(cat2, ev2);
assert.ok(eff.every(e => e.jobId === "A")); ok("entries on a copy (and a copy of a copy) read as the job kept");
assert.equal(C.wasteOf(ev2, "A", cat2).bags, 30); ok("waste logged on a copy shows on the job kept");
assert.equal(C.jobCost(cat2, ev2, "A").totals.issuedCost, 200); ok("cost on a copy counts on the job kept");

/* ---- 3. BAG-11 priced as a case: correcting it re-costs what went out */
const cat3 = { stock: [{ id: "BAG-11", name: "Glove Bags - 10\"", uom: "EA", price: 10.92,
  priceFixes: [{ from: 273.06, to: 10.92, at: "2026-12-15T10:00:00Z" }] }], units: [], jobs: [] };
const ev3 = [
  { id: "a", type: "ISSUE", itemId: "BAG-11", jobId: "J", qty: 3, unitCost: 273.06, at: "2026-12-12T10:00:00Z" },
  { id: "b", type: "RETURN", itemId: "BAG-11", jobId: "J", qty: 1, at: "2026-12-13T10:00:00Z" },
  { id: "c", type: "ISSUE", itemId: "BAG-11", jobId: "J", qty: 1, unitCost: 273.06, at: "2026-12-16T10:00:00Z" }
];
const jc = C.jobCost(cat3, ev3, "J");
assert.equal(jc.totals.issuedCost, Math.round((3 * 10.92 + 273.06) * 100) / 100); ok("issues before the fix are re-costed, a later one at that price is not");

/* ---- 4. stars on the mob sheet keep the match */
assert.deepEqual(starsOf("** GENERAL: Tyvek suits (boxes)"), { key: "GENERAL: Tyvek suits (boxes)", star: 2 });
const pv = parseValues({ "** GENERAL: Tyvek suits (boxes)": "3", "★ PPE: Gloves (boxes)": "1", "GENERAL: Brooms": "2" }, "Mob");
assert.equal(pv.lines[0].key, "GENERAL: Tyvek suits (boxes)"); assert.equal(pv.lines[0].star, 2); assert.equal(pv.lines[0].unit, "boxes");
assert.equal(pv.lines[1].key, "PPE: Gloves (boxes)"); assert.equal(pv.lines[2].star, undefined);
ok("starred field names are keyed without the stars, and keep the star count");

/* ---- 5. jobs merge field by field: a closed mark is not lost */
const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const grab = re => { const m = re.exec(src); if (!m) throw new Error("not found " + re); return m[0]; };
const ctx = vm.createContext({});
vm.runInContext([
  "const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);",
  "const CATALOG_LISTS = [['jobs', 'id'], ['stock', 'id']];",
  "const rowKey = (o, key) => String(o && o[key] != null ? o[key] : (o && o.name) || '');",
  "function mergeTombstones() { return {}; }",
  grab(/function mergeList[\s\S]*?\n}\n/),
  grab(/function mergeCatalog[\s\S]*?\n}\n/),
  "this.mergeCatalog = mergeCatalog;"
].join("\n"), ctx);
const job = { id: "G", name: "Gorman Willa", jt: { status: "Active" } };
const base = { jobs: [job], stock: [] };
const jake = { jobs: [{ ...job, closed: "2026-12-11T20:00:00Z" }], stock: [] };
const office = { jobs: [{ ...job, jt: { status: "Loose Ends" } }], stock: [] };
const m = ctx.mergeCatalog(jake, office, base);
assert.equal(m.jobs[0].closed, "2026-12-11T20:00:00Z"); assert.equal(m.jobs[0].jt.status, "Loose Ends");
ok("Jake's closed mark and the office's change to the same job both survive");

/* ---- 6. the render hold can be skipped by a search box */
assert.ok(/if \(!force && S\.renderRoute === r && holdingTyping\(view\)\)/.test(src)); ok("render({ force }) skips the typing hold");
const office_src = readFileSync(new URL("../public/office.js", import.meta.url), "utf8");
assert.ok(office_src.includes("AM.render({ force: true })")); ok("the office job search redraws while typing");

/* ---- 7. tools */
vm.runInContext(grab(/const TOOL_NAME_RE[\s\S]*?\n};\n/).replace("AM.isTool =", "this.isTool ="), ctx);
assert.ok(ctx.isTool({ name: "Push broom", group: "Job site supplies" }));
assert.ok(ctx.isTool({ name: "Dust pan" }));
assert.ok(!ctx.isTool({ name: "BAR TOWEL A GRADE", group: "Cleaning tools" }));
assert.ok(!ctx.isTool({ name: "Push broom", tool: false }));
assert.ok(ctx.isTool({ name: "Mystery", tool: true }));
ok("brooms and dust pans are tools; towels are not; the office flag wins");

console.log(`\n${n} checks passed`);
