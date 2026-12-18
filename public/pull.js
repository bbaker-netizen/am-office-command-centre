/* A&M Inventory - the pull list (Jen, 2026-11-30).

   The mob sheet filled in on the job in JobTread comes across with the job
   (see netlify/functions/_mobsync.mjs). Here the person doing the pull works
   down it at the shelf:

   - each line says what the sheet asked for and which shop item it is;
   - "Pulled and ready" holds it for the job. A held machine scanned for a
     different job gets the same question as a machine already out on a job:
     take it for this job, or leave it (Jen: warn, do not block);
   - machines are a count on the sheet, so the unit is picked by scanning it;
   - once everything is pulled, "Send to job" signs the lot out in one go.

   Held is not out. Nothing here moves stock until Send to job, which records
   the ordinary ISSUE movements, so the history and the job's costs read the
   same as a load scanned at the van.

   Events: PULL { jobId, line, itemId|null, qty }, UNPULL { pullId }, SEND { jobId },
   PULLQTY { jobId, line, qty, sheetQty } (how many are going, set at the shop).

   2026-12-03 (Jen):
   - How many can be changed before it is pulled (not enough on the shelf, or
     only half going now). The sheet's number stays on show. If the PM then
     changes that line in JobTread, the PM's new number wins.
   - A match can be set by scanning the item's sticker, not only off the list.
   - "Not in the app" asks what it is and what it is for, and emails the office
     so it can be set up with a tag, a unit and a count.
   - Something scanned out through Mobilize to the same job counts against the
     list, so the list and the van agree whichever way it went. */

'use strict';

