/* A&M Inventory - prices from a sheet, and the shop waste bins (Jen, 16 Dec 2026).

   PRICES FROM A SHEET
   "Editing Price paid for one works, but one item at a time is too slow for
   the whole list." One row per item: Item ID, Name, Unit, Price paid for one,
   and Takes effect (optional). Download the current list in that layout, fill
   it in or change it in Excel or Google Sheets, bring it back. Nothing
   changes until the list it builds has been read and Save pressed.

   A&M prices each item at the middle point between its highest and lowest
   supplier (Jen). That price is worked out on the sheet; the app only takes
   the number. Once a price comes from the sheet it is held (item.priceHeld):
   a delivery entered later at a higher price does not move it, it is listed
   under "Charged more than our price" so a credit can be asked for.

   Takes effect: a date the new price starts on, usually 1 January. A date
   already gone re-costs what went out from that day at the old price, if
   ticked. A date still to come waits (item.pricePending) and becomes the
   price on that day; scans from that day cost at it even before an office
   phone moves it across.

   WASTE BINS
   Bags brought back to the shop go in A&M's own bin, hauled only when full.
   For each waste type: what a full bin costs to haul (before GST), how many
   bags fill one, and how much a heavy bag counts as. Each job carries its
   share (jobcalc.js disposalOf). When the bin is hauled and the bill is in,
   enter it under True-up to see what it really came to per bag. */

'use strict';

