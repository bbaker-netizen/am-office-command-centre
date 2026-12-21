/* Gmail decides, emails as a count, safer drafts (2026-12-21).
   Craig: emails he handled in Gmail stayed on My day until he clicked
   Resolved on each one. Amir: wanted a count he can click through to Gmail,
   and found drafts with wrong facts and the wrong signature.
   Names and addresses here are made up.
   Run: node --import ./test/support/use-fake-blobs.mjs test/gmail-first.test.mjs */
import { strict as assert } from "node:assert";
import { getStore } from "@netlify/blobs";
import { gmailVerdict, gmailToCheck, applyGmail, gmailOpen, flagNewFacts, finishDraft, buildCheckin } from "../netlify/functions/_assist.mjs";
import { signatureText } from "../netlify/functions/_gmail.mjs";
import { ACCOUNTS } from "../netlify/functions/_accounts.mjs";
import { signToken } from "../netlify/functions/_auth.mjs";
import handler, { mailViewOf, viewOf, runFor } from "../netlify/functions/assistant.mjs";

let n = 0; const ok = m => { n++; console.log("ok", m); };
const msg = (id, from, labels) => ({ id, labelIds: labels, payload: { headers: [{ name: "From", value: from } ] } });
const mine = ["owner@example.test"];

/* ------------------------------------------------ the rules */
const ask = msg("m1", "Sam <sam@northwind.test>", ["INBOX", "UNREAD"]);
assert.equal(gmailVerdict({ messages: [ask] }, "m1", { mine }), "");
assert.equal(gmailVerdict({ messages: [{ ...ask, labelIds: ["INBOX"] }] }, "m1", { mine }), "", "reading it does not clear it");
assert.equal(gmailVerdict({ messages: [{ ...ask, labelIds: ["INBOX", "STARRED"] }] }, "m1", { mine }), "", "starring it does not clear it");
assert.equal(gmailVerdict({ messages: [ask, msg("m2", "Owen <owner@example.test>", ["SENT"])] }, "m1", { mine }), "You replied in Gmail");
assert.equal(gmailVerdict({ messages: [ask, msg("m2", "Owen <owen.personal@gmail.com>", ["SENT"])] }, "m1", { mine }), "You replied in Gmail", "a forward or a reply from another of his inboxes is sent mail");
assert.equal(gmailVerdict({ messages: [msg("m1", "Sam <sam@northwind.test>", ["UNREAD"])] }, "m1", { mine }), "Archived in Gmail");
assert.equal(gmailVerdict({ messages: [msg("m1", "Sam <sam@northwind.test>", ["TRASH"])] }, "m1", { mine }), "Deleted in Gmail");
assert.equal(gmailVerdict({ gone: true }, "m1", { mine }), "Deleted in Gmail");
assert.equal(gmailVerdict({ messages: [msg("m1", "Sam <sam@northwind.test>", ["INBOX", "Label_7"])] }, "m1", { mine, doneLabels: ["Label_7"] }), "Marked Done in Gmail");
assert.equal(gmailVerdict({ messages: [msg("m0", "Owen <owner@example.test>", ["SENT"]), ask] }, "m1", { mine }), "", "his reply BEFORE the email does not count");
ok("Gmail decides: replied, forwarded, archived, deleted or labelled Done clears it; read, starred or answered only before does not");

assert.equal(signatureText('Owen Owner<br>Owner, Example Co<div>Phone: <a href="tel:7805550100">7805550100</a></div><p>&nbsp;</p>'), "Owen Owner\nOwner, Example Co\nPhone: 7805550100");
ok("a Gmail signature in HTML reads as plain lines");

