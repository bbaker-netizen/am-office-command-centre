/* Jen, 3 Dec 2026: stock in from a packing slip on the shop side, for the
   people she ticks, with a confirm before it saves.
   Run: node test/stock-in-slip.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { cleanRead } from "../netlify/functions/receipt.mjs";
import { buildAuthIndex, canStockIn, requireStockIn, mergeSecrets } from "../netlify/functions/_auth.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };

const stock = [
  { id: "GLV-01", name: "Nitrile Gloves L", group: "PPE", uom: "BX", price: 18.5 },
  { id: "PLY-01", name: "Poly 6 mil", group: "Containment", uom: "RL", price: 80 }
];

/* ---- server: a slip has no prices, and that is not a problem */
const slip = cleanRead({ vendor: "Hazmasters", number: "PS 88120",
  lines: [{ text: "NITRILE GLOVE L 100/BX", qty: 6, match: "GLV-01", sure: "high" },
          { text: "POLY 6MIL 20X100", qty: 2, match: "PLY-01", sure: "high" }] }, { stock });
assert.equal(slip.kind, "slip"); ok("no prices on any line reads as a packing slip");
assert.equal(slip.lines[0].unitPrice, null); ok("slip lines carry no price");
assert.equal(cleanRead({ kind: "receipt", lines: [{ text: "x", qty: 1 }] }, { stock }).kind, "receipt"); ok("Claude saying receipt is kept");
assert.equal(cleanRead({ lines: [{ text: "x", qty: 1, unitPrice: 4 }] }, { stock }).kind, "receipt"); ok("priced lines read as a receipt");

/* ---- the screen's rules */
const S = { events: [], me: "Zach", isOffice: false, route: "#/slip",
  catalog: { stock: JSON.parse(JSON.stringify(stock)), settings: {},
    users: [{ id: "u1", name: "Zach", hasPin: true, stockIn: true }, { id: "u2", name: "Temp", hasPin: true }] } };
const AM = { esc: s => String(s ?? ""), qty: x => String(x), state: S, screens: {}, after: {}, $: () => null, $$: () => [] };
vm.runInContext(readFileSync(new URL("../public/receipt.js", import.meta.url), "utf8"),
  vm.createContext({ AM, console, URL, Image: function () {}, document: {}, navigator: {} }));
const R = AM.receipt;

assert.ok(AM.screens["#/slip"] && AM.after["#/slip"]); ok("the shop has its own door to the screen");
assert.equal(AM.screens["#/slip"], AM.screens["#/receipt"]); ok("same screen as the office one");
assert.equal(R.canStockIn(S), true); ok("a ticked person can stock in");
assert.equal(R.canStockIn({ ...S, me: "Temp" }), false); ok("somebody not ticked cannot");
assert.equal(R.canStockIn({ ...S, me: "Temp", isOffice: true }), true); ok("the office always can");
assert.equal(R.canStockIn({ ...S, me: "Temp", catalog: { users: [{ name: "Temp" }] } }), true); ok("before anybody has a PIN, it is open like the rest of the app");
assert.equal(R.canStockIn({ ...S, catalog: { users: [{ name: "Zach", hasPin: true, stockIn: true, active: false }] } }), false); ok("access taken away stops it too");

const rows = R.prepareRows(slip, S.catalog.stock);
assert.equal(R.problems(rows).length, 0); ok("a slip with no prices is not held up for prices");
const head = { kind: "slip", vendor: "Hazmasters", number: "PS 88120", date: "2026-12-03" };
const plan = R.buildSave(rows, head, S.catalog.stock, { nextTag: () => "X", confirmedBy: "Zach", confirmedAt: "2026-12-03T16:00:00Z" });
assert.equal(plan.prices.length, 0); ok("a slip leaves every price alone");
assert.equal(plan.events.every(e => e.unitCost === undefined), true); ok("no price on the movements");
assert.equal(plan.events[0].receipt.kind, "slip"); assert.equal(plan.events[0].receipt.confirmedBy, "Zach"); ok("who confirmed the slip is kept on each line");
assert.ok(plan.events[0].note.startsWith("from a packing slip")); ok("note says packing slip");
assert.ok(R.CONFIRM_WORDS.includes("I confirm the items on this slip are on the shelf and the counts are correct")); ok("Jen's confirm words");

/* The screen will not save without the tick. */
const src = readFileSync(new URL("../public/receipt.js", import.meta.url), "utf8");
assert.ok(/async function doSave\(btn, confirmed\) \{\s*if \(problems\(rc\.rows\)\.length \|\| !confirmed\) return;/.test(src)); ok("save refuses without the confirm");
assert.ok(/id="rcYes" disabled/.test(src) && /yes\.disabled = !tick\.checked/.test(src)); ok("confirm button stays off until ticked");

/* ---- the shop button and the people tick */
const crew = readFileSync(new URL("../public/crew.js", import.meta.url), "utf8");
assert.ok(crew.includes('href="#/slip"') && crew.includes("Add from a packing slip or receipt")); ok("button under Stock arrived");
const office = readFileSync(new URL("../public/office.js", import.meta.url), "utf8");
assert.ok(office.includes('value="sin"') && office.includes("$$('.usin')")); ok("people screen has the tick");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
assert.ok(!/SETTINGS_ROUTES = \[[^\]]*#\/slip/.test(app)); ok("#/slip is a shop screen, not an office one");

/* ---- server: who may call /api/receipt */
assert.equal(buildAuthIndex({ users: [{ id: "u1", name: "Zach", stockIn: true }] }).users.u1.stockIn, true); ok("the tick reaches the sign-in summary");
const prev = process.env.OFFICE_USERS; process.env.OFFICE_USERS = "Jen Garrison";
assert.equal(canStockIn({ id: "u1", name: "Zach", stockIn: true }), true); ok("ticked crew allowed");
assert.equal(canStockIn({ id: "u2", name: "Temp" }), false); ok("unticked crew refused");
assert.equal(canStockIn({ id: "u3", name: "Jen Garrison" }), true); ok("office allowed");
assert.equal(requireStockIn({ amUser: { id: "u2", name: "Temp" } }).status, 403); ok("refused with 403");
assert.equal(requireStockIn({}), null); ok("open gate lets it through");

/* A crew phone cannot tick itself, or untick somebody else. */
const existing = { users: [{ id: "u1", name: "Zach", stockIn: true }, { id: "u2", name: "Temp" }] };
const crewSave = mergeSecrets({ users: [{ id: "u1", name: "Zach" }, { id: "u2", name: "Temp", stockIn: true }, { id: "u9", name: "New", stockIn: true }] }, existing, { office: false });
assert.equal(crewSave.users.find(u => u.id === "u1").stockIn, true); ok("crew phone cannot take the tick away");
assert.equal(crewSave.users.find(u => u.id === "u2").stockIn, undefined); ok("crew phone cannot give itself the tick");
assert.equal(crewSave.users.find(u => u.id === "u9").stockIn, undefined); ok("a name added on a crew phone comes without it");
const officeSave = mergeSecrets({ users: [{ id: "u2", name: "Temp", stockIn: true }] }, existing, { office: true });
assert.equal(officeSave.users[0].stockIn, true); ok("the office can tick it");
if (prev === undefined) delete process.env.OFFICE_USERS; else process.env.OFFICE_USERS = prev;

console.log(`\n${n} checks passed`);
