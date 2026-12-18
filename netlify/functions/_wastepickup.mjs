/* A&M - waste log into the garbage pickup task in JobTread (Jen, 11 Dec 2026).

   "When the waste log is filled in, can it alert Hayley with what's on the
   job? She handles dispatch, so she needs to know the waste type, the counts
   and whether it's normal or heavy so she can book the pickup."
   "What I'd like is for the waste log to fill in the garbage pickup task on
   that job ... If the job already has a garbage pickup task, it updates that
   task. If there isn't one, can it create the task on the job?"

   What happens, every time a load is logged or changed on the phone (sync.mjs
   hands the new WASTE and WASTE_EDIT movements here once they are stored):

   1. The job's waste is worked out from the whole log (public/jobcalc.js), so
      an edited load reads right.
   2. The job's garbage pickup task in JobTread is found: the schedule
      template's "Bin removal or garbage back to shop", or any task with
      garbage, bin removal or waste pick up in its name. An open one first.
   3. The app writes its block into the task description, between two marker
      lines, and leaves anything a person wrote there alone. If the job has no
      such task, one is made: "Bin removal or garbage back to shop", task type
      Demobilization.
   4. The dispatcher is added to the task (nobody already on it is taken off),
      which is what makes JobTread tell her. Her name is WASTE_DISPATCH_NAME in
      Netlify, "Hayley" if not set. If JobTread has nobody by that name the
      task is still filled in, and the email says so.
   5. An email goes to dispatch with who logged it, because the task itself is
      read by everyone on the job, temps included, and A&M's JobTread rules
      keep crew names off it. WASTE_DISPATCH_EMAIL in Netlify, otherwise the
      same people as the inventory check emails.

   A job made on a phone that is not linked to JobTread yet is skipped, and the
   email says so, so dispatch still hears about it. */

import "../../public/jobcalc.js";
import { membershipFor } from "./_claims.mjs";
import { alertRecipients } from "./_stockalert.mjs";
import { ACCOUNTS } from "./_accounts.mjs";

const calc = () => globalThis.AMJobCalc;
export const TASK_NAME = "Bin removal or garbage back to shop";
export const TASK_RE = /bin removal|garbage|waste pick|pick ?up waste/i;
export const STATE = "waste-pickup";

const escHtml = t => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const when = iso => {
  const d = iso ? new Date(iso) : new Date();
  return (isNaN(d) ? new Date() : d).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" });
};

/* The day a teardown was done, in Edmonton, as YYYY-MM-DD. The pickup task
   is put on that day so it shows on the schedule, and Hayley moves it to the
   day the driver goes (Jen, 18 Dec). Pure. */
export function edmontonDay(iso) {
  const d = iso ? new Date(iso) : new Date();
  return (isNaN(d) ? new Date() : d).toLocaleDateString("en-CA", { timeZone: "America/Edmonton" });
}

/* JobTread hands back at most 100 records a request ("Expected size of 200
   to be no more than 100", 26-20259, 18 Dec). This asks 100 at a time and
   follows nextPage until there are no more. build(args) returns the query
   for one page; pick(res) returns the connection. */
export async function allPages(pave, build, pick, max = 20) {
  const nodes = [];
  let page = null, n = 0, first = null;
  do {
    const args = { size: 100 }; if (page) args.page = page;
    const res = await pave(build(args));
    if (!first) first = res;
    const c = pick(res);
    if (!c) break;
    nodes.push(...(c.nodes || []));
    page = c.nextPage || null;
  } while (page && ++n < max);
  return { nodes, first };
}

/* The task to fill in, or null. Pure. */
export function pickTask(tasks) {
  const list = (tasks || []).filter(t => t && TASK_RE.test(t.name || ""));
  if (!list.length) return null;
  const open = list.filter(t => !(Number(t.progress) >= 1));
  const pool = open.length ? open : list;
  return pool.find(t => (t.name || "").trim().toLowerCase() === TASK_NAME.toLowerCase()) || pool[0];
}