const doc = {
  items: [
    { id: "L1", text: "Sam: Reply about Tuesday", source: "email", mailId: "m1", mailThread: "t1", inbox: "owner@example.test", done: false, createdAt: "2026-12-21T15:00:00Z" },
    { id: "L2", text: "Kept on purpose", source: "email", mailId: "m5", mailThread: "t5", inbox: "owner@example.test", done: false, keep: true, createdAt: "2026-12-21T15:00:00Z" },
    { id: "L3", text: "Call the bank", kind: "call", done: false, createdAt: "2026-12-21T15:00:00Z" }
  ],
  triage: { items: [
    { id: "m1", threadId: "t1", inbox: "owner@example.test", bucket: "needs_you", messageId: "<abc@northwind.test>", subject: "Tuesday" },
    { id: "m4", threadId: "t4", inbox: "owner@example.test", bucket: "needs_you", messageId: "<def@bank.test>", subject: "Sign the form" },
    { id: "m5", threadId: "t5", inbox: "owner@example.test", bucket: "needs_you", messageId: "<ghi@x.test>" },
    { id: "m6", threadId: "t6", inbox: "gm@example.test", bucket: "needs_you", messageId: "<jkl@x.test>", snooze: "2026-12-30" },
    { id: "m7", threadId: "t7", inbox: "owner@example.test", bucket: "fyi" }
  ] }
};
assert.deepEqual(gmailToCheck(doc).map(x => x.mailId), ["m1", "m4", "m6"]);
const open = gmailOpen(doc, "2026-12-21");
assert.equal(open.count, 3, "m1, m4 and the kept line m5; the email put off until later is not counted");
assert.equal(open.links.length, 1);
const link = decodeURIComponent(open.links[0].url);
assert.ok(link.startsWith("https://mail.google.com/mail/?authuser=owner@example.test#search/{"));
assert.ok(link.includes("rfc822msgid:abc@northwind.test") && link.includes("rfc822msgid:def@bank.test") && !link.includes("<"));
ok("the count is one per conversation, and its link opens exactly those emails in the right Gmail inbox");

const cleared = applyGmail(doc, { m1: "Archived in Gmail", m5: "You replied in Gmail" }, "2026-12-21T16:00:00Z");
assert.deepEqual(cleared, ["Sam: Reply about Tuesday"]);
assert.equal(doc.items[0].done, true); assert.equal(doc.items[0].doneWhy, "Archived in Gmail");
assert.equal(doc.items[1].done, false, "a line brought back on purpose stays");
assert.equal(doc.triage.items[0].handled, "2026-12-21T16:00:00Z"); assert.equal(doc.triage.items[0].handledWhy, "Archived in Gmail");
assert.equal(gmailOpen(doc, "2026-12-21").count, 2);
ok("an email dealt with in Gmail leaves the hit list and the queue with the reason shown; a line he kept stays");

const ck = buildCheckin({ items: [
  { id: "a", text: "Sam: reply", source: "email", mailId: "m1", createdAt: "2026-12-21T15:00:00Z" },
  { id: "b", text: "Call the bank", kind: "call", createdAt: "2026-12-21T15:00:00Z" }] }, "noon", new Date("2026-12-21T19:00:00Z"), { mailAsCount: true });
assert.deepEqual(ck.left.map(x => x.text), ["Call the bank"]);
ok("with emails as a count, the check-in lists his other work and leaves each email to the count");

assert.equal(mailViewOf({ assistant: "exec" }, {}), "count"); assert.equal(mailViewOf({ assistant: "project" }, {}), "list");
assert.equal(mailViewOf({ assistant: "exec" }, { mailView: "list" }), "list");
assert.equal(viewOf({ assistant: "exec" }, {}), "simple"); assert.equal(viewOf({ assistant: "estimator" }, {}), "full"); assert.equal(viewOf({ assistant: "exec" }, { view: "full" }), "full");
ok("the owners start on the simple My day with emails as a count; everyone else keeps the full page; each person can switch");

assert.equal(flagNewFacts("Job 26-00123 is booked. The price is $4,850 for 3 days.", "Re job 26-00123, can you do it for 4850?"), "Job 26-00123 is booked. The price is $4,850 for 3 days.");
assert.equal(flagNewFacts("The price is $5,200 and the PO is 778899.", "Can you send a price?"), "The price is [check: $5,200] and the PO is [check: 778899].");
assert.equal(flagNewFacts("Start on [start date].", ""), "Start on [start date].");
const fin = finishDraft("Hi Sam,\n\nYes, Tuesday works.\n\nThanks,\nOwen\nExample Co A&M Abatement Services", { names: ["Owen Owner", "Owen"], signature: "Owen Owner\nOwner, Example Co" });
assert.equal(fin, "Hi Sam,\n\nYes, Tuesday works.\n\nThanks,\nOwen Owner\nOwner, Example Co");
ok("a draft keeps only amounts and numbers that are in the conversation, brackets the rest, and ends with his real signature instead of Claude's");

