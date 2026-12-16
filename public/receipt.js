/* A&M Inventory - stock in from a photo of the receipt (Jen, 2026-12-02).

   "When we buy materials and bring them into the shop, take a picture of the
   receipt in the app. It reads the items, quantities and prices, matches them
   to the items we already have tagged, and adds the counts back into
   inventory. If it can't match something, show me a short list to match by
   hand or add as a new item before it saves."

   How it goes:
   1. A photo is taken or picked. It is shrunk on the phone first, so it goes
      up quickly on one bar of signal.
   2. /api/receipt reads it (Claude) and guesses a shelf item for each line.
      A line matched by hand on an earlier receipt is matched the same way
      again, before any guess: the receipt wording is kept on the item.
   3. Every line has to be sorted before anything saves: a shelf item, a new
      material, or "not for the shelf" (delivery, fees, GST).
   4. Save records ordinary RECEIVE movements with what was paid, so the count
      and the last paid price move exactly as they do for "It arrived". Same
      receipt twice is caught.

   2026-12-03 (Jen): it is on the shop side too, under Stock arrived, as
   "Add from a packing slip or receipt". The guys mostly get a packing slip:
   quantities, no prices. A slip saves the counts and leaves every price alone.
   The office, and anybody ticked "Can stock in from a slip" on the people
   screen, can use it. Before anything saves, the person ticks that what is on
   the slip is on the shelf and the counts are right, and that tick is kept
   with the movements.

   Nothing here writes to QuickBooks or JobTread. The bill is still entered
   the usual way; this only keeps the shelf count and the price right. */

'use strict';

