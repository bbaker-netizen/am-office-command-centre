/* A&M - JobTread into the shop (Jen, 2026-11-30).

   What comes across, every 15 minutes in working hours:
   - Every job at "Estimate Awarded - Assign PM" or later in the work process
     (up to Loose Ends) becomes a job in the shop, with its address. Earlier
     statuses stay out: Jen does not want a job in the shop before it is awarded.
   - The JobTread status rides on the job, so the shop works from the same steps
     as JobTread and the Claude skills (the "JobTread job stages - who moves the
     status" sheet, Nov 2026).
   - The Shop / DOP task(s) give the pull date and who does the pull. Watched by
     task TYPE, not name, because the one task may split into two and both keep
     the type.
   - The mob sheet forms (every form whose name starts "Mob sheet") give the
     pull list. Each answer is "GROUP: Item (unit)": count. Equipment is a count
     only; the unit is picked at the shop when it is scanned.

   Read only on the JobTread side. Nothing is written to JobTread. On the shop
   side only the JobTread fields of a job are written, never closed, strike,
   preMob or anything a phone owns. */

export const STATUSES = [
  "New Lead", "Estimating", "Estimate Review Required", "Estimate Sent",
  "Follow Up Required", "Pending", "Estimate Awarded - Assign PM",
  "Subcontractor PO Required", "TOM Required", "Upcoming To Be Scheduled",
  "Scheduling required", "Scheduled (Date promised)", "Site Work In Progress",
  "Loose Ends", "Job Complete by A&M", "PM Approvals / Pictures / Communication Sent",
  "Invoicing", "Job Post Mortem", "Closed Fully Complete", "Not Bid", "Closed Bid Lost"
];
const IDX = Object.fromEntries(STATUSES.map((s, i) => [s.toLowerCase(), i]));
const AWARDED = IDX["estimate awarded - assign pm"];
const SCHEDULED = IDX["scheduled (date promised)"];
const SITE = IDX["site work in progress"];
const LOOSE = IDX["loose ends"];
const COMPLETE = IDX["job complete by a&m"];
const CLOSED = IDX["closed fully complete"];

/* Statuses that bring a job INTO the shop. A job already in the shop keeps
   being followed through every later status. */
export const ENTER = STATUSES.slice(AWARDED, LOOSE + 1);

/* Where a status sits, in the shop's words. */
export function stageOf(status) {
  const i = IDX[String(status || "").trim().toLowerCase()];
  if (i == null) return "unknown";
  if (i >= IDX["not bid"]) return "lost";
  if (i < AWARDED) return "estimating";
  if (i < SCHEDULED) return "turnover";
  if (i < SITE) return "scheduled";
  if (i < COMPLETE) return "site";
  if (i < CLOSED) return "done";
  return "closed";
}

/* "GENERAL: Poly, white (rolls)" -> group GENERAL, name "Poly, white", unit rolls.
   "EQUIPMENT: Large NegAir (18x24)" has no unit word, so the bracket stays in the
   name. Only a last bracket that reads like a unit is taken as the unit. */
const UNIT_WORD = /^(rolls?( of \d+)?|each|boxes|box|packs?|pairs?|kits?|cases?( of \d+)?|spray bottles?|bottles?|bags?|sheets?|tubes?|pails?|litres?|gallons?|sets?)$/i;
export function parseKey(key) {
  const k = String(key || "").trim();
  const m = /^([^:]+):\s*(.+)$/.exec(k);
  const group = m ? m[1].trim() : "";
  let name = m ? m[2].trim() : k;
  let unit = "";
  const u = /\(([^()]+)\)\s*$/.exec(name);
  if (u && UNIT_WORD.test(u[1].trim())) { unit = u[1].trim(); name = name.slice(0, u.index).trim(); }
  return { group, name, unit };
}

/* One form's answers into lines. A number is a count; zero or blank is skipped;
   anything else (the "Anything else not on this list" box) is kept as a note. */
/* Jen, 14 Dec: the most used items on the mob sheet get one or two stars at
   the start of the field name ("** GENERAL: Tyvek suits (boxes)") so the PMs
   see them first. Matches are saved against the field name, so the stars are
   taken off before anything is keyed on it: a starred field keeps its match,
   and the star count rides along for the pull list to show. */
export function starsOf(key) {
  const m = /^[\s*\u2605\u2606\u2B50]+/.exec(String(key || ""));
  return { key: m ? String(key).slice(m[0].length).trim() : String(key || "").trim(), star: m ? (m[0].match(/[*\u2605\u2606\u2B50]/g) || []).length : 0 };
}