/* ------------------------------------------------ through the server */
const s = getStore({ name: "am-inventory", consistency: "strong" });
const owner = { id: "c1", name: "Owen Owner", email: "owner@example.test", title: "Owner", areas: ["office", "money", "field", "assistants"], level: "admin", pwv: "1", assistant: "exec" };
await s.setJSON(ACCOUNTS, { accounts: { c1: owner }, settings: { idleHours: 8 } });
await s.setJSON("inbox-c1", { inboxes: [{ email: "owner@example.test", refresh_token: "r", access_token: "ownertok", expires_at: Date.now() + 3600000 }] });
await s.setJSON("cashflow-plan", { items: [], done: {}, place: {}, settings: {}, log: [] });
await s.setJSON("qbo-tokens", { access_token: "q", refresh_token: "q", realmId: "1", expires_at: Date.now() + 3600000 });
process.env.ANTHROPIC_API_KEY = "test";
process.env.INBOX_DOMAINS = "example.test";
let inGmail = { m1: ["INBOX", "UNREAD"] }, labelCalls = 0, draftsMade = [], lastDraftAsk = "";
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url), j = b => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
  if (u.includes("api.anthropic.com")) {
    const body = JSON.parse(opts.body);
    if (/sort a person's email/.test(body.system)) return j({ content: [{ type: "text", text: JSON.stringify([{ id: "m1", bucket: "needs_you", why: "Asks for a date", who: "Sam", action: "Confirm Tuesday", draft: true }]) }] });
    if (/draft a short email reply/.test(body.system)) { lastDraftAsk = body.system + JSON.stringify(body.messages); return j({ content: [{ type: "text", text: "Hi Sam,\n\nYes, Tuesday works. The price stays at $9,900.\n\nThanks,\nOwen" }] }); }
    return j({ content: [{ type: "text", text: "{}" }] });
  }
  if (u.includes("googleapis.com/calendar")) return j({ items: [] });
  if (u.includes("gmail.googleapis.com")) {
    if (u.endsWith("/labels")) { labelCalls++; return j({ labels: [{ id: "Label_9", name: "Done", type: "user" }] }); }
    if (u.endsWith("/settings/sendAs")) return j({ sendAs: [{ sendAsEmail: "owner@example.test", isDefault: true, signature: "Owen Owner<br>Owner, Example Co" }] });
    if (u.includes("/threads/tm1")) {
      if (inGmail.gone) return new Response("{}", { status: 404 });
      return j({ messages: [{ id: "m1", labelIds: inGmail.m1, payload: { mimeType: "text/plain", headers: [{ name: "From", value: "Sam <sam@northwind.test>" }, { name: "Date", value: "Mon, 21 Dec 2026 08:00:00 -0700" }], body: { data: Buffer.from("Can you start Tuesday? The quote was 4500.").toString("base64") } } }].concat(inGmail.reply ? [{ id: "m1b", labelIds: ["INBOX"], payload: { headers: [{ name: "From", value: "Sam <sam@northwind.test>" }] } }, { id: "m2", labelIds: ["SENT"], payload: { headers: [{ name: "From", value: "Owen <owner@example.test>" }] } }] : []) });
    }
    if (/\/messages\?/.test(u)) return u.includes("in%3Asent") ? j({}) : j({ messages: [{ id: "m1" }] });
    if (u.includes("/drafts")) { draftsMade.push(Buffer.from(JSON.parse(opts.body).message.raw, "base64").toString()); return j({ id: "dr" + draftsMade.length }); }
    if (u.includes("/messages/m1")) return j({ id: "m1", threadId: "tm1", snippet: "Can you start Tuesday?", labelIds: ["UNREAD", "INBOX"], payload: { headers: [{ name: "From", value: "Sam <sam@northwind.test>" }, { name: "To", value: "owner@example.test" }, { name: "Subject", value: "Tuesday" }, { name: "Message-ID", value: "<tue@northwind.test>" }], mimeType: "text/plain", body: { data: Buffer.from("Can you start Tuesday? The quote was 4500.").toString("base64") } } });
  }
  if (u.includes("quickbooks") || u.includes("intuit")) return j({ QueryResponse: {} });
  throw new Error("unexpected " + u);
};
const tok = async a => signToken(s, { k: "acct", a, v: "1", t: Date.now(), m: 0 });
const call = async (body) => { const r = await handler(new Request("https://site/api/assistant", { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + await tok("c1"), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })); return { status: r.status, body: await r.json() }; };
const forget = async () => { const d = await s.get("assist-c1", { type: "json" }); d.triage.gmailAt = null; await s.setJSON("assist-c1", d); };

