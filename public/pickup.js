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
        amount: isUnit ? 'machine' : (AM.singleWord && AM.singleWord(item) ? `${qty(a.qty)} ${AM.singleWord(item)}` : AM.qtyLabel(item, a.qty))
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

  /* LOAD YOUR TRUCK (Jen, 18 Dec 2026)

     "Whoever moves something off site is responsible for tracking it in the
     app. That includes things temps move at their direction."

     One sheet, used twice: by the site lead straight after Sorting done
     (stage 'teardown'), and by the driver on Equipment pickup (stage
     'pickup'). Waste first, then equipment, then material. Every line needs an
     answer before Done goes live, and tapping the other button switches it.
     Waste asks for a number, because it often goes back in more than one
     load: the full count stays on the waste log, and each trip only says how
     much went on it.

     What goes in the truck goes back on inventory now (RETURN, or REPAIR /
     CLEAN_NEEDED for a machine marked broken or dirty), marked fromAside so it
     comes off the waiting pile. Whatever is left waits for the next trip. */
  const WHERE = [['inside', 'Inside'], ['garage', 'Garage'], ['porch', 'Porch'], ['backyard', 'Backyard'], ['other', 'Other (upload a picture to JobTread)']];

  function wasteLeftRows(jobId) {
    const w = AM.calc ? AM.calc.wasteOf(S.events, jobId, S.catalog) : null;
    if (!w || !w.left) return [];
    const out = [];
    for (const k of ['asbestos', 'clean']) {
      const t = w.left[k];
      if (!t || !(t.bags > 0 || t.trailers > 0)) continue;
      const unit = t.bags > 0 ? 'bags' : 'trailers';
      const n = unit === 'bags' ? t.bags : t.trailers;
      out.push({ key: 'w:' + k, stream: k, unit, n, heavy: !!t.heavy,
        text: `Waste: ${qty(n)} ${unit === 'bags' ? (n === 1 ? 'bag' : 'bags') : (n === 1 ? 'trailer load' : 'trailer loads')}, ${k === 'clean' ? 'clean demo' : 'asbestos'}${t.heavy ? ', heavy' : ''}` });
    }
    return out;
  }
  AM.wasteLeftRows = wasteLeftRows;

  /* Machines (equipment) before material, as Jen asked for the whole teardown. */
  function truckLines(jobId) {
    const pile = pileOf(jobId);
    return pile.filter(x => x.isUnit).concat(pile.filter(x => !x.isUnit));
  }

  AM.loadTruck = function (jobId, stage) {
    const ans = new Map();          // key -> 'truck' | 'leave' | 'missing' | number (waste)
    let where = '';
    let typing = null;              // the waste line with its number box open
    const pickup = stage === 'pickup';
    const leaveWord = pickup ? 'Leave for next trip' : 'Leave for pickup';

    const draw = () => {
      const lines = truckLines(jobId);
      const waste = wasteLeftRows(jobId);
      const all = waste.length + lines.length;
      const answered = waste.filter(x => typeof ans.get(x.key) === 'number').length + lines.filter(x => ans.has(x.id)).length;
      const leftover = lines.some(x => ans.get(x.id) === 'leave') || waste.some(x => typeof ans.get(x.key) === 'number' && ans.get(x.key) < x.n);
      const needWhere = !pickup && leftover;
      const ready = answered === all && (!needWhere || where);
      const t = (AM.derive().teardown || new Map()).get(jobId);
      AM.modal(`
        <h3>Load your truck</h3>
        <p class="muted small">Tap everything that's going with you.${pickup && t && t.where ? ' Waiting on site: <strong>' + esc(AM.calc.whereWords(t.where)) + '</strong>.' : ''}</p>
        <div class="row lt-all">
          <button class="btn" id="ltAll">All of it is in my truck</button>
          <button class="btn-ghost" id="ltNone">${pickup ? 'None of it, it waits for the next trip' : 'None of it, someone else is picking it up'}</button>
        </div>
        <div class="lt-list">
          ${waste.map(x => {
            const v = ans.get(x.key);
            return `<div class="lt-row ${typeof v === 'number' ? 'done' : ''}">
              <div><strong>${esc(x.text)}</strong>
                <div class="muted small">How many ${x.unit === 'bags' ? 'bags are' : 'trailer loads are'} going in your truck?${typeof v === 'number' ? ' <strong>' + esc(qty(v)) + '</strong>' + (v < x.n ? ', ' + esc(qty(Math.round((x.n - v) * 100) / 100)) + ' wait for pickup' : '') : ''}</div></div>
              <div class="lt-btns">
                <button class="chip ${v === x.n ? 'on' : ''} lt-w" data-k="${esc(x.key)}" data-n="${x.n}">All ${esc(qty(x.n))}</button>
                <button class="chip ${v === 0 ? 'on' : ''} lt-w" data-k="${esc(x.key)}" data-n="0">None</button>
                <button class="chip ${typeof v === 'number' && v > 0 && v < x.n ? 'on' : ''} lt-wt" data-k="${esc(x.key)}">Type a number</button>
              </div>
              ${typing === x.key ? `<div class="pad-row"><input id="ltN" type="number" inputmode="decimal" min="0" max="${x.n}" step="1" placeholder="0 to ${esc(qty(x.n))}">
                <button class="btn" id="ltNGo" data-k="${esc(x.key)}" data-max="${x.n}">Set it</button></div>` : ''}</div>`;
          }).join('')}
          ${lines.map(x => {
            const v = ans.get(x.id);
            return `<div class="lt-row ${v ? 'done' : ''}">
              <div><strong>${esc(x.name)}</strong> <span class="line-id">${esc(x.id)}</span>
                <div class="muted small">${esc(x.amount)}${x.condition === 'repair' ? ' · broken' : x.condition === 'clean' ? ' · needs cleaning' : ''}</div></div>
              <div class="lt-btns">
                <button class="chip ${v === 'truck' ? 'on' : ''} lt-i" data-id="${esc(x.id)}" data-v="truck">In my truck</button>
                <button class="chip ${v === 'leave' ? 'on' : ''} lt-i" data-id="${esc(x.id)}" data-v="leave">${leaveWord}</button>
                ${pickup ? `<button class="chip ${v === 'missing' ? 'on warn' : ''} lt-i" data-id="${esc(x.id)}" data-v="missing">Missing</button>` : ''}
              </div></div>`;
          }).join('')}
          ${!all ? '<p class="muted">Nothing is waiting on this job.</p>' : ''}
        </div>
        ${needWhere ? `<div class="lt-where">
          <p><strong>Where is it on site?</strong></p>
          <div class="lt-btns">${WHERE.map(([k, l]) => `<button class="chip ${where === k ? 'on' : ''} lt-where-b" data-w="${k}">${esc(l)}</button>`).join('')}</div>
          ${where === 'other' ? '<p class="muted small">Upload a picture of where it is to the job in JobTread, under Photos, so the driver can find it.</p>' : ''}
        </div>` : ''}
        ${pickup && [...ans.values()].includes('missing') ? '<p class="warn-text small">Anything marked missing stays on the job, and Jen and the PM are told.</p>' : ''}
        <p class="muted small">${answered} of ${all} answered.</p>
        <button class="btn big" id="ltGo" ${ready ? '' : 'disabled'}>${pickup ? 'Done, this is accurate' : 'Done'}</button>
        <button class="btn-ghost" id="ltNo">Cancel</button>
      `, el => {
        $('#ltNo', el).onclick = AM.closeModal;
        $('#ltAll', el).onclick = () => { for (const x of lines) ans.set(x.id, 'truck'); for (const x of waste) ans.set(x.key, x.n); draw(); };
        $('#ltNone', el).onclick = () => { for (const x of lines) ans.set(x.id, 'leave'); for (const x of waste) ans.set(x.key, 0); draw(); };
        $$('.lt-i', el).forEach(b => b.onclick = () => { ans.set(b.dataset.id, b.dataset.v); draw(); });
        $$('.lt-w', el).forEach(b => b.onclick = () => { ans.set(b.dataset.k, parseFloat(b.dataset.n) || 0); typing = null; draw(); });
        $$('.lt-wt', el).forEach(b => b.onclick = () => { typing = b.dataset.k; draw(); setTimeout(() => { const i = $('#ltN'); i && i.focus(); }, 60); });
        const ng = $('#ltNGo', el);
        if (ng) ng.onclick = () => {
          const max = parseFloat(ng.dataset.max) || 0;
          const v = parseFloat($('#ltN', el).value);
          if (!isFinite(v) || v < 0) { AM.toast('Put a number in.', 'warn'); return; }
          ans.set(ng.dataset.k, Math.min(max, Math.round(v * 100) / 100)); typing = null; draw();
        };
        $$('.lt-where-b', el).forEach(b => b.onclick = () => { where = b.dataset.w; draw(); });
        $('#ltGo', el).onclick = () => { if (ready) finish(lines, waste); };
      });
    };

    const finish = async (lines, waste) => {
      AM.closeModal();
      const list = [];
      const gone = [];
      const left = [];
      for (const x of lines) {
        const v = ans.get(x.id);
        const unit = x.isUnit ? '' : ((AM.singleWord && AM.singleWord(x.item)) || AM.uomWord(x.item.uom, x.qty));
        if (v === 'missing') { gone.push({ itemId: x.id, name: x.name, qty: x.qty, unit, machine: x.isUnit }); continue; }
        if (v === 'leave') { left.push({ itemId: x.id, name: x.name, qty: x.qty, unit, machine: x.isUnit, condition: x.condition }); continue; }
        const how = pickup ? 'equipment pickup' : 'site lead truck';
        if (x.isUnit && x.condition === 'repair') list.push({ type: 'REPAIR', itemId: x.id, jobId, qty: 1, note: 'marked broken at site lead teardown', via: how, fromAside: true });
        else if (x.isUnit && x.condition === 'clean') list.push({ type: 'CLEAN_NEEDED', itemId: x.id, jobId, note: 'marked needs cleaning at site lead teardown', via: how, fromAside: true });
        else list.push({ type: 'RETURN', itemId: x.id, jobId, qty: x.isUnit ? 1 : x.qty, scanned: false, toLocation: 'SHOP', reason: how, fromAside: true });
      }
      let wasteLeft = false;
      for (const x of waste) {
        const n = ans.get(x.key) || 0;
        if (n > 0) list.push({ type: 'WASTE_TRIP', jobId, stream: x.stream, [x.unit === 'bags' ? 'bags' : 'trailers']: n, stage });
        if (n < x.n) wasteLeft = true;
      }
      const nothingLeft = !left.length && !wasteLeft;
      if (pickup) {
        if (nothingLeft) list.push({ type: 'PICKUP_DONE', jobId, missing: gone, items: lines.length - gone.length });
        else list.push({ type: 'PICKUP_TRIP', jobId, missing: gone, left });
      } else {
        list.push(nothingLeft ? { type: 'TEARDOWN_DONE', jobId, items: [], allTaken: true }
          : { type: 'TEARDOWN_DONE', jobId, items: left, where });
      }
      await AM.recordMany(list);
      AM.beep(true); AM.buzz();
      if (pickup) {
        AM.toast(nothingLeft
          ? (gone.length ? `Pickup done. ${gone.length} missing, Jen and the PM are told.` : 'Pickup done. Everything is back. Put it away.')
          : `Trip saved. What is left waits for the next trip, and Hayley has the new list.${gone.length ? ' ' + gone.length + ' missing, Jen and the PM are told.' : ''}`,
          gone.length ? 'warn' : 'ok');
      } else {
        AM.toast(nothingLeft ? 'Fully torn down. Everything is in your truck, so there is no pickup to book.'
          : 'Teardown done. Hayley has what is left for pickup, and the pickup task is filled in.');
      }
      AM.render();
    };

    draw();
  };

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
            const w = wasteLeftRows(id);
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

    const t = d.teardown && d.teardown.get(jobId);
    const j = jobOf(jobId) || {};
    const pile = pileOf(jobId);
    const w = wasteRows(jobId);
    const wl = wasteLeftRows(jobId);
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
        <p class="muted small">Set aside by ${esc(t.by || 'the site lead')}, ${esc(when(t.at)).replace(/\.$/, '')}.${t.where ? ' Where on site: <strong>' + esc(AM.calc.whereWords(t.where)) + '</strong>.' : ''}${t.trips ? ' ' + t.trips + ' trip' + (t.trips === 1 ? '' : 's') + ' already made. This is what is left.' : ''}</p>
      </div>

      <div class="panel">
        <h2>Waste</h2>
        ${wl.length ? wl.map(x => `<div class="pk-row"><div><strong>${esc(x.text)}</strong></div><div>${x.heavy ? '<strong class="warn-text">Heavy</strong>' : 'Normal'}</div></div>`).join('')
          : `<p class="muted">${w.length ? 'All the waste is back.' : 'No waste logged on this job.'}</p>`}
      </div>

      <div class="panel">
        <h2>Equipment and material waiting</h2>
        ${pile.length ? truckLines(jobId).map(x => `<div class="pk-row">
          <div><strong>${esc(x.name)}</strong> <span class="line-id">${esc(x.id)}</span>
            <div class="muted small">${esc(x.amount)}${x.condition === 'repair' ? ' · broken' : x.condition === 'clean' ? ' · needs cleaning' : ''}</div></div>
        </div>`).join('') : '<p class="muted">No equipment or material waiting. Waste only.</p>'}
      </div>

      <div class="panel ready">
        <p class="muted small">Tap what is going in your truck. Anything you cannot take waits for the next trip. Anything that is not there, mark Missing.</p>
        <button class="btn big" id="pkGo">Load your truck</button>
      </div>
    </div>`;
  };

  AM.after['#/pickup'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const jobId = m ? decodeURIComponent(m[1]) : null;
    if (!jobId) return;
    const go = $('#pkGo');
    if (go) go.onclick = () => AM.loadTruck(jobId, 'pickup');
  };
})();
