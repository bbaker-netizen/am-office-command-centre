/* Jen, 10 Dec 2026: "I'm trying to add Nico and it won't save him and it
   won't save a pin." A name once taken off the list left a removal note keyed
   on its spelling, and every sync dropped anybody added back under it.
   Also: somebody not on the office list setting a PIN was told Saved.
   Run: node --import ./test/support/use-fake-blobs.mjs test/readd-person.test.mjs */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let n = 0; const ok = m => { n++; console.log("ok", m); };

/* ---- the phone's merge, lifted straight out of the live app.js */
const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const grab = re => { const m = src.match(re); assert.ok(m, "found " + re); return m[0]; };
const code = [
  grab(/const CATALOG_LISTS = \[[\s\S]*?\];/),
  grab(/const rowKey = [^\n]*\n/),
  grab(/const same = \(a, b\)[^\n]*\n/),
  grab(/const tombOf = [^\n]*\n/),
  grab(/function mergeTombstones[\s\S]*?\n}\n/),
  grab(/function mergeList[\s\S]*?\n}\n/),
  grab(/function mergeCatalog[\s\S]*?\n}\n/),
  "this.mergeCatalog = mergeCatalog;"
].join("\n");
const ctx = vm.createContext({});
vm.runInContext(code, ctx);
const { mergeCatalog } = ctx;

const removedAt = "2026-11-02T15:00:00.000Z";
const addedAt = "2026-12-10T14:55:00.000Z";
const zach = { id: "u1", name: "Zach Sikora", active: true };
const nicoNew = { id: "u9", name: "Nico Hallares", active: true, addedAt, pin: { salt: "s", hash: "h" } };

/* Another phone that still has the old removal and has never seen Nico back. */
const oldPhone = { users: [zach], deleted: { users: { "Nico Hallares": removedAt } } };
/* The office copy after Jen added him and cleared the note on her screen. */
const server = { users: [zach, nicoNew], deleted: { users: {} } };

let m = mergeCatalog(oldPhone, server, { users: [zach] });
assert.ok(m.users.some(u => u.name === "Nico Hallares"));
ok("a phone still holding the old removal keeps Nico added back after it");
assert.ok(m.users.find(u => u.name === "Nico Hallares").pin);
ok("his PIN comes with him");

/* Jen's own phone, if the server still had the note and an old Nico row. */
const jen = { users: [zach, nicoNew], deleted: { users: {} } };
const serverOld = { users: [zach, { id: "u0", name: "Nico Hallares", active: true }], deleted: { users: { "Nico Hallares": removedAt } } };
m = mergeCatalog(jen, serverOld, { users: [zach] });
const nico = m.users.filter(u => u.name === "Nico Hallares");
assert.equal(nico.length, 1); assert.equal(nico[0].id, "u9");
ok("the office's old removed row loses to the one added back");

/* A real removal still sticks. */
const gone = { users: [zach, { id: "u7", name: "Test Person", active: true }] };
m = mergeCatalog({ users: [zach], deleted: { users: { "Test Person": addedAt } } }, gone, gone);
assert.ok(!m.users.some(u => u.name === "Test Person"));
ok("a removal made after somebody was added still takes them off");
const oldRow = { users: [zach, { id: "u8", name: "Old Add", active: true, addedAt: removedAt }] };
m = mergeCatalog({ users: [zach], deleted: { users: { "Old Add": addedAt } } }, oldRow, oldRow);
assert.ok(!m.users.some(u => u.name === "Old Add"));
ok("an addedAt older than the removal does not bring anyone back");

/* ---- the add button clears the note and stamps the add */
const office = readFileSync(new URL("../public/office.js", import.meta.url), "utf8");
assert.match(office, /users\.push\(\{ id: AM\.uid\(\), name: n, active: true, addedAt: AM\.nowISO\(\) \}\)/);
assert.match(office, /if \(k\.toLowerCase\(\) === n\.toLowerCase\(\)\) delete dead\[k\]/);
ok("adding a name stamps addedAt and clears any removal of that spelling");

/* ---- server: a PIN from somebody who may not issue one is reported */
process.env.OFFICE_USERS = "Jen Garrison";
const { authStore, signToken, writeAuthIndex } = await import("../netlify/functions/_auth.mjs");
const { default: sync } = await import("../netlify/functions/sync.mjs");
const s = authStore();
const now = new Date().toISOString();
const catalog = { meta: { rev: 1 }, users: [
  { id: "u-jen", name: "Jen Garrison", active: true, pin: { salt: "x", hash: "y" }, pinSetAt: now },
  { id: "u-z", name: "Zach Sikora", active: true, pin: { salt: "x", hash: "z" }, pinSetAt: now }
] };
await s.setJSON("catalog", catalog);
await writeAuthIndex(s, catalog);

const put = async (u, body) => {
  const tok = await signToken(s, { u, p: now, t: Date.now() });
  const r = await sync(new Request("https://x/api/sync", { method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
const cur = async () => s.get("catalog", { type: "json" });
const phoneCopy = c => ({ ...c, users: c.users.map(({ pin, ...r }) => ({ ...r, hasPin: !!pin })) });

let c = phoneCopy(await cur());
c.users.push({ id: "u-n", name: "Nico Hallares", active: true, addedAt, pin: { salt: "a", hash: "b" } });
let r = await put("u-z", { ...c, meta: { basedOnRev: (await cur()).meta.rev } });
assert.equal(r.status, 200); assert.equal(r.body.pinsRefused, true);
const afterCrew = (await cur()).users.find(u => u.name === "Nico Hallares");
assert.ok(afterCrew && !afterCrew.pin);
ok("crew can add Nico, the PIN is not kept, and the phone is told so instead of Saved");

c = phoneCopy(await cur());
c.users.find(u => u.name === "Nico Hallares").pin = { salt: "a", hash: "b" };
r = await put("u-jen", { ...c, meta: { basedOnRev: (await cur()).meta.rev } });
assert.equal(r.status, 200); assert.ok(!r.body.pinsRefused);
assert.ok((await cur()).users.find(u => u.name === "Nico Hallares").pin.hash === "b");
ok("the office issues his PIN and it is kept");

console.log(`\n${n} re-add checks passed`);
