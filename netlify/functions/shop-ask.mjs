/* A&M - "Not in the app" on a pull list, sent to the office (Jen, 2026-12-03).

   POST /api/shop-ask { what, forWhat, sheetLine, job, by }

   "If someone picks Not in the app, can it ask them what the item is and what
   it's for? Then it could send me an email with the information and who sent
   it so I can set it up properly with a tag, unit and counts."

   Anybody signed in to the shop can send one. Who it is from is the person the
   server signed in, not the name in the body. It goes from the robots'
   mailbox (automation@), the same as the app's other emails, to:
     SHOP_SETUP_EMAIL in Netlify if set (comma separated), otherwise
     the command centre accounts of the people in OFFICE_USERS.
   The answer is also saved on the line in the app, so nothing is lost if the
   email cannot go. */

import { getStore } from "@netlify/blobs";
import { authGate } from "./_auth.mjs";
import { sendEmail } from "./mail.mjs";
import { ACCOUNTS } from "./_accounts.mjs";

const store = () => getStore({ name: "am-inventory", consistency: "strong" });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const clip = (v, n) => String(v == null ? "" : v).replace(/[\r\n]+/g, " ").trim().slice(0, n);
const escHtml = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* Who it goes to. Pure, so it can be tested. */
export function recipients(env, accountsDoc) {
  const set = String(env.SHOP_SETUP_EMAIL || "").split(",").map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if (set.length) return set;
  const office = String(env.OFFICE_USERS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  if (!office.length) return [];
  const accts = Object.values((accountsDoc && accountsDoc.accounts) || {});
  const out = [];
  for (const a of accts) {
    if (!a || a.active === false || !a.email) continue;
    const nm = String(a.name || "").toLowerCase().trim();
    if (office.some(o => nm === o || nm.startsWith(o + " "))) out.push(a.email);
  }
  return [...new Set(out)];
}

export function message({ what, forWhat, sheetLine, job, who, when }) {
  const subject = `Set up in the shop app: ${what}`;
  const rows = [
    ["What it is", what], ["What it is for", forWhat],
    ["Mob sheet line", sheetLine || "not from a mob sheet"], ["Job", job || ""],
    ["Sent by", who], ["When", when]
  ];
  const text = `Someone marked a mob sheet line "Not in the app" and asked for it to be set up with a tag, a unit and a count.\n\n`
    + rows.map(([k, v]) => `${k}: ${v}`).join("\n")
    + `\n\nOnce it is set up, open the pull list, press Change on that line and scan its new sticker. The match is kept for every job after that.`;
  const html = `<div style="font-family:Arial;font-size:14px;color:#1a1917;line-height:1.5">
    <p>Someone marked a mob sheet line <b>Not in the app</b> and asked for it to be set up with a tag, a unit and a count.</p>
    <table style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${escHtml(k)}</td><td style="padding:2px 0"><b>${escHtml(v)}</b></td></tr>`).join("")}</table>
    <p>Once it is set up, open the pull list, press Change on that line and scan its new sticker. The match is kept for every job after that.</p></div>`;
  return { subject, text, html };
}

export default async (req) => {
  const s = store();
  const denied = await authGate(req, s);
  if (denied) return denied;
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const b = await req.json().catch(() => ({}));
  const what = clip(b.what, 300), forWhat = clip(b.forWhat, 300);
  if (!what || !forWhat) return json({ error: "missing", message: "Say what it is and what it is for." }, 400);
  const who = (req.amUser && req.amUser.name) || clip(b.by, 80) || "someone in the shop";
  let accts = null;
  try { accts = await s.get(ACCOUNTS, { type: "json" }); } catch (e) {}
  const to = recipients(process.env, accts);
  if (!to.length) return json({ error: "no_to", message: "no office email set up, SHOP_SETUP_EMAIL in Netlify" }, 409);
  const when = new Date().toLocaleString("en-CA", { timeZone: "America/Edmonton", dateStyle: "medium", timeStyle: "short" });
  const m = message({ what, forWhat, sheetLine: clip(b.sheetLine, 200), job: clip(b.job, 160), who, when });
  try {
    await sendEmail({ to: to.join(", "), subject: m.subject, text: m.text, html: m.html, by: who });
    return json({ ok: true, to: to.length });
  } catch (e) {
    return json({ error: "send", message: e && e.code === "NOT_CONNECTED" ? "the app's mailbox is not connected" : "the email could not be sent" }, 502);
  }
};

export const config = { path: "/api/shop-ask" };
