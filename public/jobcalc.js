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
    for (const e of effective(catalog, events).slice().sort(byAt)) {
      if (e.jobId !== jobId) continue;
      if (e.type === 'WASTE') {
        loads.set(e.id, {
          id: e.id, at: e.at, by: e.by || '',
          stream: e.stream === 'clean' ? 'clean' : 'asbestos',
          weight: e.weight === 'heavy' ? 'heavy' : 'normal',
          bags: Number(e.bags) || 0, trailers: Number(e.trailers) || 0,
          edits: []
        });
      } else if (e.type === 'WASTE_EDIT' && loads.has(e.wasteId)) {
        const l = loads.get(e.wasteId);
        if (e.remove) { l.removed = { at: e.at, by: e.by || '' }; continue; }
        l.edits.push({ at: e.at, by: e.by || '', was: { stream: l.stream, weight: l.weight, bags: l.bags, trailers: l.trailers } });
        if (e.stream) l.stream = e.stream === 'clean' ? 'clean' : 'asbestos';
        if (e.weight) l.weight = e.weight === 'heavy' ? 'heavy' : 'normal';
        if (e.bags != null) l.bags = Number(e.bags) || 0;
        if (e.trailers != null) l.trailers = Number(e.trailers) || 0;
      }
    }
    const live = [...loads.values()].filter(l => !l.removed);
    const blank = () => ({ bags: 0, trailers: 0, heavyBags: 0, heavyTrailers: 0, heavy: false, loads: 0 });
    const totals = { asbestos: blank(), clean: blank() };
    for (const l of live) {
      const t = totals[l.stream];
      t.bags += l.bags; t.trailers += l.trailers; t.loads++;
      if (l.weight === 'heavy') { t.heavy = true; t.heavyBags += l.bags; t.heavyTrailers += l.trailers; }
    }
    for (const k of ['asbestos', 'clean']) { totals[k].bags = r2(totals[k].bags); totals[k].trailers = r2(totals[k].trailers); }
    return {
      loads: live, removed: [...loads.values()].filter(l => l.removed), totals,
      bags: r2(totals.asbestos.bags + totals.clean.bags),
      trailers: r2(totals.asbestos.trailers + totals.clean.trailers),
      lastAt: live.reduce((m, l) => (l.at > m ? l.at : m), ''),
      lastBy: (live.slice().sort(byAt).pop() || {}).by || ''
    };
  }

  /* What goes on the garbage pickup task in JobTread. Every person on the job
     can read a task, temps included (A&M JobTread rules), so this says what is
     on the job and nothing about who: no names, no money. Who logged it goes
     in the alert to dispatch instead. */
  const BLOCK_START = '--- Waste on this job (from the inventory app) ---';
  const BLOCK_END = '--- end of waste from the inventory app ---';

  function wasteTaskText(w, whenWords) {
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
    return [BLOCK_START, ...(rows.length ? rows : ['No waste logged.']), `Last updated ${whenWords || ''}`.trim(), BLOCK_END].join('\n');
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
      for (const f of (it && it.priceFixes) || []) {
        if (Math.abs(Number(f.from) - c) < 0.005 && String(e.at) <= String(f.at)) return Number(f.to);
      }
      return c;
    };
    const costFor = (e, l) => {
      if (e.unitCost != null && isFinite(Number(e.unitCost))) return fixed(e, Number(e.unitCost));
      const it = stock.get(e.itemId);
      if (it && Number(it.price) > 0) { l.priceToday = true; return Number(it.price); }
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
      lastMovementAt: lastAt || null
    };
  }

  /* The cost an item goes out at, attached when the movement is recorded:
     the last price paid (what Arrived or a receipt set). */
  function unitCostNow(item) {
    return item && Number(item.price) > 0 ? r4(item.price) : null;
  }

  const api = { effective, voidState, mergeMap, wasteOf, wasteTaskText, mergeTaskDescription, jobCost, unitCostNow, BLOCK_START, BLOCK_END };
  root.AMJobCalc = api;
  if (root.AM) root.AM.calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