let r = await call();
assert.equal(r.body.settings.mailView, "count"); assert.equal(r.body.settings.view, "simple"); assert.equal(r.body.settings.autoDrafts, true, "made-up addresses are not on the drafts-off list");
await runFor(s, { ...owner }, "sort", { heavy: true });
r = await call();
assert.equal(r.body.gmail.count, 1); assert.ok(decodeURIComponent(r.body.gmail.links[0].url).includes("rfc822msgid:tue@northwind.test"));
assert.ok(r.body.open.find(x => x.mailId === "m1"));
ok("the half-hour sort puts the email on his list; My day sends the count and a link that opens it in Gmail");

const d1 = (await call()).body;
assert.ok(d1.gmail.checkedAt, "opening My day looked in Gmail");
inGmail = { m1: ["UNREAD"] };
r = await call();
assert.ok(r.body.open.find(x => x.mailId === "m1"), "looked less than two minutes ago, so it waits");
await forget();
r = await call();
assert.ok(!r.body.open.find(x => x.mailId === "m1"));
assert.equal(r.body.doneToday.find(x => x.mailId === "m1").doneWhy, "Archived in Gmail");
assert.equal(r.body.gmail.count, 0); assert.equal(r.body.queue.length, 0);
ok("he archives it in Gmail: next time My day opens it is gone from the list, the queue and the count, with 'Archived in Gmail' under Done today");

const line = r.body.doneToday.find(x => x.mailId === "m1");
await call({ action: "untick", id: line.id });
await forget();
r = await call();
assert.ok(r.body.open.find(x => x.mailId === "m1"), "brought back with Undo, it stays");
assert.equal(r.body.gmail.count, 1);
ok("Undo brings it back, and Gmail leaves it alone from then on");

/* A second email in a fresh conversation, cleared by a reply. */
await call({ action: "tick", id: line.id });
const d2 = await s.get("assist-c1", { type: "json" });
d2.items.push({ id: "L9", text: "Sam: second", source: "email", mailId: "m1b", mailThread: "tm1", inbox: "owner@example.test", done: false, createdAt: new Date().toISOString() });
d2.triage.items.push({ id: "m1b", threadId: "tm1", inbox: "owner@example.test", bucket: "needs_you", messageId: "<b@x.test>" });
await s.setJSON("assist-c1", d2);
inGmail = { m1: ["INBOX"], reply: true };
r = await call({ action: "gmailCheck" });
assert.equal(r.status, 200); assert.ok(r.body.checked >= 1);
r = await call();
assert.ok(!r.body.open.find(x => x.id === "L9"));
assert.ok(r.body.open.find(x => x.mailId === "m1") === undefined);
ok("Check Gmail now looks at once: he replied in Gmail after Sam's second email, so that line clears too");

r = await call({ action: "settings", mailView: "list", view: "full" });
r = await call(); assert.equal(r.body.settings.mailView, "list"); assert.equal(r.body.settings.view, "full");
await call({ action: "settings", mailView: "sideways" });
r = await call(); assert.equal(r.body.settings.mailView, "list", "a made-up choice is ignored");
ok("he can switch to the list and the full page, and back");

/* Drafts from the whole conversation, with his real signature. */
const d3 = await s.get("assist-c1", { type: "json" });
d3.triage.items = d3.triage.items.map(x => x.id === "m1" ? { ...x, handled: null, keep: true } : x);
await s.setJSON("assist-c1", d3);
r = await call({ action: "draft", id: "m1" });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.draft.body, "Hi Sam,\n\nYes, Tuesday works. The price stays at [check: $9,900].\n\nThanks,\nOwen Owner\nOwner, Example Co");
assert.ok(/Use only facts written in the conversation/.test(lastDraftAsk) && /Do not write a name or signature/.test(lastDraftAsk));
assert.ok(lastDraftAsk.includes("The quote was 4500"), "the conversation itself is read, not only a snippet");
ok("a draft is written from the conversation, a price it does not hold is bracketed, and it ends with his own Gmail signature");
r = await call({ action: "send", id: "m1" });
assert.equal(r.status, 409); assert.equal(r.body.error, "brackets");
ok("a draft with a [check] left in it cannot be sent until he fills it in");

console.log(`\n${n} Gmail-first checks pass`);
