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

   Events: PULL { jobId, line, itemId|null, qty }, UNPULL { pullId }, SEND { jobId }. */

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
    for (const e of S.events) {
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
    return { byJob, unitHold, stockHeld, sentAt };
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

  /* How far along a job's pull is. */
  function progress(j, st) {
    const lines = (j.mobSheet && j.mobSheet.lines) || [];
    const js = (st || pullState()).byJob.get(j.id) || { lines: new Map(), sent: [] };
    let done = 0;
    for (const l of lines) if (pulledQty(js, l) >= l.qty - 0.0001) done++;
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
      const full = got >= l.qty - 0.0001;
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
          <div class="pull-need">${esc(qty(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''}${got && !full ? ` · ${esc(qty(got))} pulled so far` : ''}</div>
          <div class="muted small ${!mt ? 'warn-text' : ''}">${esc(matchLabel(mt))}${mt && mt.guess ? ' · a guess, check it' : ''}
            <button class="linkish pl-match" data-key="${esc(l.key)}">${mt ? 'Change' : 'Match it'}</button></div>
          ${unitPulls.length ? `<div class="muted small">Pulled: ${unitPulls.map(x => esc(x.itemId)).join(', ')}</div>` : ''}
        </div>
        <div class="pull-act">
          ${full
            ? `<span class="pull-ok">${mt && mt.skip ? 'Ticked off by hand' : 'Pulled and ready'}</span>${undoBtn}`
            : machine
              ? `<button class="btn pl-scan" data-key="${esc(l.key)}">Scan ${l.qty - unitPulls.length > 1 ? 'the next one' : 'it'}</button>${undoBtn}`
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

  AM.after['#/pull'] = function () {
    const m = /job=([^&]+)/.exec(location.hash);
    const jobId = m ? decodeURIComponent(m[1]) : null;
    const j = (S.catalog.jobs || []).find(x => x.id === jobId);
    if (!j || !j.mobSheet) return;
    const lineOf = key => j.mobSheet.lines.find(l => l.key === key);

    $$('.pl-go').forEach(b => b.onclick = async () => {
      const l = lineOf(b.dataset.key); const mt = l && matchOf(l);
      if (!l || !mt) return;
      const got = pulledQty(progress(j).js, l);
      const left = Math.round((l.qty - got) * 10000) / 10000;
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
        <button class="btn" id="mtPick">Pick it off the list</button>
        ${cur && cur.skip ? '' : '<button class="btn-ghost" id="mtSkip">Not kept in the app (tick it off by hand)</button>'}
        ${saved ? '<button class="btn-ghost" id="mtClear">Clear the match (back to not matched)</button>' : ''}
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
      `, el => {
        const sk = $('#mtSkip', el);
        if (sk) sk.onclick = async () => { AM.closeModal(); await setMatch(l.key, { skip: true }); AM.render(); };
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
        const now = (progress(j).js.lines.get(l.key) || []).length;
        if (now >= l.qty) AM.closeScanner(() => AM.render());
      };
      AM.openScanner(onCode, {
        title: `${l.name}: ${l.qty} needed`,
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
