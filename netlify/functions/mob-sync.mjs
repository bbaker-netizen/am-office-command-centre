/* A&M - JobTread into the shop, every 15 minutes, 7:00 to 5:30 on weekdays
   (Mountain). Awarded jobs, their status, Shop / DOP dates and mob sheets.
   See _mobsync.mjs. */
import { getStore } from "@netlify/blobs";
import { localNow, inWorkingHours } from "./_assist.mjs";
import { runMobSync } from "./_mobsync.mjs";

export default async () => {
  const s = getStore({ name: "am-inventory", consistency: "strong" });
  if (!inWorkingHours(localNow())) return new Response("Outside working hours.");
  const c = (await s.get("jobtread-key", { type: "json" })) || {};
  if (!c.grantKey) return new Response("JobTread not connected.");
  try {
    const r = await runMobSync(s, { grantKey: c.grantKey, organizationId: c.organizationId });
    return new Response(`Saw ${r.seen}, added ${r.added.length}, updated ${r.updated.length}.`);
  } catch (e) {
    try { await s.setJSON("mob-sync", { at: new Date().toISOString(), error: e.message }); } catch (x) {}
    return new Response("Check failed: " + e.message);
  }
};

export const config = { schedule: "*/15 12-23 * * 1-5" };