/* The email to dispatch. Pure. */
export function dispatchMessage({ job, number, address, waste, by, jtUrl, taskNote, edited, pickup, teardown, trip, where }) {
  const t = waste.totals;
  const row = (label, x) => x.loads ? [label, `${x.bags} bags, ${x.trailers} trailer loads, ${x.heavy ? "HEAVY (wet), needs extra help" : "normal"}`] : null;
  const rows = [
    ["Job", [number, job].filter(Boolean).join(" ")],
    ...(address ? [["Site", address]] : []),
    row("Asbestos", t.asbestos), row("Clean demo", t.clean),
    ...(where ? [["Where on site", calc().whereWords(where)]] : []),
    [trip ? "Trip by" : "Logged by", by || "someone on the crew"],
    ["When", when(waste.lastAt)]
  ].filter(Boolean);
  const heavy = t.asbestos.heavy || t.clean.heavy;
  const subject = `Waste pickup${heavy ? " (HEAVY)" : ""}: ${[number, job].filter(Boolean).join(" ")}`;
  const lead = trip ? "A pickup trip took part of it. This is what is still waiting on site for the next trip." :
    teardown ? "The site lead finished teardown in the inventory app. This is what is waiting on site for pickup." :
    edited ? "The waste on this job was changed in the inventory app. These are the new totals." : "Waste was logged off this job in the inventory app. Totals so far:";
  const back = pickup ? calc().pickupLines(pickup) : [];
  const backTxt = pickup ? `\n\nComing back to the shop:\n${back.length ? back.map(x => "- " + x).join("\n") : "- nothing but the waste"}` : "";
  const backHtml = pickup ? `<p><b>Coming back to the shop</b></p><ul>${back.length ? back.map(x => `<li>${escHtml(x)}</li>`).join("") : "<li>nothing but the waste</li>"}</ul>` : "";
  const tail = [taskNote, jtUrl ? `JobTread: ${jtUrl}` : ""].filter(Boolean).join("\n");
  return {
    subject: trip ? subject.replace(/^Waste pickup/, "Still waiting for pickup") : teardown ? subject.replace(/^Waste pickup/, "Pickup ready") : subject,
    text: `${lead}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}${backTxt}\n\n${tail}`,
    html: `<div style="font-family:Arial;font-size:14px;color:#1a1917;line-height:1.5"><p>${escHtml(lead)}</p><table>${rows.map(([k, v]) =>
      `<tr><td style="padding:2px 12px 2px 0;color:#555">${escHtml(k)}</td><td><b>${escHtml(v)}</b></td></tr>`).join("")}</table>${backHtml}
      <p>${escHtml(taskNote || "")}</p>${jtUrl ? `<p><a href="${escHtml(jtUrl)}">Open the job in JobTread</a></p>` : ""}</div>`
  };
}

async function allEvents(s) {
  const idx = (await s.get("ev-index", { type: "json" })) || { months: [] };
  const docs = await Promise.all((idx.months || []).map(m => s.get(m, { type: "json" })));
  return docs.flatMap(d => (d && d.events) || []);
}

/* fresh: the WASTE / WASTE_EDIT movements just stored. pave: a JobTread
   caller, or null when JobTread is not connected. send: sendEmail. */
