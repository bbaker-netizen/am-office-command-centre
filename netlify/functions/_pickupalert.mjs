/* A&M - something missing at equipment pickup (Jen, 17 Dec 2026).

   "If something on the list isn't there, they mark that item missing before
   they verify. The flag needs to come to me and the PM so we can look into
   whether it was stolen."

   sync.mjs hands every newly stored PICKUP_DONE movement here. When it names
   anything missing, one email goes to Jen (PICKUP_ALERT_EMAIL in Netlify,
   jen@amabatement.com if not set) and to the job's project manager, found from
   the Project Manager field on the JobTread job and matched to a command
   centre account by first name. If the PM cannot be found, the email says so. */

import { ACCOUNTS } from "./_accounts.mjs";

const PM_FIELD = "22PRWXsnFt3W";
const okMail = x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);
const escHtml = t => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const when = iso => {
  const d = iso ? new Date(iso) : new Date();
  return (isNaN(d) ? new Date() : d).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" });
};

/* The PM's email from their name on the job ("Ryan", "Pat"). Pure. */
export function pmEmail(pmName, accountsDoc) {
  const want = String(pmName || "").trim().toLowerCase();
  if (!want) return null;
  const accts = Object.values((accountsDoc && accountsDoc.accounts) || {}).filter(a => a && a.active !== false && okMail(a.email || ""));
  const hit = accts.find(a => String(a.name || "").toLowerCase().trim() === want)
    || accts.find(a => String(a.name || "").toLowerCase().trim().startsWith(want));
  return hit ? hit.email : null;
}

/* The email. Pure. */
export function missingMessage({ number, job, address, missing, by, at, pm, pmFound, jtUrl }) {
  const lines = (missing || []).map(m => `${m.name || m.itemId} (${m.itemId})${m.qty && !m.machine ? ", " + m.qty + (m.unit ? " " + m.unit : "") : ""}`);
  const rows = [
    ["Job", [number, job].filter(Boolean).join(" ")],
    ...(address ? [["Site", address]] : []),
    ["Picked up by", by || "someone"],
    ["When", when(at)],
    ["Project manager", pm ? pm + (pmFound ? "" : " (no app account matched, so the PM was not emailed)") : "not set on the JobTread job"]
  ];
  const lead = "The site lead set these aside for pickup, and they were not there when the pickup was done. They stay on the job, and off the shop count, until they are found.";
  const subject = `Missing at pickup: ${[number, job].filter(Boolean).join(" ")}`;
  return {
    subject,
    text: `${lead}\n\n${lines.map(x => "- " + x).join("\n")}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}${jtUrl ? "\n\nJobTread: " + jtUrl : ""}`,
    html: `<div style="font-family:Arial;font-size:14px;color:#1a1917;line-height:1.5"><p>${escHtml(lead)}</p><ul>${lines.map(x => `<li><b>${escHtml(x)}</b></li>`).join("")}</ul>
      <table>${rows.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join("")}</table>
      ${jtUrl ? `<p><a href="${escHtml(jtUrl)}">Open the job in JobTread</a></p>` : ""}</div>`
  };
}

export async function pickupMissing(s, fresh, { pave, send, env = process.env }) {
  const list = (fresh || []).filter(e => e && (e.type === "PICKUP_DONE" || e.type === "PICKUP_TRIP") && e.jobId && (e.missing || []).length);
  if (!list.length || !send) return { sent: 0 };
  const catalog = (await s.get("catalog", { type: "json" })) || {};
  let accounts = null;
  try { accounts = await s.get(ACCOUNTS, { type: "json" }); } catch (e) {}
  const base = String(env.PICKUP_ALERT_EMAIL || "jen@amabatement.com").split(",").map(x => x.trim()).filter(okMail);
  let sent = 0;
  for (const e of list) {
    const job = (catalog.jobs || []).find(j => j.id === e.jobId) || {};
    let pm = "";
    if (job.jobtreadId && pave) {
      try {
        const r = await pave({ job: { $: { id: job.jobtreadId }, customFieldValues: { $: { size: 5, where: [["customField", "id"], PM_FIELD] }, nodes: { value: {} } } } });
        pm = String(((((r && r.job && r.job.customFieldValues) || {}).nodes || [])[0] || {}).value || "");
      } catch (err) { console.log("pickup missing: PM lookup failed:", err && err.message); }
    }
    const pmMail = pmEmail(pm, accounts);
    const to = [...new Set(base.concat(pmMail ? [pmMail] : []))];
    if (!to.length) continue;
    const m = missingMessage({ number: job.number, job: job.name, address: job.address, missing: e.missing, by: e.by, at: e.at, pm, pmFound: !!pmMail,
      jtUrl: job.jobtreadId ? "https://app.jobtread.com/jobs/" + job.jobtreadId : "" });
    try { await send({ to: to.join(", "), subject: m.subject, text: m.text, html: m.html, by: e.by || "shop" }); sent++; }
    catch (err) { console.log("pickup missing email failed:", err && err.message); }
  }
  return { sent };
}