(function () {
  const { esc, qty } = AM;
  const S = AM.state;
  const $ = AM.$, $$ = AM.$$;
  const money = v => v == null || !isFinite(v) ? '' : '$' + Number(v).toFixed(2);
  const today = () => AM.dayISO();

  /* ------------------------------------------------------------ reading */

  function parseDelim(text) {
    const first = String(text).split(/\r?\n/)[0] || '';
    const D = (first.split('\t').length > first.split(',').length) ? '\t' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === D) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c === '\r') { /* skip */ }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim() !== ''));
  }

  const COLS = [
    ['id',    'Item ID',            ['item id', 'id', 'tag', 'code', 'item code', 'sku']],
    ['name',  'Name',               ['name', 'item', 'description', 'material']],
    ['unit',  'Unit',               ['unit', 'uom', 'unit of measure', 'pulled by']],
    ['price', 'Price paid for one', ['price paid for one', 'price for one', 'price', 'unit price', 'cost', 'middle price', 'mid price']],
    ['since', 'Takes effect',       ['takes effect', 'effective', 'effective date', 'starts', 'from', 'date']]
  ];
  const normHead = s => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

  /* One code for every way a unit gets written, so "each", "EA" and "ea"
     agree, and a case price on an each line is caught (BAG-11). */
  const UNIT = { EA: ['ea', 'each', 'single', 'singles', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units'],
    PR: ['pr', 'pair', 'pairs'], BX: ['bx', 'box', 'boxes'], CS: ['cs', 'case', 'cases'], RL: ['rl', 'roll', 'rolls'],
    PL: ['pl', 'pail', 'pails'], BALE: ['bale', 'bales'], PK: ['pk', 'pkg', 'pack', 'packs', 'package'],
    GL: ['gl', 'jug', 'jugs', 'gallon'], CT: ['ct', 'carton', 'cartons'], BG: ['bg', 'bag', 'bags'] };
  function unitCode(u) {
    const t = String(u || '').trim().toLowerCase().replace(/\.$/, '');
    if (!t) return '';
    for (const [k, list] of Object.entries(UNIT)) if (t === k.toLowerCase() || list.includes(t)) return k;
    return t.toUpperCase();
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  /* 2027-01-01, or a month written in words (Jan 1 2027, 1 January 2027).
     1/1/2027 is not guessed at: day and month can be either way round. */
  function readDate(v) {
    const t = String(v || '').trim();
    if (!t) return { date: null };
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
    if (m) return okDate(+m[1], +m[2], +m[3]);
    m = /^([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(t);
    if (m && MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return okDate(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
    m = /^(\d{1,2})\s+([a-z]{3,})\.?,?\s+(\d{4})$/i.exec(t);
    if (m && MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return okDate(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
    return { bad: true };
  }
  function okDate(y, mo, d) {
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y > 2000)) return { bad: true };
    return { date: y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0') };
  }
  const readMoney = v => {
    const t = String(v == null ? '' : v).replace(/[$,\s]/g, '').replace(/CAD$/i, '');
    if (t === '') return { blank: true };
    const n = parseFloat(t);
    return isFinite(n) && n >= 0 && /^\d*\.?\d+$/.test(t) ? { n: Math.round(n * 10000) / 10000 } : { bad: true };
  };

  /* The list the sheet builds, row by row, before anything changes. Pure: it
     takes the catalog and the day, so it can be tested on its own. */
  function pricePlan(catalog, text, opts = {}) {
    const day = opts.today || today();
    const rows = parseDelim(String(text || '').replace(/^﻿/, ''));
    if (!rows.length) return { problem: 'Nothing to read.' };
    const head = rows[0].map(normHead);
    const at = {};
    for (const [k, , names] of COLS) {
      const i = head.findIndex(h => names.includes(h));
      if (i >= 0) at[k] = i;
    }
    if (at.price == null) return { problem: 'No price column. The first row needs a heading called "Price paid for one".' };
    if (at.id == null && at.name == null) return { problem: 'No Item ID column. The first row needs a heading called "Item ID".' };
    const stock = (catalog && catalog.stock) || [];
    const byId = new Map(stock.map(s => [String(s.id).toUpperCase(), s]));
    const byName = new Map();
    for (const s of stock) { const k = String(s.name || '').trim().toLowerCase(); byName.set(k, byName.has(k) ? null : s); }
    const out = [];
    const seen = new Set();
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const get = k => at[k] == null ? '' : String(row[at[k]] == null ? '' : row[at[k]]).trim();
      const id = get('id'), name = get('name');
      if (!id && !name) continue;
      const p = readMoney(get('price'));
      const rec = { row: r + 1, id, name, unit: get('unit'), priceText: get('price') };
      const item = (id && byId.get(id.toUpperCase())) || (!id && name ? byName.get(name.toLowerCase()) : null);
      if (!item) { out.push({ ...rec, status: 'notFound' }); continue; }
      rec.item = item; rec.id = item.id;
      if (seen.has(item.id)) { out.push({ ...rec, status: 'twice' }); continue; }
      seen.add(item.id);
      if (p.blank) { out.push({ ...rec, status: 'blank' }); continue; }
      if (p.bad) { out.push({ ...rec, status: 'badPrice' }); continue; }
      const d = readDate(get('since'));
      if (d.bad) { out.push({ ...rec, status: 'badDate', sinceText: get('since') }); continue; }
      rec.price = p.n;
      rec.since = d.date || opts.since || day;
      rec.future = rec.since > day;
      if (rec.unit && unitCode(rec.unit) !== unitCode(item.uom || 'EA')) { out.push({ ...rec, status: 'unit' }); continue; }
      rec.old = item.price == null || item.price === '' ? null : Number(item.price);
      const pend = item.pricePending;
      if (pend && Number(pend.price) === rec.price && pend.since === rec.since) { out.push({ ...rec, status: 'same' }); continue; }
      if (rec.old != null && Math.abs(rec.old - rec.price) < 0.00005 && !rec.future) { out.push({ ...rec, status: 'same' }); continue; }
      rec.status = rec.old == null ? 'first' : 'change';
      if (rec.old != null && rec.old > 0) rec.pct = Math.round((rec.price - rec.old) / rec.old * 1000) / 10;
      rec.up = rec.old != null && rec.price > rec.old;
      out.push(rec);
    }
    return { rows: out, cols: at };
  }

  /* Saving it. Every change is logged on the item with who, when, from what
     and from which day. */
  function applyPricePlan(plan, opts = {}) {
    const now = opts.now || AM.nowISO();
    const day = opts.today || today();
    const by = S.me || '';
    let changed = 0, waiting = 0, held = 0, recosted = 0;
    for (const r of (plan && plan.rows) || []) {
      const s = r.item;
      if (!s) continue;
      if (r.status === 'same') {
        if (!r.future && !(s.priceHeld && Number(s.priceHeld.price) === r.price)) { s.priceHeld = { price: r.price, since: r.since, by, at: now }; held++; }
        continue;
      }
      if (r.status !== 'change' && r.status !== 'first') continue;
      if (r.future) {
        s.pricePending = { price: r.price, since: r.since, by, at: now, recost: !!opts.recost, how: 'price sheet' };
        s.priceLog = (s.priceLog || []).concat([{ at: now, by, from: r.old, to: r.price, how: 'price sheet, takes effect ' + r.since }]);
        waiting++;
        continue;
      }
      s.price = r.price;
      s.priceHeld = { price: r.price, since: r.since, by, at: now };
      delete s.pricePending;
      s.priceLog = (s.priceLog || []).concat([{ at: now, by, from: r.old, to: r.price, how: 'price sheet', since: r.since }]);
      if (opts.recost && r.old != null && r.old > 0) {
        s.priceFixes = (s.priceFixes || []).concat([{ from: r.old, to: r.price, since: r.since, at: now, by, how: 'price sheet' }]);
        recosted++;
      }
      changed++;
    }
    return { changed, waiting, held, recosted, day };
  }

  /* A price waiting for its date becomes the price on that day. Called after
     each sync on office phones. Returns true when anything moved. */
  function promotePrices(opts = {}) {
    const day = opts.today || today(), now = opts.now || AM.nowISO();
    let moved = false;
    for (const s of (S.catalog && S.catalog.stock) || []) {
      const p = s.pricePending;
      if (!p || !(String(p.since) <= day)) continue;
      const old = s.price == null || s.price === '' ? null : Number(s.price);
      s.price = Number(p.price);
      s.priceHeld = { price: Number(p.price), since: p.since, by: p.by || '', at: now };
      s.priceLog = (s.priceLog || []).concat([{ at: now, by: p.by || '', from: old, to: Number(p.price), how: 'price sheet, took effect', since: p.since }]);
      if (p.recost && old != null && old > 0 && Math.abs(old - Number(p.price)) >= 0.00005) {
        s.priceFixes = (s.priceFixes || []).concat([{ from: old, to: Number(p.price), since: p.since, at: now, by: p.by || '', how: 'price sheet' }]);
      }
      delete s.pricePending;
      moved = true;
    }
    return moved;
  }

  /* A price paid on a delivery (Arrived, a receipt). It moves the price
     unless the price is held from the price sheet and this is higher: then the
     price stays and the delivery shows under Charged more than our price. */
  function setPaidPrice(s, price) {
    if (!s || !(price >= 0)) return { set: false };
    const h = s.priceHeld;
    if (h && Number(h.price) > 0 && price > Number(h.price) + 0.005) return { set: false, over: true, held: Number(h.price) };
    if (h && Math.abs(Number(h.price) - price) >= 0.005) return { set: false, under: true, held: Number(h.price) };
    s.price = price;
    return { set: true };
  }

  /* Deliveries at more than the held price, from the day it took effect. */
  function chargedMore(catalog, events) {
    const stock = new Map(((catalog && catalog.stock) || []).map(s => [s.id, s]));
    const asked = ((catalog && catalog.settings) || {}).creditAsked || {};
    const list = (AM.calc ? AM.calc.effective(catalog, events) : events || []);
    const out = [];
    for (const e of list) {
      if (e.type !== 'RECEIVE' || !(Number(e.unitCost) > 0)) continue;
      const s = stock.get(e.itemId);
      const h = s && s.priceHeld;
      if (!h || !(Number(h.price) > 0)) continue;
      if (String(e.at).slice(0, 10) < String(h.since || '').slice(0, 10)) continue;
      const over = Number(e.unitCost) - Number(h.price);
      if (over <= 0.005) continue;
      out.push({ e, s, ours: Number(h.price), paid: Number(e.unitCost), over: Math.round(over * 100) / 100,
        total: Math.round(over * (Number(e.qty) || 0) * 100) / 100, asked: asked[e.id] || null });
    }
    return out.sort((a, b) => String(b.e.at).localeCompare(String(a.e.at)));
  }

  function priceCSV() {
    const cell = v => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const lines = [COLS.map(c => c[1]).map(cell).join(',')];
    const stock = S.catalog.stock.slice().sort((a, b) => (a.group || '').localeCompare(b.group || '') || (a.name || '').localeCompare(b.name || ''));
    for (const s of stock) {
      const p = s.pricePending;
      lines.push([s.id, s.name || '', AM.uomWord(s.uom || 'EA', 1), p ? p.price : (s.price == null ? '' : s.price), p ? p.since : ''].map(cell).join(','));
    }
    return lines.join('\r\n');
  }

  AM.pricePlan = pricePlan; AM.applyPricePlan = applyPricePlan; AM.promotePrices = promotePrices;
  AM.setPaidPrice = setPaidPrice; AM.chargedMore = chargedMore; AM.priceCSV = priceCSV; AM.unitCode = unitCode;

  /* ------------------------------------------------------------ screen */

  let plan = null;

  AM.screens['#/prices'] = function () {
    const stock = S.catalog.stock || [];
    const priced = stock.filter(s => s.price != null && s.price !== '').length;
    const waiting = stock.filter(s => s.pricePending);
    const more = chargedMore(S.catalog, S.events).filter(x => !x.asked);
    return `
    <div class="wrap wide">
      <div class="panel">
        <a class="back-link" href="#/shelf">Back to Materials</a>
        <h2>Prices from a sheet</h2>
        <p class="muted">One row per item: Item ID, Name, Unit, Price paid for one, and Takes effect if the price starts on a set day. Prices are for one of what one scan takes off the shelf (the Unit), before GST.</p>
        <div class="stat-row">
          <div class="stat"><b>${stock.length}</b><span>materials</span></div>
          <div class="stat ${priced < stock.length ? 'warn' : ''}"><b>${priced}</b><span>with a price</span></div>
          <div class="stat"><b>${waiting.length}</b><span>waiting for their date</span></div>
          <div class="stat ${more.length ? 'warn' : ''}"><b>${more.length}</b><span>charged more than our price</span></div>
        </div>
        <div class="row"><button class="btn" id="prGet">Download the current prices</button></div>
        ${AM.why('The middle point between the highest and lowest supplier is worked out on the sheet. The master price sheet lists suppliers by the box or case, so divide by how many are in one before it goes in the Price paid for one column. A row whose Unit does not match the unit the app pulls it by is held back, because a case price on an each line costs every job twenty times over (BAG-11). Leave the Unit as it came out of the download.', 'How to fill it in')}
      </div>

      <div class="panel">
        <h2>Bring the sheet back in</h2>
        <p class="muted">Save it as CSV from Excel or Google Sheets, or copy the rows (with the heading row) and paste them in. Nothing changes until you have read the list it builds.</p>
        <div class="row">
          <label class="btn-ghost file-btn">Choose the file<input type="file" id="prFile" accept=".csv,.txt,.tsv" hidden></label>
          <span class="muted small" id="prFileName"></span>
        </div>
        <textarea id="prText" class="paste" rows="6" placeholder="Item ID&#9;Name&#9;Unit&#9;Price paid for one&#9;Takes effect"></textarea>
        <div class="grid2">
          <label class="fld">Takes effect<input id="prSince" type="date" value="${esc(today())}">
            <span class="fld-note">For rows with no date of their own. A day still to come waits for that day.</span></label>
        </div>
        <label class="fld chk-fld"><input id="prRecost" type="checkbox"> Also re-cost what already went out at the old price, from the day it takes effect
          <span class="fld-note">Leave it off when the old price was right for its time. Tick it when the old price was wrong (a case price on an each line).</span></label>
        <div class="row"><button class="btn-ghost" id="prRead">Read it</button></div>
        <div id="prOut">${plan ? planHtml(plan) : ''}</div>
      </div>

      ${waiting.length ? `<div class="panel">
        <h2>Waiting for their date</h2>
        <table class="tbl"><thead><tr><th>Item</th><th class="n">Now</th><th class="n">From then</th><th>Takes effect</th></tr></thead><tbody>
        ${waiting.map(s => `<tr><td>${esc(s.name)}<div class="line-id">${esc(s.id)}</div></td><td class="n">${money(s.price)}</td><td class="n">${money(s.pricePending.price)}</td><td>${esc(s.pricePending.since)}</td></tr>`).join('')}
        </tbody></table></div>` : ''}

      <div class="panel">
        <h2>Charged more than our price</h2>
        <p class="muted small">Deliveries entered with Arrived or a receipt at more than the price set from the sheet, from the day it took effect. The shelf price stays at ours. Ask the supplier for a credit, then mark it asked.</p>
        ${more.length ? `<table class="tbl"><thead><tr><th>Item</th><th>When</th><th class="n">Paid each</th><th class="n">Ours</th><th class="n">Over, on this delivery</th><th></th></tr></thead><tbody>
          ${more.map(x => `<tr><td>${esc(x.s.name)}<div class="line-id">${esc(x.s.id)}${x.s.vendor ? ' · ' + esc(x.s.vendor) : ''}</div></td>
            <td>${esc(AM.fmtWhen(x.e.at))}${x.e.by ? '<div class="line-id">' + esc(x.e.by) + '</div>' : ''}</td>
            <td class="n">${money(x.paid)}</td><td class="n">${money(x.ours)}</td><td class="n"><b>${money(x.total)}</b><div class="line-id">${esc(qty(x.e.qty))} at ${money(x.over)}</div></td>
            <td><button class="btn-ghost pr-asked" data-id="${esc(x.e.id)}">Credit asked</button></td></tr>`).join('')}
        </tbody></table>` : '<p class="clear-note">Nothing charged over our price.</p>'}
      </div>
    </div>`;
  };

  const STATUS = {
    notFound: 'No item with that ID. Left alone.',
    twice: 'On the sheet twice. Only the first row is used.',
    blank: 'No price on the row. Left alone.',
    badPrice: 'The price is not a number. Left alone.',
    badDate: 'The date is not one the app can read. Write it as 2027-01-01.',
    unit: 'The Unit does not match how the app pulls it. Held back.'
  };
  function planHtml(p) {
    if (p.problem) return `<p class="bad">${esc(p.problem)}</p>`;
    const go = p.rows.filter(r => r.status === 'change' || r.status === 'first');
    const ups = go.filter(r => r.up);
    const same = p.rows.filter(r => r.status === 'same').length;
    const bad = p.rows.filter(r => STATUS[r.status] && r.status !== 'blank');
    const blank = p.rows.filter(r => r.status === 'blank').length;
    return `
      <p><strong>${go.length}</strong> price${go.length === 1 ? '' : 's'} to change${ups.length ? `, <span class="warn-text">${ups.length} going up</span>` : ''}. ${same} the same. ${blank ? blank + ' with no price, left alone. ' : ''}${bad.length ? `<span class="bad-text">${bad.length} to look at.</span>` : ''}</p>
      ${go.length ? `<table class="tbl"><thead><tr><th>Item</th><th>Unit</th><th class="n">Now</th><th class="n">New</th><th class="n">Change</th><th>Takes effect</th></tr></thead><tbody>
        ${go.map(r => `<tr class="${r.up ? 'low' : ''}"><td>${esc(r.item.name)}<div class="line-id">${esc(r.id)}</div></td><td>${esc(AM.uomWord(r.item.uom || 'EA', 1))}</td>
          <td class="n">${r.old == null ? '<span class="muted">none</span>' : money(r.old)}</td><td class="n"><b>${money(r.price)}</b></td>
          <td class="n">${r.pct != null ? `<span class="${r.up ? 'warn-text' : ''}">${r.pct > 0 ? '+' : ''}${r.pct}%</span>` : 'first price'}</td>
          <td>${esc(r.since)}${r.future ? ' <span class="tag">waits</span>' : ''}</td></tr>`).join('')}
      </tbody></table>` : ''}
      ${bad.length ? `<h4 class="grp">To look at</h4><table class="tbl"><tbody>
        ${bad.map(r => `<tr><td>Row ${r.row}: ${esc(r.id || r.name)}${r.item ? ' (' + esc(r.item.name) + ')' : ''}</td><td>${esc(STATUS[r.status])}${r.status === 'unit' ? ` Sheet says ${esc(r.unit)}, the app pulls it by the ${esc(AM.uomWord(r.item.uom || 'EA', 1))}.` : ''}</td></tr>`).join('')}
      </tbody></table>` : ''}
      ${go.length || same ? `<div class="row"><button class="btn big" id="prSave">Save ${go.length} price${go.length === 1 ? '' : 's'}</button></div>` : ''}`;
  }

  AM.after['#/prices'] = function () {
    const out = $('#prOut');
    $('#prGet').onclick = () => {
      const blob = new Blob(['﻿' + priceCSV()], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'A&M prices ' + today() + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      AM.toast('Downloaded. Open it in Excel or Google Sheets.');
    };
    const read = text => {
      plan = pricePlan(S.catalog, text, { since: $('#prSince').value || today() });
      out.innerHTML = planHtml(plan);
      wireSave();
    };
    $('#prFile').onchange = () => {
      const f = $('#prFile').files[0];
      if (!f) return;
      $('#prFileName').textContent = f.name;
      const r = new FileReader();
      r.onload = () => { $('#prText').value = r.result; read(r.result); };
      r.readAsText(f);
    };
    $('#prRead').onclick = () => read($('#prText').value);
    $('#prSince').onchange = () => { if ($('#prText').value.trim()) read($('#prText').value); };
    function wireSave() {
      const b = $('#prSave');
      if (!b) return;
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Saving…';
        const res = applyPricePlan(plan, { recost: $('#prRecost').checked });
        const ok = await AM.saveCatalog();
        plan = null;
        if (ok) AM.toast(`${res.changed} price${res.changed === 1 ? '' : 's'} saved${res.waiting ? `, ${res.waiting} waiting for their date` : ''}${res.recosted ? `, ${res.recosted} re-costed on the jobs` : ''}.`);
        AM.render({ force: true });
      };
    }
    wireSave();
    $$('.pr-asked').forEach(b => b.onclick = async () => {
      S.catalog.settings = S.catalog.settings || {};
      S.catalog.settings.creditAsked = { ...(S.catalog.settings.creditAsked || {}), [b.dataset.id]: { by: S.me || '', at: AM.nowISO() } };
      await AM.saveCatalog();
      AM.render({ force: true });
    });
  };

  /* ------------------------------------------------------------ waste bins */

  const STREAM_NAME = { asbestos: 'Asbestos', clean: 'Clean demo' };

  AM.screens['#/bins'] = function () {
    const st = S.catalog.settings || {};
    const panel = k => {
      const b = (st.bins && st.bins[k]) || {};
      const set = AM.calc.binSettings(S.catalog, k);
      const t = AM.calc.binPickups(S.catalog, S.events, k);
      const per = k === 'asbestos' && !b.bagsPerBin && st.bagsPerBinConfirmed ? st.bagsPerBin : b.bagsPerBin;
      return `<div class="panel">
        <h2>${STREAM_NAME[k]} bin</h2>
        <div class="grid2">
          <label class="fld">What a full bin costs to haul<input id="bc-${k}" type="number" min="0" step="0.01" value="${b.cost != null ? esc(b.cost) : ''}" placeholder="before GST">
            <span class="fld-note">The hauling bill for one full bin, before GST.</span></label>
          <label class="fld">About how many bags fill a bin<input id="bb-${k}" type="number" min="0" step="1" value="${per != null ? esc(per) : ''}"></label>
          <label class="fld">A heavy (wet) bag counts as<input id="bh-${k}" type="number" min="1" step="0.25" value="${esc(b.heavyAs || 1)}">
            <span class="fld-note">How many normal bags one heavy bag takes up, by weight. A guess to start: 1 means heavy is not counted extra.</span></label>
        </div>
        <p class="muted small">${set.set ? `Works out at <b>${money(set.perBag)}</b> a bag. A job that logged 5 bags carries ${money(5 * set.perBag)}.` : 'Not set yet. Jobs show the bags but no share until both numbers are in.'}${b.by ? ` Last set by ${esc(b.by)}, ${esc(AM.fmtWhen(b.at))}.` : ''}</p>
        <h4 class="grp">True-up</h4>
        <p class="muted small">When the bin is hauled and the real bill is in, enter it here. The bags in that bin are the ${STREAM_NAME[k].toLowerCase()} bags logged back to the shop since the last pickup, across every job. Put the real bag count if somebody counted.</p>
        ${t.rows.length ? `<table class="tbl"><thead><tr><th>Picked up</th><th class="n">Bill</th><th class="n">Bags</th><th class="n">Jobs</th><th class="n">Per bag</th><th></th></tr></thead><tbody>
          ${t.rows.map((r, i) => `<tr><td>${esc(r.date)}${r.note ? '<div class="line-id">' + esc(r.note) + '</div>' : ''}</td><td class="n">${money(r.cost)}</td>
            <td class="n">${esc(qty(r.bags))}${r.bagsTyped ? '<div class="line-id">counted</div>' : '<div class="line-id">from the log</div>'}</td><td class="n">${r.jobs}</td>
            <td class="n"><b>${r.perBag != null ? money(r.perBag) : '—'}</b></td>
            <td><button class="btn-ghost bp-del" data-k="${k}" data-d="${esc(r.date)}">Take off</button></td></tr>`).join('')}
        </tbody></table>
        <p>${t.avgPerBag != null ? `Real bills come to <b>${money(t.avgPerBag)}</b> a bag${set.set ? `, against ${money(set.perBag)} from the setting` : ''}.` : ''}
          ${t.avgPerBag != null && set.bagsPerBin ? ` At ${esc(qty(set.bagsPerBin))} bags, that is a bin cost of ${money(t.avgPerBag * set.bagsPerBin)}. <button class="linkish bp-use" data-k="${k}" data-v="${Math.round(t.avgPerBag * set.bagsPerBin * 100) / 100}">Use it as the bin cost</button>` : ''}</p>` : ''}
        <p class="muted small">In the bin since the last pickup: about ${esc(qty(t.sinceLast))} bags${set.bagsPerBin ? `, ${Math.round(t.sinceLast / set.bagsPerBin * 100)}% of a bin` : ''}.</p>
        <div class="grid2">
          <label class="fld">Picked up on<input id="pd-${k}" type="date" value="${esc(today())}"></label>
          <label class="fld">Bill, before GST<input id="pc-${k}" type="number" min="0" step="0.01"></label>
          <label class="fld">Bags in it, if counted<input id="pb-${k}" type="number" min="0" step="1" placeholder="leave empty to use the log"></label>
          <label class="fld">Note<input id="pn-${k}" autocomplete="off" placeholder="invoice number"></label>
        </div>
        <button class="btn-ghost bp-add" data-k="${k}">Add the pickup</button>
      </div>`;
    };
    return `
    <div class="wrap wide">
      <div class="panel">
        <a class="back-link" href="#/setup">Back to settings</a>
        <h2>Waste bins and disposal cost</h2>
        <p class="muted">Bags brought back go in the shop bin, which is hauled only when it is full. Each job carries its share: its bags, divided by the bags in a full bin, times what a full bin costs. It shows on the job cost report beside the material, for the budget, not as a bill. Loads logged as "bin on site" are left out, because that bin's bill goes on the job.</p>
      </div>
      ${panel('asbestos')}
      ${panel('clean')}
      <div class="panel"><button class="btn big" id="bSave">Save the bin settings</button></div>
    </div>`;
  };

  AM.after['#/bins'] = function () {
    const bins = () => {
      S.catalog.settings = S.catalog.settings || {};
      S.catalog.settings.bins = S.catalog.settings.bins || {};
      return S.catalog.settings.bins;
    };
    $('#bSave').onclick = async () => {
      const all = bins();
      for (const k of ['asbestos', 'clean']) {
        const cost = parseFloat($('#bc-' + k).value), per = parseFloat($('#bb-' + k).value), heavy = parseFloat($('#bh-' + k).value);
        all[k] = { ...(all[k] || {}), cost: cost >= 0 ? Math.round(cost * 100) / 100 : null, bagsPerBin: per > 0 ? per : null,
          heavyAs: heavy >= 1 ? heavy : 1, by: S.me || '', at: AM.nowISO() };
      }
      /* The old single setting (bags in a full asbestos bin) follows, so the
         "% of a bin" on teardown reads the same number. */
      if (all.asbestos.bagsPerBin) { S.catalog.settings.bagsPerBin = all.asbestos.bagsPerBin; S.catalog.settings.bagsPerBinConfirmed = true; }
      if (await AM.saveCatalog()) AM.toast('Bin settings saved. Job costs use them now.');
      AM.render({ force: true });
    };
    $$('.bp-add').forEach(b => b.onclick = async () => {
      const k = b.dataset.k;
      const date = $('#pd-' + k).value, cost = parseFloat($('#pc-' + k).value), bags = parseFloat($('#pb-' + k).value);
      if (!date) { AM.toast('Which day was it picked up?', 'warn'); return; }
      if (!(cost > 0)) { AM.toast('Put the bill amount, before GST.', 'warn'); return; }
      const all = bins();
      const cur = all[k] || {};
      const list = (cur.pickups || []).filter(p => p.date !== date);
      list.push({ date, cost: Math.round(cost * 100) / 100, bags: bags > 0 ? bags : null, note: $('#pn-' + k).value.trim(), by: S.me || '', at: AM.nowISO() });
      all[k] = { ...cur, pickups: list };
      if (await AM.saveCatalog()) AM.toast('Pickup added.');
      AM.render({ force: true });
    });
    $$('.bp-del').forEach(b => b.onclick = async () => {
      if (!confirm('Take this pickup off?')) return;
      const all = bins();
      const cur = all[b.dataset.k] || {};
      all[b.dataset.k] = { ...cur, pickups: (cur.pickups || []).filter(p => p.date !== b.dataset.d) };
      await AM.saveCatalog();
      AM.render({ force: true });
    });
    $$('.bp-use').forEach(b => b.onclick = () => { $('#bc-' + b.dataset.k).value = b.dataset.v; AM.toast('Put in. Press Save the bin settings to keep it.'); });
  };
})();