export function parseValues(values, form) {
  const lines = [], notes = [];
  for (const [rawKey, raw] of Object.entries(values || {})) {
    const { key, star } = starsOf(rawKey);
    const v = Array.isArray(raw) ? raw.join(", ") : String(raw == null ? "" : raw);
    const t = v.trim();
    if (!t) continue;
    const n = Number(t);
    if (Number.isFinite(n)) {
      if (n <= 0) continue;
      lines.push({ key: key.trim(), ...parseKey(key), qty: n, form, ...(star ? { star } : {}) });
    } else if (/^(yes|true|x|✓)$/i.test(t)) {
      lines.push({ key: key.trim(), ...parseKey(key), qty: 1, form, ...(star ? { star } : {}) });
    } else if (/^(no|false|n\/a|none)$/i.test(t)) {
      continue;
    } else {
      notes.push({ key: key.trim(), text: t.slice(0, 600), form });
    }
  }
  return { lines, notes };
}

const division = type => /mitigation/i.test(String(type || "")) ? "restoration" : "abatement";

/* The pull date and who pulls: the Shop / DOP tasks. The earliest one not yet
   finished; if they are all finished, the earliest of them. */
export function prepOf(tasks) {
  const list = (tasks || []).filter(t => t && t.startDate).sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  if (!list.length) return { prepDate: null, pullBy: [] };
  const open = list.filter(t => !(Number(t.progress) >= 1));
  const first = (open.length ? open : list)[0];
  const day = String(first.startDate).slice(0, 10);
  const pullBy = [];
  for (const t of list.filter(t => String(t.startDate).slice(0, 10) === day)) {
    for (const m of (t.assignedMemberships && t.assignedMemberships.nodes) || []) {
      const nm = m && m.user && m.user.name;
      if (nm && !pullBy.includes(nm)) pullBy.push(nm);
    }
  }
  return { prepDate: day, pullBy };
}

/* What the JobTread side says each shop job should carry. Pure, so it can be
   tested without JobTread. */
export function jtFields(j, tasks, subs, now) {
  const { prepDate, pullBy } = prepOf(tasks);
  const lines = [], notes = [], forms = [];
  let at = null;
  for (const s of (subs || []).slice().sort((a, b) => String(a.form || "").localeCompare(String(b.form || "")))) {
    const p = parseValues(s.values, s.form);
    lines.push(...p.lines); notes.push(...p.notes);
    if (s.form) forms.push(s.form);
    if (s.at && (!at || s.at > at)) at = s.at;
  }
  const out = {
    jobtreadId: j.id,
    number: j.number || "",
    name: j.name || "",
    jt: { status: j.status || "", stage: stageOf(j.status), type: j.type || "" },
    pullBy
  };
  if (j.address) out.address = j.address;
  if (j.type) out.division = division(j.type);
  if (prepDate) { out.mobDate = prepDate; out.mobDateFrom = "jobtread"; }
  out.mobSheet = forms.length ? { at, forms, lines, notes } : null;
  return out;
}

/* Which shop job is which JobTread job: the link first, then the Inventory Job
   ID stamped on the JobTread job, then the job number. No match by address:
   two jobs here share a building (Victorian Arms and Frost). */
