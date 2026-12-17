/* A&M Inventory - equipment pickup (Jen, 17 Dec 2026).

   "The site lead isn't always the person who brings things back to the shop.
   Max, Zach, Carlos or whoever has a truck often goes back for the equipment,
   leftover material and waste. ... While it waits, the equipment can sit on a
   porch or in a backyard. If something gets stolen there, we have no way of
   knowing."

   Teardown is two steps now:
   1. Site lead teardown (#/back): what was used is marked used; anything not
      used, the equipment and the waste are set aside (ASIDE), then Teardown
      done (TEARDOWN_DONE) tells Hayley and fills in the pickup task.
   2. Equipment pickup (here): whoever drives it back opens the job, sees only
      what the site lead set aside and the waste, marks anything not there as
      missing, and taps one button to verify.

   On verify, everything that is there goes back on inventory as ordinary
   movements (RETURN, or REPAIR / CLEAN_NEEDED for a machine the site lead
   marked broken or dirty). Anything marked missing gets no movement: it stays
   on the job and off the shop count until it is found. PICKUP_DONE records
   who verified it and what was missing, and the server emails Jen and the PM
   (_pickupalert.mjs). */

'use strict';

(function () {
  const { esc, qty } = AM;
  const S = AM.state;
  const $ = AM.$, $$ = AM.$$;
  const jobOf = id => (S.catalog.jobs || []).find(j => j.id === id) || null;
  const label = id => (AM.jobLabel ? AM.jobLabel(id) : id);
  const when = iso => (AM.fmtWhen ? AM.fmtWhen(iso) : String(iso || '').slice(0, 16).replace('T', ' '));

  /* What is waiting on one job, ready to draw. */
  function pileOf(jobId) {
    const d = AM.derive();
    const am = (d.aside && d.aside.get(jobId)) || new Map();
    const out = [];
    for (const [id, a] of am) {
      const isUnit = d.unitById.has(id);
      const item = isUnit ? d.unitById.get(id) : d.stockById.get(id);
      if (!item) continue;
      out.push({
        id, isUnit, item, qty: a.qty, condition: a.condition || '',
        name: isUnit ? `${item.name} ${item.unitNo || ''}`.trim() : item.name,
        amount: isUnit ? 'machine' : AM.qtyLabel(item, a.qty)
      });
    }
    /* Machines first: they are what goes missing off a porch. */
    return out.sort((a, b) => (b.isUnit - a.isUnit) || a.name.localeCompare(b.name));
  }
  AM.pickupPile = pileOf;

  function wasteRows(jobId) {
    const w = AM.calc ? AM.calc.wasteOf(S.events, jobId, S.catalog) : null;
    if (!w) return [];
    const row = (label, t) => {
      if (!t || !t.loads) return null;
      const bits = [];
      if (t.bags) bits.push(`${qty(t.bags)} bag${t.bags === 1 ? '' : 's'}`);
      if (t.trailers) bits.push(`${qty(t.trailers)} trailer load${t.trailers === 1 ? '' : 's'}`);
      return { label, text: bits.join(', ') || 'nothing counted', heavy: !!t.heavy };
    };
    return [row('Asbestos', w.totals.asbestos), row('Clean demo', w.totals.clean)].filter(Boolean);
  }

  let missing = new Set();
  let missingFor = null;

  AM.screens['#/pickup'] = function () {
    const d = AM.derive();
    const m = /job=([^&]+)/.exec(location.hash);
    const jobId = m ? decodeURIComponent(m[1]) : null;

    if (!jobId) {
      /* The same shape as Coming up: the jobs waiting, oldest teardown first,
         because that gear has been sitting longest. */
      const jobs = [...(d.teardown || new Map()).entries()].sort((a, b) => String(a[1].at).localeCompare(String(b[1].at)));
      return `
      <div class="wrap">
        <div class="panel">
          <h2>Equipment pickup</h2>
          <p class="muted">Jobs where the site lead has finished teardown and the gear is waiting on site. Open the one you are picking up.</p>
          ${jobs.length ? `<div class="job-list">${jobs.map(([id, t]) => {
            const j = jobOf(id) || {};
            const pile = pileOf(id);
            const machines = pile.filter(x => x.isUnit).length;
            const w = wasteRows(id);
            const heavy = w.some(x => x.heavy);
            return `<a class="job-row" href="#/pickup?job=${encodeURIComponent(id)}">
              <div><strong>${esc(label(id))}</strong>
                <div class="muted small">${esc(j.address || '')}</div>
                <div class="muted small">Teardown done ${esc(when(t.at))}${t.by ? ' by ' + esc(t.by) : ''}</div></div>
              <div class="job-count has">${machines ? machines + ' machine' + (machines === 1 ? '' : 's') : ''}${machines && pile.length > machines ? ', ' : ''}${pile.length > machines ? (pile.length - machines) + ' material' : ''}${!pile.length ? 'waste only' : ''}${heavy ? ' · heavy' : ''}</div>
            </a>`;
          }).join('')}</div>`
          : '<p class="clear-note">Nothing is waiting for pickup. A job turns up here when its site lead taps Teardown done.</p>'}
        </div>
      </div>`;
    }

    if (missingFor !== jobId) { missing = new Set(); missingFor = jobId; }
    const t = d.teardown && d.teardown.get(jobId);
    const j = jobOf(jobId) || {};
    const pile = pileOf(jobId);
    const w = wasteRows(jobId);
    const done = d.pickedUp && d.pickedUp.get(jobId);
    const stillOut = (d.outstanding.get(jobId) || []).length;

    if (!t) {
      return `
      <div class="wrap"><div class="panel">
        <h2>${esc(label(jobId))}</h2>
        ${done ? `<p class="good-line">Pickup verified ${esc(when(done.at))}${done.by ? ' by ' + esc(done.by) : ''}.</p>` : '<p class="muted">The site lead has not finished teardown on this job yet, so there is nothing to pick up.</p>'}
        ${done && !stillOut ? `<p class="muted">Nothing is left out on this job. It can be finalized.</p><a class="btn big" href="#/back?job=${encodeURIComponent(jobId)}">Finalize the demob</a>` : ''}
        ${done && stillOut ? `<p class="muted">${stillOut} line${stillOut === 1 ? ' is' : 's are'} still out on this job, flagged missing or not sorted. Jen and the PM have been told about anything missing.</p>` : ''}
        <a class="btn-ghost" href="#/pickup">Back to the pickup list</a>
      </div></div>`;
    }

    return `
    <div class="wrap">
      <div class="panel">
        <a class="back-link" href="#/pickup">All jobs waiting</a>
        <h2>${esc(label(jobId))}</h2>
        <p class="muted">${esc(j.address || '')}</p>
        <p class="muted small">Set aside by ${esc(t.by || 'the site lead')}, ${esc(when(t.at))}. This is only what was set aside. If something on it is not there, tap Missing before you verify.</p>
      </div>

      <div class="panel">
        <h2>Equipment and material coming back</h2>
        ${pile.length ? pile.map(x => `<div class="pk-row ${missing.has(x.id) ? 'missing' : ''}">
          <div><strong>${esc(x.name)}</strong> <span class="line-id">${esc(x.id)}</span>
            <div class="muted small">${esc(x.amount)}${x.condition === 'repair' ? ' · broken' : x.condition === 'clean' ? ' · needs cleaning' : ''}</div></div>
          <button class="btn-ghost pk-miss ${missing.has(x.id) ? 'on' : ''}" data-id="${esc(x.id)}">${missing.has(x.id) ? 'Missing' : 'Mark missing'}</button>
        </div>`).join('') : '<p class="muted">No equipment or material was set aside. Waste only.</p>'}
      </div>

      <div class="panel">
        <h2>Waste</h2>
        ${w.length ? w.map(x => `<div class="pk-row"><div><strong>${esc(x.label)}</strong>
          <div class="muted small">${esc(x.text)}</div></div><div>${x.heavy ? '<strong class="warn-text">Heavy</strong>' : 'Normal'}</div></div>`).join('')
          : '<p class="muted">No waste logged on this job.</p>'}
      </div>

      <div class="panel ready">
        ${missing.size ? `<p class="warn-text"><strong>${missing.size} marked missing.</strong> Jen and the PM are told. ${missing.size === 1 ? 'It stays' : 'They stay'} on the job, not on the shelf.</p>` : ''}
        <button class="btn big" id="pkGo">Verified, this is accurate and coming back to the shop</button>
      </div>
    </div>`;
  };

  AM.after['#/pickup'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const jobId = m ? decodeURIComponent(m[1]) : null;
    if (!jobId) return;

    $$('.pk-miss').forEach(b => b.onclick = () => {
      const id = b.dataset.id;
      if (missing.has(id)) missing.delete(id); else missing.add(id);
      AM.render(true);
    });

    const go = $('#pkGo');
    if (go) go.onclick = async () => {
      go.disabled = true;
      const pile = pileOf(jobId);
      const list = [];
      const gone = [];
      for (const x of pile) {
        if (missing.has(x.id)) {
          gone.push({ itemId: x.id, name: x.name, qty: x.qty, unit: x.isUnit ? '' : AM.uomWord(x.item.uom, x.qty), machine: x.isUnit });
          continue;
        }
        if (x.isUnit && x.condition === 'repair') list.push({ type: 'REPAIR', itemId: x.id, jobId, qty: 1, note: 'marked broken at site lead teardown', via: 'pickup' });
        else if (x.isUnit && x.condition === 'clean') list.push({ type: 'CLEAN_NEEDED', itemId: x.id, jobId, note: 'marked needs cleaning at site lead teardown', via: 'pickup' });
        else list.push({ type: 'RETURN', itemId: x.id, jobId, qty: x.isUnit ? 1 : x.qty, scanned: false, toLocation: 'SHOP', reason: 'equipment pickup' });
      }
      list.push({ type: 'PICKUP_DONE', jobId, missing: gone, items: pile.length - gone.length });
      await AM.recordMany(list);
      missing = new Set();
      AM.beep(true); AM.buzz();
      AM.toast(gone.length
        ? `Verified. ${pile.length - gone.length} back on inventory. ${gone.length} missing, Jen and the PM are told.`
        : `Verified. ${pile.length} back on inventory. Put it away.`, gone.length ? 'warn' : 'ok');
      AM.render();
    };
  };
})();
