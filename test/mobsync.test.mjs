/* JobTread into the shop: statuses, Shop / DOP tasks and mob sheets.
   Uses the real mob sheet on 26-20006 Oliver Ridge (read 2026-11-30).
   Run: node --import ./test/support/use-fake-blobs.mjs test/mobsync.test.mjs */
import { strict as assert } from "node:assert";
import { stageOf, parseKey, parseValues, prepOf, plan, ENTER, runMobSync, readJobTread } from "../netlify/functions/_mobsync.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };

assert.equal(stageOf("Pending"), "estimating");
assert.equal(stageOf("Estimate Awarded - Assign PM"), "turnover");
assert.equal(stageOf("Scheduled (Date promised)"), "scheduled");
assert.equal(stageOf("Loose Ends"), "site");
assert.equal(stageOf("Job Complete by A&M"), "done");
assert.equal(stageOf("Closed Fully Complete"), "closed");
assert.equal(stageOf("Closed Bid Lost"), "lost");
assert.equal(ENTER[0], "Estimate Awarded - Assign PM"); assert.equal(ENTER.at(-1), "Loose Ends");
ok("statuses follow the Nov 2026 stage sheet; jobs come in from Estimate Awarded - Assign PM");

assert.deepEqual(parseKey("GENERAL: Poly, white (rolls)"), { group: "GENERAL", name: "Poly, white", unit: "rolls" });
assert.deepEqual(parseKey("BAGS: Asbestos bags (yellow), 33x50 (rolls of 100)"), { group: "BAGS", name: "Asbestos bags (yellow), 33x50", unit: "rolls of 100" });
assert.deepEqual(parseKey("EQUIPMENT: Large NegAir (18x24)"), { group: "EQUIPMENT", name: "Large NegAir (18x24)", unit: "" });
assert.deepEqual(parseKey("CHEMICALS: Benefect disinfectant (spray bottles)").unit, "spray bottles");
ok("sheet wording splits into group, item and unit; a size in brackets stays in the name");

const p1 = { "GENERAL: Tyvek suits (boxes)": ["25"], "GENERAL: Spray glue, Maxi-Tack (each)": ["0"], "EQUIPMENT: Large NegAir (18x24)": ["1"],
  "OTHER: Anything else not on this list": "2 - Hilti 50 with 2\" flat bits\n2 - Grinders with floor grinder blades" };
const pv = parseValues(p1, "Mob sheet - Standard - Page 1 of 3");
assert.equal(pv.lines.length, 2);
assert.equal(pv.lines.find(l => l.name === "Tyvek suits").qty, 25);
assert.equal(pv.notes.length, 1); assert.match(pv.notes[0].text, /Hilti 50/);
ok("counts become lines, zero is skipped, the write-in box is kept as a note");

const tasks = [
  { startDate: "2026-12-03", progress: null, assignedMemberships: { nodes: [{ user: { name: "Jake Ngalongalay" } }] } },
  { startDate: "2026-12-03", progress: 0, assignedMemberships: { nodes: [{ user: { name: "Maxim Hahn" } }] } },
  { startDate: "2026-11-20", progress: 1, assignedMemberships: { nodes: [{ user: { name: "Old" } }] } }
];
assert.deepEqual(prepOf(tasks), { prepDate: "2026-12-03", pullBy: ["Jake Ngalongalay", "Maxim Hahn"] });
ok("the pull date is the next unfinished Shop / DOP task; a split task gives both names");