export function matchJob(jobs, j) {
  const live = (jobs || []).filter(x => !x.mergedInto);
  return live.find(x => x.jobtreadId === j.id)
    || (j.inventoryJobId && live.find(x => x.id === j.inventoryJobId))
    || (j.number && live.find(x => !x.jobtreadId && String(x.number || "").trim() === String(j.number).trim()))
    || null;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* The whole change to the catalog's job list. Returns the new list and what
   changed. Jobs not yet in the shop come in only at ENTER statuses. */
export function plan(catalogJobs, jtJobs, tasksByJob, subsByJob, now = new Date().toISOString(), live = null) {
  const jobs = (catalogJobs || []).map(x => ({ ...x }));
  const added = [], updated = [];
  const enter = new Set(ENTER.map(s => s.toLowerCase()));
  for (const j of jtJobs) {
    let f = jtFields(j, tasksByJob[j.id], subsByJob[j.id], now);
    /* A job past Loose Ends is not read for tasks or forms, so only its status
       and name move. Its last pull list and date are left as they were. */
    const full = !live || live.has(j.id);
    if (!full) f = Object.fromEntries(Object.entries(f).filter(([k]) => ["jobtreadId", "number", "name", "address", "division", "jt"].includes(k)));
    const hit = matchJob(jobs, j);
    if (hit) {
      const before = JSON.stringify(pick(hit));
      Object.assign(hit, f);
      if (full && !f.mobSheet) delete hit.mobSheet;
      if (JSON.stringify(pick(hit)) !== before) { hit.jtSyncedAt = now; updated.push(hit.id); }
      continue;
    }
    if (!enter.has(String(j.status || "").toLowerCase())) continue;
    if (j.closedOn) continue;
    const id = "JT-" + j.id;
    jobs.push({
      id, ...f, phase: f.division === "restoration" ? "R2" : "P4",
      containment: null, waterCategory: null, areaSqFt: null, crewSize: null,
      preMob: {}, strike: {}, createdAt: now, createdBy: "JobTread", closed: false,
      fromJobTread: true, jtSyncedAt: now
    });
    added.push(id);
  }
  return { jobs, added, updated };
}
const KEYS = ["jobtreadId", "number", "name", "address", "division", "jt", "pullBy", "mobDate", "mobDateFrom", "mobSheet"];
const pick = o => Object.fromEntries(KEYS.map(k => [k, o[k] === undefined ? null : o[k]]));

/* ------------------------------------------------------------- JobTread side */

const PAVE = "https://api.jobtread.com/pave";
const wait = ms => new Promise(r => setTimeout(r, ms));

export function paveWith(grantKey, gapMs = 250) {
  let last = 0;
  return async query => {
    const since = Date.now() - last;
    if (since < gapMs) await wait(gapMs - since);
    last = Date.now();
    const r = await fetch(PAVE, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: { $: { grantKey }, ...query } }) });
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch { body = text; }
    if (!r.ok) throw new Error("JobTread said: " + (typeof body === "string" ? body : (body.message || "HTTP " + r.status)).slice(0, 200));
    return body;
  };
}

export const chunk = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };

/* The ids that change: found by name every run, so a field renamed or rebuilt
   in JobTread is a plain error rather than a silent empty list. */
async function ids(pave, org) {
  const r = await pave({ organization: { $: { id: org },
    customFields: { $: { size: 100, where: [["targetType"], "job"] }, nodes: { id: {}, name: {} } },
    taskTypes: { $: { size: 50 }, nodes: { id: {}, name: {} } } } });
  const cf = r?.organization?.customFields?.nodes || [];
  const tt = r?.organization?.taskTypes?.nodes || [];
  const status = cf.find(f => /^status$/i.test(f.name));
  const shop = tt.find(t => /shop\s*\/\s*dop/i.test(t.name));
  if (!status) throw new Error('JobTread has no job field called "Status".');
  if (!shop) throw new Error('JobTread has no task type called "Shop / DOP".');
  return {
    status: status.id, shop: shop.id,
    type: (cf.find(f => /^job type$/i.test(f.name)) || {}).id || null,
    inv: (cf.find(f => /^inventory job id$/i.test(f.name)) || {}).id || null
  };
}

function jobNode(n, F) {
  const v = id => ((n.customFieldValues?.nodes || []).find(x => x.customField?.id === id) || {}).value;
  return { id: n.id, number: n.number, name: n.name, closedOn: n.closedOn,
    address: n.location?.address || "", status: v(F.status) || "", type: F.type ? (v(F.type) || "") : "",
    inventoryJobId: F.inv ? (v(F.inv) || "") : "" };
}
const JOB_NODES = F => ({ id: {}, number: {}, name: {}, closedOn: {}, location: { address: {} },
  customFieldValues: { $: { size: 5, where: [["customField", "id"], "in", [F.status, F.type, F.inv].filter(Boolean)] },
    nodes: { value: {}, customField: { id: {} } } } });

