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
    for (const e of S.events) {
      if (e.type === 'PULLQTY') {
        const m = qtySet.get(e.jobId) || new Map();
        m.set(e.line, e); qtySet.set(e.jobId, m);
        continue;
      }
      if (e.type === 'ISSUE' && e.jobId && e.via !== 'pull list') {
        const l = issued.get(e.jobId) || []; l.push(e); issued.set(e.jobId, l);
      }
      if (e.type === 'SEND') issued.delete(e.jobId);
      if (e.type === 'PULL') pulls.set(e.id, { ...e, live: true });
      else if (e.type === 'UNPULL' && pulls.has(e.pullId)) pulls.get(e.pullId).live = false;
      else if (e.type === 'SEND') {
        sentAt.set(e.jobId, e.at);
        for (const p of pulls.values()) if (p.live && p.jobId === e.jobId) { p.live = false; p.sent = true; }
      } else if (e.itemId && ['ISSUE', 'TRANSFER', 'REPAIR', 'MISSING', 'WRITEOFF'].includes(e.type)) {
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

  function matchOf(l) {
    const m = ((S.catalog.settings || {}).mobMap || {})[l.key];
    if (m) return m;
    return guess(l);
  }
  AM.mobMatch = matchOf;
  AM.pullTarget = (j, l) => targetOf(progress(j).js, l);

  async function setMatch(key, m) {
    S.catalog.settings = S.catalog.settings || {};
    S.catalog.settings.mobMap = { ...(S.catalog.settings.mobMap || {}), [key]: { ...m, by: S.me, at: AM.nowISO() } };
    await AM.saveCatalog();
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

  const matchLabel = m => !m ? 'not matched yet'
    : m.skip ? 'not kept in the app, tick it off by hand'
    : m.group ? `any ${m.group}, scan the one that goes`
    : (stockById(m.itemId) ? `${stockById(m.itemId).name} (${m.itemId})` : m.itemId);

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
    for (const raw of issued || []) {
      const e = AM.asCounted ? AM.asCounted(raw) : raw;
      const u = unitById(e.itemId);
      const k = u ? 'g:' + (u.group || u.name) : 's:' + e.itemId;
      pool.set(k, (pool.get(k) || 0) + (u ? 1 : (e.qty || 0)));
    }
    const out = new Map();
    for (const l of lines) {
      const mt = matchOf(l);
      if (!mt || mt.skip) continue;     // a guess counts too: the scan names the exact item
      const k = mt.group ? 'g:' + mt.group : unitById(mt.itemId) ? 'g:' + (unitById(mt.itemId).group || '') : 's:' + mt.itemId;
      const have = pool.get(k) || 0;
      if (!(have > 0)) continue;
      const take = Math.min(have, Math.max(0, l.want - l.got));
      if (take > 0) { out.set(l.key, take); pool.set(k, have - take); }
    }
    return out;
  }

  /* How far along a job's pull is. */
  function progress(j, st) {
    st = st || pullState();
    const lines = (j.mobSheet && j.mobSheet.lines) || [];
    const base = st.byJob.get(j.id) || { lines: new Map(), sent: [] };
    const js = { ...base, qtySet: st.qtySet.get(j.id) || new Map() };
    const want = lines.map(l => ({ key: l.key, l, want: targetOf(js, l), got: pulledQty(js, l) }));
    js.mob = js.sent.length && !base.lines.size ? new Map() : mobilized(want.map(x => ({ ...x.l, want: x.want, got: x.got })), st.issued.get(j.id));
    let done = 0;
    for (const x of want) if (x.got + (js.mob.get(x.key) || 0) >= x.want - 0.0001) done++;
    const sent = js.sent.length > 0 && js.lines.size === 0;
    return { total: lines.length, done, waiting: lines.length - done, sent, js };
  }
  AM.pullProgress = progress;

  const pulledQty = (js, l) => (js.lines.get(l.key) || []).reduce((n, p) => n + (p.qty || 0), 0);

  /* Jobs with a pull list not yet sent. Used for the red on Coming up. */
  AM.jobsWaitingToPull = function () {
    const st = pullState();
    return (S.catalog.jobs || []).filter(j => !j.closed && j.mobSheet && (j.mobSheet.lines || []).length)
      .map(j => ({ j, p: progress(j, st) }))
      .filter(x => !x.p.sent && x.p.waiting > 0 && !['done', 'closed', 'lost'].includes(((x.j.jt || {}).stage)));
  };

  AM.jtLine = function (j) {
    if (!j || !j.jt || !j.jt.status) return '';
    return 'JobTread: ' + j.jt.status;
  };

  /* -------------------------------------------------------------- screen --- */

  AM.screens['#/pull'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const j = m ? (S.catalog.jobs || []).find(x => x.id === decodeURIComponent(m[1])) : null;
    if (!j) return `<div class="wrap"><div class="panel"><h2>That job is not on this phone</h2><a class="btn-ghost" href="#/upcoming">Back to Coming up</a></div></div>`;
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
      const viaMob = p.js.mob.get(l.key) || 0;
      const want = targetOf(p.js, l);
      const changed = want !== l.qty ? p.js.qtySet.get(l.key) : null;
      const full = got + viaMob >= want - 0.0001;
      const unitPulls = (p.js.lines.get(l.key) || []).filter(x => x.itemId && isUnit(x.itemId));
      const machine = mt && (mt.group || (mt.itemId && isUnit(mt.itemId)));
      /* Jen, 1 Dec: a line ticked off by hand has to be easy to set back to not
         pulled when it was a mistake. A plain button, not a small link, and it
         also shows on a machine line part way through being scanned. */
      const undoBtn = got > 0
        ? `<button class="btn-ghost pl-undo" data-key="${esc(l.key)}">${mt && mt.skip ? 'Undo, not pulled' : 'Undo'}</button>` : '';
      return `<div class="pull-row ${full ? 'done' : 'waiting'}" data-key="${esc(l.key)}">
        <div class="pull-main">
          <strong>${esc(l.name)}</strong>
          <div class="pull-need">${changed
            ? `<strong>${esc(qty(want))}</strong>${l.unit ? ' ' + esc(l.unit) : ''} going <span class="muted small">(sheet says ${esc(qty(l.qty))}, changed by ${esc(changed.by || 'the shop')})</span>`
            : `${esc(qty(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''}`}${got && !full ? ` · ${esc(qty(got))} pulled so far` : ''}
            ${!p.sent && !full && !(mt && mt.skip) ? `<button class="linkish pl-qty" data-key="${esc(l.key)}">Change how many</button>` : ''}</div>
          ${viaMob ? `<div class="muted small">${esc(qty(viaMob))} already sent through Mobilize</div>` : ''}
          ${mt && mt.skip && mt.asked ? `<div class="muted small">Office asked to set it up: ${esc(mt.asked.what)}</div>` : ''}
          <div class="muted small ${!mt ? 'warn-text' : ''}">${esc(matchLabel(mt))}${mt && mt.guess ? ' · a guess, check it' : ''}
            <button class="linkish pl-match" data-key="${esc(l.key)}">${mt ? 'Change' : 'Match it'}</button></div>
          ${unitPulls.length ? `<div class="muted small">Pulled: ${unitPulls.map(x => esc(x.itemId)).join(', ')}</div>` : ''}
        </div>
        <div class="pull-act">
          ${full
            ? `<span class="pull-ok">${mt && mt.skip ? 'Ticked off by hand' : got ? 'Pulled and ready' : 'Sent through Mobilize'}</span>${undoBtn}`
            : machine
              ? `<button class="btn pl-scan" data-key="${esc(l.key)}">Scan ${want - unitPulls.length - viaMob > 1 ? 'the next one' : 'it'}</button>${undoBtn}`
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
        <p class="muted small">Pulled and ready holds it for this job. Anyone who scans it for another job is asked first.</p>
      </div>
      ${(sheet.notes || []).length ? `<div class="panel note"><h2>Also asked for</h2>
        ${sheet.notes.map(n => `<p>${esc(n.text).replace(/\n/g, '<br>')}</p>`).join('')}
        <p class="muted small">Written in on the sheet, not a line the app can count. Pull it by hand.</p></div>` : ''}
      ${groups.map(g => `<div class="panel">
        <h4 class="grp">${esc(g.name || 'Other')}</h4>
        <div class="pull-list">${g.lines.map(row).join('')}</div>
      </div>`).join('')}
      <div class="panel ${p.waiting ? '' : 'ready'}">
        <h2>Send to job</h2>
        ${p.sent
          ? `<p class="muted">Already sent. It is on the job now, and comes back through Tear down.</p>`
          : p.waiting
            ? `<p class="muted">${p.waiting} line${p.waiting === 1 ? ' is' : 's are'} still waiting. Send what is pulled anyway only if the rest is not going.</p>
               <button class="btn-ghost wide" id="plSendPart">Send what is pulled</button>`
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
    if (!j || !j.mobSheet) return;
    const lineOf = key => j.mobSheet.lines.find(l => l.key === key);

    $$('.pl-go').forEach(b => b.onclick = async () => {
      const l = lineOf(b.dataset.key); const mt = l && matchOf(l);
      if (!l || !mt) return;
      const pj = progress(j).js;
      const got = pulledQty(pj, l) + (pj.mob.get(l.key) || 0);
      const left = Math.round((targetOf(pj, l) - got) * 10000) / 10000;
      if (!(left > 0)) return;
      if (mt.guess && mt.itemId) await setMatch(l.key, { itemId: mt.itemId });
      await AM.record({ type: 'PULL', jobId, line: l.key, itemId: mt.skip ? null : mt.itemId, qty: left });
      AM.beep(true); AM.buzz();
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
          AM.openScanner(async code => {
            const r = AM.findItem(code);
            if (!r) { AM.beep(false); AM.toast('Nothing here is tagged that.', 'bad'); return; }
            const u = r.kind === 'unit' ? r.item : null;
            await setMatch(l.key, u ? { group: u.group || u.name } : { itemId: r.item.id });
            AM.beep(true); AM.buzz();
            AM.closeScanner(() => { AM.toast(`${l.name} is now ${matchLabel(matchOf(l))}.`); AM.render(); });
          }, { title: `Match: ${l.name}`, hint: 'Scan the sticker on the shelf edge or on the machine', onClose: () => AM.render() });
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
      const cur = targetOf(pj, l), got = pulledQty(pj, l) + (pj.mob.get(l.key) || 0);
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

    $$('.pl-scan').forEach(b => b.onclick = () => {
      const l = lineOf(b.dataset.key); const mt = l && matchOf(l);
      if (!l || !mt) return;
      const onCode = async code => {
        const r = AM.findItem(code);
        if (!r || r.kind !== 'unit') { AM.beep(false); AM.toast('Scan the machine itself.', 'bad'); return; }
        const u = r.item;
        const at = AM.derive().unitAt.get(u.id);
        if (at && at.where !== 'shop' && at.where !== undefined) { AM.beep(false); AM.toast(`${u.id} is not in the shop (${at.where}).`, 'bad'); return; }
        const want = mt.group || (unitById(mt.itemId) || {}).group;
        if (want && u.group !== want) { AM.beepDup(); AM.toast(`${u.id} is a ${u.group || u.name}, not a ${want}.`, 'warn'); return; }
        const hold = pullState().unitHold.get(u.id);
        if (hold && hold.jobId === jobId) { AM.beepDup(); AM.toast(`${u.id} is already pulled for this job.`, 'warn'); return; }
        if (hold) {
          if (!confirm(`${u.id} is pulled for ${AM.jobLabel(hold.jobId)}. Take it for this job instead?`)) return;
          await AM.record({ type: 'UNPULL', pullId: hold.id, jobId: hold.jobId });
        }
        if (mt.guess) await setMatch(l.key, { group: mt.group, itemId: mt.itemId });
        await AM.record({ type: 'PULL', jobId, line: l.key, itemId: u.id, qty: 1, scanned: true });
        AM.beep(true); AM.buzz();
        const pj = progress(j).js;
        const now = (pj.lines.get(l.key) || []).length + (pj.mob.get(l.key) || 0);
        if (now >= targetOf(pj, l)) AM.closeScanner(() => AM.render());
      };
      AM.openScanner(onCode, {
        title: `${l.name}: ${targetOf(progress(j).js, l)} needed`,
        hint: 'Scan each machine as it comes off the shelf',
        altLabel: 'Pick it off the list',
        onAlt: () => AM.closeScanner(() => AM.pickList(id => onCode(id))),
        onClose: () => AM.render()
      });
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
      <p class="muted small">Anything still waiting stays off the job. It can go later through Mobilize.</p>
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
