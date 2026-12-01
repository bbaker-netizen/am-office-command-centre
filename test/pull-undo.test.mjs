/* Jen, 1 Dec 2026: an item not kept in the app, ticked off by hand by
   mistake, has to be easy to set back to not pulled. Also: a line wrongly
   set to "tick it off by hand" can have that match cleared.
   Loads the real public/pull.js against a small stand-in for the app.
   Run: node test/pull-undo.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let n = 0; const ok = m => { n++; console.log("ok", m); };

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let idn = 0;
const job = { id: "J1", address: "1 Test St", mobSheet: { lines: [
  { key: "Tools|Wet vac hose", group: "Tools", name: "Wet vac hose", qty: 1, unit: "" },
  { key: "Materials|Poly 6 mil", group: "Materials", name: "Poly 6 mil", qty: 2, unit: "roll" }
], notes: [] } };
const S = { events: [], me: "Jen", catalog: { jobs: [job], units: [], stock: [{ id: "POLY6", name: "Poly 6 mil" }],
  settings: { mobMap: { "Tools|Wet vac hose": { skip: true } } } } };
const buttons = {};
let modalHtml = "", toastMsg = "";
let lookup = () => ({});
const AM = {
  esc, qty: x => String(x), state: S, screens: {}, after: {},
  $: sel => lookup(sel),
  $$: sel => buttons[sel] || [],
  nowISO: () => new Date().toISOString(),
  jobLabel: id => id, dayShort: x => x, beep() {}, buzz() {}, beepDup() {},
  toast: m => { toastMsg = m; },
  modal: (html, cb) => { modalHtml = html; if (cb) cb({}); }, closeModal() {}, render() {},
  saveCatalog: async () => {},
  record: async e => { S.events.push({ id: "e" + (++idn), at: new Date().toISOString(), ...e }); },
  recordMany: async list => { for (const e of list) await AM.record(e); }
};
globalThis.location = { hash: "#/pull?job=J1" };
const ctx = vm.createContext({ AM, location: globalThis.location, confirm: () => true, console });
vm.runInContext(readFileSync(new URL("../public/pull.js", import.meta.url), "utf8"), ctx);

const screen = () => AM.screens["#/pull"]();
const hose = "Tools|Wet vac hose";
const press = (cls, key) => {
  const b = { dataset: { key } };
  buttons[cls] = [b]; AM.after["#/pull"](); buttons[cls] = [];
  return b.onclick();
};

let html = screen();
assert.match(html, /Tick off by hand/);
assert.doesNotMatch(html, /pl-undo/);
ok("a hand-tick line starts as waiting, with a Tick off by hand button and no Undo");

await press(".pl-go", hose);
html = screen();
assert.match(html, /Ticked off by hand/);
assert.match(html, /class="btn-ghost pl-undo"[^>]*>Undo, not pulled</);
assert.match(html, /1 of 2<\/strong> pulled/);
ok("once ticked it shows Ticked off by hand and a plain Undo, not pulled button");

await press(".pl-undo", hose);
html = screen();
assert.match(html, /0 of 2<\/strong> pulled/);
assert.match(html, /Tick off by hand/);
assert.equal(toastMsg, "Set back to not pulled.");
ok("Undo sets it back to not pulled, with no shelf message for a hand item");

await press(".pl-go", hose);
assert.match(screen(), /1 of 2<\/strong> pulled/);
ok("it can be ticked again after an undo");

await press(".pl-go", "Materials|Poly 6 mil");
await press(".pl-undo", "Materials|Poly 6 mil");
assert.match(toastMsg, /Put it back on the shelf/);
ok("undo on a shop item still reminds to put it back on the shelf");

press(".pl-match", hose);
assert.match(modalHtml, /Clear the match/);
assert.doesNotMatch(modalHtml, /id="mtSkip"/);
ok("Change on a hand-tick line offers Clear the match");

lookup = sel => sel === "#mtClear" ? (buttons.clear = {}) : ({});
press(".pl-match", hose);
await buttons.clear.onclick();
assert.equal(S.catalog.settings.mobMap[hose], undefined);
assert.doesNotMatch(screen(), /not kept in the app/);
ok("Clear the match takes the hand-tick setting off the line");

console.log(`\n${n} checks passed`);