/* Jobs at an ENTER status, plus every job already linked in the shop. */
export async function readJobTread(pave, org, linkedIds) {
  const F = await ids(pave, org);
  const out = new Map();
  let page = null;
  for (let i = 0; i < 20; i++) {
    const r = await pave({ organization: { $: { id: org }, jobs: { $: {
      size: 50, ...(page ? { page } : {}),
      with: { st: { _: "customFieldValues", $: { where: { and: [[["customField", "id"], F.status], ["value", "in", ENTER]] } }, count: {} } },
      where: { and: [[["st", "count"], ">", 0], ["closedOn", null]] } },
      nextPage: {}, nodes: JOB_NODES(F) } } });
    for (const n of r?.organization?.jobs?.nodes || []) out.set(n.id, jobNode(n, F));
    page = r?.organization?.jobs?.nextPage;
    if (!page) break;
  }
  const missing = (linkedIds || []).filter(id => id && !out.has(id));
  for (const g of chunk(missing, 40)) {
    const r = await pave({ organization: { $: { id: org }, jobs: { $: { size: 50, where: [["id"], "in", g] }, nodes: JOB_NODES(F) } } });
    for (const n of r?.organization?.jobs?.nodes || []) out.set(n.id, jobNode(n, F));
  }
  const jobs = [...out.values()];
  /* Only jobs still in play need their tasks and forms. A job well past
     Loose Ends keeps its last pull list. */
  const live = jobs.filter(j => !["done", "closed", "lost"].includes(stageOf(j.status))).map(j => j.id);
  const tasksByJob = {}, subsByJob = {};
  /* Small pages: JobTread refuses a query whose worst case is too big
     ("Request Entity Too Large"), and it counts every nested list at full size. */
  const pages = async (build, key) => {
    const all = []; let page = null;
    for (let i = 0; i < 10; i++) {
      const r = await pave(build(page));
      const c = r?.organization?.[key] || {};
      all.push(...(c.nodes || []));
      page = c.nextPage; if (!page) break;
    }
    return all;
  };
  for (const g of chunk(live, 10)) {
    const nodes = await pages(page => ({ organization: { $: { id: org }, tasks: { $: { size: 25, ...(page ? { page } : {}),
      where: { and: [[["taskType", "id"], F.shop], [["job", "id"], "in", g]] } }, nextPage: {},
      nodes: { id: {}, name: {}, startDate: {}, progress: {}, job: { id: {} },
        assignedMemberships: { $: { size: 5 }, nodes: { user: { name: {} } } } } } } }), "tasks");
    for (const t of nodes) (tasksByJob[t.job.id] = tasksByJob[t.job.id] || []).push(t);
  }
  for (const g of chunk(live, 5)) {
    const nodes = await pages(page => ({ organization: { $: { id: org }, formSubmissions: { $: { size: 25, ...(page ? { page } : {}),
      where: { and: [[["form", "name"], "like", "Mob sheet%"], ["isSubmitted", true], [["job", "id"], "in", g]] } }, nextPage: {},
      nodes: { id: {}, lastSubmittedAt: {}, values: {}, form: { name: {} }, job: { id: {} } } } } }), "formSubmissions");
    for (const s of nodes) {
      (subsByJob[s.job.id] = subsByJob[s.job.id] || []).push({ id: s.id, form: s.form?.name || "", at: s.lastSubmittedAt, values: s.values });
    }
  }
  /* A form filled twice on one job: the newest of each form counts. */
  for (const k of Object.keys(subsByJob)) {
    const best = new Map();
    for (const s of subsByJob[k]) { const b = best.get(s.form); if (!b || String(s.at) > String(b.at)) best.set(s.form, s); }
    subsByJob[k] = [...best.values()];
  }
  return { jobs, tasksByJob, subsByJob, live: new Set(live) };
}

/* ------------------------------------------- Shop / DOP done, nothing out */

/* Jen, 10 Dec 2026: "If the shop prep or mobilization task gets checked off in
   JobTread and nothing has been scanned out of inventory to that job, I'd like
   an alert to come to me saying the job seems to be moving forward with
   nothing out of inventory. After tomorrow, mobilizations without
   corresponding inventory tracking aren't allowed anymore."

   - Every Shop / DOP task on the job is 100% done, and the latest is dated on
     or after MOB_ALERT_FROM (Netlify, default 2026-12-10), so jobs that went
     out by hand before the rule are left alone.
   - Nothing went to the job in the shop app: no ISSUE, TRANSFER in, or pull
     list SEND.
   - Seen that way on two checks at least 30 minutes apart, so a crew that
     ticks the task and then scans the van is not reported.
   - One email per job, ever. Kept in the "mob-alerts" store. */
export const ALERTS = "mob-alerts";
export const ALERT_WAIT_MS = 30 * 60 * 1000;

export function doneShopTasks(tasks, from) {
  const list = (tasks || []).filter(t => t && t.startDate);
  if (!list.length || !list.every(t => Number(t.progress) >= 1)) return null;
  const last = list.map(t => String(t.startDate).slice(0, 10)).sort().pop();
  return last >= from ? list : null;
}