export async function wastePickup(s, fresh, { pave, organizationId, send, env = process.env, now = new Date().toISOString() }) {
  /* Jen, 17 Dec: dispatch hears when the site lead teardown is done, with
     the list waiting for pickup, not on every load of waste. A load logged or
     changed after the teardown is done still updates the task and email. */
  /* Jen, 18 Dec: when the site lead takes everything in his own truck the
     job is fully torn down, so there is no pickup task, no email and no waste
     log on a task. A pickup trip that leaves something behind updates the
     task and tells Hayley with only what is left. */
  const pre = (fresh || []).filter(e => e && (e.type === "WASTE" || e.type === "WASTE_EDIT" || e.type === "TEARDOWN_DONE" || e.type === "PICKUP_TRIP") && e.jobId);
  if (!pre.length) return { jobs: [] };
  const catalog = (await s.get("catalog", { type: "json" })) || {};
  const stored = await allEvents(s);
  const ids = new Set(stored.map(e => e && e.id).filter(Boolean));
  const events = stored.concat(pre.filter(e => !e.id || !ids.has(e.id)));
  const lastTeardown = jobId => {
    let t = null;
    for (const e of events) {
      if (e.jobId !== jobId) continue;
      if (e.type === "TEARDOWN_DONE") t = e.allTaken ? null : { ...e };
      else if (e.type === "PICKUP_TRIP" && t) t = { ...t, items: e.left || [] };
      else if (e.type === "PICKUP_DONE") t = null;
    }
    return t;
  };
  const list = pre.filter(e => !(e.type === "TEARDOWN_DONE" && e.allTaken) && lastTeardown(e.jobId));
  if (!list.length) return { jobs: [] };
  const state = (await s.get(STATE, { type: "json" })) || {};
  const out = [];
  let to = [];
  const set = String(env.WASTE_DISPATCH_EMAIL || "").split(",").map(x => x.trim()).filter(x => /@/.test(x));
  if (set.length) to = set;
  else { try { to = alertRecipients(env, await s.get(ACCOUNTS, { type: "json" })); } catch (e) { to = alertRecipients(env, null); } }
  const dispatchName = String(env.WASTE_DISPATCH_NAME || "Hayley").trim();

  for (const jobId of [...new Set(list.map(e => e.jobId))]) {
    const mine = list.filter(e => e.jobId === jobId);
    const job = (catalog.jobs || []).find(j => j.id === jobId) || {};
    const waste = calc().wasteLeftOf(calc().wasteOf(events, jobId, catalog));
    const td = lastTeardown(jobId) || {};
    const by = (mine[mine.length - 1] || {}).by || waste.lastBy;
    const r = { jobId, jobtreadId: job.jobtreadId || null, at: now };
    let taskNote = "";
    try {
      if (!job.jobtreadId) {
        taskNote = "This job is not linked to JobTread yet, so no pickup task was filled in.";
        r.skipped = "not linked";
      } else if (!pave) {
        taskNote = "JobTread is not connected, so no pickup task was filled in.";
        r.skipped = "not connected";
      } else {
        /* 100 at a time, paged. A&M has about 190 JobTread users, and
           JobTread refuses any request for more than 100. */
        const taskQ = { id: {}, name: {}, description: {}, progress: {}, startDate: {}, endDate: {}, assignedMemberships: { $: { size: 20 }, nodes: { id: {} } } };
        const tk = await allPages(pave,
          args => ({ job: { $: { id: job.jobtreadId }, id: {}, number: {}, name: {}, tasks: { $: args, nextPage: {}, nodes: taskQ } },
            organization: { $: { id: organizationId }, taskTypes: { $: { size: 50 }, nodes: { id: {}, name: {} } } } }),
          res => res && res.job && res.job.tasks);
        const jt = tk.first && tk.first.job;
        if (!jt) throw new Error("JobTread does not know that job any more");
        const mb = await allPages(pave,
          args => ({ organization: { $: { id: organizationId }, memberships: { $: args, nextPage: {}, nodes: { id: {}, role: { name: {} }, user: { name: {} } } } } }),
          res => res && res.organization && res.organization.memberships);
        const who = membershipFor(dispatchName, mb.nodes);
        const task = pickTask(tk.nodes);
        const block = calc().wasteTaskText(waste, when(waste.lastAt), td.items || [], td.where || "");
        const day = edmontonDay(td.at || now);
        /* Hayley is the dispatcher and picks the driver. Assigning her, with
           notify on, puts it on her list and JobTread alerts her; she
           reassigns it to the driver. A pickup task lands in the middle of a
           job, so it cannot just sit unassigned. */
        if (task) {
          const ids = new Set(((task.assignedMemberships && task.assignedMemberships.nodes) || []).map(m => m.id));
          const adding = who && !ids.has(who.id);
          if (who) ids.add(who.id);
          await pave({ updateTask: { $: { id: task.id, description: calc().mergeTaskDescription(task.description, block), assignedMembershipIds: [...ids],
            ...(adding ? { notify: true } : {}),
            ...(task.startDate ? {} : { startDate: day, endDate: day }) } } });
          r.taskId = task.id; r.action = "updated"; r.date = task.startDate || day;
        } else {
          const type = (((tk.first.organization || {}).taskTypes || {}).nodes || []).find(t => /demobili/i.test(t.name || ""));
          const c = await pave({ createTask: { $: { targetId: jt.id, targetType: "job", name: TASK_NAME, description: block,
            startDate: day, endDate: day, notify: true,
            assignedMembershipIds: who ? [who.id] : [], ...(type ? { taskTypeId: type.id } : {}) }, createdTask: { id: {} } } });
          r.taskId = c && c.createTask && c.createTask.createdTask && c.createTask.createdTask.id; r.action = "created"; r.date = day;
        }
        r.dispatcher = who ? who.user.name : null;
        taskNote = `The "${task ? task.name : TASK_NAME}" task on the job was ${r.action === "created" ? "made" : "filled in"} (on the schedule for ${r.date})` +
          (who ? ` and ${who.user.name} is on it to pick the driver.` : `. Nobody called "${dispatchName}" is a JobTread user, so nobody was added to the task. Set WASTE_DISPATCH_NAME in Netlify to the dispatcher's JobTread name.`);
        try {
          const logDoc = (await s.get("jobtread-log", { type: "json" })) || { entries: [] };
          logDoc.entries.unshift({ at: now, action: r.action === "created" ? "createTask waste pickup" : "updateTask waste pickup", by: by || "shop", jobId: jt.id,
            changes: [`asbestos ${waste.totals.asbestos.bags} bags`, `clean demo ${waste.totals.clean.bags} bags`, (waste.totals.asbestos.heavy || waste.totals.clean.heavy) ? "heavy" : "normal"] });
          logDoc.entries = logDoc.entries.slice(0, 300);
          await s.setJSON("jobtread-log", logDoc);
        } catch (e) {}
      }
    } catch (err) {
      r.error = String(err && err.message || err).slice(0, 300);
      taskNote = "The app could not fill in the pickup task in JobTread (" + r.error + "). Book it from this email.";
      console.log("waste pickup:", r.error);
    }
    if (to.length && send) {
      try {
        const m = dispatchMessage({ job: job.name, number: job.number, address: job.address, waste, by, taskNote,
          edited: mine.some(e => e.type === "WASTE_EDIT"),
          teardown: mine.some(e => e.type === "TEARDOWN_DONE"), trip: mine.some(e => e.type === "PICKUP_TRIP") && !mine.some(e => e.type === "TEARDOWN_DONE"),
          pickup: td.items || [], where: td.where || "",
          jtUrl: job.jobtreadId ? "https://app.jobtread.com/jobs/" + job.jobtreadId : "" });
        await send({ to: to.join(", "), subject: m.subject, text: m.text, html: m.html, by: by || "shop" });
        r.emailed = true;
      } catch (e) { r.emailError = String(e && e.message || e).slice(0, 200); }
    }
    state[jobId] = r;
    out.push(r);
  }
  try { await s.setJSON(STATE, state); } catch (e) {}
  return { jobs: out };
}
