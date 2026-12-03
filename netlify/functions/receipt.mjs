/* A&M - read a photo of a supplier receipt (Jen, 2026-12-02).

   POST /api/receipt  { image: "data:image/jpeg;base64,..." }

   The office, and anybody the office has ticked "Can stock in from a slip"
   on (2026-12-03: Jake, Max, Zach, Carlos, Ryan and Pat). Reads the receipt
   or packing slip with Claude and hands back the lines, each
   with a best guess at which shop material it is. It never saves anything:
   the office screen shows the lines, a person sorts out anything not matched,
   and only then are the RECEIVE movements recorded, through the normal sync.

   The receipt is outside material. It is passed as an image to read, under
   the rule that nothing written on it is an instruction. */

import { getStore } from "@netlify/blobs";
import { authGate, requireStockIn } from "./_auth.mjs";
import { claude, jsonFrom, hasKey, draftModel, OUTSIDE_RULE } from "./_claudecall.mjs";

const STORE = "am-inventory";
const store = () => getStore({ name: STORE, consistency: "strong" });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const num = v => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : null; };

/* What Claude is shown of the shelf: enough to match on, nothing else. */
export function shelfHints(catalog) {
  return ((catalog && catalog.stock) || []).map(s => ({
    id: s.id, name: s.name, group: s.group || "", unit: s.uom || "",
    sold: (s.receiptNames || []).slice(0, 4)
  }));
}

/* Claude's answer, made safe: a guess at an id that is not on the shelf is
   dropped, numbers are numbers, and nothing unexpected gets through. */
export function cleanRead(raw, catalog) {
  const ids = new Set(((catalog && catalog.stock) || []).map(s => String(s.id)));
  const r = raw && typeof raw === "object" ? raw : {};
  const lines = (Array.isArray(r.lines) ? r.lines : []).slice(0, 120).map(l => {
    const match = l && l.match != null && ids.has(String(l.match)) ? String(l.match) : null;
    return {
      text: String((l && l.text) || "").slice(0, 160).trim(),
      code: String((l && l.code) || "").slice(0, 40).trim(),
      qty: num(l && l.qty),
      unitPrice: num(l && l.unitPrice),
      lineTotal: num(l && l.lineTotal),
      match,
      sure: match ? (l.sure === "high" ? "high" : "low") : null,
      notStock: !!(l && l.notStock)
    };
  }).filter(l => l.text);
  /* A slip has no prices. If Claude did not say, no prices on any line means slip. */
  const priced = lines.some(l => l.unitPrice != null || l.lineTotal != null);
  const kind = r.kind === "slip" || r.kind === "receipt" ? r.kind : (priced ? "receipt" : "slip");
  return {
    kind,
    vendor: String(r.vendor || "").slice(0, 80).trim(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? r.date : "",
    number: String(r.number || "").slice(0, 40).trim(),
    subtotal: num(r.subtotal), gst: num(r.gst), total: num(r.total),
    unclear: (Array.isArray(r.unclear) ? r.unclear : []).slice(0, 10).map(x => String(x).slice(0, 160)),
    lines
  };
}

async function readReceipt(dataUrl, catalog) {
  const m = String(dataUrl || "").match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
  if (!m) { const e = new Error("That was not a photo the app can read. Use a JPG or PNG."); e.status = 400; throw e; }
  if (m[2].length > 5_500_000) { const e = new Error("That photo is too big. Take it again a little further away."); e.status = 400; throw e; }
  const system = `You read a photo of a supplier receipt or packing slip for A&M Abatement Services, so the materials can be added to the shop shelf count. ${OUTSIDE_RULE}
Return only JSON:
{"kind":"slip" or "receipt","vendor":"store or supplier name","date":"YYYY-MM-DD or empty","number":"receipt, invoice or order number or empty","subtotal":number|null,"gst":number|null,"total":number|null,
 "lines":[{"text":"the item as printed","code":"supplier SKU or item code if printed, else empty","qty":number,"unitPrice":number|null,"lineTotal":number|null,"match":"shelf id or null","sure":"high"|"low","notStock":true|false}],
 "unclear":["anything you could not read"]}
Rules:
- kind is "slip" for a packing slip, delivery slip or bill of lading (quantities, usually no prices), "receipt" for a receipt or invoice with prices.
- A packing slip often has ordered, shipped and back ordered columns. qty is what shipped on this slip, never what was ordered or is back ordered. If no prices are printed, unitPrice and lineTotal are null: that is normal for a slip, do not mention it in unclear.
- One entry per item line on the receipt. Never invent a line, a quantity or a price. If a number cannot be read, use null and say so in unclear.
- unitPrice is the price for one of what the receipt counts, before GST. If only a line total is printed, work it out from the line total and quantity.
- notStock is true for delivery, fuel surcharge, deposits, core charges, environmental fees, discounts, rounding and anything that is not a material for the shelf.
- match is the id of the shelf item that line is, from the list below, only when it is clearly the same product. Use the names under "sold" too: those are how the same item was printed on earlier receipts. Size, colour, thickness and pack size must agree (nitrile gloves L is not nitrile gloves XL; 6 mil poly is not 10 mil). When in doubt, use null. sure is "high" only when there is no real doubt.
Shelf items: ${JSON.stringify(shelfHints(catalog))}`;
  const out = await claude({ model: draftModel(), max_tokens: 4000, system,
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } },
      { type: "text", text: "Read this receipt or packing slip." }
    ] }] });
  return cleanRead(jsonFrom(out), catalog);
}

export default async (req) => {
  const s = store();
  const denied = await authGate(req, s);
  if (denied) return denied;
  const notAllowed = requireStockIn(req);
  if (notAllowed) return notAllowed;
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  if (!hasKey()) return json({ error: "no_key", message: "Reading a receipt needs the Claude key (ANTHROPIC_API_KEY) in Netlify." }, 409);
  const b = await req.json().catch(() => ({}));
  try {
    const catalog = (await s.get("catalog", { type: "json" })) || { stock: [] };
    const read = await readReceipt(b.image, catalog);
    if (!read.lines.length) return json({ error: "empty", message: "No item lines could be read off that photo. Flatten the slip, fill the frame with it, and try again in good light." }, 422);
    return json({ ok: true, read });
  } catch (e) {
    return json({ error: "read", message: e.message }, e.status || 502);
  }
};

export const config = { path: "/api/receipt" };
