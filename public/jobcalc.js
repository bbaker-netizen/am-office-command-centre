/* A&M Inventory - waste totals and job costing, worked out from the movement
   log (Jen, 11 Dec 2026, training feedback).

   One file, loaded by the shop app in the browser and bundled into the
   Netlify functions, so the phone, the waste pickup task in JobTread and the
   job cost report the job costing skill reads can never disagree.

   Pure: nothing in here reads the network, the clock or the page. */

(function (root) {
  'use strict';

  const r4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const byAt = (a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : 0);

  /* ------------------------------------------------- fixing the record

     Jen, 14 Dec: "How do we delete or edit a return, a pull or a count when
     something was entered wrong?" The log is never rewritten. A wrong entry is
     taken out with a VOID that names it (who, when, why), and put back with an
     UNVOID. The latest one wins. Every count, job line and cost reads the log
     through this, so a removed entry is gone from all of them at once, and the
     office history still shows it struck through.

     Jen, 14 Dec: the same job started three times on the crew phones
     (12732 116st, Jussila). The office marks the copies as the same job
     (job.mergedInto), and everything logged against a copy reads as the job it
     was merged into. */
  function voidState(events) {
    const v = new Map();
    for (const e of (events || []).slice().sort(byAt)) {
      if (e.type === 'VOID' && e.targetId) v.set(e.targetId, { at: e.at, by: e.by || '', reason: e.reason || '' });
      else if (e.type === 'UNVOID' && e.targetId) v.delete(e.targetId);
    }
    return v;
  }
  function mergeMap(catalog) {
    const jobs = (catalog && catalog.jobs) || [];
    const into = new Map();
    for (const j of jobs) if (j && j.mergedInto && j.mergedInto !== j.id) into.set(j.id, j.mergedInto);
    const end = id => { let x = id, n = 0; while (into.has(x) && n++ < 10) x = into.get(x); return x; };
    const out = new Map();
    for (const id of into.keys()) out.set(id, end(id));
    return out;
  }
  function effective(catalog, events) {
    const list = events || [];
    const voided = list.some(e => e.type === 'VOID') ? voidState(list) : null;
    const merged = mergeMap(catalog);
    if (!(voided && voided.size) && !merged.size) return list;
    const re = id => (id && merged.has(id) ? merged.get(id) : id);
    const out = [];
    for (const e of list) {
      if (voided && voided.has(e.id)) continue;
      if (merged.size && (merged.has(e.jobId) || merged.has(e.fromJobId) || merged.has(e.toJobId))) {
        const c = { ...e };
        if (c.jobId) c.jobId = re(c.jobId);
        if (c.fromJobId) c.fromJobId = re(c.fromJobId);
        if (c.toJobId) c.toJobId = re(c.toJobId);
        out.push(c);
      } else out.push(e);
    }
    return out;
  }

  /* ------------------------------------------------------------------ waste

     WASTE      { id, jobId, bags, trailers, stream: asbestos|clean, weight: normal|heavy }
     WASTE_EDIT { wasteId, jobId, bags, trailers, stream, weight } or { wasteId, jobId, remove: true }

     A load logged as the wrong type, or the wrong count, is fixed with an
     edit, not by logging the opposite. The latest edit of a load wins. Anything
     logged before the type split counts as asbestos, and before the weight
     question as normal. */
  function wasteOf(events, jobId, catalog) {
    const loads = new Map();
    const trips = [];
    for (const e of effective(catalog, events).slice().sort(byAt)) {
      if (e.jobId !== jobId) continue;
      if (e.type === 'WASTE') {
        loads.set(e.id, {
          id: e.id, at: e.at, by: e.by || '', jobId: e.jobId,
          stream: e.stream === 'clean' ? 'clean' : 'asbestos',
          weight: e.weight === 'heavy' ? 'heavy' : 'normal',
          bags: Number(e.bags) || 0, trailers: Number(e.trailers) || 0,
          bin: e.bin === 'site' ? 'site' : 'shop',
          edits: []
        });
      } else if (e.type === 'WASTE_TRIP') {
        /* Jen, 18 Dec: waste often goes back in more than one load. The log
           keeps the full count; a trip only says how much went on it. */
        trips.push({ at: e.at, by: e.by || '', stream: e.stream === 'clean' ? 'clean' : 'asbestos', bags: Number(e.bags) || 0, trailers: Number(e.trailers) || 0 });
      } else if (e.type === 'WASTE_EDIT' && loads.has(e.wasteId)) {
        const l = loads.get(e.wasteId);
        if (e.remove) { l.removed = { at: e.at, by: e.by || '' }; continue; }
        l.edits.push({ at: e.at, by: e.by || '', was: { stream: l.stream, weight: l.weight, bags: l.bags, trailers: l.trailers, bin: l.bin } });
        if (e.bin) l.bin = e.bin === 'site' ? 'site' : 'shop';
        if (e.stream) l.stream = e.stream === 'clean' ? 'clean' : 'asbestos';
        if (e.weight) l.weight = e.weight === 'heavy' ? 'heavy' : 'normal';
        if (e.bags != null) l.bags = Number(e.bags) || 0;
        if (e.trailers != null) l.trailers = Number(e.trailers) || 0;
      }
    }
    const live = [...loads.values()].filter(l => !l.removed);
    const blank = () => ({ bags: 0, trailers: 0, heavyBags: 0, heavyTrailers: 0, heavy: false, loads: 0, siteBags: 0 });
    const totals = { asbestos: blank(), clean: blank() };
    for (const l of live) {
      const t = totals[l.stream];
      t.bags += l.bags; t.trailers += l.trailers; t.loads++;
      if (l.bin === 'site') t.siteBags += l.bags;
      if (l.weight === 'heavy') { t.heavy = true; t.heavyBags += l.bags; t.heavyTrailers += l.trailers; }
    }
    for (const k of ['asbestos', 'clean']) { totals[k].bags = r2(totals[k].bags); totals[k].trailers = r2(totals[k].trailers); }
    /* What is still on site: the full count less every trip so far, never
       below nothing. The heavy part is kept to what is left. */
    const left = {};
    for (const k of ['asbestos', 'clean']) {
      const t = totals[k];
      const tb = trips.filter(x => x.stream === k).reduce((a, x) => a + x.bags, 0);
      const tt = trips.filter(x => x.stream === k).reduce((a, x) => a + x.trailers, 0);
      const bags = r2(Math.max(0, t.bags - tb)), trailers = r2(Math.max(0, t.trailers - tt));
      left[k] = { ...t, bags, trailers, heavyBags: Math.min(t.heavyBags, bags), heavyTrailers: Math.min(t.heavyTrailers, trailers),
        takenBags: r2(tb), takenTrailers: r2(tt), loads: t.loads && (bags > 0 || trailers > 0) ? t.loads : 0 };
      left[k].heavy = t.heavy && (left[k].heavyBags > 0 || left[k].heavyTrailers > 0 || (t.heavyBags === 0 && t.heavyTrailers === 0));
    }
    return {
      loads: live, removed: [...loads.values()].filter(l => l.removed), totals, left, trips,
      leftAny: ['asbestos', 'clean'].some(k => left[k].bags > 0 || left[k].trailers > 0),
      bags: r2(totals.asbestos.bags + totals.clean.bags),
      trailers: r2(totals.asbestos.trailers + totals.clean.trailers),
      lastAt: live.reduce((m, l) => (l.at > m ? l.at : m), ''),
      lastBy: (live.slice().sort(byAt).pop() || {}).by || ''
    };
  }

  /* ------------------------------------------------- disposal share

     Jen, 16 Dec: bags brought back to the shop go in A&M's own bin, and the
     bin is only hauled when it is full, so one bin bill can cover 20 jobs. No
     job gets its own bill, so each job carries its share:

        the job's bags / bags in a full bin x what a full bin costs to haul

     for each waste type, before GST. The two numbers are set in the office
     (settings.bins). A heavy (wet) bag can count as more than one bag
     (settings.bins[type].heavyAs, 1 until the office sets it), since a full
     bin is partly a weight limit. Loads that went into a bin on site
     (bin: 'site', the Lloydminster kind) are listed but left out: that bin's
     bill goes on the job by itself. Like the shop material, it is for the
     budget, not a bill to enter. */
  const STREAMS = ['asbestos', 'clean'];
  function binSettings(catalog, stream) {
    const st = (catalog && catalog.settings) || {};
    const b = (st.bins && st.bins[stream]) || {};
    const per = Number(b.bagsPerBin) > 0 ? Number(b.bagsPerBin)
      : (stream === 'asbestos' && st.bagsPerBinConfirmed && Number(st.bagsPerBin) > 0 ? Number(st.bagsPerBin) : 0);
    const heavyAs = Number(b.heavyAs) > 0 ? Number(b.heavyAs) : 1;
    const cost = Number(b.cost) > 0 ? Number(b.cost) : 0;
    return { cost, bagsPerBin: per, heavyAs, set: cost > 0 && per > 0, perBag: cost > 0 && per > 0 ? r4(cost / per) : null };
  }
  const counted = (l, heavyAs) => (Number(l.bags) || 0) * (l.weight === 'heavy' ? heavyAs : 1);

  function disposalOf(catalog, events, jobId) {
    const w = wasteOf(events, jobId, catalog);
    const out = { streams: {}, total: 0, anyBags: false, missing: [] };
    for (const k of STREAMS) {
      const b = binSettings(catalog, k);
      const shop = w.loads.filter(l => l.stream === k && l.bin !== 'site');
      const site = w.loads.filter(l => l.stream === k && l.bin === 'site');
      const bags = r2(shop.reduce((n, l) => n + (Number(l.bags) || 0), 0));
      const heavyBags = r2(shop.filter(l => l.weight === 'heavy').reduce((n, l) => n + (Number(l.bags) || 0), 0));
      const countedBags = r2(shop.reduce((n, l) => n + counted(l, b.heavyAs), 0));
      const share = b.set ? r2(countedBags / b.bagsPerBin * b.cost) : null;
      out.streams[k] = { bags, heavyBags, countedBags, siteBags: r2(site.reduce((n, l) => n + (Number(l.bags) || 0), 0)),
        siteLoads: site.length, binCost: b.cost, bagsPerBin: b.bagsPerBin, heavyAs: b.heavyAs, set: b.set,
        binShare: b.bagsPerBin > 0 ? r4(countedBags / b.bagsPerBin) : null, share };
      if (bags > 0 || site.length) out.anyBags = true;
      if (bags > 0 && !b.set) out.missing.push(k);
      if (share) out.total += share;
    }
    out.total = r2(out.total);
    return out;
  }

  /* TRUE-UP (Jen, 16 Dec). When the shop bin is hauled and the real bill is
     in, the office enters it (settings.bins[type].pickups: date, cost, and
     the bag count if somebody knows it). The bags in that bin are the shop
     bags of that type logged after the last pickup, up to the day of this
     one, across every job. What it came to per bag sits next to what the
     setting works out at, so the bin cost can be moved toward the truth. */
  function binPickups(catalog, events, stream) {
    const b = binSettings(catalog, stream);
    const st = (catalog && catalog.settings) || {};
    const list = (((st.bins || {})[stream] || {}).pickups || []).slice()
      .filter(p => p && p.date && Number(p.cost) > 0)
      .sort((a, c) => String(a.date).localeCompare(String(c.date)));
    const jobs = [...new Set((events || []).filter(e => e.type === 'WASTE' && e.jobId).map(e => e.jobId))];
    const merged = mergeMap(catalog);
    const loads = [];
    const seenJobs = new Set();
    for (const j of jobs) {
      const id = merged.get(j) || j;
      if (seenJobs.has(id)) continue;
      seenJobs.add(id);
      for (const l of wasteOf(events, id, catalog).loads) if (l.stream === stream && l.bin !== 'site') loads.push(l);
    }
    let prev = '';
    const rows = list.map(p => {
      const day = String(p.date).slice(0, 10);
      const inBin = loads.filter(l => String(l.at).slice(0, 10) > prev && String(l.at).slice(0, 10) <= day);
      const logged = r2(inBin.reduce((n, l) => n + counted(l, b.heavyAs), 0));
      const bags = Number(p.bags) > 0 ? Number(p.bags) : logged;
      prev = day;
      return { date: day, cost: r2(p.cost), bags, logged, bagsTyped: Number(p.bags) > 0, jobs: new Set(inBin.map(l => l.jobId)).size,
        perBag: bags > 0 ? r2(p.cost / bags) : null, by: p.by || '', note: p.note || '' };
    });
    const priced = rows.filter(r => r.perBag != null);
    const avg = priced.length ? r2(priced.reduce((n, r) => n + r.cost, 0) / priced.reduce((n, r) => n + r.bags, 0)) : null;
    const sinceLast = r2(loads.filter(l => String(l.at).slice(0, 10) > prev).reduce((n, l) => n + counted(l, b.heavyAs), 0));
    return { stream, setting: b, rows, avgPerBag: avg, sinceLast };
  }

  /* What goes on the garbage pickup task in JobTread. Every person on the job
     can read a task, temps included (A&M JobTread rules), so this says what is
     on the job and nothing about who: no names, no money. Who logged it goes
     in the alert to dispatch instead. */
  const BLOCK_START = '--- Waste on this job (from the inventory app) ---';
  const BLOCK_END = '--- end of waste from the inventory app ---';

  /* What the site lead set aside for pickup (Jen, 17 Dec), as plain lines
     for the pickup task and the dispatch email. No money and no names: the
     task is read by everyone on the job. */
  function pickupLines(items) {
    return (items || []).filter(x => x && Number(x.qty) > 0).map(x => {
      const cond = x.condition === 'repair' ? ' (broken)' : x.condition === 'clean' ? ' (needs cleaning)' : '';
      const q = x.unit ? `${r2(Number(x.qty))} ${x.unit}` : (x.machine ? '' : r2(Number(x.qty)));
      return `${x.name || x.itemId}${x.machine ? ' ' + (x.itemId || '') : ''}${q ? ', ' + q : ''}${cond}`.trim();
    });
  }

  /* The same shape as wasteOf, counting only what is still on site, for the
     pickup task and the dispatch email. */
  function wasteLeftOf(w) {
    if (!w || !w.left) return w;
    return { ...w, totals: w.left, bags: r2(w.left.asbestos.bags + w.left.clean.bags), trailers: r2(w.left.asbestos.trailers + w.left.clean.trailers) };
  }

  const WHERE = { inside: 'Inside', garage: 'Garage', porch: 'Porch', backyard: 'Backyard', other: 'Other, see the picture on the job in JobTread' };
  function whereWords(where) { return WHERE[where] || (where ? String(where) : ''); }

  function wasteTaskText(w, whenWords, pickup, where) {
    const line = (label, t) => {
      if (!t.loads) return null;
      const bits = [];
      if (t.bags) bits.push(`${r2(t.bags)} bag${t.bags === 1 ? '' : 's'}`);
      if (t.trailers) bits.push(`${r2(t.trailers)} trailer load${t.trailers === 1 ? '' : 's'}`);
      const weight = t.heavy
        ? (t.heavyBags === t.bags && t.heavyTrailers === t.trailers ? 'HEAVY (wet), extra help needed'
          : `part HEAVY (wet): ${[t.heavyBags ? r2(t.heavyBags) + ' bags' : '', t.heavyTrailers ? r2(t.heavyTrailers) + ' trailer loads' : ''].filter(Boolean).join(', ')}, extra help needed`)
        : 'normal';
      return `${label}: ${bits.join(', ') || 'nothing counted'}. ${weight}.`;
    };
    const rows = [line('Asbestos', w.totals.asbestos), line('Clean demo', w.totals.clean)].filter(Boolean);
    const back = pickupLines(pickup);
    const pick = pickup ? ['', 'Waiting for pickup, coming back to the shop:', ...(back.length ? back.map(x => '- ' + x) : ['- nothing but the waste'])] : [];
    if (pickup && where) pick.push('Where it is on site: ' + whereWords(where));
    return [BLOCK_START, ...(rows.length ? rows : [w.trips && w.trips.length ? 'No waste left on site.' : 'No waste logged.']), ...pick, `Last updated ${whenWords || ''}`.trim(), BLOCK_END].join('\n');
  }

  /* Puts the app's block into whatever the task already says, replacing the
     app's last block and keeping everything a person wrote around it. */
  function mergeTaskDescription(existing, block) {
    const cur = String(existing || '');
    const a = cur.indexOf(BLOCK_START), b = cur.indexOf(BLOCK_END);
    if (a >= 0 && b > a) return (cur.slice(0, a) + block + cur.slice(b + BLOCK_END.length)).trim();
    return (cur.trim() ? cur.trim() + '\n\n' : '') + block;
  }

  /* -------------------------------------------------------------- job cost

     Shop material costed to the job (Jen, 11 Dec):
     1. Scanned out: each item carries its unit cost, so the job shows material
        cost from the day it goes out. No cost loaded: flagged.
     2. Back on the shelf: credited at the same cost it went out at.
     3. Final at teardown (Finalize demob), with the date and who.
     4. Before that: issued so far, returned so far, net used so far, not final.
     5. Each item is matched to the job's budget line.
     7. Transfer: the cost moves with it.

     Machines are not shop material and are not costed here. They are listed
     as a count so nothing looks missing.

     unitCost on an ISSUE is the cost when it went out (the app adds it when
     it is recorded). Older movements, before 11 Dec, have none, so the item's
     price today is used and the line says so. A box that opens into singles
     is costed as the box it went out as. */
  function jobCost(catalog, events, jobId) {
    const cat = catalog || {};
    const stock = new Map((cat.stock || []).map(s => [s.id, s]));
    const units = new Map((cat.units || []).map(u => [u.id, u]));
    const lines = new Map();
    const unitsOut = new Map();
    let final = null, lastAt = '';

    const lineOf = id => {
      if (!lines.has(id)) {
        const it = stock.get(id) || {};
        lines.set(id, {
          itemId: id, name: it.name || id, unit: it.uom || '',
          budgetLine: it.budgetLine || '', group: it.group || '',
          issued: 0, returned: 0, issuedCost: 0, returnedCost: 0,
          noCost: false, priceToday: false
        });
      }
      return lines.get(id);
    };
    const avg = l => (l.issued > 0 ? l.issuedCost / l.issued : 0);
    /* Jen, 14 Dec: BAG-11 was priced at a case ($273.06) while it is pulled
       one bag at a time. Correcting a price on Materials, Edit can re-cost what
       already went out at the old price (item.priceFixes). */
    const fixed = (e, c) => {
      const it = stock.get(e.itemId);
      /* Jen, 16 Dec: a price from the price sheet can take effect from a date
         (f.since, usually 1 January). Only what went out from that day on is
         re-costed. No since: everything up to the fix, as before. */
      for (const f of (it && it.priceFixes) || []) {
        if (Math.abs(Number(f.from) - c) >= 0.005) continue;
        if (f.at && String(e.at) > String(f.at)) continue;
        if (f.since && String(e.at).slice(0, 10) < String(f.since).slice(0, 10)) continue;
        return Number(f.to);
      }
      return c;
    };
    const costFor = (e, l) => {
      if (e.unitCost != null && isFinite(Number(e.unitCost))) return fixed(e, Number(e.unitCost));
      const it = stock.get(e.itemId);
      const now = it ? unitCostNow(it, null, cat) : null;
      if (now > 0) { l.priceToday = true; return now; }
      l.noCost = true;
      return 0;
    };

    for (const e of effective(cat, events).slice().sort(byAt)) {
      const touches = e.jobId === jobId || e.fromJobId === jobId || e.toJobId === jobId;
      if (!touches) continue;
      if (e.type === 'DEMOB' && e.jobId === jobId) { final = { at: e.at, by: e.by || '' }; continue; }
      if (e.type === 'REOPEN' && e.jobId === jobId) { final = null; continue; }
      const q = Number(e.qty) || 0;
      if (!e.itemId) continue;
      /* Gear going out again after the demob was finalized (a second phase,
         a callback) means the job is not finished after all. */
      if (final && ((e.type === 'ISSUE' && e.jobId === jobId) || (e.type === 'TRANSFER' && e.toJobId === jobId))) final = null;
      if (units.has(e.itemId)) {
        if ((e.type === 'ISSUE' && e.jobId === jobId) || (e.type === 'TRANSFER' && e.toJobId === jobId)) unitsOut.set(e.itemId, (unitsOut.get(e.itemId) || 0) + 1);
        continue;
      }
      if (!stock.has(e.itemId) && !['ISSUE', 'RETURN', 'TRANSFER'].includes(e.type)) continue;
      if (e.type === 'ISSUE' && e.jobId === jobId) {
        const l = lineOf(e.itemId);
        l.issued += q; l.issuedCost += q * costFor(e, l); lastAt = e.at;
      } else if (e.type === 'RETURN' && e.jobId === jobId) {
        const l = lineOf(e.itemId);
        const c = l.issued > 0 ? avg(l) : costFor(e, l);
        l.returned += q; l.returnedCost += q * c; lastAt = e.at;
      } else if (e.type === 'TRANSFER') {
        /* The cost moves with it: off the old job at what it cost there, on
           to the new job at exactly that. */
        if (e.fromJobId === jobId) {
          const l = lineOf(e.itemId);
          const c = l.issued > 0 ? avg(l) : costFor(e, l);
          l.returned += q; l.returnedCost += q * c; l.movedOut = (l.movedOut || 0) + q; lastAt = e.at;
        }
        if (e.toJobId === jobId) {
          const l = lineOf(e.itemId);
          const c = e.unitCost != null ? fixed(e, Number(e.unitCost)) : costFor(e, l);
          l.issued += q; l.issuedCost += q * c; l.movedIn = (l.movedIn || 0) + q; lastAt = e.at;
        }
      }
    }

    const out = [...lines.values()].map(l => ({
      ...l,
      issued: r4(l.issued), returned: r4(l.returned), net: r4(l.issued - l.returned),
      unitCost: r4(avg(l)),
      issuedCost: r2(l.issuedCost), returnedCost: r2(l.returnedCost), netCost: r2(l.issuedCost - l.returnedCost),
      matched: !!l.budgetLine
    })).sort((a, b) => (a.budgetLine || 'zz').localeCompare(b.budgetLine || 'zz') || a.name.localeCompare(b.name));

    /* Net used per budget line, the number that goes against the budget. */
    const byLine = new Map();
    for (const l of out) {
      const k = l.budgetLine || '(not matched to a budget line)';
      const g = byLine.get(k) || { budgetLine: k, matched: !!l.budgetLine, items: [], issuedCost: 0, returnedCost: 0, netCost: 0, noCost: false };
      g.items.push(l.itemId);
      g.issuedCost = r2(g.issuedCost + l.issuedCost);
      g.returnedCost = r2(g.returnedCost + l.returnedCost);
      g.netCost = r2(g.netCost + l.netCost);
      if (l.noCost) g.noCost = true;
      byLine.set(k, g);
    }

    const tot = out.reduce((t, l) => ({ issuedCost: t.issuedCost + l.issuedCost, returnedCost: t.returnedCost + l.returnedCost, netCost: t.netCost + l.netCost }),
      { issuedCost: 0, returnedCost: 0, netCost: 0 });
    return {
      jobId, final: !!final, finalAt: final ? final.at : null, finalBy: final ? final.by : null,
      status: final ? 'final' : 'not final',
      lines: out, budgetLines: [...byLine.values()],
      totals: { issuedCost: r2(tot.issuedCost), returnedCost: r2(tot.returnedCost), netCost: r2(tot.netCost) },
      flags: {
        noCost: out.filter(l => l.noCost).map(l => ({ itemId: l.itemId, name: l.name })),
        priceToday: out.filter(l => l.priceToday && !l.noCost).map(l => ({ itemId: l.itemId, name: l.name })),
        notMatched: out.filter(l => !l.budgetLine).map(l => ({ itemId: l.itemId, name: l.name }))
      },
      machinesOut: [...unitsOut.entries()].map(([id, n]) => ({ unitId: id, name: (units.get(id) || {}).name || id, times: n })),
      disposal: disposalOf(cat, events, jobId),
      lastMovementAt: lastAt || null
    };
  }

  /* The cost an item goes out at, attached when the movement is recorded:
     the last price paid (what Arrived or a receipt set). */
  /* Jen, 17 Dec: lay flat is cut off one roll into 15 ft and 20 ft pieces.
     The pieces (CON-05, CON-06) and the roll are boxes that open into one
     single counted in feet, and the price is loaded per foot. A piece or a
     roll linked to a single sold by the foot is priced from that foot price,
     so a 20 ft piece costs the job 20 feet. Any other box linked to a single
     keeps its own price, and only falls back to the single's when it has none. */
  const LENGTH_UNITS = ['FT', 'LF', 'M'];
  function boxSingle(item, catalog) {
    if (!item || !item.opensInto || !(Number(item.packSize) > 1) || !catalog) return null;
    const t = (catalog.stock || []).find(x => x.id === item.opensInto);
    return t && t.id !== item.id && !t.opensInto ? t : null;
  }
  function unitCostNow(item, at, catalog) {
    const single = boxSingle(item, catalog);
    if (single && (LENGTH_UNITS.includes(String(single.uom || '').toUpperCase()) || !(Number(item.price) > 0) && !(item.pricePending && Number(item.pricePending.price) > 0))) {
      const one = unitCostNow(single, at);
      if (one != null) return r4(one * Number(item.packSize));
    }
    /* A price loaded ahead of its date (item.pricePending, Jen 16 Dec) is the
       cost from that day on, even before an office phone moves it across. */
    const p = item && item.pricePending;
    if (p && at && Number(p.price) > 0 && String(at).slice(0, 10) >= String(p.since).slice(0, 10)) return r4(p.price);
    return item && Number(item.price) > 0 ? r4(item.price) : null;
  }

  const api = { wasteLeftOf, whereWords, pickupLines, boxSingle, LENGTH_UNITS, effective, voidState, mergeMap, wasteOf, disposalOf, binPickups, binSettings, wasteTaskText, mergeTaskDescription, jobCost, unitCostNow, BLOCK_START, BLOCK_END };
  root.AMJobCalc = api;
  if (root.AM) root.AM.calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
