/* A&M - inventory check emails (Jen, 10 Dec 2026).

   1. Sent although the shelf was short.
      "If they pick the first choice, I'd like an email with who scanned it,
      the job, the item, how many they sent and what the app was showing."
      The phone records a STOCK_CHECK movement (Mobilize or the pull list).
      sync.mjs hands every newly stored one here, so a phone that was in a
      basement still gets the email out the moment it syncs, and a replay of
      the same movement is never emailed twice (sync drops it as a duplicate).

   2. Shop / DOP ticked off in JobTread, nothing scanned out.
      "If the shop prep or mobilization task gets checked off in JobTread and
      nothing has been scanned out of inventory to that job, I'd like an alert
      to come to me." Checked by the 15 minute JobTread run (_mobsync.mjs).

   Who it goes to: STOCK_ALERT_EMAIL in Netlify if set (comma separated),
   otherwise the same people as the "Not in the app" emails (SHOP_SETUP_EMAIL,
   then the command centre accounts in OFFICE_USERS). */

import { recipients as shopRecipients } from "./shop-ask.mjs";
import { ACCOUNTS } from "./_accounts.mjs";

const escHtml = t => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = v => (v == null || v === "" ? "" : String(Math.round(Number(v) * 100) / 100));
const okMail = x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);

export function alertRecipients(env, accountsDoc) {
  const set = String(env.STOCK_ALERT_EMAIL || "").split(",").map(x => x.trim()).filter(okMail);
  if (set.length) return set;
  return shopRecipients(env, accountsDoc);
}

const when = iso => {
  const d = iso ? new Date(iso) : new Date();
  return (isNaN(d) ? new Date() : d).toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" });
};

function table(rows) {
  return `<table style="border-collapse:collapse">${rows.map(([k, v]) =>
    `<tr><td style="padding:2px 12px 2px 0;color:#555;vertical-align:top">${escHtml(k)}</td><td style="padding:2px 0"><b>${escHtml(v)}</b></td></tr>`).join("")}</table>`;
}
const wrap = inner => `<div style="font-family:Arial;font-size:14px;color:#1a1917;line-height:1.5">${inner}</div>`;

/* One STOCK_CHECK movement into an email. Pure, so it can be tested. */
export function stockCheckMessage(e) {
  const unit = e.countedUnit ? " " + e.countedUnit : "";
  const item = `${e.itemName || e.itemId} (${e.itemId})`;
  const box = e.countedOn && e.countedOn !== e.itemId;
  const showed = e.appShowed == null ? "no count" : n(e.appShowed) + unit + (box ? ` of ${e.countedName || e.countedOn}` : "");
  const held = (e.heldForOthers || []).map(h => `${n(h.qty)}${unit} for ${h.job || h.jobId}`).join(", ");
  const after = e.appShowed == null ? null : Number(e.appShowed) - Number(e.singles || e.qty || 0) - Number(e.alreadyOnLoad || 0);
  const rows = [
    ["Item", item],
    ["How many they sent", n(e.qty) + (box ? ` (${n(e.singles)}${unit})` : "")],
    ["What the app was showing", showed],
    ...(e.alreadyOnLoad ? [["Already on the same load", n(e.alreadyOnLoad) + unit]] : []),
    ...(held ? [["Set aside for other jobs", held]] : []),
    ...(after != null ? [["The app's count after this", n(after) + unit]] : []),
    ["Job", e.jobName || e.jobId || ""],
    ["Scanned by", e.by || e.sentBy || "someone in the shop"],
    ["Where", e.via === "pull list" ? "Pull list, Pulled and ready" : "Mobilize"],
    ["When", when(e.at)]
  ];
  const subject = `Inventory check: ${e.itemName || e.itemId} (${e.itemId})`;
  const lead = held && Number(e.appShowed) > 0
    ? "Someone took stock that the app had set aside for another job's pull list, and said they could see it on the shelf."
    : "Someone sent stock the app said was not on the shelf, and said they could see some there.";
  const close = "If there was stock on the shelf, the count is off somewhere: stock that came in and was not added, a scan on the wrong tag, or a counting error. Count it and put the count in on Materials to set it right.";
  return {
    subject,
    text: `${lead}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${close}`,
    html: wrap(`<p>${escHtml(lead)}</p>${table(rows)}<p>${escHtml(close)}</p>`)
  };
}

/* The Shop / DOP alert. Pure. */
export function noScanMessage({ job, number, address, tasks, by }) {
  const rows = [
    ["Job", [number, job].filter(Boolean).join(" ")],
    ...(address ? [["Site", address]] : []),
    ["Shop / DOP task", (tasks || []).map(t => `${t.name || "Shop / DOP"} (${String(t.startDate || "").slice(0, 10)})`).join(", ") || "Shop / DOP"],
    ...(by && by.length ? [["Assigned to", by.join(", ")]] : []),
    ["In the shop app", "Nothing scanned out to this job"]
  ];
  const subject = `Moving forward with nothing out of inventory: ${[number, job].filter(Boolean).join(" ")}`;
  const lead = "The Shop / DOP task on this job is checked off in JobTread, and nothing has been scanned out of inventory to it in the shop app.";
  const close = "Either the load went out by hand, or it was scanned to a different job in the app. Check with the crew and get it scanned to the right job.";
  return {
    subject,
    text: `${lead}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${close}`,
    html: wrap(`<p>${escHtml(lead)}</p>${table(rows)}<p>${escHtml(close)}</p>`)
  };
}

/* Called by sync.mjs with the movements it just stored. Never throws: a
   failed email must not make the phone think its movements were not saved. */
export async function mailStockChecks(s, events, send, env = process.env) {
  const list = (events || []).filter(e => e && e.type === "STOCK_CHECK");
  if (!list.length) return { sent: 0 };
  let to = [];
  try { to = alertRecipients(env, await s.get(ACCOUNTS, { type: "json" })); } catch (e) { to = alertRecipients(env, null); }
  if (!to.length) { console.log("stock check: nobody to email (STOCK_ALERT_EMAIL)"); return { sent: 0 }; }
  let sent = 0;
  for (const e of list) {
    try {
      const m = stockCheckMessage(e);
      await send({ to: to.join(", "), subject: m.subject, text: m.text, html: m.html, by: e.by || "shop" });
      sent++;
    } catch (err) { console.log("stock check email failed:", err && err.message); }
  }
  return { sent };
}