(function () {
  const { esc, qty } = AM;
  const S = AM.state;
  const $ = AM.$, $$ = AM.$$;

  /* ------------------------------------------------------------ the state */

  /* Who has pulled what, worked out from the movement log every time, like
     everything else in the shop. */
  function pullState() {
    const pulls = new Map();          // pull event id -> pull
    const sentAt = new Map();         // jobId -> last SEND time
    const qtySet = new Map();         // jobId -> Map(line -> PULLQTY)
    const issued = new Map();         // jobId -> ISSUEs through Mobilize since the last send
    for (const e of (AM.liveEvents ? AM.liveEvents() : S.events)) {
      if (e.type === 'PULLQTY') {
        const m = qtySet.get(e.jobId) || new Map();
        m.set(e.line, e); qtySet.set(e.jobId, m);
        continue;
      }
      /* Jen, 10 Dec: a part load stays on Coming up, so what went through
         Mobilize keeps counting after a send instead of starting fresh. Pull
         list sends are counted on their own lines (see sentQty). */
      if (e.type === 'ISSUE' && e.jobId && e.via !== 'pull list') {
        const l = issued.get(e.jobId) || []; l.push(e); issued.set(e.jobId, l);
      }
      if (e.type === 'PULL') pulls.set(e.id, { ...e, live: true });
      else if (e.type === 'UNPULL' && pulls.has(e.pullId)) pulls.get(e.pullId).live = false;
      else if (e.type === 'SEND') {
        sentAt.set(e.jobId, e.at);
        for (const p of pulls.values()) if (p.live && p.jobId === e.jobId) { p.live = false; p.sent = true; }
      } else if (e.itemId && ['ISSUE', 'TRANSFER', 'REPAIR', 'CLEAN_NEEDED', 'MISSING', 'WRITEOFF'].includes(e.type)) {
        /* A held machine that went anywhere else is no longer held. */
        for (const p of pulls.values()) if (p.live && p.itemId === e.itemId && isUnit(e.itemId) && e.at >= p.at) p.live = false;
      }
    }
    const byJob = new Map(), unitHold = new Map(), stockHeld = new Map();
    for (const p of pulls.values()) {
      if (!p.live && !p.sent) continue;
      const j = byJob.get(p.jobId) || { lines: new Map(), sent: [] };
      if (p.sent) j.sent.push(p);
      else {
        const l = j.lines.get(p.line) || [];
        l.push(p); j.lines.set(p.line, l);
        if (p.itemId && isUnit(p.itemId)) unitHold.set(p.itemId, p);
        else if (p.itemId) {
          const m = stockHeld.get(p.itemId) || new Map();
          m.set(p.jobId, (m.get(p.jobId) || 0) + (p.qty || 0));
          stockHeld.set(p.itemId, m);
        }
      }
      byJob.set(p.jobId, j);
    }
    return { byJob, unitHold, stockHeld, sentAt, qtySet, issued };
  }
  AM.pullState = pullState;

  /* Pulled and ready, set aside for a mob that has not gone out yet, in the
     shelf count's own unit (a box held counts as its singles). Jen, 11 Dec:
     once it is pulled and ready it is off the shelf, sitting on the shop
     floor, so the shelf is the app's total less this. */
  AM.heldOf = function (id, st) {
    st = st || pullState();
    let n = 0;
    for (const [itemId, m] of st.stockHeld) {
      const it = (S.catalog.stock || []).find(x => x.id === itemId);
      const b = it && AM.boxOpensInto ? AM.boxOpensInto(it) : null;
      if ((b ? b.id : itemId) !== id) continue;
      const mult = b ? Number(it.packSize) : 1;
      for (const q of m.values()) n += (q || 0) * mult;
    }
    return Math.round(n * 10000) / 10000;
  };
  /* What Jake can count on the shelf right now, or null if never counted. */
  AM.shelfOf = function (id, st) {
    const n = AM.derive().onHand.get(id);
    return n == null ? null : Math.round((n - AM.heldOf(id, st)) * 10000) / 10000;
  };

  const isUnit = id => (S.catalog.units || []).some(u => u.id === id);
  const unitById = id => (S.catalog.units || []).find(u => u.id === id);
  const stockById = id => (S.catalog.stock || []).find(s => s.id === id);

  /* ----------------------------------------------------------- matching ---- */

  /* Which shop item a sheet line is. Once somebody says, it is remembered for
     every job (settings.mobMap, keyed on the sheet's own wording). Until then
     the app makes a careful guess, shown as a guess. */
  const STOP = new Set(['the', 'and', 'of', 'a', 'in', 'ft', 'for', 'with', 'per', 'case', 'box', 'each', 'pack', 'small', 'big']);
  const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .map(w => w.replace(/s$/, '')).filter(w => w && !STOP.has(w));
  function score(a, b) {
    const A = new Set(words(a)), B = new Set(words(b));
    if (!A.size || !B.size) return 0;
    let hit = 0; for (const w of A) if (B.has(w)) hit++;
    return hit / Math.max(A.size, Math.min(B.size, A.size + 2));
  }
  const machineGroup = l => /equipment|shower/i.test(l.group || '');

  function guess(l) {
    const cands = [];
    const groups = [...new Set((S.catalog.units || []).filter(u => (u.status || 'Active') !== 'Retired').map(u => u.group).filter(Boolean))];
    for (const g of groups) cands.push({ group: g, s: score(l.name, g) + (machineGroup(l) ? 0.05 : 0) });
    for (const st of S.catalog.stock || []) cands.push({ itemId: st.id, s: score(l.name, st.name) + (machineGroup(l) ? 0 : 0.05) });
    cands.sort((a, b) => b.s - a.s);
    const [a, b] = cands;
    if (!a || a.s < 0.5 || (b && a.s - b.s < 0.1)) return null;
    return { ...a, guess: true };
  }

  /* A field name with stars in front (Jen, 14 Dec) keeps the match it had
     without them. The server takes them off; this covers a sheet read before. */
  const bareKey = k => String(k || '').replace(/^[\s*\u2605\u2606\u2B50]+/, '').trim();
  /* A tag taken off the list whose mob sheet lines now go to another one
     (Jen, 18 Dec: SUT-04 is off the list, its lines go to SUT-05). */
  const RETIRED_TO = { 'SUT-04': 'SUT-05' };
  function matchOf(l) {
    const map = (S.catalog.settings || {}).mobMap || {};
    const m = map[l.key] || map[bareKey(l.key)];
    if (m && m.itemId && RETIRED_TO[m.itemId]) return { ...m, itemId: RETIRED_TO[m.itemId] };
    if (m) return m;
    return guess(l);
  }

  /* SHEET UNITS AGAINST SHELF UNITS (Jen, 14 Dec)
     3" duct tape on the sheet counts rolls. It was matched to SUP-09, which is
     a box of 16, so "6" went out as 6 boxes (96 rolls). When the sheet counts
     singles (rolls, each, suits) and the match is a box, the pull goes on the
     single's tag if the box opens into one, and otherwise as the right part of
     a box. The line still counts in the sheet's own unit. */
  const PIECE_RE = /^(rolls?|each|ea|singles?|pieces?|pcs|suits?|pairs?|bags?|units?|cans?|tubes?|bottles?|blades?|knives)$/i;
  const BOX_RE = /^(box|boxes|bx|case|cases|cs|pack|packs|pk|pkg|bale|bales|carton|cartons)$/i;
  function sheetToShelf(l, itemId, n) {
    const it = stockById(itemId);
    if (!it || !(n > 0)) return { itemId, qty: n };
    const unit = String(l.unit || '').trim();
    const pk = AM.packOf ? AM.packOf(it) : null;
    const single = AM.boxOpensInto ? AM.boxOpensInto(it) : null;
    if (pk && pk.size > 1 && PIECE_RE.test(unit)) {
      if (single) return { itemId: single.id, qty: n, sheetQty: n, note: `${it.id} is a box of ${pk.size}, so this goes out as ${n} single ${single.id}` };
      return { itemId, qty: Math.round(n / pk.size * 10000) / 10000, sheetQty: n, note: `${it.id} is a box of ${pk.size}, so ${n} is ${Math.round(n / pk.size * 100) / 100} of a box` };
    }
    /* The other way round: the sheet counts boxes and the match is the single. */
    if (BOX_RE.test(unit) && !pk) {
      const box = (S.catalog.stock || []).find(x => x.opensInto === it.id && Number(x.packSize) > 1);
      if (box) return { itemId, qty: n * Number(box.packSize), sheetQty: n, note: `the sheet counts boxes, so ${n} is ${n * Number(box.packSize)} of ${it.id}` };
    }
    return { itemId, qty: n };
  }
  AM.sheetToShelf = sheetToShelf;
  AM.mobMatch = matchOf;
  AM.pullTarget = (j, l) => targetOf(progress(j).js, l);

  async function setMatch(key, m) {
    S.catalog.settings = S.catalog.settings || {};
    S.catalog.settings.mobMap = { ...(S.catalog.settings.mobMap || {}), [key]: { ...m, by: S.me, at: AM.nowISO() } };
    return await AM.saveCatalog();
  }

  /* Takes a saved match away, so the line goes back to the app's guess (or
     to not matched). For a line wrongly set to "tick it off by hand". */
  async function clearMatch(key) {
    S.catalog.settings = S.catalog.settings || {};
    const map = { ...(S.catalog.settings.mobMap || {}) };
    delete map[key];
    S.catalog.settings.mobMap = map;
    await AM.saveCatalog();
  }

  const oneLabel = m => m.group ? `any ${m.group}, scan the one that goes`
    : (stockById(m.itemId) ? `${stockById(m.itemId).name} (${m.itemId})` : m.itemId);
  const matchLabel = m => !m ? 'not matched yet'
    : m.skip ? 'not kept in the app, tick it off by hand'
    : [m, ...(m.also || [])].map(oneLabel).join(', also ');

  /* ------------------------------------------------------------- per job --- */

  /* How many of a line are going: the sheet's number, unless the shop changed
     it. A change only stands while the sheet still says what it said then. */
  function targetOf(js, l) {
    const o = js.qtySet && js.qtySet.get(l.key);
    return o && Number(o.sheetQty) === Number(l.qty) && o.qty >= 0 ? o.qty : l.qty;
  }

  /* What went out through Mobilize to this job, shared out over the lines it
     answers. A box counts as its singles. A machine counts against a line for
     its group. Each movement counts once, against the first line that wants it. */
  function mobilized(lines, issued) {
    const pool = new Map();
    const names = new Map();          // pool key -> a name, for matching by words
    for (const raw of issued || []) {
      const e = AM.asCounted ? AM.asCounted(raw) : raw;
      const u = unitById(e.itemId);
      const k = u ? 'g:' + (u.group || u.name) : 's:' + e.itemId;
      pool.set(k, (pool.get(k) || 0) + (u ? 1 : (e.qty || 0)));
      if (!names.has(k)) names.set(k, u ? (u.group || u.name) : ((stockById(e.itemId) || {}).name || e.itemId));
    }
    /* Jen, 14 Dec (Sonier): the crew mobilized by hand and the pull list still
       showed nothing pulled. Two reasons. A line matched to a box (SUP-11) never
       saw the singles that went out (CON-08), because a box counts as its
       singles. And a line nobody had matched yet saw nothing at all. Now a box
       line reads its singles in boxes, and an unmatched line takes something
       that went out with a name close enough to its own. */
    /* Jen, 16 Dec (Aspen 26-20228): a line picked under "Sent through
       Mobilize, not on a line yet" said saved and the item stayed there. Two
       reasons. The line counted in the sheet's unit (boxes) while what went out
       counts in singles, so a box line took 2 singles out of 100 and left the
       rest sitting there. And a line already full (pulled by hand, then also
       scanned in Mobilize) had no room, so nothing moved. Now the sheet's unit
       is read the same way the pull is (sheetToShelf), and anything over what
       a line asked for is shown on that line as extra, not left unplaced. */
    const keyOf = (mt, l) => {
      if (mt.group) return { k: 'g:' + mt.group, per: 1 };
      const u = unitById(mt.itemId);
      if (u) return { k: 'g:' + (u.group || ''), per: 1 };
      const cv = l ? sheetToShelf(l, mt.itemId, 1) : { itemId: mt.itemId, qty: 1 };
      const it = stockById(cv.itemId);
      const single = it && AM.boxOpensInto ? AM.boxOpensInto(it) : null;
      const per = Number(cv.qty) > 0 ? Number(cv.qty) : 1;
      return single ? { k: 's:' + single.id, per: per * (Number(it.packSize) || 1) } : { k: 's:' + cv.itemId, per };
    };
    /* A line can answer more than one shop item (picked under Sent through
       Mobilize when the line already had its own match): mt.also. */
    const keysOf = (mt, l) => [mt, ...((mt && mt.also) || [])].filter(x => x && (x.group || x.itemId)).map(x => keyOf(x, l));
    const out = new Map();
    const take = (l, k, per) => {
      const have = pool.get(k) || 0;
      if (!(have > 0)) return false;
      const t = Math.min(have / per, Math.max(0, l.want - l.got - (out.get(l.key) || 0)));
      if (t > 0) { out.set(l.key, (out.get(l.key) || 0) + Math.round(t * 10000) / 10000); pool.set(k, have - t * per); return true; }
      return false;
    };
    const unmatched = [];
    for (const l of lines) {
      const mt = matchOf(l);
      if (mt && mt.skip) continue;
      if (!mt) { unmatched.push(l); continue; }     // a guess counts too: the scan names the exact item
      let took = false;
      for (const { k, per } of keysOf(mt, l)) if (take(l, k, per)) took = true;
      if (!took && mt.guess) unmatched.push(l);   // a guess that found nothing gives way to a name match
    }
    for (const l of unmatched) {
      let best = null, sc = 0;
      for (const [k, n] of pool) {
        if (!(n > 0)) continue;
        const v = score(l.name, names.get(k));
        if (v > sc) { sc = v; best = k; }
      }
      /* Taken in the line's own unit too: a box line that finds rolls by
         name reads 36 rolls as 2 boxes, not 2 rolls (Aspen). */
      if (best && sc >= 0.5) {
        const kk = best.startsWith('s:') ? keyOf({ itemId: best.slice(2) }, l) : null;
        take(l, best, kk && kk.k === best ? kk.per : 1);
      }
    }
    /* What is still in the pool but belongs to a line somebody matched by
       hand is extra on that line (more went than the list asked for), not
       "not on a line yet". A guess does not claim extra. */
    out.over = new Map();
    for (const l of lines) {
      const mt = matchOf(l);
      if (!mt || mt.skip || mt.guess) continue;
      for (const { k, per } of keysOf(mt, l)) {
        const have = pool.get(k) || 0;
        if (!(have > 0.0001)) continue;
        out.over.set(l.key, Math.round(((out.over.get(l.key) || 0) + have / per) * 10000) / 10000);
        pool.set(k, 0);
      }
    }
    out.left = [...pool.entries()].filter(([, n]) => n > 0.0001).map(([k, n]) => ({ key: k, qty: Math.round(n * 10000) / 10000, name: names.get(k) }));
    return out;
  }

  /* How far along a job's pull is. */
  function progress(j, st) {
    st = st || pullState();
    const lines = (j.mobSheet && j.mobSheet.lines) || [];
    const base = st.byJob.get(j.id) || { lines: new Map(), sent: [] };
    const js = { ...base, qtySet: st.qtySet.get(j.id) || new Map() };
    const want = lines.map(l => ({ key: l.key, l, want: targetOf(js, l), got: pulledQty(js, l) + sentQty(js, l) }));
    js.mob = mobilized(want.map(x => ({ ...x.l, want: x.want, got: x.got })), st.issued.get(j.id));
    let done = 0;
    for (const x of want) if (x.got + (js.mob.get(x.key) || 0) >= x.want - 0.0001) done++;
    const waiting = lines.length - done;
    /* Sent means the whole list went: nothing held back at the shelf and no
       line still short. A part load is partSent and stays on Coming up. */
    const sent = js.sent.length > 0 && js.lines.size === 0 && waiting === 0;
    const partSent = js.sent.length > 0 && waiting > 0;
    return { total: lines.length, done, waiting, sent, partSent, js };
  }
  AM.pullProgress = progress;

  const lineQ = p => (p.sheetQty != null ? Number(p.sheetQty) : (p.qty || 0));
  const pulledQty = (js, l) => (js.lines.get(l.key) || []).reduce((n, p) => n + lineQ(p), 0);
  /* What already went to the job on this line through Send to job. A line
     with nothing on the shelf (no item) counts as sent once ticked and sent. */
  const sentQty = (js, l) => (js.sent || []).filter(p => p.line === l.key).reduce((n, p) => n + lineQ(p), 0);

  /* Jobs with a pull list not yet sent. Used for the red on Coming up. */
  AM.jobsWaitingToPull = function () {
    const st = pullState();
    /* A job the office took off Coming up (cancelled, delayed, went out by
       hand) does not turn the tile red until its Shop / DOP date changes. */
    const off = j => !!(j.comingUpOff && j.comingUpOff.mobDate === (j.mobDate || null));
    return (S.catalog.jobs || []).filter(j => !j.closed && !off(j) && j.mobSheet && (j.mobSheet.lines || []).length)
      .map(j => ({ j, p: progress(j, st) }))
      .filter(x => !x.p.sent && x.p.waiting > 0 && !['done', 'closed', 'lost'].includes(((x.j.jt || {}).stage)));
  };

  /* ------------------------------------------------------ short on the shelf */

  /* Jen, 10 Dec 2026: "When they scan it off the shelf, a message pops up that
     says there doesn't appear to be enough stock available for that. If the
     stock is already set aside for another job's pull list, can the alert say
     that too?" And: "The count can't go below zero without an alert to me."

     Returns null when the shelf covers it, or what the app shows when it does
     not. n is in the item's own unit (boxes for a box); the sums are done on
     the singles' count, the same as the shelf. A line nobody has ever counted
     has no number to be short of, so it never asks.
     opts.ownHeld: count this job's own held stock as spoken for (the pull list
     does; Mobilize does not, since those may be the very rolls being scanned).
     opts.extraSingles: already on this load, not yet sent. */
  AM.shortStock = function (itemId, n, jobId, opts) {
    opts = opts || {};
    if (!AM.derive) return null;
    const item = stockById(itemId);
    if (!item) return null;                       // machines are scanned one by one, never a count
    const boxOf = it => (it && AM.boxOpensInto ? AM.boxOpensInto(it) : null);
    const box = boxOf(item);
    const base = box ? box.id : itemId;
    const per = box ? Number(item.packSize) : 1;
    const have = AM.derive().onHand.get(base);
    if (have == null) return null;
    const others = new Map(); let ownHeld = 0;
    for (const [id, m] of pullState().stockHeld) {
      const it = stockById(id), b = boxOf(it);
      if ((b ? b.id : id) !== base) continue;
      const mult = b ? Number(it.packSize) : 1;
      for (const [jid, q] of m) {
        if (jid === jobId) ownHeld += q * mult;
        else others.set(jid, (others.get(jid) || 0) + q * mult);
      }
    }
    const heldOthers = [...others.values()].reduce((a, q) => a + q, 0);
    const extra = Number(opts.extraSingles) || 0;
    const need = n * per;
    const free = have - heldOthers - (opts.ownHeld ? ownHeld : 0) - extra;
    if (need <= free + 0.0001) return null;
    return { itemId, item, base, baseItem: stockById(base) || item, per, n, need, have, heldOthers,
      others: [...others.entries()].map(([jid, q]) => ({ jobId: jid, qty: q })), extra, free };
  };

  const label = (it, q) => AM.qtyLabel ? AM.qtyLabel(it, q) : `${qty(q)}${it && it.uom ? ' ' + it.uom : ''}`;

  /* The two choices Jen asked for, worded as she wrote them. */
  AM.shortStockModal = function (info, { go, skip }) {
    const b = info.baseItem;
    const showed = info.have <= 0
      ? (info.have < 0 ? `The app shows ${esc(qty(info.have))} (below zero), so the count is already off.` : 'The app shows none on the shelf.')
      : `The app shows ${esc(label(b, info.have))} on the shelf.`;
    AM.modal(`
      <h3>There doesn't appear to be enough stock for this</h3>
      <p><strong>${esc(info.item.name)}</strong>: taking ${esc(label(info.item, info.n))}${info.per > 1 ? ` (${esc(label(b, info.need))})` : ''}.</p>
      <p>${showed}${info.extra ? ` ${esc(label(b, info.extra))} of it is already on this load.` : ''}</p>
      ${info.others.length ? `<p class="bad">${esc(label(b, info.heldOthers))} of what is on the shelf is pulled and set aside for ${info.others.map(o => esc(AM.jobLabel(o.jobId))).join(', ')}. If you take it, that job will be short.</p>` : ''}
      <button class="btn big" id="ssGo">I'm seeing some on the shelf. Mobilize the units I'm scanning and send an email for an inventory check.</button>
      <button class="btn-ghost wide" id="ssSkip">You're right, there's none on the shelf. Don't mobilize this item.</button>
    `, el => {
      AM.$('#ssGo', el).onclick = () => { AM.closeModal(); go(); };
      AM.$('#ssSkip', el).onclick = () => { AM.closeModal(); skip(); };
    });
  };

  /* Kept in the log and emailed to the office by the server when it arrives
     (netlify/functions/_stockalert.mjs), so a phone with no signal still gets
     the email out once it syncs. */
  AM.stockCheckEvent = function (info, jobId, n, via) {
    return {
      type: 'STOCK_CHECK', itemId: info.itemId, itemName: info.item.name,
      countedOn: info.base, countedName: info.baseItem.name, countedUnit: info.baseItem.uom || '',
      jobId, jobName: AM.jobLabel(jobId), qty: n, singles: n * info.per,
      appShowed: info.have, alreadyOnLoad: info.extra || 0,
      heldForOthers: info.others.map(o => ({ jobId: o.jobId, job: AM.jobLabel(o.jobId), qty: o.qty })),
      via
    };
  };

  AM.jtLine = function (j) {
    if (!j || !j.jt || !j.jt.status) return '';
    return 'JobTread: ' + j.jt.status;
  };

  /* -------------------------------------------------------------- screen --- */

  AM.screens['#/pull'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const j = m ? (S.catalog.jobs || []).find(x => x.id === decodeURIComponent(m[1])) : null;
    /* Jen, 11 Dec: "The pull list wouldn't open for some of the crew." A phone
       that has not picked up the latest job list from the office lands here.
       It used to be a dead end; now it fetches the list and tries again. */
    if (!j) return `<div class="wrap"><div class="panel"><h2>That job is not on this phone yet</h2>
      <p class="muted">This phone has not picked up the latest job list from the office. Check for it now. It needs a bar of signal.</p>
      <button class="btn big" id="plFetch">Check for it now</button>
      <a class="btn-ghost" href="#/upcoming">Back to Coming up</a></div></div>`;
    const sheet = j.mobSheet;
    if (!sheet || !(sheet.lines || []).length) {
      return `<div class="wrap"><div class="panel"><h2>${esc(AM.jobLabel(j.id))}</h2>
        <p class="muted">No mob sheet on this job in JobTread yet. Once one is filled in on the job, the list shows here within 15 minutes.</p>
        <a class="btn-ghost" href="#/upcoming">Back to Coming up</a></div></div>`;
    }
    const st = pullState();
    const p = progress(j, st);
    const groups = [];
    for (const l of sheet.lines) {
      let g = groups.find(x => x.name === l.group);
      if (!g) { g = { name: l.group, lines: [] }; groups.push(g); }
      g.lines.push(l);
    }
    const row = l => {
      const mt = matchOf(l);
      const got = pulledQty(p.js, l);
      const gone = sentQty(p.js, l);
      const viaMob = p.js.mob.get(l.key) || 0;
      const want = targetOf(p.js, l);
      const changed = want !== l.qty ? p.js.qtySet.get(l.key) : null;
      const full = got + gone + viaMob >= want - 0.0001;
      const unitPulls = (p.js.lines.get(l.key) || []).filter(x => x.itemId && isUnit(x.itemId));
      const machine = mt && (mt.group || (mt.itemId && isUnit(mt.itemId)));
      /* Jen, 1 Dec: a line ticked off by hand has to be easy to set back to not
         pulled when it was a mistake. A plain button, not a small link, and it
         also shows on a machine line part way through being scanned. */
      const undoBtn = got > 0
        ? `<button class="btn-ghost pl-undo" data-key="${esc(l.key)}">${mt && mt.skip ? 'Undo, not pulled' : 'Undo'}</button>` : '';
      return `<div class="pull-row ${full ? 'done' : 'waiting'}" data-key="${esc(l.key)}">
        <div class="pull-main">
          <strong>${l.star ? '<span class="pl-star" title="Most used">' + '★'.repeat(Math.min(2, l.star)) + '</span> ' : ''}${esc(l.name)}</strong>
          <div class="pull-need">${changed
            ? `<strong>${esc(qty(want))}</strong>${l.unit ? ' ' + esc(l.unit) : ''} going <span class="muted small">(sheet says ${esc(qty(l.qty))}, changed by ${esc(changed.by || 'the shop')}${changed.reason ? ': ' + esc(changed.reason) : ''})</span>`
            : `${esc(qty(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''}`}${got && !full ? ` · ${esc(qty(got))} pulled so far` : ''}
            ${!p.sent && !full && !(mt && mt.skip) ? `<button class="linkish pl-qty" data-key="${esc(l.key)}">Change how many</button>` : ''}</div>
          ${gone && !full ? `<div class="muted small">${esc(qty(gone))} already sent to the job</div>` : ''}
          ${viaMob ? `<div class="muted small">${esc(qty(viaMob))} already sent through Mobilize</div>` : ''}
          ${p.js.mob.over && p.js.mob.over.get(l.key) ? `<div class="muted small warn-text">${esc(qty(p.js.mob.over.get(l.key)))} more went through Mobilize than this line asked for</div>` : ''}
          ${mt && mt.skip && mt.asked ? `<div class="muted small">Office asked to set it up: ${esc(mt.asked.what)}</div>` : ''}
          <div class="muted small ${!mt ? 'warn-text' : ''}">${esc(matchLabel(mt))}${mt && mt.guess ? ' · a guess, check it' : ''}
            <button class="linkish pl-match" data-key="${esc(l.key)}">${mt ? 'Change' : 'Match it'}</button></div>
          ${unitPulls.length ? `<div class="muted small">Pulled: ${unitPulls.map(x => esc(x.itemId)).join(', ')}</div>` : ''}
        </div>
        <div class="pull-act">
          ${full
            ? `<span class="pull-ok">${got ? (mt && mt.skip ? 'Ticked off by hand' : 'Pulled and ready') : gone ? 'Sent to the job' : viaMob ? 'Sent through Mobilize' : want === 0 ? 'Not going' : 'Done'}</span>${undoBtn}`
            : machine
              ? `<button class="btn pl-scan" data-key="${esc(l.key)}">Scan ${want - unitPulls.length - viaMob - gone > 1 ? 'the next one' : 'it'}</button>${undoBtn}`
              : `<button class="btn pl-go" data-key="${esc(l.key)}" ${mt ? '' : 'disabled'}>${mt && mt.skip ? 'Tick off by hand' : 'Pulled and ready'}</button>${undoBtn}`}
        </div>
      </div>`;
    };
    const who = (j.pullBy || []).join(', ');
    return `
    <div class="wrap">
      <div class="panel">
        <h2>${esc(AM.jobLabel(j.id))}</h2>
        <p class="muted small">${esc(j.address || '')}${j.mobDate ? ' · shop prep ' + esc(AM.dayShort(j.mobDate)) : ''}${who ? ' · pulling: ' + esc(who) : ''}</p>
        ${j.jt && j.jt.status ? `<p class="muted small">${esc(AM.jtLine(j))}</p>` : ''}
        <p class="${p.waiting ? 'bad' : ''}"><strong>${p.done} of ${p.total}</strong> pulled${p.waiting ? `, ${p.waiting} waiting` : ', all ready'}.</p>
        <p class="muted small">Pulled and ready takes it off the shelf count and holds it for this job. Anyone who scans it for another job is asked first. Undo puts it back on the shelf.</p>
      </div>
      ${(sheet.notes || []).length ? `<div class="panel note"><h2>Also asked for</h2>
        ${sheet.notes.map(n => `<p>${esc(n.text).replace(/\n/g, '<br>')}</p>`).join('')}
        <p class="muted small">Written in on the sheet, not a line the app can count. Pull it by hand.</p></div>` : ''}
      ${(() => {
        /* Jen, 14 Dec (Sonier): what went out through Mobilize that no line
           on this list has counted. Matching it here teaches the list, so the
           next job counts it by itself. */
        const left = (p.js.mob && p.js.mob.left) || [];
        if (!left.length) return '';
        const opts = sheet.lines.map(l => `<option value="${esc(l.key)}">${esc((l.group ? l.group + ': ' : '') + l.name)}</option>`).join('');
        return `<div class="panel note"><h2>Sent through Mobilize, not on a line yet</h2>
          <p class="muted small">This went to the job by scanning in Mobilize, but no line on this list has counted it. Pick the line it belongs to and the list counts it, on this job and every job after.</p>
          ${left.map(x => `<div class="find-row"><div><strong>${esc(x.name || x.key)}</strong><div class="muted small">${esc(qty(x.qty))} sent · ${esc(x.key.slice(2))}</div></div>
            <div><select class="pl-mobmatch" data-k="${esc(x.key)}"><option value="">which line is it</option>${opts}</select></div></div>`).join('')}
        </div>`;
      })()}
      ${groups.map(g => `<div class="panel">
        <h4 class="grp">${esc(g.name || 'Other')}</h4>
        <div class="pull-list">${g.lines.map(row).join('')}</div>
      </div>`).join('')}
      <div class="panel ${p.waiting ? '' : 'ready'}">
        <h2>Send to job</h2>
        ${p.sent
          ? `<p class="muted">Already sent. It is on the job now, and comes back through Tear down.</p>`
          : p.waiting
            ? `<p class="muted">${p.partSent ? 'Part of this load has already gone to the job. ' : ''}${p.waiting} line${p.waiting === 1 ? ' is' : 's are'} still waiting, so the job stays on Coming up until ${p.waiting === 1 ? 'it goes' : 'they go'}. If a line is not going at all, use Change how many and set it to 0.</p>
               ${p.js.lines.size ? '<button class="btn-ghost wide" id="plSendPart">Send what is pulled</button>' : ''}`
            : `<p class="muted">Everything is pulled. Sending signs it all out to the job in one step.</p>
               <button class="btn big" id="plSend">Mobilize, send to job</button>`}
      </div>
    </div>`;
  };

  /* Jen, 2026-12-03: "If someone picks Not in the app, can it ask them what
     the item is and what it's for? Then send me an email with the information
     and who sent it, so I can set it up properly with a tag, unit and counts."
     The line is still ticked off by hand straight away, so the pull is not
     held up waiting for the office. */
  function askNotInApp(l, jobId) {
    AM.modal(`
      <h3>Not in the app: ${esc(l.name)}</h3>
      <p class="muted small">Tell the office what it is, so it can be set up with a tag, a unit and a count. You can still tick it off by hand straight away.</p>
      <label class="fld">What is it?<input id="naWhat" autocomplete="off" placeholder="brand, size, colour, how it comes (box, roll, each)"></label>
      <label class="fld">What is it for?<input id="naFor" autocomplete="off" placeholder="what the crew uses it for on site"></label>
      <p class="bad small" id="naWarn"></p>
      <div class="row"><button class="btn big" id="naGo">Send to the office</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
    `, el => {
      $('#naGo', el).onclick = async () => {
        const what = $('#naWhat', el).value.trim(), forWhat = $('#naFor', el).value.trim();
        if (!what) { $('#naWarn', el).textContent = 'Say what it is.'; return; }
        if (!forWhat) { $('#naWarn', el).textContent = 'Say what it is for.'; return; }
        const btn = $('#naGo', el); btn.disabled = true; btn.textContent = 'Sending…';
        const asked = { what: what.slice(0, 300), forWhat: forWhat.slice(0, 300), by: S.me || '', at: AM.nowISO() };
        await setMatch(l.key, { skip: true, asked });
        let mailed = false, why = '';
        try {
          const r = await fetch('/api/shop-ask', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ what: asked.what, forWhat: asked.forWhat, sheetLine: l.key, job: AM.jobLabel(jobId), by: S.me || '' }) });
          const b = await r.json().catch(() => ({}));
          mailed = r.ok && b.ok; why = b.message || '';
        } catch (e) { why = navigator.onLine === false ? 'no signal' : e.message; }
        AM.closeModal();
        AM.toast(mailed ? 'Sent to the office. Tick it off by hand when it is pulled.'
          : `Saved on the line, but the email did not go${why ? ' (' + why + ')' : ''}. Tell Jen.`, mailed ? 'ok' : 'warn');
        AM.render();
      };
      setTimeout(() => { const i = $('#naWhat', el); if (i) i.focus(); }, 60);
    });
  }

  AM.after['#/pull'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const jobId = m ? decodeURIComponent(m[1]) : null;
    const j = (S.catalog.jobs || []).find(x => x.id === jobId);
    const fb = $('#plFetch');
    if (fb) fb.onclick = async () => {
      fb.disabled = true; fb.textContent = 'Checking…';
      try { await AM.sync({}); } catch (e) {}
      const now = (S.catalog.jobs || []).find(x => x.id === jobId);
      if (!now) { AM.toast('Still not here. Ask the office to press Check JobTread now, then try again.', 'warn'); AM.reportProblem && AM.reportProblem('pull list job not on phone after sync: ' + jobId, 'pull'); }
      AM.render();
    };
    if (!j || !j.mobSheet) return;
    const lineOf = key => j.mobSheet.lines.find(l => l.key === key);

    /* Pulled and ready for a material line: everything still to go on it.
       Used by the button, and by scanning the sticker to match (Jen, 11 Dec:
       scanning to match then asked them to do it again). */
    const pullStockLine = async (l, mt) => {
      if (!l || !mt) return;
      const pj = progress(j).js;
      const got = pulledQty(pj, l) + sentQty(pj, l) + (pj.mob.get(l.key) || 0);
      const left = Math.round((targetOf(pj, l) - got) * 10000) / 10000;
      if (!(left > 0)) return;
      const cv = !mt.skip && mt.itemId ? sheetToShelf(l, mt.itemId, left) : { itemId: null, qty: left };
      const pull = async (n, check) => {
        if (mt.guess && mt.itemId) await setMatch(l.key, { itemId: mt.itemId });
        const ev = { type: 'PULL', jobId, line: l.key, itemId: mt.skip ? null : cv.itemId, qty: cv.qty };
        if (cv.sheetQty != null) ev.sheetQty = cv.sheetQty;
        await AM.record(ev);
        if (check) await AM.record(AM.stockCheckEvent(check, jobId, cv.qty, 'pull list'));
        AM.beep(true); AM.buzz();
        AM.toast(`${qty(n)}${l.unit ? ' ' + l.unit : ''} pulled and ready.${cv.note ? ' ' + cv.note + '.' : ''}`);
      };
      /* Jen, 10 Dec: not enough on the shelf by the app's count, or what is
         there is held for another job. Ask; the man at the shelf decides. */
      const short = !mt.skip && cv.itemId ? AM.shortStock(cv.itemId, cv.qty, jobId, { ownHeld: true }) : null;
      if (!short) return pull(left, null);
      AM.beepDup();
      AM.shortStockModal(short, {
        go: () => pull(left, short),
        skip: async () => {
          await AM.record({ type: 'PULLQTY', jobId, line: l.key, qty: got, sheetQty: l.qty, reason: 'none on the shelf' });
          AM.toast('Not going. The line is set to ' + qty(got) + ' and the rest of the list can still go.');
          AM.render();
        }
      });
    };

    $$('.pl-go').forEach(b => b.onclick = () => {
      const l = lineOf(b.dataset.key);
      return pullStockLine(l, l && matchOf(l));
    });

    $$('.pl-mobmatch').forEach(sel => sel.onchange = async () => {
      if (!sel.value) return;
      const k = sel.dataset.k;
      const pick = k.startsWith('g:') ? { group: k.slice(2) } : { itemId: k.slice(2) };
      /* A line that already has its own match keeps it, and this item is
         added beside it (also). It used to replace the line's own match, which
         pushed that item onto this list instead. */
      const saved = ((S.catalog.settings || {}).mobMap || {})[sel.value];
      const sameAs = (a, b) => a && b && ((a.group && a.group === b.group) || (a.itemId && a.itemId === b.itemId));
      let m = pick;
      if (saved && !saved.skip && (saved.group || saved.itemId) && !sameAs(saved, pick)) {
        const also = (saved.also || []).filter(x => !sameAs(x, pick));
        const { by, at, ...keep } = saved;
        m = { ...keep, also: [...also, pick] };
      }
      const ok = await setMatch(sel.value, m);
      if (ok) AM.toast('Matched. The list counts it now.');
      AM.render({ force: true });
    });

    $$('.pl-undo').forEach(b => b.onclick = async () => {
      const ps = progress(j).js.lines.get(b.dataset.key) || [];
      if (!ps.length) return;
      await AM.recordMany(ps.map(x => ({ type: 'UNPULL', pullId: x.id, jobId })));
      AM.toast(ps.some(x => x.itemId)
        ? 'Set back to not pulled. Put it back on the shelf if it came off.'
        : 'Set back to not pulled.');
    });

    $$('.pl-match').forEach(b => b.onclick = () => {
      const l = lineOf(b.dataset.key); if (!l) return;
      const saved = ((S.catalog.settings || {}).mobMap || {})[l.key];
      const cur = matchOf(l);
      AM.modal(`
        <h3>${esc(l.name)}</h3>
        <p class="muted small">Which shop item is this? Saved once and used on every job's sheet.</p>
        <button class="btn" id="mtScan">Scan its sticker</button>
        <button class="btn-ghost" id="mtPick">Pick it off the list</button>
        ${cur && cur.skip ? '' : '<button class="btn-ghost" id="mtSkip">Not in the app (tick it off by hand)</button>'}
        ${saved ? '<button class="btn-ghost" id="mtClear">Clear the match (back to not matched)</button>' : ''}
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
      `, el => {
        const sk = $('#mtSkip', el);
        if (sk) sk.onclick = () => { AM.closeModal(); askNotInApp(l, jobId); };
        $('#mtScan', el).onclick = () => {
          AM.closeModal();
          /* Jen, 11 Dec: "Scan to match asks them to match again after they've
             already scanned the item" and "when they match two of the same
             item, it only matches one". The scan that sets the match now also
             counts: a machine scanned is that machine pulled, and the scanner
             stays open for the next one if the line wants more; a shelf
             sticker scanned pulls what the line still needs, with the usual
             short stock check. */
          AM.openScanner(async code => {
            const r = AM.findItem(code);
            if (!r) { AM.beep(false); AM.toast('Nothing here is tagged that.', 'bad'); return; }
            const u = r.kind === 'unit' ? r.item : null;
            const m2 = u ? { group: u.group || u.name } : { itemId: r.item.id };
            await setMatch(l.key, m2);
            AM.beep(true); AM.buzz();
            if (u) {
              const ok = await pullMachine(l, m2, u);
              const left = machineLeft(l);
              if (ok && left > 0) {
                AM.closeScanner(() => { AM.toast(`${l.name} matched and ${u.id} pulled. Scan the next one.`); scanMachines(l, m2); });
              } else {
                AM.closeScanner(() => { AM.toast(ok ? `${l.name} matched and ${u.id} pulled.` : `${l.name} matched. ${u.id} could not be pulled.`); AM.render(); });
              }
            } else {
              AM.closeScanner(() => pullStockLine(l, m2).then(() => AM.render()));
            }
          }, { title: `Match: ${l.name}`, hint: 'Scan the sticker on the shelf edge or on the machine. It is matched and pulled in one go.', onClose: () => AM.render() });
        };
        const cl = $('#mtClear', el);
        if (cl) cl.onclick = async () => { AM.closeModal(); await clearMatch(l.key); AM.render(); };
        $('#mtPick', el).onclick = () => {
          AM.closeModal();
          AM.pickList(async id => {
            const u = unitById(id);
            await setMatch(l.key, u ? { group: u.group || u.name } : { itemId: id });
            AM.render();
          });
        };
      });
    });

    $$('.pl-qty').forEach(b => b.onclick = () => {
      const l = lineOf(b.dataset.key); if (!l) return;
      const pj = progress(j).js;
      const cur = targetOf(pj, l), got = pulledQty(pj, l) + sentQty(pj, l) + (pj.mob.get(l.key) || 0);
      AM.modal(`
        <h3>${esc(l.name)}</h3>
        <p class="muted small">The sheet says ${esc(qty(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''}. How many are going now? Use this when there is not enough on the shelf, or the PM wants only part of it to go now.</p>
        <label class="fld">How many are going<input id="pqN" type="number" inputmode="decimal" min="0" step="1" value="${esc(cur)}"></label>
        ${got ? `<p class="muted small">${esc(qty(got))} already pulled or sent.</p>` : ''}
        <p class="bad small" id="pqWarn"></p>
        <div class="row"><button class="btn big" id="pqGo">Save</button>
          ${cur !== l.qty ? '<button class="btn-ghost" id="pqBack">Back to what the sheet says</button>' : ''}
          <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        const save = async n => {
          await AM.record({ type: 'PULLQTY', jobId, line: l.key, qty: n, sheetQty: l.qty });
          AM.closeModal();
          AM.toast(n === l.qty ? 'Back to what the sheet says.' : `${qty(n)} going. The sheet still shows ${qty(l.qty)}.`);
          AM.render();
        };
        $('#pqGo', el).onclick = () => {
          const n = parseFloat($('#pqN', el).value);
          if (!isFinite(n) || n < 0) { $('#pqWarn', el).textContent = 'Type a number, 0 or more.'; return; }
          save(Math.round(n * 100) / 100);
        };
        const back = $('#pqBack', el); if (back) back.onclick = () => save(l.qty);
        setTimeout(() => { const i = $('#pqN', el); if (i) { i.focus(); i.select(); } }, 60);
      });
    });

    /* One machine pulled for a machine line. Returns true when it was. */
    const pullMachine = async (l, mt, u) => {
        const at = AM.derive ? AM.derive().unitAt.get(u.id) : null;
        if (at && at.where !== 'shop' && at.where !== undefined) {
          AM.beep(false);
          AM.toast(at.where === 'cleaning' ? `${u.id} needs cleaning before it goes out.` : `${u.id} is not in the shop (${at.where}).`, 'bad');
          return false;
        }
        const want = mt.group || (unitById(mt.itemId) || {}).group;
        if (want && u.group !== want) { AM.beepDup(); AM.toast(`${u.id} is a ${u.group || u.name}, not a ${want}.`, 'warn'); return false; }
        const hold = pullState().unitHold.get(u.id);
        if (hold && hold.jobId === jobId) { AM.beepDup(); AM.toast(`${u.id} is already pulled for this job.`, 'warn'); return false; }
        if (hold) {
          if (!confirm(`${u.id} is pulled for ${AM.jobLabel(hold.jobId)}. Take it for this job instead?`)) return false;
          await AM.record({ type: 'UNPULL', pullId: hold.id, jobId: hold.jobId });
        }
        if (mt.guess) await setMatch(l.key, { group: mt.group, itemId: mt.itemId });
        await AM.record({ type: 'PULL', jobId, line: l.key, itemId: u.id, qty: 1, scanned: true });
        AM.beep(true); AM.buzz();
        return true;
    };
    const machineLeft = l => {
      const pj = progress(j).js;
      return targetOf(pj, l) - ((pj.lines.get(l.key) || []).length + sentQty(pj, l) + (pj.mob.get(l.key) || 0));
    };
    /* The scanner for a machine line, kept open until the line has all it
       needs. Two of the same machine means two scans, and the count on the
       scanner says how many are still wanted. */
    const scanMachines = (l, mt) => {
      const onCode = async code => {
        const r = AM.findItem(code);
        if (!r || r.kind !== 'unit') { AM.beep(false); AM.toast('Scan the machine itself.', 'bad'); return; }
        const ok = await pullMachine(l, mt, r.item);
        if (!ok) return;
        const left = machineLeft(l);
        if (left <= 0) AM.closeScanner(() => { AM.toast(`${l.name}: all ${targetOf(progress(j).js, l)} pulled.`); AM.render(); });
        else AM.toast(`${r.item.id} pulled. ${left} more to scan.`);
      };
      AM.openScanner(onCode, {
        title: `${l.name}: ${machineLeft(l)} still needed`,
        hint: 'Scan each machine as it comes off the shelf',
        altLabel: 'Pick it off the list',
        onAlt: () => AM.closeScanner(() => AM.pickList(id => onCode(id), { group: mt.group || (unitById(mt.itemId) || {}).group })),
        onClose: () => AM.render()
      });
    };

    $$('.pl-scan').forEach(b => b.onclick = () => {
      const l = lineOf(b.dataset.key); const mt = l && matchOf(l);
      if (!l || !mt) return;
      scanMachines(l, mt);
    });

    const send = async (part) => {
      const js = progress(j).js;
      /* SEND goes first, so the pulls it closes are counted as sent before the
         ISSUE movements behind it would otherwise read as the machines leaving
         for somewhere else. */
      const list = [{ type: 'SEND', jobId, partial: !!part }];
      for (const ps of js.lines.values()) for (const x of ps) {
        if (!x.itemId) continue;
        list.push({ type: 'ISSUE', itemId: x.itemId, jobId, qty: x.qty, scanned: !!x.scanned, via: 'pull list' });
      }
      await AM.recordMany(list);
      AM.toast(`Sent to ${AM.jobLabel(jobId)}. ${list.length - 1} line${list.length === 2 ? '' : 's'} signed out.`);
      location.hash = '#/';
    };
    const a = $('#plSend'); if (a) a.onclick = () => send(false);
    const b = $('#plSendPart'); if (b) b.onclick = () => AM.modal(`
      <h3>Send only what is pulled?</h3>
      <p class="muted small">Anything still waiting stays on the pull list, and the job stays on Coming up until the rest goes. It can go later from this list or through Mobilize.</p>
      <button class="btn big" id="spGo">Send what is pulled</button>
      <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
    `, el => { $('#spGo', el).onclick = () => { AM.closeModal(); send(true); }; });
  };
})();

/* "Check JobTread now" on Coming up, for the office. The same check the
   15-minute schedule runs; then the phone pulls the new list. */
(function () {
  const S = AM.state;
  AM.jtCheckButton = () => (S.role && S.role !== 'crew')
    ? `<p class="muted small">Jobs, dates and mob sheets come from JobTread every 15 minutes in working hours.</p>
       <button class="btn-ghost" id="jtCheck">Check JobTread now</button>` : '';
  AM.after['#/upcoming'] = function () {
    AM.$$('.up-off').forEach(x => x.onclick = () => AM.takeOffComingUp(x.dataset.id));
    AM.$$('.up-back').forEach(x => x.onclick = async () => {
      const j = (S.catalog.jobs || []).find(y => y.id === x.dataset.id);
      if (!j) return;
      j.comingUpOff = null;
      await AM.saveCatalog();
      AM.toast(AM.jobLabel(j.id) + ' is back on Coming up.');
      AM.render();
    });
    const b = AM.$('#jtCheck');
    if (!b) return;
    b.onclick = async () => {
      b.disabled = true; b.textContent = 'Checking JobTread…';
      try {
        const r = await fetch('/api/jobtread', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'mobSync' }) }).then(x => x.json());
        if (r.error) throw new Error(r.error);
        AM.toast(`JobTread checked: ${r.added.length} new, ${r.updated.length} changed.`);
        await AM.sync({});
      } catch (e) { AM.toast('Could not check JobTread: ' + e.message, 'bad'); }
      b.disabled = false; b.textContent = 'Check JobTread now';
    };
  };
})();