(function () {
  const { esc, qty } = AM;
  const S = AM.state;
  const $ = AM.$, $$ = AM.$$;
  const money = v => v == null || !isFinite(v) ? '' : '$' + Number(v).toFixed(2);

  /* ------------------------------------------------------------ the rules */

  /* Receipt wording, stripped down so "NITRILE GLOVE L 100/BX" and
     "Nitrile glove L 100/bx" are the same thing. */
  const normText = t => String(t || '').toLowerCase().replace(/[^a-z0-9/.]+/g, ' ').trim();

  /* A line sorted by hand on an earlier receipt is sorted the same way now. */
  function learnedMatch(line, stock) {
    const key = normText(line.text);
    if (!key) return null;
    const hit = stock.find(s => (s.receiptNames || []).some(n => normText(n) === key));
    return hit ? String(hit.id) : null;
  }

  /* The lines as the screen holds them. choice is a shelf id, 'new', 'skip',
     or '' for not sorted yet. */
  function prepareRows(read, stock) {
    const ids = new Set(stock.map(s => String(s.id)));
    return (read.lines || []).map((l, i) => {
      const learned = learnedMatch(l, stock);
      const guess = l.match && ids.has(String(l.match)) ? String(l.match) : null;
      const choice = learned || guess || (l.notStock ? 'skip' : '');
      const q = l.qty != null && isFinite(l.qty) ? l.qty : null;
      let price = l.unitPrice != null && isFinite(l.unitPrice) ? l.unitPrice : null;
      if (price == null && l.lineTotal != null && q) price = Math.round(l.lineTotal / q * 100) / 100;
      return { i, text: l.text, code: l.code || '', qty: q, price, choice,
        how: learned ? 'learned' : guess ? (l.sure === 'high' ? 'sure' : 'guess') : l.notStock ? 'fee' : 'none',
        newName: l.text, newGroup: '', newUom: 'EA' };
    });
  }

  /* What still stops it saving, in words. */
  function problems(rows) {
    const out = [];
    rows.forEach((r, n) => {
      const where = `Line ${n + 1} (${r.text})`;
      if (!r.choice) out.push(`${where}: pick a material, add it as new, or mark it not for the shelf.`);
      if (r.choice && r.choice !== 'skip' && !(r.qty > 0)) out.push(`${where}: how many came in?`);
      if (r.choice === 'new' && !String(r.newName || '').trim()) out.push(`${where}: give the new material a name.`);
      if (r.choice === 'new' && !String(r.newGroup || '').trim()) out.push(`${where}: pick a group for the new material.`);
    });
    return out;
  }

  const receiptKey = h => [h.vendor, h.number || '', h.date || '', h.number ? '' : (h.total != null ? Number(h.total).toFixed(2) : '')]
    .map(x => normText(x)).join('|');

  function alreadySaved(head, events) {
    const k = receiptKey(head);
    if (!normText(head.vendor) || (!head.number && !head.date)) return null;
    return events.find(e => e.type === 'RECEIVE' && e.receipt && e.receipt.key === k) || null;
  }

  /* Everything Save will do, worked out before anything is done, so the
     screen and the test read the same plan. */
  function buildSave(rows, head, stock, opts) {
    const taken = opts.taken || new Set(stock.map(s => String(s.id)));
    const nextTag = opts.nextTag;
    const slip = head.kind === 'slip';
    const receipt = { key: receiptKey(head), vendor: head.vendor || '', number: head.number || '', date: head.date || '',
      kind: slip ? 'slip' : 'receipt' };
    if (opts.confirmedBy) { receipt.confirmedBy = opts.confirmedBy; receipt.confirmedAt = opts.confirmedAt || ''; }
    const newItems = [], events = [], prices = [], learn = [];
    for (const r of rows) {
      if (r.choice === 'skip' || !r.choice) continue;
      let id = r.choice;
      if (r.choice === 'new') {
        id = nextTag(r.newGroup, 'stock', { name: r.newName, taken });
        taken.add(id);
        newItems.push({ id, kind: 'stock', group: r.newGroup.trim(), name: r.newName.trim(), cls: 'consumed', uom: r.newUom || 'EA',
          increments: [], onHand: null, min: null, price: r.price != null ? r.price : null,
          vendor: head.vendor || '', receiptNames: [r.text] });
      } else if (r.how !== 'learned') {
        learn.push({ id, text: r.text });
      }
      events.push({ type: 'RECEIVE', itemId: id, qty: r.qty, unitCost: r.price != null ? r.price : undefined,
        receipt, note: (slip ? 'from a packing slip: ' : 'from a receipt photo: ') + r.text });
      if (r.price != null) prices.push({ id, price: r.price });
    }
    return { newItems, events, prices, learn, receipt };
  }

  /* Who may use it. Before anybody has a PIN the app is open, as it always was. */
  function canStockIn(state) {
    const st = state || S;
    const users = (st.catalog && st.catalog.users) || [];
    if (!users.some(u => u && u.pin && u.pin.hash) && !users.some(u => u && u.hasPin)) return true;
    if (st.isOffice) return true;
    const me = users.find(u => u && (u.name === st.me || (st.meId && u.id === st.meId)));
    return !!(me && me.stockIn === true && me.active !== false);
  }

  const CONFIRM_WORDS = 'I confirm the items on this slip are on the shelf and the counts are correct.';

  AM.receipt = { normText, learnedMatch, prepareRows, problems, buildSave, receiptKey, alreadySaved, canStockIn, CONFIRM_WORDS };
  AM.canStockIn = () => canStockIn(S);

  /* --------------------------------------------------------- the photo */

  /* Phones take 4000 pixel photos. 1800 on the long side still reads small
     print and goes up in a second or two instead of a minute. */
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1800, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a photo the app can open.')); };
      img.src = url;
    });
  }

  /* ---------------------------------------------------------- the screen */

  let rc = null;          // { head, rows, unclear, savedIds }
  /* The same screen, reached from two doors. The shop's is under Stock
     arrived (#/slip), the office's under Materials (#/receipt). */
  const onShop = () => S.route === '#/slip';
  const backHref = () => onShop() ? '#/in' : '#/shelf';
  const backWord = () => onShop() ? 'Back to Stock arrived' : 'Back to materials';
  /* A slip with no prices read: the price column is left off. A price typed
     in by hand still counts. */
  const showPrices = () => !!rc && (rc.head.kind !== 'slip' || rc.rows.some(r => r.price != null));

  const stock = () => S.catalog.stock || [];
  const groups = () => [...new Set(stock().map(s => s.group).filter(Boolean))].sort();
  const itemOf = id => stock().find(s => String(s.id) === String(id));

  function pickOptions(choice) {
    const byG = new Map();
    for (const s of stock()) { const g = s.group || 'No group'; if (!byG.has(g)) byG.set(g, []); byG.get(g).push(s); }
    return `<option value="" ${!choice ? 'selected' : ''}>Not matched, pick one</option>
      <option value="new" ${choice === 'new' ? 'selected' : ''}>Add it as a new material</option>
      <option value="skip" ${choice === 'skip' ? 'selected' : ''}>Not for the shelf (fee, delivery, other)</option>
      ${[...byG].sort((a, b) => a[0].localeCompare(b[0])).map(([g, list]) => `<optgroup label="${esc(g)}">
        ${list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map(s =>
          `<option value="${esc(s.id)}" ${String(choice) === String(s.id) ? 'selected' : ''}>${esc(s.name)} · ${esc(s.id)}</option>`).join('')}
      </optgroup>`).join('')}`;
  }

  const HOW = {
    learned: ['good', 'Matched the way you did last time'],
    sure: ['good', 'Matched'],
    guess: ['warn', 'Best guess, check it'],
    fee: ['muted', 'Looks like a fee'],
    none: ['bad', 'Not matched'],
    hand: ['good', 'Picked by you']
  };

  function rowHtml(r, n) {
    const it = itemOf(r.choice);
    const [cls, word] = HOW[r.how] || HOW.none;
    const unit = it ? AM.uomWord(it.uom, r.qty || 2) || 'each' : r.choice === 'new' ? AM.uomWord(r.newUom, r.qty || 2) || 'each' : '';
    return `<tr class="rc-row ${r.choice ? '' : 'rc-open'}" data-i="${r.i}">
      <td class="small"><strong>${esc(r.text)}</strong>${r.code ? `<div class="muted small">${esc(r.code)}</div>` : ''}
        <div class="rc-how ${cls}">${esc(word)}</div></td>
      <td><select class="rcPick" data-i="${r.i}">${pickOptions(r.choice)}</select>
        ${it ? (() => { const n = AM.derive().onHand.get(it.id); return `<div class="muted small">${esc(it.id)} · ${n == null ? 'never counted' : esc(AM.qtyLabel(it, n)) + ' on the shelf now'}</div>`; })() : ''}
        ${r.choice === 'new' ? `<div class="rc-new">
          <input class="rcNewName" data-i="${r.i}" value="${esc(r.newName)}" placeholder="Name on the shelf">
          <select class="rcNewGroup" data-i="${r.i}"><option value="">Pick a group</option>${groups().map(g => `<option ${g === r.newGroup ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
          <select class="rcNewUom" data-i="${r.i}">${['EA', 'BX', 'CS', 'RL', 'PR', 'PL', 'BG', 'PK', 'GL', 'CT', 'BALE'].map(u => `<option value="${u}" ${u === r.newUom ? 'selected' : ''}>${esc(AM.uomWord(u, 1) || u)}</option>`).join('')}</select>
        </div>` : ''}</td>
      <td class="n">${r.choice === 'skip' ? '' : `<input class="cell rcQty" data-i="${r.i}" type="number" inputmode="decimal" step="0.25" value="${r.qty == null ? '' : r.qty}">
        ${unit ? `<div class="muted small">${esc(unit)}</div>` : ''}`}</td>
      ${showPrices() ? `<td class="n">${r.choice === 'skip' ? '' : `<input class="cell rcPrice" data-i="${r.i}" type="number" inputmode="decimal" step="0.01" value="${r.price == null ? '' : r.price}">
        <div class="muted small">each, before GST</div>`}</td>` : ''}
    </tr>`;
  }

  function screen() {
    if (!canStockIn(S)) {
      return `<div class="wrap"><div class="panel">
        <a class="back-link" href="${backHref()}">${backWord()}</a>
        <h2>Add from a packing slip or receipt</h2>
        <p>This is not switched on for you yet. Ask Jen to tick <b>Can stock in from a slip</b> next to your name. Until then, use <b>Scan the shelf card</b> on Stock arrived.</p>
      </div></div>`;
    }
    return `
    <div class="wrap wide">
      <div class="panel">
        <a class="back-link" href="${backHref()}">${backWord()}</a>
        <h2>Add from a packing slip or receipt</h2>
        <p class="muted">Take a photo of the packing slip or receipt. The app reads the lines and matches them to the materials. You check it, sort out anything it could not match, count it onto the shelf, then save. Nothing is added until you press Save.</p>
        ${AM.why('This adds to the shelf, the same as scanning each shelf card. A packing slip has no prices, and that is fine: it only moves the counts. A receipt with prices also keeps the price paid on each material. It does not enter the bill: that still goes into QuickBooks the usual way. Count what is in the box, not what the slip says, and change the number if they shorted you.', 'What this does and does not do')}
        <div class="row list-acts">
          <label class="btn big rc-cam">Take or pick a photo
            <input id="rcFile" type="file" accept="image/*" capture="environment" hidden></label>
          ${rc ? '<button class="btn-ghost" id="rcClear">Start again</button>' : ''}
        </div>
        <p class="small" id="rcSay"></p>
      </div>
      <div id="rcOut"></div>
    </div>`;
  }
  AM.screens['#/receipt'] = screen;
  AM.screens['#/slip'] = screen;

  function drawOut() {
    const out = $('#rcOut');
    if (!out) return;
    if (!rc) { out.innerHTML = ''; return; }
    if (rc.savedIds) {
      const fresh = rc.newIds || [];
      out.innerHTML = `<div class="panel"><h2>On the shelf</h2>
        <p>${rc.savedIds.length} line${rc.savedIds.length === 1 ? '' : 's'} added from ${esc(rc.head.vendor || (rc.head.kind === 'slip' ? 'the packing slip' : 'the receipt'))}${rc.head.number ? ' #' + esc(rc.head.number) : ''}.</p>
        ${fresh.length ? `<p>${fresh.length} new material${fresh.length === 1 ? '' : 's'} added: ${fresh.map(esc).join(', ')}.</p>
          <div class="row">${onShop() ? '<span class="muted small">Ask the office to print shelf stickers for the new ones.</span>' : `<a class="btn" href="#/labels?ids=${encodeURIComponent(fresh.join(','))}&kind=shelf&from=shelf">Print stickers for the new ones</a>`}</div>` : ''}
        <div class="row"><a class="btn-ghost" href="${backHref()}">${backWord()}</a></div></div>`;
      return;
    }
    const h = rc.head, rows = rc.rows;
    const open = rows.filter(r => !r.choice);
    const probs = problems(rows);
    const dup = alreadySaved(h, S.events);
    const sum = rows.filter(r => r.choice && r.choice !== 'skip' && r.qty > 0 && r.price != null).reduce((a, r) => a + r.qty * r.price, 0);
    /* The short list first: what needs a person, at the top. */
    const ordered = open.concat(rows.filter(r => r.choice));
    out.innerHTML = `
      <div class="panel">
        <div class="grid2">
          <label class="fld">This is a
            <select id="rcKind"><option value="slip" ${h.kind === 'slip' ? 'selected' : ''}>Packing slip (no prices)</option>
            <option value="receipt" ${h.kind !== 'slip' ? 'selected' : ''}>Receipt or invoice (with prices)</option></select></label>
          <label class="fld">Supplier<input id="rcVendor" value="${esc(h.vendor)}"></label>
          <label class="fld">${h.kind === 'slip' ? 'Slip or order number' : 'Receipt number'}<input id="rcNo" value="${esc(h.number)}"></label>
          <label class="fld">Date<input id="rcDate" type="date" value="${esc(h.date)}"></label>
        </div>
        ${h.kind === 'slip' && !showPrices()
          ? '<p class="muted small">Packing slip: counts only. Prices stay as they are on each material.</p>'
          : `<p class="muted small">Receipt total ${h.total != null ? money(h.total) : 'not read'}${h.gst != null ? ', GST ' + money(h.gst) : ''}. The lines below come to ${money(sum)} before GST.</p>`}
        ${rc.unclear && rc.unclear.length ? `<div class="panel note"><b>Could not read:</b> ${rc.unclear.map(esc).join('; ')}</div>` : ''}
        ${dup ? `<div class="panel note bad"><b>This receipt looks like it was saved already</b>, on ${esc(AM.dayISO(dup.at))}. Saving again would count the stock twice.</div>` : ''}
        <p class="${open.length ? 'bad-text' : 'good-text'}">${open.length ? `${open.length} line${open.length === 1 ? '' : 's'} to sort out by hand. They are at the top.` : 'Every line is sorted. Check the numbers, then save.'}</p>
        <table class="tbl rc-tbl"><thead><tr><th>On the ${h.kind === 'slip' ? 'slip' : 'receipt'}</th><th>Goes to</th><th class="n">How many</th>${showPrices() ? '<th class="n">Price</th>' : ''}</tr></thead>
          <tbody>${ordered.map(rowHtml).join('')}</tbody></table>
        ${probs.length ? `<ul class="small bad">${probs.slice(0, 6).map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
        <div class="row"><button class="btn big" id="rcSave" ${probs.length ? 'disabled' : ''}>${dup ? 'Save anyway' : 'Save to the shelf'}</button>
          <button class="btn-ghost" id="rcCancel">Cancel</button></div>
      </div>`;
    wire();
  }

  const rowAt = el => rc.rows.find(r => r.i === Number(el.dataset.i));

  function wire() {
    $$('.rcPick').forEach(sel => sel.onchange = () => { const r = rowAt(sel); r.choice = sel.value; r.how = sel.value ? 'hand' : 'none'; drawOut(); });
    $$('.rcQty').forEach(inp => inp.onchange = () => { const v = parseFloat(inp.value); rowAt(inp).qty = isFinite(v) ? v : null; drawOut(); });
    $$('.rcPrice').forEach(inp => inp.onchange = () => { const v = parseFloat(inp.value); rowAt(inp).price = isFinite(v) ? v : null; drawOut(); });
    $$('.rcNewName').forEach(inp => inp.onchange = () => { rowAt(inp).newName = inp.value; drawOut(); });
    $$('.rcNewGroup').forEach(sel => sel.onchange = () => { rowAt(sel).newGroup = sel.value; drawOut(); });
    $$('.rcNewUom').forEach(sel => sel.onchange = () => { rowAt(sel).newUom = sel.value; drawOut(); });
    const keep = (id, k) => { const el = $('#' + id); if (el) el.onchange = () => { rc.head[k] = el.value.trim(); drawOut(); }; };
    keep('rcVendor', 'vendor'); keep('rcNo', 'number'); keep('rcDate', 'date'); keep('rcKind', 'kind');
    const cancel = $('#rcCancel'); if (cancel) cancel.onclick = () => { rc = null; AM.render(); };
    const save = $('#rcSave'); if (save) save.onclick = () => confirmThenSave(save);
  }

  /* Jen, 2026-12-03: before the count changes, the person says they have
     checked the slip against the shelf. Save stays off until the box is
     ticked, and their name and the time go on every line it adds. */
  function confirmThenSave(btn) {
    if (problems(rc.rows).length) return;
    const lines = rc.rows.filter(r => r.choice && r.choice !== 'skip');
    AM.modal(`
      <h3>Before it goes on the shelf</h3>
      <p class="muted small">${lines.length} line${lines.length === 1 ? '' : 's'} will be added. Check each one on the shelf against the ${rc.head.kind === 'slip' ? 'slip' : 'receipt'} first.</p>
      <ul class="small">${lines.slice(0, 12).map(r => { const it = itemOf(r.choice);
        return `<li>${esc(qty(r.qty))} &times; ${esc(it ? it.name : r.choice === 'new' ? r.newName + ' (new)' : r.text)}</li>`; }).join('')}
        ${lines.length > 12 ? `<li>and ${lines.length - 12} more</li>` : ''}</ul>
      <label class="rc-confirm"><input type="checkbox" id="rcOk"> ${esc(CONFIRM_WORDS)}</label>
      <div class="row"><button class="btn big" id="rcYes" disabled>Save to the shelf</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Go back and check</button></div>
    `, el => {
      const tick = $('#rcOk', el), yes = $('#rcYes', el);
      tick.onchange = () => { yes.disabled = !tick.checked; };
      yes.onclick = () => { if (!tick.checked) return; AM.closeModal(); doSave(btn, { confirmedBy: S.me || '', confirmedAt: AM.nowISO() }); };
    });
  }

  async function doSave(btn, confirmed) {
    if (problems(rc.rows).length || !confirmed) return;
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const plan = buildSave(rc.rows, rc.head, stock(), { nextTag: AM.nextTag, ...confirmed });
      const now = AM.nowISO();
      if (plan.newItems.length) S.catalog.stock.push(...plan.newItems.map(x => ({ ...x, addedBy: S.me || '', addedAt: now })));
      for (const p of plan.prices) { const it = itemOf(p.id); if (it) { if (AM.setPaidPrice) AM.setPaidPrice(it, p.price); else it.price = p.price; } }
      for (const l of plan.learn) {
        const it = itemOf(l.id); if (!it) continue;
        const names = (it.receiptNames || []).filter(n => normText(n) !== normText(l.text));
        it.receiptNames = [l.text].concat(names).slice(0, 8);
      }
      if (plan.newItems.length || plan.prices.length || plan.learn.length) {
        const ok = await AM.saveCatalog({ quiet: false });
        if (ok === false && plan.newItems.length) {
          /* New materials have to exist in the office before stock is put
             against them, or the count lands on a tag nobody else has. */
          S.catalog.stock = S.catalog.stock.filter(s => !plan.newItems.some(n => n.id === s.id));
          AM.toast('Could not save the new materials yet, so nothing was added. Try again with a bar of signal.', 'bad');
          return;
        }
      }
      await AM.recordMany(plan.events);
      rc.savedIds = plan.events.map(e => e.itemId);
      rc.newIds = plan.newItems.map(x => x.id);
      AM.toast(`${plan.events.length} line${plan.events.length === 1 ? '' : 's'} on the shelf.`);
      AM.render();
    } finally {
      if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Save to the shelf'; }
    }
  }

  function after() {
    const say = (t, cls) => { const el = $('#rcSay'); if (el) { el.className = 'small ' + (cls || ''); el.textContent = t; } };
    const file = $('#rcFile');
    if (file) file.onchange = async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      say('Reading it. This takes about twenty seconds…');
      try {
        const image = await shrink(f);
        const r = await fetch('/api/receipt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) });
        const b = await r.json().catch(() => ({}));
        if (!r.ok || !b.read) { say(b.message || 'Could not read that receipt. Try again.', 'bad-text'); return; }
        const read = b.read;
        rc = { head: { kind: read.kind === 'slip' ? 'slip' : 'receipt', vendor: read.vendor || '', number: read.number || '', date: read.date || AM.dayISO(), total: read.total, gst: read.gst },
          rows: prepareRows(read, stock()), unclear: read.unclear || [] };
        AM.render();
      } catch (e) {
        say(navigator.onLine === false ? 'No signal. Try again when you have a bar.' : (e.message || 'Could not read that receipt.'), 'bad-text');
      } finally { file.value = ''; }
    };
    const clear = $('#rcClear'); if (clear) clear.onclick = () => { rc = null; AM.render(); };
    drawOut();
  }
  AM.after['#/receipt'] = after;
  AM.after['#/slip'] = after;
})();