const jt = [
  { id: "A", number: "26-20006", name: "Oliver Ridge", address: "10021 116 St", status: "Scheduled (Date promised)", type: "Asbestos Abatement" },
  { id: "B", number: "26-00001", name: "Not yet", status: "Estimate Sent" },
  { id: "C", number: "26-00002", name: "Old one", status: "Job Post Mortem" },
  { id: "D", number: "26-00003", name: "Already here", status: "Job Complete by A&M" },
  { id: "E", number: "26-00004", name: "Manual", status: "Site Work In Progress", type: "Mitigation" }
];
const catJobs = [
  { id: "INV-1", name: "Already here", jobtreadId: "D", closed: false, strike: { s1: { by: "x" } }, mobSheet: { lines: [{ key: "k" }] }, mobDate: "2026-11-01" },
  { id: "INV-2", name: "10 Some St", number: "26-00004", closed: false }
];
const subs = { A: [{ form: "Mob sheet - Standard - Page 1 of 3", at: "2026-11-26T21:53:39Z", values: p1 }] };
const r = plan(catJobs, jt, { A: tasks }, subs, "2026-11-30T12:00:00Z", new Set(["A", "B", "E"]));
assert.deepEqual(r.added, ["JT-A"]);
const a = r.jobs.find(j => j.id === "JT-A");
assert.equal(a.mobDate, "2026-12-03"); assert.equal(a.jt.stage, "scheduled"); assert.equal(a.mobSheet.lines.length, 2); assert.equal(a.address, "10021 116 St");
ok("an awarded, scheduled job comes in with address, status, pull date, who pulls and its sheet");
assert.ok(!r.jobs.some(j => j.jobtreadId === "B")); assert.ok(!r.jobs.some(j => j.jobtreadId === "C"));
ok("a job not yet awarded, or long finished and not already here, stays out");
const d = r.jobs.find(j => j.id === "INV-1");
assert.equal(d.jt.status, "Job Complete by A&M"); assert.deepEqual(d.strike, { s1: { by: "x" } });
assert.equal(d.mobSheet.lines.length, 1); assert.equal(d.mobDate, "2026-11-01");
ok("a job past Loose Ends only moves its status; what the shop wrote and its last pull list stay");
const e = r.jobs.find(j => j.id === "INV-2");
assert.equal(e.jobtreadId, "E"); assert.equal(e.division, "restoration");
assert.ok(!r.jobs.some(j => j.id === "JT-E"));
ok("a job started in the shop with the same job number is linked, not doubled");

const r2 = plan(r.jobs, jt, { A: tasks }, subs, "2026-11-30T12:15:00Z", new Set(["A", "B", "E"]));
assert.equal(r2.added.length + r2.updated.length, 0);
ok("a second check with nothing changed writes nothing");

/* The whole run against a fake JobTread and the fake blob store. */
{
  const { getStore } = await import("@netlify/blobs");
  const s = getStore({ name: "am-inventory" });
  await s.setJSON("catalog", { jobs: catJobs, units: [], stock: [], meta: { rev: 4 } });
  const calls = [];
  const pave = async q => {
    calls.push(Object.keys(q.organization || {}).filter(k => k !== "$"));
    const o = q.organization;
    if (o.customFields) return { organization: { customFields: { nodes: [{ id: "S", name: "Status" }, { id: "T", name: "Job Type" }] }, taskTypes: { nodes: [{ id: "SD", name: "Shop / DOP" }] } } };
    const cf = (st, ty) => ({ nodes: [{ customField: { id: "S" }, value: st }, { customField: { id: "T" }, value: ty || "" }] });
    if (o.jobs && o.jobs.$.with) return { organization: { jobs: { nextPage: null, nodes: [
      { id: "A", number: "26-20006", name: "Oliver Ridge", location: { address: "10021 116 St" }, customFieldValues: cf("Scheduled (Date promised)", "Asbestos Abatement") }] } } };
    if (o.jobs) return { organization: { jobs: { nodes: [{ id: "D", number: "26-00003", name: "Already here", location: {}, customFieldValues: cf("Invoicing") }] } } };
    if (o.tasks) return { organization: { tasks: { nextPage: null, nodes: tasks.map(t => ({ ...t, job: { id: "A" } })) } } };
    if (o.formSubmissions) return { organization: { formSubmissions: { nextPage: null, nodes: [{ id: "f1", lastSubmittedAt: "2026-11-26T21:53:39Z", values: p1, form: { name: "Mob sheet - Standard - Page 1 of 3" }, job: { id: "A" } }] } } };
    throw new Error("unexpected query");
  };
  const out = await runMobSync(s, { grantKey: "k", organizationId: "org", pave, now: "2026-11-30T12:00:00Z" });
  assert.deepEqual(out.added, ["JT-A"]); assert.deepEqual(out.updated, ["INV-1"]);
  const cat = await s.get("catalog", { type: "json" });
  assert.equal(cat.meta.rev, 5); assert.equal(cat.jobs.find(j => j.id === "INV-1").jt.status, "Invoicing");
  const last = await s.get("mob-sync", { type: "json" });
  assert.equal(last.added[0], "JT-A");
  ok("the full run reads JobTread, writes the shop's list once (rev 4 to 5) and keeps the result");
}

console.log(`\n${n} JobTread-to-shop checks passed`);