export function wentOut(events, shopJobId) {
  return (events || []).some(e => e && (
    (e.type === "ISSUE" && e.jobId === shopJobId) ||
    (e.type === "TRANSFER" && e.toJobId === shopJobId) ||
    (e.type === "SEND" && e.jobId === shopJobId)));
}

async function allEvents(s) {
  const idx = (await s.get("ev-index", { type: "json" })) || { months: [] };
  const out = [];
  for (const m of idx.months || []) {
    const doc = await s.get(m, { type: "json" });
    if (doc && doc.events) out.push(...doc.events);
  }
  return out;
}

export async function noScanAlerts(s, jt, catalogJobs, { send, to, from = "2026-12-10", now = new Date().toISOString() }) {
  const state = (await s.get(ALERTS, { type: "json" })) || { jobs: {} };
  state.jobs = state.jobs || {};
  const cands = [];
  for (const j of jt.jobs) {
    if (!jt.live.has(j.id)) continue;
    const st = state.jobs[j.id];
    if (st && (st.mailed || st.fine)) continue;
    const done = doneShopTasks(jt.tasksByJob[j.id], from);
    if (!done) { if (st) delete state.jobs[j.id]; continue; }
    const shop = matchJob(catalogJobs, j);
    if (!shop) continue;
    cands.push({ j, shop, done });
  }
  const mailed = [];
  if (cands.length) {
    const events = await allEvents(s);
    for (const { j, shop, done } of cands) {
      if (wentOut(events, shop.id)) { state.jobs[j.id] = { fine: now }; continue; }
      const st = state.jobs[j.id];
      if (!st || !st.seen) { state.jobs[j.id] = { seen: now }; continue; }
      if (Date.parse(now) - Date.parse(st.seen) < ALERT_WAIT_MS) continue;
      if (!to || !to.length || !send) continue;
      const by = [];
      for (const t of done) for (const m of (t.assignedMemberships && t.assignedMemberships.nodes) || []) {
        const nm = m && m.user && m.user.name; if (nm && !by.includes(nm)) by.push(nm);
      }
      const { noScanMessage } = await import("./_stockalert.mjs");
      const msg = noScanMessage({ job: j.name, number: j.number, address: j.address, tasks: done, by });
      try {
        await send({ to: to.join(", "), subject: msg.subject, text: msg.text, html: msg.html, by: "JobTread check" });
        state.jobs[j.id] = { ...st, mailed: now };
        mailed.push(j.id);
      } catch (e) { console.log("no scan alert failed:", e && e.message); }
    }
  }
  await s.setJSON(ALERTS, state);
  return mailed;
}

/* ------------------------------------------------------------------ the run */

export const CATALOG = "catalog";
export const STATE = "mob-sync";

export async function runMobSync(s, { grantKey, organizationId, pave, by = "JobTread check", now = new Date().toISOString(), alerts = null }) {
  if (!grantKey || !organizationId) throw new Error("JobTread is not connected yet. Add the grant key in Settings.");
  const P = pave || paveWith(grantKey);
  const first = await s.get(CATALOG, { type: "json" });
  if (!first) throw new Error("The shop's list is not on the server yet.");
  const linked = (first.jobs || []).map(j => j.jobtreadId).filter(Boolean);
  const jt = await readJobTread(P, organizationId, linked);
  for (let tries = 0; tries < 4; tries++) {
    const got = await s.getWithMetadata(CATALOG, { type: "json" });
    const cat = got.data;
    const r = plan(cat.jobs || [], jt.jobs, jt.tasksByJob, jt.subsByJob, now, jt.live);
    const result = { at: now, by, seen: jt.jobs.length, added: r.added, updated: r.updated };
    const finish = async () => {
      if (alerts) {
        try { result.noScan = await noScanAlerts(s, jt, r.jobs, { ...alerts, now }); }
        catch (e) { result.noScanError = e.message; }
      }
      await s.setJSON(STATE, result);
      return result;
    };
    if (!r.added.length && !r.updated.length) return finish();
    const doc = { ...cat, jobs: r.jobs, meta: { ...(cat.meta || {}), rev: ((cat.meta && cat.meta.rev) || 0) + 1, savedAt: now } };
    const w = await s.setJSON(CATALOG, doc, { onlyIfMatch: got.etag });
    if (w && w.modified) return finish();
  }
  throw new Error("The shop's list kept changing while JobTread was being read. It tries again at the next check.");
}
