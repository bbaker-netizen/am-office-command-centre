/* A&M Inventory - the screens the office and the shop lead use.

   The crew screens exist to capture what happened. These exist to make it worth
   capturing: what is below minimum at three o'clock, what never came back off a
   job, which machines are out of certificate, and what the consumption on a job
   actually cost. */

'use strict';

(function () {
  const { esc, qty, money, fmtWhen } = AM;
  const S = AM.state;
  const $ = AM.$, $$ = AM.$$;
  const jobLabel = id => AM.jobLabel(id);

  const stockOnHand = id => {
    const d = AM.derive();
    const v = d.onHand.get(id);
    return v == null ? null : v;
  };

  function belowMin() {
    const d = AM.derive();
    const out = [];
    for (const s of S.catalog.stock) {
      if (s.min == null) continue;
      const n = d.onHand.get(s.id);
      if (n == null) continue;
      if (n <= s.min) out.push({ ...s, onHand: n, short: (s.max != null ? s.max : s.min * 2) - n });
    }
    return out.sort((a, b) => (a.onHand / (a.min || 1)) - (b.onHand / (b.min || 1)));
  }
  AM.belowMin = belowMin;

  /* Who a thing is bought from. The spec calls this the master pricing list:
     the draft order picks the supplier from it rather than everything defaulting
     to whoever happened to sell A&M the last one. An item can carry a vendor
     from the list, or a plain name inherited from the invoices it was built
     from, and either works. */
  const vendorList = () => S.catalog.vendors || [];
  function vendorName(item) {
    if (item.vendorId) {
      const v = vendorList().find(x => x.id === item.vendorId);
      if (v) return v.name;
    }
    return item.vendor || 'Not set';
  }
  AM.vendorName = vendorName;

  /* --------------------------------------------------------------- today --- */

  /* Row builders, pulled out so a list can be rendered flat when it is short
     and inside folds when it is long, without the row being written twice. */
  const lowRow = s => `<tr><td><strong>${esc(s.name)}</strong><div class="line-id">${esc(s.id)}</div></td>
    <td>${esc(s.group)}</td><td class="n">${esc(AM.qtyLabel(s, s.onHand))}</td>
    <td class="n">${qty(s.min)}</td><td class="n bad">${qty(Math.max(0, s.short))}</td></tr>`;

  function lostRow(u) {
    const d = AM.derive();
    const a = d.unitAt.get(u.id) || {};
    const r = d.lost.get(u.id) || {};
    const days = AM.daysBetween(a.at, new Date());
    return `<div class="find-row">
      <div><strong>${esc(u.name)} ${esc(u.unitNo || '')}</strong> <span class="line-id">${esc(u.id)}</span>
        ${a.note ? `<div class="fault">last seen: ${esc(a.note)}</div>` : ''}
        ${(r.chase || []).length ? `<div class="muted small">${r.chase.map(c => esc(c.by || '') + ': ' + esc(c.note)).join(' · ')}</div>` : ''}
        <div class="muted small">off ${esc(jobLabel(a.jobId))} · last had it: ${esc(a.by || 'unknown')} · ${esc(fmtWhen(a.at))}</div></div>
      <div class="find-where bad">${days} day${days === 1 ? '' : 's'} gone
        <div class="row tight">
          <button class="btn-ghost lchase" data-id="${esc(u.id)}">Chase it</button>
          <button class="btn-ghost lwrite" data-id="${esc(u.id)}">Write it off</button>
        </div></div>
    </div>`;
  }

  AM.screens['#/dash'] = function () {
    const d = AM.derive();
    const today = AM.dayISO();
    const todays = S.events.filter(e => (e.at ? AM.dayISO(e.at) : '') === today);
    const issuedToday = todays.filter(e => e.type === 'ISSUE');
    const unscanned = issuedToday.filter(e => !e.scanned).length;
    const scanRate = issuedToday.length ? Math.round((1 - unscanned / issuedToday.length) * 100) : null;

    const low = belowMin();
    const missing = S.catalog.units.filter(u => (d.unitAt.get(u.id) || {}).where === 'missing');
    const broken = S.catalog.units.filter(u => (d.unitAt.get(u.id) || {}).where === 'repair');
    const certs = S.catalog.units.filter(u => u.dop).map(u => ({ u, st: AM.dopState(u.id) }))
      .filter(x => x.st.state !== 'ok');
    const onJobs = S.catalog.units.filter(u => (d.unitAt.get(u.id) || {}).where === 'job');
    const counted = S.catalog.stock.filter(s => d.onHand.get(s.id) != null).length;

    /* This used to sit on the crew's shop screen, which is the one screen in
       the app with no Settings button on it. It belongs here, where Settings
       is one button along the bar. It goes away on its own once both are
       connected. */
    const setup = S.conn.checked && (!S.conn.jobtread || !S.conn.qbo);

    return `
    <div class="wrap wide">
      ${(() => {
        /* WHAT NEEDS A DECISION, BEFORE ANYTHING ELSE ON THE SCREEN
           Everything below this was already here and already right, and it was
           still being missed, because a stock level below its minimum and a
           crew asking for something both sat in panels a long way down a screen
           somebody had to think to open. Neither of them is information. They
           are both a job, with a deadline, and the manual puts the second one at
           two o'clock.

           So they come first, as a list of jobs to do, each one linked to the
           screen it gets done on. It disappears entirely when there is nothing,
           because a banner that is always there is furniture. */
        const jobs = [];
        const asks = d.requests.filter(r => !r.filled);
        const late = asks.filter(r => r.afterTwo).length;
        if (asks.length) jobs.push({
          cls: 'warn', href: '#/asks',
          k: `${asks.length} thing${asks.length === 1 ? '' : 's'} asked for from site`,
          s: late ? `${late} came in after two o'clock, so ${late === 1 ? 'it needs' : 'they need'} a phone call, not just a pull.`
                  : 'The crews need these pulled and taken out. In by two means ready for the morning.'
        });
        if (low.length) jobs.push({
          cls: 'bad', href: '#/order',
          k: `${low.length} item${low.length === 1 ? '' : 's'} below minimum`,
          s: 'Walk the shelf, confirm it by eye, then draft the order. Running out mid-job costs a day.'
        });
        const overdueCerts = certs.filter(x => x.st.state === 'overdue' || x.st.state === 'fail').length;
        if (overdueCerts) jobs.push({
          cls: 'bad', href: '#/dop',
          k: `${overdueCerts} certificate${overdueCerts === 1 ? '' : 's'} expired or failed`,
          s: 'Alberta wants a valid DOP or PAO test before a machine runs on a job. These cannot go out as they are.'
        });
        /* Never tested is not the same problem as out of date, and it was being
           left off this list entirely. That left the door to the office carrying
           a badge of 85 and this screen offering no reason for it, which is the
           exact fault this banner was put here to cure. It is a backlog rather
           than an emergency, and it says so, but it does not get to be invisible. */
        const neverTested = certs.filter(x => x.st.state === 'none').length;
        if (neverTested) jobs.push({
          cls: 'warn', href: '#/dop',
          k: `${neverTested} machine${neverTested === 1 ? ' has' : 's have'} never had a filter test recorded`,
          s: neverTested === certs.length
            ? 'Nothing has been logged against any of them yet, so this is a backlog to work through rather than 85 separate faults. Log one and it turns green.'
            : 'Work through these as they come back to the shop. A machine with no test on file cannot be proven compliant.'
        });
        if (missing.length) jobs.push({
          cls: 'bad', href: '#/find?f=__missing',
          k: `${missing.length} machine${missing.length === 1 ? '' : 's'} cannot be found`,
          s: 'Somebody has to chase these. A job settles without them, but the machine does not turn up on its own.'
        });
        if (!jobs.length) return '';
        return `<div class="needs">
          <div class="needs-head">Needs you today</div>
          ${jobs.map(x => `<a class="needs-row ${x.cls}" href="${x.href}">
            <span><strong>${esc(x.k)}</strong><em>${esc(x.s)}</em></span>
            <span class="needs-go">Open</span>
          </a>`).join('')}
        </div>`;
      })()}
      ${setup ? `<div class="panel setup-card">
        <h2>Finish setting this up</h2>
        <p class="muted small">Everything in the app works without these. They are what connects it to the rest of the business.</p>
        <div class="setup-links">
          <a class="setup-link ${S.conn.jobtread ? 'done' : ''}" href="#/link">
            <strong>JobTread</strong>
            <span>${S.conn.jobtread ? 'connected' : 'not connected yet'}</span></a>
          <a class="setup-link ${S.conn.qbo ? 'done' : ''}" href="#/setup">
            <strong>QuickBooks</strong>
            <span>${S.conn.qbo ? 'connected' : 'not connected yet'}</span></a>
          <a class="setup-link" href="#/setup"><strong>People</strong><span>who can use this</span></a>
        </div>
      </div>` : ''}

      <div class="stat-row big">
        <div class="stat"><b>${onJobs.length}</b><span>machines on jobs</span></div>
        <div class="stat ${low.length ? 'bad' : ''}"><b>${low.length}</b><span>below minimum</span></div>
        ${(() => {
          /* "85 certificates to sort" told nobody anything, and it was asked
             what it meant. It is 85 machines, and what is actually wrong with
             them is three different problems with three different urgencies: a
             machine that has never been tested is a purchasing job, one whose
             test has run out is a today job, and one that failed does not leave
             the yard at all. The tile says which. */
          const none = certs.filter(x => x.st.state === 'none').length;
          const bad = certs.filter(x => x.st.state === 'overdue' || x.st.state === 'fail').length;
          const label = certs.length === 0 ? 'all tested and in date'
            : bad ? bad + ' expired or failed'
            : none ? 'never tested' : 'due soon';
          return `<a class="stat tap ${bad ? 'bad' : certs.length ? 'warn' : ''}" href="#/dop"><b>${certs.length}</b>
            <span>machines need a filter test<br><em class="stat-note">${esc(label)}</em></span></a>`;
        })()}
        <div class="stat ${missing.length ? 'bad' : ''}"><b>${missing.length}</b><span>cannot be found</span></div>
        <div class="stat ${broken.length ? 'warn' : ''}"><b>${broken.length}</b><span>out of service</span></div>
        <div class="stat ${d.requests.filter(r => !r.filled).length ? 'warn' : ''}"><b>${d.requests.filter(r => !r.filled).length}</b><span>asked for</span></div>
        <div class="stat"><b>${scanRate == null ? '—' : scanRate + '%'}</b><span>scanned, not typed</span></div>
      </div>

      <!-- Only worth saying once enough has gone out to mean anything. One
           line typed off the list on a quiet morning is 0% scanned, and a red
           panel over that is noise the first thing every day. -->
      ${scanRate != null && scanRate < 80 && issuedToday.length >= 5 ? `<div class="panel note bad">
        <h2>Only ${scanRate}% of today's gear was scanned</h2>
        <p>The rest was typed off the list rather than scanned. That is allowed and it is not a rule, but when most of a day is typed the record stops matching the shop. Worth a word at the tailgate.</p>
      </div>` : ''}

      <div class="panel">
        <div class="panel-head">
          <div><h2>Below minimum</h2>
          <p class="muted">The three o'clock list. Walk the shelf, confirm it with your own eyes, then draft the order.</p></div>
          <a class="btn" href="#/order">Draft the order</a>
        </div>
        ${low.length ? (low.length <= 15
          ? `<table class="tbl"><thead><tr><th>Item</th><th>Shelf</th><th class="n">On hand</th><th class="n">Minimum</th><th class="n">Short by</th></tr></thead><tbody>
            ${low.map(lowRow).join('')}</tbody></table>`
          : [...new Set(low.map(s => s.group))].map(g => {
              const inG = low.filter(s => s.group === g);
              return `<details class="grp-fold" open><summary><span class="grp">${esc(g)}</span>
                <span class="grp-tally"><b class="bad-text">${inG.length} below</b></span></summary>
                <table class="tbl"><thead><tr><th>Item</th><th>Shelf</th><th class="n">On hand</th><th class="n">Minimum</th><th class="n">Short by</th></tr></thead><tbody>
                ${inG.map(lowRow).join('')}</tbody></table></details>`;
            }).join(''))
        : counted === 0
          ? `<p class="muted">Nothing has been counted yet, so nothing can be below minimum. Count the shelf on the Shelf screen and set a minimum against each item.</p>`
          : `<p class="clear-note">Everything with a minimum against it is above it.</p>`}
      </div>

      ${d.requests.filter(r => !r.filled).length ? `<div class="panel">
        <div class="panel-head"><div><h2>Asked for, for tomorrow</h2>
        <p class="muted">${esc(AM.shopLead ? AM.shopLead() : 'The shop')} pulls these off the shop screen and takes them to site. The manual wants them in by two o'clock; anything marked late came in after that.</p></div>
        <a class="btn-ghost" href="#/asks">Open the shop's list</a></div>
        ${d.requests.filter(r => !r.filled).map(r => `<div class="find-row">
          <div><strong>${esc(r.text)}</strong>
            <div class="muted small">${esc(jobLabel(r.jobId))} · ${esc(r.by || '')} · ${esc(fmtWhen(r.at))}${r.note ? ' · ' + esc(r.note) : ''}</div></div>
          <div class="find-where">
            ${r.afterTwo ? '<span class="cert due">after two</span>' : ''}
            <button class="btn-ghost req-fill" data-id="${esc(r.id)}">Pulled</button></div>
        </div>`).join('')}
      </div>` : ''}

      <div class="panel" id="seedNudge" hidden>
        <h2 id="seedNudgeH"></h2>
        <p class="muted">These came with the app but are not in the list this shop is running. Bringing them in only ever adds. It never touches a count, a minimum, or anything anybody has written.</p>
        <div class="row"><button class="btn" id="seedNudgeGo">Bring them in</button>
        <a class="btn-ghost" href="#/setup">Look at settings first</a></div>
      </div>

      ${(() => {
        /* The manual's pre-mobilization list is a desk job done the day before,
           not something to remember at six in the morning with a van running.
           So it is a dated list: what goes out tomorrow, and how much of it is
           actually ready. A crew cannot mobilize a job that is not. */
        const today = AM.dayISO();
        const tomorrow = AM.dayISO(new Date(Date.now() + 86400000));
        const soon = (S.catalog.jobs || []).filter(j => !j.closed && (j.mobDate === today || j.mobDate === tomorrow))
          .sort((a, b) => (a.mobDate || '').localeCompare(b.mobDate || ''));
        /* The forward schedule moved to the shop screen, where the person
           pulling stock actually stands. What is left here is the desk job it
           was always meant to be: walking the pre-mobilization list for what
           goes out in the next day. */
        if (!soon.length) return `<div class="panel">
          <h2>Pre-mobilization walk</h2>
          <p class="muted">Nothing goes out today or tomorrow. Put a mobilization date on a job and its list turns up here the day before, and the job appears on the shop's Coming up screen straight away.</p>
          <div class="row"><a class="btn-ghost" href="#/jobs">Put a date on a job</a>
          <a class="btn-ghost" href="#/upcoming">See what is coming up</a></div>
        </div>`;
        return `<div class="panel">
          <h2>Pre-mobilization walk, today and tomorrow</h2>
          <p class="muted">Walk each list the day before the gear goes out. Everything further ahead is on the shop's <a href="#/upcoming">Coming up</a> screen.</p>
          ${AM.why('This is the manual’s own pre-mobilization list, against the day the gear actually goes out. A crew cannot mobilize a job that is not finished here without overriding it, and an override lands on this screen with a name on it.')}
          ${soon.map(j => {
            const type3 = j.division !== 'restoration' && String(j.containment) === '3';
            const items = window.SOP.preMob.filter(i => i.appliesTo === 'all' || (i.appliesTo === 'type3' && type3));
            const done = items.filter(i => j.preMob && j.preMob[i.id]).length;
            const ready = done === items.length;
            return `<div class="find-row">
              <div><strong>${esc(jobLabel(j.id))}</strong>
                <div class="muted small">${j.mobDate === today ? 'goes out today' : 'goes out tomorrow'}${j.address ? ' · ' + esc(j.address) : ''}</div>
                ${ready ? '' : `<div class="fault">${items.filter(i => !(j.preMob && j.preMob[i.id])).map(i => esc(i.text)).join(' · ')}</div>`}</div>
              <div class="find-where ${ready ? '' : 'bad'}">${done} of ${items.length}
                <div class="row tight"><button class="btn-ghost jdetail" data-id="${esc(j.id)}">Walk the list</button></div></div>
            </div>`;
          }).join('')}
        </div>`;
      })()}

      ${d.overdue.length ? `<div class="panel">
        <div class="panel-head"><div><h2>Past its return date</h2>
        <p class="muted">Signed out with a date on it, and the date has gone. Absent is normal on a long job. Overdue is a phone call.</p></div></div>
        ${d.overdue.map(o => {
          const u = d.unitById.get(o.itemId) || {};
          return `<div class="find-row">
            <div><strong>${esc(u.name || o.itemId)} ${esc(u.unitNo || '')}</strong><span class="line-id">${esc(o.itemId)}</span></div>
            <div class="find-where bad">${esc(jobLabel(o.jobId))}
              <div class="muted small">due back ${esc(o.dueBack)} · out since ${esc(fmtWhen(o.since))}</div></div>
          </div>`;
        }).join('')}
      </div>` : ''}

      ${missing.length ? `<div class="panel">
        <div class="panel-head"><div><h2>Lost, someone has to chase these</h2>
        <p class="muted">Nothing leaves this list on its own. It is either found or written off.</p></div></div>
        ${(missing.length > 15 ? AM.groupFolds(missing, u => jobLabel((d.unitAt.get(u.id) || {}).jobId), lostRow) : missing.map(lostRow).join(''))}
      </div>` : ''}
      ${broken.length ? `<div class="panel">
        <h2>Out of service</h2>
        <p class="muted">Pulled by a crew with a note on what is wrong. None of these will load onto a job until somebody signs it back in on the Find screen.</p>
        ${broken.map(u => { const a = d.unitAt.get(u.id);
          const log = (d.repairLog.get(u.id) || []).filter(x => x.kind === 'note');
          return `<div class="find-row"><div><strong>${esc(u.name)} ${esc(u.unitNo || '')}</strong><span class="line-id">${esc(u.id)}</span>
            <div class="fault">${esc(a.note || 'no note')}</div>
            ${log.length ? `<div class="muted small">${log.map(x => esc(x.note)).join(' · ')}</div>` : ''}</div>
          <div class="find-where bad">since ${esc(fmtWhen(a.at))}<div class="muted small">${esc(a.by || '')}</div></div></div>`;
        }).join('')}
      </div>` : ''}

      <div class="panel">
        <h2>What just happened</h2>
        ${S.events.slice(-40).reverse().map(e => `<div class="ev-row">
          <span class="ev-t">${esc(fmtWhen(e.at))}</span>
          <span class="ev-w">${esc(e.by || '')}</span>
          <span class="ev-d">${esc(describe(e))}</span>
        </div>`).join('') || '<p class="muted">Nothing yet.</p>'}
      </div>
    </div>`;
  };

  AM.after['#/dash'] = function () {
    /* Pulled is a movement, not a tick. A request that the shop actually fills
       has to leave the shelf and land on the job, or the numbers say the poly
       is still in the rack while it is going out the door on a truck. Where the
       ask was free text and matched nothing on the shelf, there is nothing to
       move, so the office is told to put it out by hand. */
    $$('.req-fill').forEach(b => b.onclick = async () => {
      const d = AM.derive();
      const r = d.requests.find(x => x.id === b.dataset.id);
      await AM.record({ type: 'REQUEST_FILLED', requestId: b.dataset.id });
      if (r && r.itemId) {
        await AM.record({
          type: 'ISSUE', itemId: r.itemId, jobId: r.jobId,
          qty: r.qty || 1, scanned: false, fromRequest: r.id
        });
        AM.toast('Pulled and put on ' + jobLabel(r.jobId) + '. The shelf and the job both moved.');
      } else {
        AM.toast('Marked as pulled. This one was typed in words, so mobilize it onto the job by hand.', 'warn');
      }
    });

    /* Anything that shipped with the app and is not in this shop's list yet.
       It sits on Today rather than in settings, because settings is a screen
       nobody opens on a Tuesday and a missing material is felt at the shelf. */
    (async () => {
      const box = $('#seedNudge');
      if (!box) return;
      try {
        const seed = window.AM_SEED || await (await fetch('seed.json', { cache: 'no-store' })).json();
        const addU = seed.units.filter(u => !S.catalog.units.some(x => x.id === u.id));
        const addS = seed.stock.filter(u => !S.catalog.stock.some(x => String(x.id) === String(u.id)));
        if (!addU.length && !addS.length) return;
        box.hidden = false;
        $('#seedNudgeH').textContent =
          `${addS.length ? addS.length + ' shelf item' + (addS.length === 1 ? '' : 's') : ''}${addS.length && addU.length ? ' and ' : ''}${addU.length ? addU.length + ' machine' + (addU.length === 1 ? '' : 's') : ''} not in your list yet`;
        $('#seedNudgeGo').onclick = async () => {
          S.catalog.units.push(...addU);
          S.catalog.stock.push(...addS);
          await AM.saveCatalog();
          AM.toast(`Added ${addU.length} machine${addU.length === 1 ? '' : 's'} and ${addS.length} shelf item${addS.length === 1 ? '' : 's'}.`);
          AM.render();
        };
      } catch (e) { /* offline: it will ask again next time */ }
    })();

    /* Walking the pre-mobilization list from Today opens that job where the
       list lives, rather than growing a second copy of it here. */
    $$('#view .jdetail').forEach(b => b.onclick = () => { jobOpen = b.dataset.id; AM.go('#/jobs'); });

    /* Chasing a lost machine, from the office. Same two answers as the crew
       screen: it turned up, or here is what was tried. */
    $$('.lchase').forEach(b => b.onclick = () => AM.foundModal(b.dataset.id));

    /* Writing one off is a decision with a number on it, so it asks for a
       reason and it says the number out loud before it takes it off the fleet. */
    $$('.lwrite').forEach(b => b.onclick = () => {
      const id = b.dataset.id;
      const u = AM.derive().unitById.get(id) || {};
      AM.modal(`
        <h3>Write off ${esc(u.name || id)} ${esc(u.unitNo || '')}</h3>
        <p class="muted small">It comes off the fleet and off the shop count${u.cost ? ', at a book value of ' + money(u.cost) : ''}. It stays in the history, and this is the line the insurer reads.</p>
        <label class="fld">Why<input id="woNote" placeholder="never turned up after the Whyte Ave job" autocomplete="off"></label>
        <div class="row"><button class="btn big" id="woGo">Write it off</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#woGo', el).onclick = async () => {
          const n = $('#woNote', el).value.trim();
          if (!n) { $('#woNote', el).focus(); return; }
          await AM.record({ type: 'WRITEOFF', itemId: id, note: n });
          AM.closeModal();
          AM.toast('Written off and off the fleet.', 'warn');
        };
        setTimeout(() => { const el_ = $('#woNote', el); el_ && el_.focus(); }, 60);
      });
    });
  };

  function describe(e) {
    const d = AM.derive();
    const nm = id => {
      const u = d.unitById.get(id); if (u) return `${u.name} ${u.unitNo || ''} (${id})`.trim();
      const s = d.stockById.get(id); if (s) return s.name;
      return id || '';
    };
    switch (e.type) {
      case 'ISSUE': return `took ${qty(e.qty)} ${nm(e.itemId)} to ${jobLabel(e.jobId)}${e.scanned ? '' : ' (typed in)'}`;
      case 'RETURN': return `brought back ${qty(e.qty)} ${nm(e.itemId)} from ${jobLabel(e.jobId)}`;
      case 'TRANSFER': return `moved ${nm(e.itemId)} from ${jobLabel(e.fromJobId)} to ${jobLabel(e.toJobId)}`;
      case 'CONSUME': return `used up ${qty(e.qty)} ${nm(e.itemId)} on ${jobLabel(e.jobId)}${e.reason ? ' · ' + e.reason : ''}`;
      case 'MISSING': return `could not find ${nm(e.itemId)} on ${jobLabel(e.jobId)}${e.note ? ' · last seen ' + e.note : ''}`;
      case 'LOST_NOTE': return `chased ${nm(e.itemId)}: ${e.note || ''}`;
      case 'FOUND': return `found ${nm(e.itemId)}${e.note ? ' · ' + e.note : ''}`;
      case 'WRITEOFF': return `wrote off ${nm(e.itemId)} · ${e.note || ''}`;
      case 'WASTE': return `logged ${e.bags || 0} bags${e.trailers ? ' and ' + qty(e.trailers) + ' trailer loads' : ''} of ${e.stream === 'clean' ? 'clean demolition' : 'asbestos'} waste off ${jobLabel(e.jobId)}${e.bin === 'site' ? ', into the bin on site' : ''}`;
      case 'REPAIR': return `put ${nm(e.itemId)} out of service: ${e.note || 'no note'}`;
      case 'REPAIR_NOTE': return `added a note on ${nm(e.itemId)}: ${e.note || ''}`;
      case 'FIXED': return `put ${nm(e.itemId)} back in service${e.note ? ' · ' + e.note : ''}`;
      case 'COUNT': return `counted ${qty(e.qty)} ${nm(e.itemId)}`;
      case 'STOCK_CHECK': return `sent ${qty(e.qty)} ${nm(e.itemId)} to ${jobLabel(e.jobId)} when the app showed ${e.appShowed == null ? 'no count' : qty(e.appShowed)} on the shelf (inventory check emailed)`;
      case 'RECEIVE': return `received ${qty(e.qty)} ${nm(e.itemId)}`;
      case 'DOP': return `${e.result === 'pass' ? 'passed' : 'FAILED'} the test on ${nm(e.itemId)}${e.cert ? ' · cert ' + e.cert : ''}`;
      case 'FILTER': return `changed the filter on ${nm(e.itemId)}`;
      case 'REQUEST': return `asked the shop for ${e.text} for ${jobLabel(e.jobId)}${e.afterTwo ? ' (after two)' : ''}`;
      case 'REQUEST_FILLED': return `pulled a request`;
      case 'DEMOB': return `finished the demob on ${jobLabel(e.jobId)}`;
      case 'PREMOB_OVERRIDE': return `mobilized ${jobLabel(e.jobId)} without the pre-mobilization list: ${e.note || ''}`;
      case 'VOID': return `took out an entry entered by mistake${e.reason ? ': ' + e.reason : ''}`;
      case 'UNVOID': return `put back an entry that had been taken out`;
      case 'WASTE_NONE': return `said no waste came off ${jobLabel(e.jobId)}`;
      case 'TOOL_SHORT': return `finished ${jobLabel(e.jobId)} with tools not back: ${(e.items || []).map(x => qty(x.qty) + ' ' + nm(x.itemId)).join(', ')}`;
      case 'PULL': return `pulled ${qty(e.sheetQty != null ? e.sheetQty : e.qty)} ${nm(e.itemId) || e.line || ''} for ${jobLabel(e.jobId)}`;
      default: return e.type;
    }
  }

  AM.describeEvent = describe;

  /* --------------------------------------------------------------- shelf --- */

  AM.screens['#/shelf'] = function () {
    const d = AM.derive();
    const groups = [...new Set(S.catalog.stock.map(s => s.group))];
    return `
    <div class="wrap wide">
      <div class="panel">
        <div class="panel-head">
          <div><h2>Materials</h2>
          <p class="muted">Count what is there, set a minimum, and the app tells you when it runs low. Press Edit on a line to fix its name, unit or group.</p></div>
          <input id="shq" class="search" placeholder="Search by name, code or group" autocomplete="off">
        </div>
        <div class="callout">
          <p><strong>Three numbers on every line.</strong> <b>On the shelf</b> is what you can count right now. <b>Pulled for mobs</b> is pulled and ready, sitting on the shop floor for a mob that has not gone out. <b>Total</b> is the two added together.</p>
          <p><strong>Two buttons, never both for the same delivery.</strong> <b>Count</b> is for when you have stood at the shelf and counted it: type what is on the shelf and it replaces the number. <b>Arrived</b> is for a delivery: type only how many came in and it adds them. Example: the shelf shows 10 rolls and 2 more come in. Press Arrived and type 2. The shelf then shows 12. Do not also count it to 12, or it is added twice.</p>
        </div>
        ${boxPairsPanel(d)}
        ${AM.why('The difference between what was bought and what is on the shelf is what tells you whether anything is walking, which is why a delivery is added with Arrived rather than typed over the count. The minimum is meant to be moved: buffer it when it is busy, tighten it when it is slow.')}
        ${priceSource()}

        <!-- What you can do to this list belongs on this list. Burying add,
             download and stickers behind Settings meant people stood in front
             of the shelf unable to find any of the three. -->
        <div class="row list-acts">
          <button class="btn-ghost" id="shAll">Open every group</button>
          <button class="btn" id="shDl">Download this list</button>
          <a class="btn-ghost" href="#/sheet">Bring a filled-in sheet back in</a>
          <a class="btn" href="#/receipt">Stock in from a packing slip or receipt</a>
          <a class="btn-ghost" href="#/prices">Prices from a sheet</a>
          <a class="btn-ghost" href="#/add">Add a material</a>
          <a class="btn-ghost" href="#/labels?kind=shelf&from=shelf">Print the material stickers</a>
        </div>
        <!-- Every group shut to start with. Two hundred rows down one page is
             a wall, and the thing anybody came here for is somewhere in the
             middle of it. The group heading carries how many lines are in it
             and how many of those still have no count, so the shelf can be
             read without opening anything. -->
        ${groups.map(g => {
          const vOpts = v => `<option value="">not set</option>` +
            vendorList().map(x => `<option value="${esc(x.id)}" ${v === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
          const inG = S.catalog.stock.filter(s => s.group === g);
          const todo = inG.filter(s => d.onHand.get(s.id) == null && !AM.boxOpensInto(s)).length;
          const lows = inG.filter(s => s.min != null && d.onHand.get(s.id) != null && d.onHand.get(s.id) <= s.min).length;
          return `
          <details class="grp-fold" data-g="${esc(g)}">
          <summary>
            <span class="grp">${esc(g)}</span>
            <span class="grp-tally">${inG.length} line${inG.length === 1 ? '' : 's'}${todo ? ' · <b class="warn-text">' + todo + ' not counted</b>' : ''}${lows ? ' · <b class="bad-text">' + lows + ' low</b>' : ''}</span>
          </summary>
          <div class="grp-head">
            ${vendorList().length ? `<label class="grp-bulk">Set every one of these to
              <select class="bulk-vendor" data-g="${esc(g)}">${vOpts('')}</select></label>` : ''}
          </div>
          <table class="tbl shelf-tbl"><thead><tr>
            <th>Item</th><th>Pulled by</th><th class="n">How many in one</th><th class="n">On the shelf</th><th class="n">Pulled for mobs</th><th class="n">Total</th><th></th><th class="n">Min</th><th class="n">Max</th><th class="n">Last paid</th><th>Bought from</th><th>Part rolls come back</th><th></th>
          </tr></thead><tbody>
          ${S.catalog.stock.filter(s => s.group === g).map(s => {
            const n = d.onHand.get(s.id);
            const lowFlag = s.min != null && n != null && n <= s.min;
            return `<tr data-name="${esc((s.name + ' ' + s.id + ' ' + (s.group || '')).toLowerCase())}" class="${lowFlag ? 'low' : ''}">
              <td><strong>${esc(s.name)}</strong><div class="line-id">${esc(s.id)}</div></td>
              <td>${esc(AM.uomWord(s.uom, 1))}</td>
              ${(() => {
                /* WHAT CAN HONESTLY BE ASKED ABOUT THIS LINE
                   The first version of this column put an amber box against
                   thirty nine lines and asked how many were in one. Thirty
                   seven of them were rolls of poly and jugs of Benefect, which
                   do not contain a number of anything, so it was thirty seven
                   pieces of busywork with no answer. The app now works out what
                   the thing is first, and only a box of countable objects gets
                   asked. That is two lines on this shelf, and it has a go at
                   answering one of them itself off A&M's own prices. */
                const kind = AM.kindOf(s);
                if (kind !== 'countable') {
                  const note = kind === 'length' ? 'measured by length, comes back part used'
                    : kind === 'liquid' ? 'measured by volume, comes back part used'
                    : kind === 'equipment' ? 'a machine, moves whole'
                    : 'whole ones only';
                  return `<td class="pack-cell none"><span class="muted small">${esc(note)}</span></td>`;
                }
                const p = AM.packOf(s);
                if (p) {
                  return `<td class="n pack-cell">
                    <input class="cell" data-f="packSize" data-id="${esc(s.id)}" type="number" min="0" step="1"
                      value="${p.source === 'stated' ? p.size : ''}" placeholder="${p.size}">
                    <div class="line-id">${esc(p.piece)}${p.source === 'name' ? ', read off the name' : ''}</div></td>`;
                }
                const g = AM.suggestPack(s, S.catalog);
                if (g) {
                  return `<td class="n pack-cell has-guess">
                    <input class="cell" data-f="packSize" data-id="${esc(s.id)}" type="number" min="0" step="1"
                      value="" placeholder="${g.size}">
                    <button class="pack-take" data-id="${esc(s.id)}" data-n="${g.size}" title="${esc(g.why)}">Use ${g.size}</button>
                    <div class="line-id">worked out from your prices</div></td>`;
                }
                /* Asking how many are in one is the wrong question when the
                   unit itself is wrong, and the prices are what give that away.
                   Better to say which of the two problems this actually is than
                   to invite a number that would make the count worse. */
                const w = AM.unitLooksWrong(s, S.catalog);
                if (w) {
                  return `<td class="n pack-cell suspect">
                    <span class="pack-flag">check the unit</span>
                    <div class="line-id" title="${esc(w.why)}">priced like one ${esc(AM.uomWord(w.twin.uom, 1))}, not a ${esc(AM.uomWord(s.uom, 1))}</div></td>`;
                }
                return `<td class="n pack-cell wants">
                  <input class="cell" data-f="packSize" data-id="${esc(s.id)}" type="number" min="0" step="1"
                    value="" placeholder="how many?">
                  <div class="line-id">comes back by eye until this is filled in</div></td>`;
              })()}
              ${(() => {
                /* A box that opens into singles has no count of its own (Jen,
                   2026-12-03): it is counted on the single, so it is said here
                   and the count box is left off. */
                const t = AM.boxOpensInto(s);
                /* Jen, 11 Dec: the count used to be a box you typed straight
                   into, and it replaced the number the moment you clicked
                   away. Now it is shown, with a Count button that says what
                   will change before it changes it. */
                if (!t) {
                  const held = AM.heldOf ? AM.heldOf(s.id) : 0;
                  const shelf = n == null ? null : Math.round((n - held) * 10000) / 10000;
                  return `<td class="n">${shelf == null ? '<span class="muted">not counted</span>' : `<b class="${shelf < 0 ? 'bad-text' : ''}">${esc(qty(shelf))}</b>`}</td>
                    <td class="n">${held ? esc(qty(held)) : '<span class="muted">0</span>'}</td>
                    <td class="n">${n == null ? '<span class="muted">—</span>' : esc(qty(n))}</td>`;
                }
                const singles = d.onHand.get(t.id);
                return `<td class="n small" colspan="3">${singles == null ? '<span class="muted">count ' + esc(t.id) + '</span>'
                  : esc(qty(Math.floor(singles / s.packSize))) + ' full + ' + esc(qty(Math.round((singles % s.packSize) * 100) / 100)) + ' loose'}
                  <div class="line-id">counted on ${esc(t.id)}</div></td>`;
              })()}
              <td class="nowrap">${AM.boxOpensInto(s) ? '' : `<button class="btn-ghost cnt-go" data-id="${esc(s.id)}">Count</button>`}
                <button class="btn-ghost recv" data-id="${esc(s.id)}">Arrived</button></td>
              <td class="n"><input class="cell" data-f="min" data-id="${esc(s.id)}" type="number" step="1" value="${s.min == null ? '' : s.min}"></td>
              <td class="n"><input class="cell" data-f="max" data-id="${esc(s.id)}" type="number" step="1" value="${s.max == null ? '' : s.max}"></td>
              <td class="n">${s.price != null ? money(s.price) : '<span class="muted">—</span>'}</td>
              <td>${vendorList().length
                ? `<select class="cell-v" data-id="${esc(s.id)}">${vOpts(s.vendorId)}</select>`
                : `<span class="muted small">${esc(s.vendor || '—')}</span>`}</td>
              <td class="small">${s.increments && s.increments.length ? s.increments.map(f => f === 1 ? 'full' : (f * 100) + '%').join(', ') : '<span class="muted">used up, nothing comes back</span>'}</td>
              <td class="nowrap"><button class="btn-ghost shEdit" data-id="${esc(s.id)}">Edit</button></td>
            </tr>`;
          }).join('')}
          </tbody></table></details>`;
        }).join('')}
      </div>
    </div>`;
  };

  /* One download, used from both the shelf and the spreadsheet screen, so the
     two can never drift into producing different files. */
  function downloadSheet() {
    const blob = new Blob(['﻿' + sheetCSV()], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'A&M shelf ' + AM.dayISO() + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    AM.toast('Downloaded. Open it in Excel.');
  }

  /* BOX AND SINGLE ON ONE COUNT (Jen, 14 Dec)
     "Each tape has one count. The box sticker and the single roll sticker are
     only there to make picking faster." The app has done this since 3 Dec,
     but only for a box that has been told which single it opens into. This
     lists the pairs that are linked, and the box and single lines that look
     like a pair and are not, with one button to link them. */
  function pairWords(t) {
    return new Set(String(t || '').toLowerCase().replace(/(\d+)\s*"/g, '$1in').replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/).filter(w => w && !/^(box|bx|case|cs|pack|pk|pkg|each|ea|per|of|from|the|single|singles|roll|rolls|\d+box|\d+)$/.test(w)));
  }
  function suggestPairs() {
    const stock = S.catalog.stock || [];
    const out = [];
    const taken = new Set(stock.filter(x => x.opensInto).map(x => x.opensInto));
    for (const b of stock) {
      if (b.opensInto) continue;
      const pk = AM.packOf(b);
      /* Only a box that says how many are in it: a "case" priced like one jug
         is a wrong unit, not a pair (see unitLooksWrong). */
      if (!(pk && pk.size > 1)) continue;
      if (stock.some(x => x.opensInto === b.id)) continue;
      const bw = pairWords(b.name);
      if (!bw.size) continue;
      let best = null, sc = 0;
      for (const t of stock) {
        if (t === b || t.opensInto || taken.has(t.id) || AM.packOf(t)) continue;   // a single is not itself a pack
        if (/^(BX|CS)$/i.test(String(t.uom || '')) || /\bbox\b|\bcase\b/i.test(String(t.name || '').replace(/from box of \d+/i, ''))) continue;
        const tw = pairWords(t.name);
        let hit = 0; bw.forEach(w => { if (tw.has(w)) hit++; });
        const v = hit / new Set([...bw, ...tw]).size;
        if (v > sc) { sc = v; best = t; }
      }
      if (best && sc >= 0.6) {
        const m = /(?:box of|\/\s*)(\d+)/i.exec(best.name + ' ' + b.name);
        out.push({ box: b, single: best, size: (pk && pk.size > 1) ? pk.size : (m ? parseInt(m[1], 10) : null) });
      }
    }
    return out;
  }
  function boxPairsPanel(d) {
    const stock = S.catalog.stock || [];
    const linked = stock.filter(x => AM.boxOpensInto(x));
    const sugg = suggestPairs();
    if (!linked.length && !sugg.length) return '';
    const cnt = id => { const n = d.onHand.get(id); return n == null ? 'not counted' : qty(n); };
    return `<details class="pairs" ${sugg.length ? 'open' : ''}><summary><strong>Box and single on one count</strong> <span class="muted small">${linked.length} linked${sugg.length ? ', ' + sugg.length + ' that look like a pair' : ''}</span></summary>
      <p class="muted small">A box sticker and a single sticker for the same thing share one count, kept on the single. Scanning the box takes a full box of singles off; scanning the single takes one. After linking a pair, press Count on the single once, because the two counts it had are added together.</p>
      ${linked.length ? `<table class="tbl"><thead><tr><th>Box</th><th>Opens into</th><th class="n">In one</th><th class="n">Count (singles)</th><th></th></tr></thead><tbody>
        ${linked.map(b => { const t = AM.boxOpensInto(b); return `<tr><td>${esc(b.name)}<div class="line-id">${esc(b.id)}</div></td><td>${esc(t.name)}<div class="line-id">${esc(t.id)}</div></td><td class="n">${esc(b.packSize)}</td><td class="n">${esc(cnt(t.id))}</td>
          <td><button class="btn-ghost pr-unlink" data-id="${esc(b.id)}">Unlink</button></td></tr>`; }).join('')}
      </tbody></table>` : ''}
      ${sugg.length ? `<h4 class="grp">Look like a pair, not linked</h4><table class="tbl"><thead><tr><th>Box</th><th>Single</th><th class="n">In one box</th><th class="n">Counts now</th><th></th></tr></thead><tbody>
        ${sugg.map(x => `<tr><td>${esc(x.box.name)}<div class="line-id">${esc(x.box.id)}</div></td><td>${esc(x.single.name)}<div class="line-id">${esc(x.single.id)}</div></td>
          <td class="n"><input class="pr-size" data-box="${esc(x.box.id)}" type="number" min="2" step="1" value="${x.size || ''}" placeholder="how many" style="width:5em"></td>
          <td class="n small">box ${esc(cnt(x.box.id))} · single ${esc(cnt(x.single.id))}</td>
          <td><button class="btn pr-link" data-box="${esc(x.box.id)}" data-single="${esc(x.single.id)}">Link them</button></td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">Not a pair? Leave it. Any box can also be linked by hand on Edit, Opens into.</p>` : ''}
    </details>`;
  }
  function wirePairs() {
    $$('.pr-link').forEach(b => b.onclick = async () => {
      const box = S.catalog.stock.find(x => x.id === b.dataset.box);
      const single = S.catalog.stock.find(x => x.id === b.dataset.single);
      const inp = $(`.pr-size[data-box="${b.dataset.box}"]`);
      const n = parseInt(inp && inp.value, 10);
      if (!box || !single) return;
      if (!(n > 1)) { AM.toast('Put how many singles are in one box first.', 'warn'); if (inp) inp.focus(); return; }
      box.opensInto = single.id; box.packSize = n; box.editedBy = S.me || ''; box.editedAt = AM.nowISO();
      await AM.saveCatalog();
      AM.toast(`${box.id} now comes off ${single.id}'s count, ${n} to a box. Count ${single.id} once to set it straight.`);
      AM.render();
    });
    $$('.pr-unlink').forEach(b => b.onclick = async () => {
      const box = S.catalog.stock.find(x => x.id === b.dataset.id);
      if (!box || !confirm(`Unlink ${box.id}? It goes back to a count of its own, which needs counting.`)) return;
      delete box.opensInto; box.editedBy = S.me || ''; box.editedAt = AM.nowISO();
      await AM.saveCatalog();
      AM.render();
    });
  }

  AM.after['#/shelf'] = function () {
    wirePairs();
    const dl = $('#shDl'); if (dl) dl.onclick = downloadSheet;
    $$('.recv').forEach(b => b.onclick = () => receiveModal(b.dataset.id));
    $$('.cnt-go').forEach(b => b.onclick = () => countModal(b.dataset.id));
    $$('.cell').forEach(inp => inp.onchange = async () => {
      const id = inp.dataset.id, f = inp.dataset.f;
      const v = inp.value === '' ? null : parseFloat(inp.value);
      const s = S.catalog.stock.find(x => x.id === id);
      if (!s) return;
      if (f === 'onHand') {
        // A count is somebody standing in front of the shelf, so it is recorded
        // as a fact with a name on it rather than a quiet edit.
        if (v == null) return;
        await AM.record({ type: 'COUNT', itemId: id, qty: v });
        AM.toast('Counted');
        return;
      }
      s[f] = v;
      await AM.saveCatalog();
    });
    /* Taking the app's own answer. One tap, because the work of finding the
       number was the part worth automating; confirming it is the part a person
       should still do, since a wrong pack size does not announce itself. */
    $$('.pack-take').forEach(b => b.onclick = async () => {
      const s = S.catalog.stock.find(x => x.id === b.dataset.id);
      if (!s) return;
      s.packSize = parseInt(b.dataset.n, 10);
      await AM.saveCatalog();
      AM.toast(`${s.name}: ${s.packSize} in one. It counts in real pieces from now on.`);
      AM.render();
    });

    $$('.cell-v').forEach(sel => sel.onchange = async () => {
      const s = S.catalog.stock.find(x => x.id === sel.dataset.id);
      if (!s) return;
      s.vendorId = sel.value || null;
      await AM.saveCatalog();
    });

    // Sixty four items one at a time is how a good idea dies. A shelf group is
    // almost always bought from one place, so set the lot.
    $$('.bulk-vendor').forEach(sel => sel.onchange = async () => {
      if (!sel.value) return;
      const g = sel.dataset.g;
      const v = vendorList().find(x => x.id === sel.value);
      const hit = S.catalog.stock.filter(s => s.group === g);
      hit.forEach(s => { s.vendorId = sel.value; });
      await AM.saveCatalog();
      AM.toast(`${hit.length} item${hit.length === 1 ? '' : 's'} now bought from ${v ? v.name : 'that vendor'}`);
      AM.render();
    });

    /* Typing in the filter box has to open the groups it found something in,
       or the screen looks like it found nothing. Clearing the box shuts them
       again and puts the screen back the way it starts. */
    const q = $('#shq');
    if (q) q.oninput = e => {
      const t = e.target.value.trim().toLowerCase();
      $$('tr[data-name]').forEach(tr => { tr.style.display = !t || tr.dataset.name.includes(t) ? '' : 'none'; });
      $$('.grp-fold').forEach(f => {
        if (!t) { f.open = false; f.style.display = ''; return; }
        const hits = [...f.querySelectorAll('tr[data-name]')].filter(tr => tr.style.display !== 'none').length;
        f.style.display = hits ? '' : 'none';
        f.open = hits > 0;
      });
    };
    /* A background redraw puts the typed words back in the box; the rows it
       had hidden have to be hidden again too, or the search looks undone. */
    if (q && q.value.trim()) q.oninput({ target: q });

    $$('.shEdit').forEach(b => b.onclick = () => editMaterial(b.dataset.id));

    const all = $('#shAll');
    if (all) all.onclick = () => {
      const folds = $$('.grp-fold');
      const anyShut = folds.some(f => !f.open);
      folds.forEach(f => { f.open = anyShut; });
      all.textContent = anyShut ? 'Close every group' : 'Open every group';
    };
  };

  /* ----------------------------------------------------------- equipment ---
     The fleet, as its own screen. Until now the only list of machines anywhere
     was the crew's Find screen, which is built for answering "where is that
     one" on a phone, not for working down 548 of them at a desk. */

  const gearOpen = new Set();   // groups left open, so a save does not fold them shut

  AM.screens['#/gear'] = function () {
    const d = AM.derive();
    const groups = [...new Set(S.catalog.units.map(u => u.group))].sort();
    const noSerial = S.catalog.units.filter(u => !u.serial).length;
    const where = u => {
      const a = d.unitAt.get(u.id);
      if (!a || a.where === 'shop') return { t: 'Shop', c: '' };
      if (a.where === 'job') return { t: jobLabel(a.jobId), c: '' };
      if (a.where === 'repair') return { t: 'Out of service', c: 'warn' };
      if (a.where === 'cleaning') return { t: 'Needs cleaning', c: 'warn' };
      if (a.where === 'missing') return { t: 'Lost', c: 'bad' };
      return { t: 'Written off', c: 'bad' };
    };
    return `
    <div class="wrap wide">
      <div class="panel">
        <div class="panel-head">
          <div><h2>Equipment</h2>
          <p class="muted">Every machine the shop owns, what its serial is, and where it is right now.</p></div>
          <input id="gq" class="search" placeholder="Filter" autocomplete="off">
        </div>
        ${noSerial ? `<p class="clear-note"><b class="warn-text">${noSerial}</b> ${noSerial === 1 ? 'machine has' : 'machines have'} no serial number on file. Filling those in is the one job on this screen worth doing in Excel rather than here.</p>` : ''}
        <div class="row list-acts">
          <button class="btn-ghost" id="gAll">Open every group</button>
          <button class="btn" id="gDl">Download this list</button>
          <a class="btn-ghost" href="#/sheet">Bring a filled-in sheet back in</a>
          <a class="btn-ghost" href="#/add">Add a machine</a>
          <a class="btn-ghost" href="#/labels?kind=unit&from=gear">Print machine stickers</a>
        </div>

        ${groups.map(g => {
          const inG = S.catalog.units.filter(u => u.group === g);
          const missing = inG.filter(u => !u.serial).length;
          return `<details class="grp-fold" data-g="${esc(g)}" ${gearOpen.has(g) ? 'open' : ''}>
            <summary><span class="grp">${esc(g)}</span>
              <span class="grp-tally">${inG.length} machine${inG.length === 1 ? '' : 's'}${missing ? ' · <b class="warn-text">' + missing + ' with no serial</b>' : ''}</span>
            </summary>
            <table class="tbl"><thead><tr>
              <th>Machine</th><th>Unit</th><th>Serial</th><th>Make and model</th><th>Where</th><th></th>
            </tr></thead><tbody>
            ${inG.map(u => {
              const w = where(u);
              return `<tr data-name="${esc((u.name + ' ' + (u.unitNo || '') + ' ' + u.id + ' ' + (u.serial || '') + ' ' + (u.model || '') + ' ' + g).toLowerCase())}">
                <td><strong>${esc(u.name)}</strong><div class="line-id">${esc(u.id)}</div></td>
                <td class="small">${esc(u.unitNo || '—')}</td>
                <td class="small ${u.serial ? '' : 'warn-text'}">${esc(u.serial || 'not on file')}</td>
                <td class="small">${esc(u.model || '—')}</td>
                <td class="small ${w.c}">${esc(w.t)}</td>
                <td class="nowrap"><button class="btn-ghost gEdit" data-id="${esc(u.id)}">Edit</button>
                  <a class="btn-ghost" href="#/labels?ids=${encodeURIComponent(u.id)}&kind=unit&from=gear">Sticker</a></td>
              </tr>`;
            }).join('')}
            </tbody></table>
          </details>`;
        }).join('')}
      </div>
    </div>`;
  };

  /* Has this machine ever been scanned, moved, tested or written off? If not,
     nothing anywhere points at its tag yet, so the tag can still be changed
     and a machine added by mistake can still be taken off the list. Once it
     has a history, the tag is the history's key and stays. */
  function everMoved(id) {
    const hit = e => e && (e.itemId === id || e.unitId === id);
    if ((S.events || []).some(hit) || (S.outbox || []).some(hit)) return true;
    return (S.catalog.kits || []).some(k => JSON.stringify(k).includes('"' + id + '"'));
  }
  AM.everMoved = everMoved;

  function editMachine(id) {
    const u = S.catalog.units.find(x => x.id === id);
    if (!u) return;
    const fresh = !everMoved(id);
    const groups = [...new Set(S.catalog.units.map(x => x.group))].sort();
    AM.modal(`
      <h3>Edit ${esc(u.id)}</h3>
      <div class="grid2">
        <label class="fld">Group<select id="eGroup">${groups.map(g => `<option ${g === u.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
        <label class="fld">Name<input id="eName" value="${esc(u.name || '')}" autocomplete="off"></label>
        <label class="fld">Unit number<input id="eNo" value="${esc(u.unitNo || '')}" autocomplete="off"></label>
        <label class="fld">Serial<input id="eSer" value="${esc(u.serial || '')}" autocomplete="off"></label>
        <label class="fld">Make and model<input id="eModel" value="${esc(u.model || '')}" autocomplete="off"></label>
        <label class="fld">Tag<input id="eTag" value="${esc(u.id)}" autocomplete="off" ${fresh ? '' : 'disabled'}></label>
      </div>
      <p class="muted small" id="eTagNote">${fresh
        ? 'Nothing has been scanned against this tag yet, so it can still change. If you change it, print a new sticker and throw the old one away.'
        : 'This machine has history against its tag, so the tag stays as it is.'}</p>
      ${fresh ? '<button class="btn-ghost" id="eSuggest">Use the right tag for this group</button>' : ''}
      <p class="bad small" id="eWarn"></p>
      <div class="row">
        <button class="btn" id="eSave">Save</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
        ${fresh ? '<button class="btn-ghost bad" id="eRemove">Take it off the list</button>' : ''}
      </div>`, el => {
      const v = k => $('#' + k, el).value.trim();
      const sug = $('#eSuggest', el);
      if (sug) sug.onclick = () => {
        const taken = takenIds(); taken.delete(u.id);
        $('#eTag', el).value = nextTag(v('eGroup'), 'unit', { name: v('eName'), taken });
      };
      $('#eSave', el).onclick = async () => {
        const group = v('eGroup'), name = v('eName');
        const tag = fresh ? v('eTag').toUpperCase() : u.id;
        const warn = $('#eWarn', el);
        if (!name) { warn.textContent = 'It needs a name.'; return; }
        if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(tag)) { warn.textContent = 'A tag is letters and numbers with a hyphen, like HVAC-02.'; return; }
        if (tag !== u.id && takenIds().has(tag)) { warn.textContent = tag + ' is already taken, or was used once and removed. Pick another.'; return; }
        const dup = alreadyOnList(group, name, v('eNo'), v('eSer'), u.id);
        if (dup) { warn.textContent = dup; return; }
        const changes = { group, name, unitNo: v('eNo'), serial: v('eSer'), model: v('eModel'),
          dop: u.dop || /negative air|vacuum|scrubber|hepa/i.test(group + ' ' + name),
          editedBy: S.me || '', editedAt: AM.nowISO() };
        if (tag === u.id) {
          Object.assign(u, changes);
        } else {
          /* The tag is the record's key, so a new tag is a new row and the old
             tag is written down as removed, which keeps it gone on every phone. */
          const moved = { ...u, ...changes, id: tag, retaggedFrom: u.id };
          S.catalog.units = S.catalog.units.filter(x => x.id !== u.id);
          S.catalog.units.push(moved);
          AM.markDeleted('units', u.id);
        }
        await AM.saveCatalog();
        AM.closeModal();
        AM.toast(tag === u.id ? `${u.id} updated.` : `${u.id} is now ${tag}. Print its new sticker.`);
        AM.render();
      };
      const rm = $('#eRemove', el);
      if (rm) rm.onclick = async () => {
        if (rm.dataset.sure !== '1') {
          rm.dataset.sure = '1';
          rm.textContent = `Yes, take ${u.id} off the list`;
          $('#eWarn', el).textContent = 'Only for a machine added by mistake, like a double entry. Tap again to confirm.';
          return;
        }
        S.catalog.units = S.catalog.units.filter(x => x.id !== u.id);
        AM.markDeleted('units', u.id);
        await AM.saveCatalog();
        AM.closeModal();
        AM.toast(`${u.id} is off the list.`);
        AM.render();
      };
    });
  }
  AM.editMachine = editMachine;

  /* The units a material can be pulled by. The code is what the price list
     and the supplier use; the word is what the crew read on the sticker. */
  const UNIT_CHOICES = [['EA', 'each'], ['BX', 'box'], ['CS', 'case'], ['RL', 'roll'], ['PR', 'pair'],
    ['PK', 'pack'], ['BG', 'bag'], ['GL', 'jug'], ['PL', 'pail'], ['BALE', 'bale'], ['CT', 'carton'], ['FT', 'foot']];
  function unitOptions(chosen) {
    const c = String(chosen || 'EA').toUpperCase();
    const list = UNIT_CHOICES.some(([k]) => k === c) ? UNIT_CHOICES : UNIT_CHOICES.concat([[c, AM.uomWord(c, 1) || c.toLowerCase()]]);
    return list.map(([k, w]) => `<option value="${esc(k)}" ${k === c ? 'selected' : ''}>${esc(w)}</option>`).join('');
  }
  AM.unitOptions = unitOptions;

  /* The most used unit in a group, as the starting choice for a new line in
     it. Only a starting choice: every line keeps its own unit (Jen,
     2026-11-25: nitrile gloves come by the box, most other PPE by each). */
  function usualUnit(group) {
    const c = {};
    S.catalog.stock.filter(s => s.group === group).forEach(s => { const u = String(s.uom || 'EA').toUpperCase(); c[u] = (c[u] || 0) + 1; });
    return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'EA';
  }

  /* Editing a material after it is on the list (Jen, 2026-11-25): a spelling
     mistake, the wrong unit, the wrong group. Before this only machines had an
     Edit button. Same rule on the tag as a machine: it can change only while
     nothing has been counted, pulled or returned against it. */
  function editMaterial(id) {
    const s = S.catalog.stock.find(x => x.id === id);
    if (!s) return;
    const fresh = !everMoved(id);
    const groups = [...new Set(S.catalog.stock.map(x => x.group))].sort();
    AM.modal(`
      <h3>Edit ${esc(s.id)}</h3>
      <div class="grid2">
        <label class="fld">Name<input id="mName" value="${esc(s.name || '')}" autocomplete="off"></label>
        <label class="fld">Group<select id="mGroup">${groups.map(g => `<option ${g === s.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}<option value="__new">+ A new group</option></select></label>
        <label class="fld" id="mNewGroupWrap" style="display:none">New group<input id="mNewGroup" autocomplete="off" placeholder="PPE - gloves"></label>
        <label class="fld">Pulled by<select id="mUnit">${unitOptions(s.uom)}</select>
          <span class="fld-note">What one scan takes off the shelf. It prints large on the sticker.</span></label>
        <label class="fld">How many in one<input id="mPack" type="number" min="0" step="1" value="${s.packSize ? esc(s.packSize) : ''}" placeholder="only for a box or case of separate things">
          <span class="fld-note">A box of 100 gloves is 100. Leave empty for a roll, a jug, or a single.</span></label>
        <label class="fld">Opens into<input id="mInto" value="${esc(s.opensInto || '')}" autocomplete="off" placeholder="tag of the single, like CON-08">
          <span class="fld-note">Only for a box that is also sold one at a time on its own sticker. The box then comes off the single's count: one box scanned is "how many in one" singles.</span></label>
        <label class="fld">Where it sits<input id="mShelf" value="${esc(s.shelf || '')}" autocomplete="off" placeholder="Bay 3, top shelf"></label>
        <label class="fld">JobTread budget line<input id="mBudget" list="budgetLines" value="${esc(s.budgetLine || '')}" autocomplete="off" placeholder="Poly, 6 mil, roll">
          <span class="fld-note">The line on a job's budget this is costed against, worded exactly as it is in JobTread. Used by the job cost report.</span></label>
        <datalist id="budgetLines">${[...new Set(S.catalog.stock.map(x => x.budgetLine).filter(Boolean))].sort().map(b => `<option value="${esc(b)}">`).join('')}</datalist>
        <label class="fld">Tag<input id="mTag" value="${esc(s.id)}" autocomplete="off" ${fresh ? '' : 'disabled'}></label>
        <label class="fld">Price paid for one ${esc(AM.uomWord(s.uom, 1))}<input id="mPrice" type="number" min="0" step="0.01" value="${s.price != null ? esc(s.price) : ''}" placeholder="before GST">
          <span class="fld-note">What A&amp;M paid for what one scan takes off the shelf (one ${esc(AM.uomWord(s.uom, 1))}), before GST. Every scan out costs the job at this. ${s.vendor ? 'Now from ' + esc(s.vendor) + '. ' : ''}A delivery entered with Arrived or a packing slip sets it too.</span></label>
        <label class="fld chk-fld"><input id="mTool" type="checkbox" ${AM.isTool(s) ? 'checked' : ''}> Comes back, it is a tool
          <span class="fld-note">Brooms, dust pans, shovels. Teardown flags it when fewer come back than went out.</span></label>
      </div>
      <label class="fld chk-fld" id="mRecostWrap" style="display:none"><input id="mRecost" type="checkbox" checked> Also re-cost what already went out at the old price
        <span class="fld-note">Fixes the job costs for jobs this went out on at the wrong price.</span></label>
      <label class="fld">Notes<input id="mNotes" value="${esc(s.notes || '')}" autocomplete="off"></label>
      ${fresh ? '' : `<details><summary class="muted small">Recent entries on ${esc(s.id)} (remove a count or a return entered by mistake)</summary>
        ${entryList(S.events.filter(e => e.itemId === s.id || (e.itemId && S.catalog.stock.some(b => b.id === e.itemId && b.opensInto === s.id))), 40)}</details>`}
      <p class="muted small">${fresh
        ? 'Nothing has been counted or pulled against this tag yet, so it can still change. If you change it, print a new sticker and throw the old one away.'
        : 'This line has counts or pulls against its tag, so the tag stays as it is. Everything else can change.'}</p>
      ${fresh ? '' : '<p class="muted small">Changing what it is pulled by does not change the counts already taken. Count it again after you change the unit.</p>'}
      <p class="bad small" id="mWarn"></p>
      <div class="row">
        <button class="btn" id="mSave">Save</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
        ${fresh ? '<button class="btn-ghost bad" id="mRemove">Take it off the list</button>' : ''}
      </div>`, el => {
      const v = k => $('#' + k, el).value.trim();
      const gSel = $('#mGroup', el), gWrap = $('#mNewGroupWrap', el);
      const pr = $('#mPrice', el), rw = $('#mRecostWrap', el);
      pr.oninput = () => { rw.style.display = s.price != null && pr.value !== '' && Number(pr.value) !== Number(s.price) ? '' : 'none'; };
      gSel.onchange = () => { gWrap.style.display = gSel.value === '__new' ? '' : 'none'; if (gSel.value === '__new') $('#mNewGroup', el).focus(); };
      wireEntryFixes(el);
      $('#mSave', el).onclick = async () => {
        const warn = $('#mWarn', el);
        const name = v('mName');
        const group = gSel.value === '__new' ? v('mNewGroup') : gSel.value;
        /* Only a tag the person actually changed is cleaned up and used. The
           supplier codes on the list (ANSL37-145-10) are not in the house form,
           and tidying an untouched one would quietly retag the line. */
        const tag = fresh && v('mTag') !== s.id ? cleanTag(v('mTag')) : s.id;
        const pack = v('mPack') === '' ? null : parseInt(v('mPack'), 10);
        if (!name) { warn.textContent = 'It needs a name.'; return; }
        if (!group) { warn.textContent = 'Pick a group, or type the new one.'; return; }
        if (pack != null && !(pack > 0)) { warn.textContent = 'How many in one is a whole number, or leave it empty.'; return; }
        const into = cleanTag(v('mInto'));
        if (into) {
          const t = S.catalog.stock.find(x => x.id === into);
          if (!t) { warn.textContent = `There is no material tagged ${into}.`; return; }
          if (into === s.id) { warn.textContent = 'A box cannot open into itself.'; return; }
          if (t.opensInto) { warn.textContent = `${into} is itself a box. Pick the single.`; return; }
          if (!(pack > 1)) { warn.textContent = 'Fill in how many in one (18 for a box of 18 rolls) so the app knows how many singles one box is.'; return; }
          if (S.catalog.stock.some(x => x.opensInto === s.id)) { warn.textContent = `Another box opens into ${s.id}, so it has to stay a single.`; return; }
        }
        if (tag !== s.id && !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(tag)) { warn.textContent = 'A tag is letters and numbers with a hyphen, like GLV-04.'; return; }
        if (tag !== s.id && takenIds().has(tag)) { warn.textContent = tag + ' is already taken, or was used once and removed. Pick another.'; return; }
        const twin = S.catalog.stock.find(x => x.id !== s.id && String(x.name || '').trim().toLowerCase() === name.toLowerCase() && x.group === group);
        if (twin) { warn.textContent = `${twin.id} in ${group} already has that name. Two lines with one name get pulled from the wrong one.`; return; }
        const priceTxt = v('mPrice');
        const price = priceTxt === '' ? null : Math.round(parseFloat(priceTxt) * 100) / 100;
        if (priceTxt !== '' && !(price >= 0)) { warn.textContent = 'The price is a number, like 12.50, or leave it empty.'; return; }
        const changes = { name, group, uom: $('#mUnit', el).value, shelf: v('mShelf'), notes: v('mNotes'), budgetLine: v('mBudget'),
          editedBy: S.me || '', editedAt: AM.nowISO() };
        /* Jen, 14 Dec: "How do I edit pricing?" Price is set here now, with a
           log of who changed it from what. Re-costing what already went out
           at the old price is offered (BAG-11 went out at a case price). */
        if (price !== (s.price == null ? null : Number(s.price))) {
          changes.price = price;
          changes.priceLog = (s.priceLog || []).concat([{ at: AM.nowISO(), by: S.me || '', from: s.price == null ? null : Number(s.price), to: price, how: 'edited' }]);
          if (s.price != null && price != null && $('#mRecost', el).checked) {
            changes.priceFixes = (s.priceFixes || []).concat([{ from: Number(s.price), to: price, at: AM.nowISO(), by: S.me || '' }]);
          }
        }
        const toolNow = $('#mTool', el).checked;
        if (toolNow !== AM.isTool(s)) changes.tool = toolNow;
        if (pack != null) changes.packSize = pack; else delete s.packSize;
        if (into) changes.opensInto = into; else delete s.opensInto;
        if (tag === s.id) {
          Object.assign(s, changes);
        } else {
          const moved = { ...s, ...changes, id: tag, retaggedFrom: s.id };
          S.catalog.stock = S.catalog.stock.filter(x => x.id !== s.id);
          S.catalog.stock.push(moved);
          AM.markDeleted('stock', s.id);
        }
        await AM.saveCatalog();
        AM.closeModal();
        AM.toast(tag === s.id ? `${name} saved.` : `${s.id} is now ${tag}. Print its new sticker.`);
        AM.render();
      };
      const rm = $('#mRemove', el);
      if (rm) rm.onclick = async () => {
        if (rm.dataset.sure !== '1') {
          rm.dataset.sure = '1';
          rm.textContent = `Yes, take ${s.id} off the list`;
          $('#mWarn', el).textContent = 'Only for a line added by mistake, like a double entry. Tap again to confirm.';
          return;
        }
        S.catalog.stock = S.catalog.stock.filter(x => x.id !== s.id);
        AM.markDeleted('stock', s.id);
        await AM.saveCatalog();
        AM.closeModal();
        AM.toast(`${s.id} is off the list.`);
        AM.render();
      };
    });
  }
  AM.editMaterial = editMaterial;

  AM.after['#/gear'] = function () {
    $$('.gEdit').forEach(b => b.onclick = () => editMachine(b.dataset.id));
    $$('.grp-fold[data-g]').forEach(f => f.addEventListener('toggle', () => {
      if ($('#gq') && $('#gq').value.trim()) return;   // the filter opens groups itself
      if (f.open) gearOpen.add(f.dataset.g); else gearOpen.delete(f.dataset.g);
    }));
    const dl = $('#gDl'); if (dl) dl.onclick = () => {
      const blob = new Blob(['﻿' + gearCSV()], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'A&M equipment ' + AM.dayISO() + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      AM.toast('Downloaded. Open it in Excel.');
    };
    const all = $('#gAll');
    if (all) all.onclick = () => {
      const folds = $$('.grp-fold');
      const anyShut = folds.some(f => !f.open);
      folds.forEach(f => { f.open = anyShut; });
      all.textContent = anyShut ? 'Close every group' : 'Open every group';
    };
    const q = $('#gq');
    if (q) q.oninput = e => {
      const t = e.target.value.trim().toLowerCase();
      $$('tr[data-name]').forEach(tr => { tr.style.display = !t || tr.dataset.name.includes(t) ? '' : 'none'; });
      $$('.grp-fold').forEach(f => {
        if (!t) { f.open = false; f.style.display = ''; return; }
        const hits = [...f.querySelectorAll('tr[data-name]')].filter(tr => tr.style.display !== 'none').length;
        f.style.display = hits ? '' : 'none';
        f.open = hits > 0;
      });
    };
  };

  /* ---------------------------------------------------------------- jobs --- */

  /* Ninety jobs open at once is a normal week here. Ninety full panels down one
     page is not a screen anybody can use, so this is a list you can run your eye
     down, and a job opens where it sits when you want the detail on it. */
  let jobQuery = '';
  let jobOpen = null;
  let jobsShowClosed = false;

  AM.screens['#/jobs'] = function () {
    const d = AM.derive();
    let jobs = (S.catalog.jobs || []).slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    /* Finished: closed on the job, or a demob finalized in the log with
       nothing sent out after (Jen, 14 Dec: Gorman Willa). Merged copies are
       left out; they read as the job they were merged into. */
    jobs = jobs.filter(j => !j.mergedInto);
    const done = j => !!j.closed || d.demobbed.has(j.id);
    const closedCount = jobs.filter(done).length;
    const t = jobQuery.trim().toLowerCase();
    /* Typing searches open and finished jobs alike, so a job finished
       yesterday is found by its name without pressing Past jobs first. */
    if (!jobsShowClosed && !t) jobs = jobs.filter(j => !done(j));
    if (t) jobs = jobs.filter(j => ((j.number || '') + ' ' + (j.name || '') + ' ' + (j.address || '') + ' ' + (j.client || '') + ' ' + (j.jt && j.jt.status || '')).toLowerCase().includes(t))
      .sort((a, b) => done(a) - done(b));

    return `
    <div class="wrap wide">
      <div class="panel">
        <div class="panel-head">
          <div><h2>Jobs</h2>
          <p class="muted">Tap a job to see what went out against it, what came back, what it used, how that compares to the estimate, and the cost summary.</p></div>
          <button class="btn" id="jShowClosed">${jobsShowClosed ? 'Hide finished jobs' : `Past jobs (${closedCount} finished)`}</button>
        </div>
        <input id="jq" class="search" placeholder="Job number, street or name" value="${esc(jobQuery)}" autocomplete="off">
        <div class="muted small pad-y">${jobs.length} job${jobs.length === 1 ? '' : 's'}${t ? ' matching, open and finished' : jobsShowClosed ? ', open and finished' : ' open'}. A job finalized at teardown moves to Past jobs. It keeps everything, so it can be looked up long after it was closed.</div>
        ${jobs.length ? jobs.map(j => {
          const still = (d.outstanding.get(j.id) || []).length;
          const ph = window.SOP.phase(j.division, j.phase);
          const open = jobOpen === j.id;
          return `<div class="job-fold ${open ? 'open' : ''}">
            <button class="job-head" data-id="${esc(j.id)}">
              <div><strong>${esc(jobLabel(j.id))}</strong>
                <div class="muted small">${esc(j.address || '')}${ph ? ' · ' + esc(ph.name) : ''}${done(j) ? ' · finished ' + esc(fmtWhen(j.closed && j.closed !== true ? j.closed : (d.demobbed.get(j.id) || {}).at)) : ''}</div></div>
              <div class="job-count ${still ? 'has' : ''}">${still ? still + ' out' : 'clear'}</div>
            </button>
            ${open ? jobPanel(j, d) : ''}
          </div>`;
        }).join('') : '<p class="muted">Nothing matches that.</p>'}
      </div>
    </div>`;
  };

  /* Matching an estimator's words to a shelf item. Deliberately shy: a wrong
     match puts the wrong material on a van, while no match just leaves a line
     of words that a human reads perfectly well. */
  const STOPW = new Set(['the', 'and', 'of', 'for', 'with', 'ea', 'each', 'box', 'case', 'pk', 'pack', 'per']);
  const wordsOf = t => new Set(String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(x => x && !STOPW.has(x)));
  function matchShelf(name) {
    const a = wordsOf(name);
    if (!a.size) return null;
    let best = null, score = 0;
    for (const s of S.catalog.stock) {
      const b = wordsOf(s.name + ' ' + (s.group || ''));
      let inter = 0;
      a.forEach(w => { if (b.has(w)) inter++; });
      if (!inter) continue;
      const sc = inter / new Set([...a, ...b]).size;
      if (sc > score) { score = sc; best = s; }
    }
    return score >= 0.5 ? best.id : null;
  }
  AM.matchShelf = matchShelf;

  /* WHERE EVERY DOLLAR ON THESE SCREENS CAME FROM, SAID ON THE SCREEN ITSELF
     This was asked directly, and it is the right question to ask of any figure
     an app puts in front of you: is this real, or did the software make it up.
     Answering it in a conversation answers it once. Answering it here answers
     it for whoever opens the screen next, including the person who has to say
     the number out loud to a client.

     Both sources are A&M's own documents. Nothing here is a market rate, an
     industry average, or a figure the app invented. The counts are read off the
     live shelf list rather than written down, so the sentence cannot go stale
     as prices get filled in. */
  function priceSource() {
    const stock = (S.catalog.stock || []);
    const priced = stock.filter(x => x.price != null && x.price !== '').length;
    const quoted = stock.filter(x => Array.isArray(x.prices) && x.prices.length).length;
    return AM.why(
      'Every price is one A&M has actually paid or been quoted, off two of A&M’s own documents. ' +
      'The first is the Master Equipment and Inventory List built 26 August 2026: its Last Unit Price column was read line by line off all 68 Hazmasters and Wesco invoices in the Drive receipts folder, invoice 6852216 through 7163524, April 2024 to July 2026, and that workbook keeps every one of those invoice lines on its own tab as the audit trail. ' +
      'The second is the estimators’ Material Price List dated 17 July 2026, which carries a quote from each supplier for the same item. ' + quoted + ' lines on the shelf have that full supplier comparison behind them, and the price used is the one A&M actually buys at, with the supplier named on the line. ' +
      'Of ' + stock.length + ' lines on the shelf, ' + priced + ' carry a price and ' + (stock.length - priced) + ' do not. The ones that do not are left out of every total and flagged, rather than guessed at. ' +
      'A price corrects itself from then on whenever a delivery is entered with what it cost, so none of this depends on the spreadsheets once the shop is receiving through the app. ' +
      'One number in the app is not real, and it is in no total: the cost of a filter certificate test, which ships as a placeholder and is labelled as a guess until somebody sets the real rate in Settings. Equipment days and waste bags are counted and never turned into money, because those rates do not live in this app.',
      'Is this real data? Where these prices come from'
    );
  }

  /* SHOP MATERIAL COST FOR THE BUDGET (Jen, 11 Dec 2026)
     Worked out in jobcalc.js, the same code the server uses for the report the
     job costing skill reads (/api/jobcost). Issued is costed when it went
     out, returned is credited at that same cost, and net used is what the job
     used. Marked final when the demob is finalized, with the date and who.
     Until then it is "so far, not final", which is what a time and materials
     progress bill can use: returns after that get credited on the next bill. */
  function jobCostPanel(j) {
    if (!AM.calc) return '';
    const c = AM.calc.jobCost(S.catalog, S.events, j.id);
    if (!c.lines.length) return c.disposal && c.disposal.anyBags ? disposalPanel(c) : '';
    return `<h4 class="grp">Shop material cost for the budget</h4>
      <p class="${c.final ? '' : 'warn-text'}"><strong>${c.final
        ? `Final. Checked in at teardown ${esc(fmtWhen(c.finalAt))}${c.finalBy ? ' by ' + esc(c.finalBy) : ''}.`
        : 'Not final. These are the numbers so far, until the demob is finalized.'}</strong></p>
      <p class="muted small">Issued is what went out at the cost it went out at. Returned is what came back to the shelf, credited at the same cost. Net used is issued less returned, and is what the job used${c.final ? '' : ' so far'}. Before GST. Shop stock was paid for when it was bought, so this is for the job's budget only, not a bill to enter in QuickBooks.</p>
      ${c.flags.noCost.length ? `<div class="jc-flag"><strong>No cost loaded:</strong> ${c.flags.noCost.map(x => esc(x.name) + ' (' + esc(x.itemId) + ')').join(', ')}. Fill in the price on Materials (Arrived, or Edit) and this costs itself.</div>` : ''}
      ${c.flags.notMatched.length ? `<div class="jc-flag"><strong>Not matched to a budget line:</strong> ${c.flags.notMatched.length} item${c.flags.notMatched.length === 1 ? '' : 's'}. Set the JobTread budget line on Materials, Edit.</div>` : ''}
      ${c.flags.priceToday.length ? `<p class="muted small">${c.flags.priceToday.length} item${c.flags.priceToday.length === 1 ? ' went' : 's went'} out before costs were recorded on the scan (11 Dec), so ${c.flags.priceToday.length === 1 ? 'it uses' : 'they use'} today's price.</p>` : ''}
      <table class="tbl jc-tbl"><thead><tr><th>Budget line</th><th class="n">Issued</th><th class="n">Returned</th><th class="n">Net used</th></tr></thead><tbody>
        ${c.budgetLines.map(g => `<tr class="${g.matched ? '' : 'low'}"><td><strong>${esc(g.budgetLine)}</strong>${g.noCost ? ' <span class="tag warn">cost missing</span>' : ''}</td>
          <td class="n">${money(g.issuedCost)}</td><td class="n">${money(g.returnedCost)}</td><td class="n"><b>${money(g.netCost)}</b></td></tr>`).join('')}
        <tr><td><strong>Total</strong></td><td class="n">${money(c.totals.issuedCost)}</td><td class="n">${money(c.totals.returnedCost)}</td><td class="n"><b>${money(c.totals.netCost)}</b></td></tr>
      </tbody></table>
      <details><summary class="muted small">Item by item</summary>
      <table class="tbl jc-tbl"><thead><tr><th>Item</th><th class="n">Issued</th><th class="n">Returned</th><th class="n">Net used</th><th class="n">Each</th><th class="n">Net cost</th></tr></thead><tbody>
        ${c.lines.map(l => `<tr><td>${esc(l.name)}<div class="line-id">${esc(l.itemId)}${l.budgetLine ? ' · ' + esc(l.budgetLine) : ''}</div></td>
          <td class="n">${esc(qty(l.issued))}</td><td class="n">${esc(qty(l.returned))}</td><td class="n">${esc(qty(l.net))}</td>
          <td class="n">${l.noCost ? '<span class="bad-text">none</span>' : money(l.unitCost)}</td><td class="n">${money(l.netCost)}</td></tr>`).join('')}
      </tbody></table></details>
      ${c.disposal && c.disposal.anyBags ? disposalPanel(c) : ''}
      <button class="btn-ghost jc-dl" data-id="${esc(j.id)}">Download the cost report</button>`;
  }

  /* DISPOSAL SHARE (Jen, 16 Dec). The job's share of the shop bin, by waste
     type, beside the material. Final at teardown the same way. For the
     budget, not a bill: no job gets its own bin bill. */
  function disposalPanel(c) {
    const d = c.disposal;
    const name = k => k === 'clean' ? 'Clean demo' : 'Asbestos';
    const rows = ['asbestos', 'clean'].map(k => ({ k, x: d.streams[k] })).filter(r => r.x.bags > 0 || r.x.siteLoads);
    return `<h4 class="grp">Disposal share for the budget</h4>
      <p class="${c.final ? '' : 'warn-text'}"><strong>${c.final ? 'Final, with the material.' : 'Not final. Bags logged so far, until the demob is finalized.'}</strong></p>
      <p class="muted small">Bags that came back to the shop bin, divided by the bags in a full bin, times what a full bin costs to haul. Before GST. A share of the shop bin, for the budget, not a bill to enter.</p>
      ${d.missing.length ? `<div class="jc-flag"><strong>Bin not set:</strong> ${d.missing.map(name).join(' and ')}. Set what a full bin costs and how many bags fill it in <a href="#/bins">Waste bins</a> and this costs itself.</div>` : ''}
      <table class="tbl jc-tbl"><thead><tr><th>Waste type</th><th class="n">Bags to shop bin</th><th class="n">Part of a bin</th><th class="n">Full bin</th><th class="n">Share</th></tr></thead><tbody>
        ${rows.map(({ k, x }) => `<tr><td><strong>${name(k)}</strong>${x.heavyBags && x.heavyAs !== 1 ? `<div class="line-id">${esc(qty(x.heavyBags))} heavy, counted as ${esc(qty(x.heavyAs))} each</div>` : ''}${x.siteLoads ? `<div class="line-id">${esc(qty(x.siteBags))} bags into the bin on site, left out (that bill goes on the job)</div>` : ''}</td>
          <td class="n">${esc(qty(x.bags))}</td><td class="n">${x.binShare != null ? Math.round(x.binShare * 1000) / 10 + '%' : '—'}</td>
          <td class="n">${x.set ? money(x.binCost) + '<div class="line-id">' + esc(qty(x.bagsPerBin)) + ' bags</div>' : '<span class="bad-text">not set</span>'}</td>
          <td class="n"><b>${x.share != null ? money(x.share) : '—'}</b></td></tr>`).join('')}
        <tr><td><strong>Total</strong></td><td></td><td></td><td></td><td class="n"><b>${money(d.total)}</b></td></tr>
      </tbody></table>`;
  }

  function jobCostCSV(j) {
    const c = AM.calc.jobCost(S.catalog, S.events, j.id);
    const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [['Job', AM.jobLabel(j.id)], ['Status', c.final ? 'final ' + (c.finalAt || '').slice(0, 10) + ' ' + (c.finalBy || '') : 'not final, so far'], []]
      .map(r => r.map(cell).join(','));
    lines.push(['Budget line', 'Item', 'Tag', 'Issued', 'Returned', 'Net used', 'Unit cost', 'Issued cost', 'Returned cost', 'Net cost', 'Flag'].map(cell).join(','));
    for (const l of c.lines) lines.push([l.budgetLine || '(not matched)', l.name, l.itemId, l.issued, l.returned, l.net, l.unitCost, l.issuedCost, l.returnedCost, l.netCost,
      l.noCost ? 'no cost loaded' : l.priceToday ? "today's price" : ''].map(cell).join(','));
    lines.push(['Total', '', '', '', '', '', '', c.totals.issuedCost, c.totals.returnedCost, c.totals.netCost, ''].map(cell).join(','));
    if (c.disposal && c.disposal.anyBags) {
      lines.push('');
      lines.push(['Disposal share', 'Waste type', 'Bags to shop bin', 'Bags into a bin on site', 'Bags in a full bin', 'Full bin cost', 'Share', c.final ? 'final' : 'not final'].map(cell).join(','));
      for (const k of ['asbestos', 'clean']) {
        const x = c.disposal.streams[k];
        if (!(x.bags > 0) && !x.siteLoads) continue;
        lines.push(['', k === 'clean' ? 'Clean demo' : 'Asbestos', x.bags, x.siteBags, x.bagsPerBin || '', x.binCost || '', x.share == null ? 'bin not set' : x.share, ''].map(cell).join(','));
      }
      lines.push(['', 'Total', '', '', '', '', c.disposal.total, ''].map(cell).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Job cost ' + String(j.number || j.id).replace(/[^A-Za-z0-9 -]/g, '') + ' ' + AM.dayISO() + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* FIXING AN ENTRY (Jen, 14 Dec)
     "How do we delete or edit a return, a pull or a count when something was
     entered wrong?" An entry is never rubbed out of the log. Remove writes a
     VOID that names it, with who and why, and every count, job line and cost
     reads without it. Put back undoes that. To change a number, remove the
     wrong entry and enter it again the right way. Office only. */
  const FIXABLE = new Set(['ISSUE', 'RETURN', 'CONSUME', 'TRANSFER', 'COUNT', 'RECEIVE', 'PULL', 'WASTE', 'DEMOB', 'WASTE_NONE', 'STOCK_CHECK', 'MISSING', 'FOUND']);
  function entryList(events, limit) {
    const voided = AM.calc ? AM.calc.voidState(S.events) : new Map();
    const list = events.filter(e => FIXABLE.has(e.type)).slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit || 200);
    if (!list.length) return '<p class="muted small">Nothing entered yet.</p>';
    return `<table class="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th></th></tr></thead><tbody>
      ${list.map(e => {
        const v = voided.get(e.id);
        return `<tr class="${v ? 'ev-void' : ''}"><td class="nowrap small">${esc(fmtWhen(e.at))}</td><td class="small">${esc(e.by || '')}</td>
          <td class="small">${esc(describe(e))}${v ? `<div class="line-id">taken out by ${esc(v.by)} ${esc(fmtWhen(v.at))}${v.reason ? ': ' + esc(v.reason) : ''}</div>` : ''}</td>
          <td class="nowrap"><button class="btn-ghost ev-fix" data-ev="${esc(e.id)}" data-act="${v ? 'put' : 'void'}">${v ? 'Put back' : 'Remove'}</button></td></tr>`;
      }).join('')}</tbody></table>`;
  }
  function wireEntryFixes(root) {
    $$('.ev-fix', root || document).forEach(b => b.onclick = () => {
      const e = S.events.find(x => x.id === b.dataset.ev);
      if (!e) return;
      if (b.dataset.act === 'put') {
        AM.record({ type: 'UNVOID', targetId: e.id }).then(() => { AM.toast('Put back.'); AM.render(); });
        return;
      }
      AM.modal(`
        <h3>Remove this entry?</h3>
        <p><strong>${esc(describe(e))}</strong></p>
        <p class="muted small">${esc(e.by || 'someone')}, ${esc(fmtWhen(e.at))}. Every count, job line and cost is worked out again without it. It stays in the history, struck through, and can be put back.</p>
        <label class="fld">Why<input id="evWhy" placeholder="went out before the app, never scanned out" autocomplete="off"></label>
        <p class="bad small" id="evWarn"></p>
        <div class="row"><button class="btn" id="evGo">Remove it</button><button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#evGo', el).onclick = async () => {
          const why = $('#evWhy', el).value.trim();
          if (!why) { $('#evWarn', el).textContent = 'Say why, so whoever looks later knows.'; return; }
          await AM.record({ type: 'VOID', targetId: e.id, targetType: e.type, jobId: e.jobId || e.toJobId || null, itemId: e.itemId || null, reason: why });
          AM.closeModal();
          AM.toast('Removed. The counts are worked out without it.');
          AM.render();
        };
        setTimeout(() => { const i = $('#evWhy', el); if (i) i.focus(); }, 60);
      });
    });
  }
  AM.wireEntryFixes = wireEntryFixes;

  /* What is on site right now (Jen, 14 Dec: "the office doesn't seem to show
     the equipment that's still on site"). Machines by unit number, then
     materials still out. */
  function onSiteNow(j, d) {
    const units = S.catalog.units.filter(u => { const a = d.unitAt.get(u.id); return a && a.where === 'job' && a.jobId === j.id; });
    const stock = (d.outstanding.get(j.id) || []).filter(r => d.stockById.has(r.id));
    if (!units.length && !stock.length) return '<h4 class="grp">On site right now</h4><p class="muted small">Nothing. Every machine and material that went out has been checked in or marked used.</p>';
    return `<h4 class="grp">On site right now</h4>
      <table class="tbl"><tbody>
        ${units.map(u => { const a = d.unitAt.get(u.id); return `<tr><td><strong>${esc(u.name)} ${esc(u.unitNo || '')}</strong><div class="line-id">${esc(u.id)}</div></td><td class="small">machine, there since ${esc(fmtWhen(a.at))}${a.by ? ' · sent by ' + esc(a.by) : ''}</td></tr>`; }).join('')}
        ${stock.map(r => { const it = d.stockById.get(r.id); return `<tr><td><strong>${esc(it.name)}</strong><div class="line-id">${esc(r.id)}</div></td><td class="small">${esc(AM.qtyLabel(it, r.still))} still out</td></tr>`; }).join('')}
      </tbody></table>`;
  }

  function jobPanel(j, d) {
    const rows = [...(d.jobLoad.get(j.id) || new Map()).values()];
    const still = (d.outstanding.get(j.id) || []).length;
    const w = d.waste.get(j.id) || { bags: 0, trailers: 0 };
    const asb = w.asbestos || { bags: w.bags, trailers: w.trailers };
    const cln = w.clean || { bags: 0, trailers: 0 };
    const bagsPerBin = (AM.calc && AM.calc.binSettings(S.catalog, 'asbestos').bagsPerBin) || (S.catalog.settings && S.catalog.settings.bagsPerBin) || 600;
    const ph = window.SOP.phase(j.division, j.phase);
    const cont = window.SOP.containment[String(j.containment)];
    const type3 = j.division !== 'restoration' && String(j.containment) === '3';

  /* WHAT THE MONEY ON THIS SCREEN IS, AND WHERE IT COMES FROM
       "Materials used" used to sit in a row of tiles next to a bare count and a
       bag tally, so a dollar figure, a day count and a number of bags all read
       as the same kind of thing, and the summary underneath then repeated some
       of them back as text. It was asked, fairly, where the number came from.

       It is: for every shelf line on this job, the amount that did not come
       back, multiplied by the last price A&M paid for it. Nothing else feeds
       it. Equipment is counted in days and disposal in bags, and neither is
       turned into money, because the rate for those does not live in this app.
       Only what can honestly be priced is allowed in the money column, and
       everything else is stated as what it is and labelled as such.

       "Did not come back" is split now, because the two halves mean different
       things. What a crew marked as used up is spent. What is still standing on
       the site is not spent, and may well come home on the next load. */
    let usedCost = 0, atRiskCost = 0, equipmentDays = 0, overLines = 0;
    const usedRows = [];
    const unitsOnJob = [];
    for (const l of rows) {
      const s = d.stockById.get(l.id);
      if (!s) continue;
      /* Read through the one rule that decides what a job's line means, not off
         the raw sums. A line could say a quarter of a box came back AND the
         whole box was used, which is a box and a quarter out of a box, and this
         column then charged the job for the quarter that was sitting on the
         shelf. What went back on the shelf is the half the shop count
         corroborates, so it stands, and what a job can be charged is capped at
         what actually left and stayed gone. */
      const st = AM.settled(l);
      const stillOut = st.still;
      const used = st.used;
      if (st.over > 0.0001) overLines++;
      if (used <= 0.0001 && stillOut <= 0.0001) continue;
      const price = s.price || 0;
      usedCost += used * price;
      atRiskCost += stillOut * price;
      usedRows.push({ s, used, stillOut, back: st.back, out: st.out, price,
                      cost: used * price, priced: !!s.price, over: st.over });
    }
    usedRows.sort((a, b) => b.cost - a.cost || b.used - a.used);
    const usedLines = usedRows.filter(r => r.used > 0.0001);
    const unpriced = usedLines.filter(r => !r.priced).length;

    // Equipment days: every deployment on this job, counted from when it landed.
    for (const u of S.catalog.units) {
      const a = d.unitAt.get(u.id);
      if (a && a.jobId === j.id && a.where === 'job') {
        equipmentDays += Math.max(1, AM.daysBetween(a.at, new Date()));
        unitsOnJob.push(u);
      }
    }
    const dopOwed = window.SOP.dopOwed(j, unitsOnJob, S.catalog.settings || {});

    // The manual's own pre-mobilization checklist, and how much of it is true.
    const pmItems = window.SOP.preMob.filter(i => i.appliesTo === 'all' || (i.appliesTo === 'type3' && type3));
    const pmDone = pmItems.filter(i => j.preMob && j.preMob[i.id]).length;

    /* The one number on this screen A&M has not supplied. It ships as 50 so the
       arithmetic has something to run on, and until somebody confirms it that is
       a guess wearing a dollar sign. It is shown, labelled, and kept out of the
       total, because a placeholder folded silently into a figure somebody quotes
       to a client is worse than no figure at all. */
    const dopEach = (S.catalog.settings || {}).dopCostPerUnit || 50;
    const dopConfirmed = !!(S.catalog.settings || {}).dopCostConfirmed;
    const moneyTotal = usedCost + dopOwed.cost;
    const bags = asb.bags + cln.bags;

    return `<div class="job-panel ${still ? 'open' : ''}">
      <div class="jp-head">
        <h3>${esc(jobLabel(j.id))} ${j.jobtreadId ? '<span class="tag ok">linked</span>' : '<span class="tag warn">not in JobTread yet</span>'}</h3>
        <div class="muted small">${esc(j.address || 'no address on this job')} &middot; started ${esc(fmtWhen(j.createdAt))}${j.closed ? ' &middot; closed ' + esc(fmtWhen(j.closed)) : ''}</div>
        <div class="muted small">${ph ? esc(ph.id + ' ' + ph.name) : 'no phase set'}${cont && j.division !== 'restoration' ? ' &middot; ' + esc(cont.name) : ''}${j.division === 'restoration' ? ' &middot; restoration' : ''}${j.areaSqFt ? ' &middot; ' + esc(String(j.areaSqFt)) + ' sq ft' : ''}</div>
        <div class="muted small">Before it left the shop: ${pmDone} of ${pmItems.length} confirmed${pmDone < pmItems.length ? ', <span class="bad">' + (pmItems.length - pmDone) + ' not</span>' : ''}${j.mobDate ? ' &middot; mobilized ' + esc(j.mobDate) : ''}${j.expectedReturn ? ' &middot; gear due back ' + esc(j.expectedReturn) : ''}</div>
      </div>

      <div class="jp-figs">
        <div class="jp-fig money">
          <span class="jp-k">${money(usedCost)}</span>
          <span class="jp-l">materials used up</span>
          <span class="jp-n">what did not come back, at the last price paid</span>
        </div>
        <div class="jp-fig ${still ? 'warn' : ''}">
          <span class="jp-k">${still}</span>
          <span class="jp-l">${still === 1 ? 'line still on site' : 'lines still on site'}</span>
          <span class="jp-n">${still ? money(atRiskCost) + ' of stock not back yet' : 'everything is accounted for'}</span>
        </div>
        <div class="jp-fig">
          <span class="jp-k">${equipmentDays}</span>
          <span class="jp-l">${equipmentDays === 1 ? 'equipment day' : 'equipment days'}</span>
          <span class="jp-n">${unitsOnJob.length ? unitsOnJob.length + ' machine' + (unitsOnJob.length === 1 ? '' : 's') + ' running now' : 'no machines on site'}</span>
        </div>
        <div class="jp-fig">
          <span class="jp-k">${bags}</span>
          <span class="jp-l">${bags === 1 ? 'bag of waste' : 'bags of waste'}</span>
          <span class="jp-n">${asb.bags} asbestos &middot; ${cln.bags} clean${bags ? ' &middot; ' + Math.round(bags / bagsPerBin * 100) + '% of a bin' : ''}</span>
        </div>
      </div>
      ${dopOwed.rounds > 1 ? `<p class="muted small">${esc(dopOwed.note)}</p>` : ''}

      ${onSiteNow(j, d)}

      ${jobCostPanel(j)}

      ${usedRows.length ? `<h4 class="grp">What this job used</h4>
      <p class="muted small">Everything off the shelf that did not come back on the truck. Used up is what a crew marked as spent, and it is the only part that becomes a cost. Still on site has not been checked in yet, so it is not counted against the job. Price each is the last price A&amp;M paid, off the master list.</p>
      ${priceSource()}
      ${overLines ? `<p class="muted small warn-text">${overLines} line${overLines === 1 ? '' : 's'} on this job ${overLines === 1 ? 'was' : 'were'} written off twice: more had been checked in and marked used than ever went out. The money column shows what the job can honestly be charged, which is capped at what actually left the shop and stayed gone. Opening &ldquo;Fix the count&rdquo; on the crew screen writes the correction into the history and clears the flag.</p>` : ''}
      <table class="tbl"><thead><tr>
        <th>Item</th><th class="n">Used up</th><th class="n">Still on site</th><th class="n">Price each</th><th class="n">Cost</th>
      </tr></thead><tbody>
        ${usedRows.map(r => `<tr class="${r.stillOut > 0.001 ? 'low' : ''}">
          <td><strong>${esc(r.s.name)}</strong><div class="line-id">${esc(r.s.id)} &middot; sold by the ${esc(AM.uomLabel(r.s, 1))}</div></td>
          <td class="n">${r.used > 0.0001 ? esc(AM.qtyLabel(r.s, r.used)) : '&mdash;'}</td>
          <td class="n ${r.stillOut > 0.001 ? 'bad' : ''}">${r.stillOut > 0.0001 ? esc(AM.qtyLabel(r.s, r.stillOut)) : '&mdash;'}</td>
          <td class="n">${r.priced ? money(r.price) : '<span class="muted">no price</span>'}</td>
          <td class="n">${r.used > 0.0001 && r.priced ? money(r.cost) : '&mdash;'}</td>
        </tr>`).join('')}
      </tbody><tfoot><tr><th colspan="4">Materials used up</th><th class="n">${money(usedCost)}</th></tr></tfoot></table>
      ${unpriced ? `<p class="muted small warn-text">${unpriced} line${unpriced === 1 ? ' has' : 's have'} no price on the master list, so ${unpriced === 1 ? 'it is' : 'they are'} not in that total. Put a price on ${unpriced === 1 ? 'it' : 'them'} on the Shelf screen and this figure corrects itself.</p>` : ''}`
      : '<p class="muted small">Nothing off the shelf has been used up on this job yet.</p>'}

      ${rows.length ? `<h4 class="grp">Everything that went out, and what came back</h4>
      <table class="tbl"><thead><tr><th>Item</th><th class="n">Out</th><th class="n">Back</th><th class="n">Used up</th><th class="n">Still out</th><th class="n">Typed in</th></tr></thead><tbody>
        ${rows.map(l => {
          const u = d.unitById.get(l.id);
          const s = d.stockById.get(l.id);
          const nm = u ? `${u.name} ${u.unitNo || ''}` : (s || {}).name || l.id;
          const st = AM.settled(l);
          const q = n => s ? AM.qtyLabel(s, n) : qty(n);
          return `<tr class="${st.still > 0.001 ? 'low' : ''}"><td><strong>${esc(nm)}</strong><div class="line-id">${esc(l.id)}</div>${st.over > 0.0001 ? `<div class="line-id warn-text">written off twice by ${esc(q(st.over))} — the crew can straighten it with "Fix the count"</div>` : ''}</td>
            <td class="n">${esc(q(st.out))}</td>
            <td class="n">${st.back > 0.001 ? esc(q(st.back)) : '&mdash;'}</td>
            <td class="n">${st.used > 0.001 ? esc(q(st.used)) : '&mdash;'}</td>
            <td class="n ${st.still > 0.001 ? 'bad' : ''}">${st.still > 0.001 ? esc(q(st.still)) : '&mdash;'}</td>
            <td class="n">${l.unscanned ? esc(qty(l.unscanned)) : ''}</td></tr>`;
        }).join('')}
      </tbody></table>` : '<p class="muted small">Nothing has gone out on this job yet.</p>'}

      ${j.pullList && j.pullList.length ? `<h4 class="grp">What the estimate said this job needs</h4>
      <p class="muted small">Read off the JobTread estimate${j.pullFrom ? ' (' + esc(j.pullFrom) + ')' : ''}${j.pullAt ? ', ' + esc(fmtWhen(j.pullAt)) : ''}. Lines matched to the shelf are counted against what actually went out. Lines that matched nothing are still shown, because a crew can read them.</p>
      <table class="tbl"><thead><tr><th>On the estimate</th><th class="n">Priced</th><th>On the shelf as</th><th class="n">Actually went out</th></tr></thead><tbody>
        ${j.pullList.map(l => {
          const line = l.itemId ? (d.jobLoad.get(j.id) || new Map()).get(l.itemId) : null;
          const went = line ? line.out : 0;
          const short = l.itemId && went + 0.001 < (l.qty || 0);
          return `<tr class="${short ? 'low' : ''}">
            <td><strong>${esc(l.name)}</strong></td>
            <td class="n">${qty(l.qty || 0)}${l.uom ? ' ' + esc(l.uom) : ''}</td>
            <td class="small">${l.itemId ? esc((d.stockById.get(l.itemId) || {}).name || l.itemId) : '<span class="muted">nothing matched</span>'}</td>
            <td class="n ${short ? 'bad' : ''}">${l.itemId ? qty(went) : ''}</td></tr>`;
        }).join('')}
      </tbody></table>` : ''}

      <h4 class="grp">Final cost summary, the part inventory owns</h4>
      <p class="muted small">Only what this app can put a real price against is in the money column. Equipment days and disposal are counted below rather than costed, because the rate for those does not live in here. Labour comes from elsewhere entirely.</p>
      ${priceSource()}
      <table class="tbl jp-cost"><tbody>
        <tr><td>Materials used up<div class="line-id">${usedLines.length} line${usedLines.length === 1 ? '' : 's'} off the shelf, priced from A&amp;M's own purchase history</div></td>
            <td class="n">${money(usedCost)}</td></tr>
        <tr class="${dopConfirmed ? '' : 'assumed'}"><td>Certificate testing<div class="line-id">${dopOwed.units} unit${dopOwed.units === 1 ? '' : 's'}${dopOwed.rounds > 1 ? ' over two rounds' : ''} at ${money(dopEach)} each${dopConfirmed ? '' : ' &mdash; <b>an assumed rate nobody has set</b>'}</div></td>
            <td class="n">${dopConfirmed ? money(dopOwed.cost) : '<span class="muted">' + money(dopOwed.cost) + '?</span>'}</td></tr>
        <tr class="jp-total"><th>Total inventory cost on this job${dopConfirmed ? '' : '<div class="line-id">materials only, until the test rate is confirmed</div>'}</th>
            <th class="n">${money(dopConfirmed ? moneyTotal : usedCost)}</th></tr>
      </tbody></table>
      ${dopConfirmed ? '' : `<p class="muted small warn-text">The ${money(dopEach)} per filter test is a placeholder that shipped with the app, not a number A&amp;M has given. It is kept out of the total until somebody sets the real one in <a href="#/setup">Settings</a>. Everything above it is priced from what A&amp;M actually paid.</p>`}

      <h4 class="grp">Counted, not costed</h4>
      <table class="tbl"><tbody>
        <tr><td>Equipment on site</td><td class="n">${equipmentDays} unit day${equipmentDays === 1 ? '' : 's'}</td></tr>
        <tr><td>Disposal, asbestos</td><td class="n">${asb.bags} bag${asb.bags === 1 ? '' : 's'}${asb.trailers ? ' &middot; ' + qty(asb.trailers) + ' trailer loads' : ''}</td></tr>
        <tr><td>Disposal, clean demolition</td><td class="n">${cln.bags} bag${cln.bags === 1 ? '' : 's'}${cln.trailers ? ' &middot; ' + qty(cln.trailers) + ' trailer loads' : ''}</td></tr>
        <tr><td>Stock still standing on site</td><td class="n">${still} line${still === 1 ? '' : 's'}${still ? ' &middot; ' + money(atRiskCost) + ' at risk' : ''}</td></tr>
        <tr><td class="muted">Labour</td><td class="n muted">comes from elsewhere</td></tr>
      </tbody></table>
      <p class="muted small">The manual's close-out package wants waste disposal manifests and a final cost summary showing labour, materials, equipment and disposal. Three of those four are above.</p>
      <div class="row">
        <button class="btn-ghost jclose" data-id="${esc(j.id)}" ${still ? 'disabled title="Something is still on this job"' : ''}>${j.closed ? 'Reopen' : 'Close the job'}</button>
        ${still ? `<span class="muted small">${still} thing${still === 1 ? '' : 's'} still out. A job does not close with company gear standing on it.</span>` : ''}
        ${!j.jobtreadId ? `<button class="btn-ghost jlink" data-id="${esc(j.id)}">Match it to a JobTread job</button>` : ''}
        ${j.jobtreadId ? `<button class="btn-ghost jest" data-id="${esc(j.id)}">${j.pullList ? 'Read the estimate again' : 'Pull the estimate from JobTread'}</button>` : ''}
        <button class="btn-ghost jphase" data-id="${esc(j.id)}">Move the phase</button>
        <button class="btn-ghost jdetail" data-id="${esc(j.id)}">Job detail and the pre-mob list</button>
        <button class="btn-ghost jmerge" data-id="${esc(j.id)}">Same job as another one</button>
      </div>
      ${(() => {
        const copies = (S.catalog.jobs || []).filter(x => x.mergedInto === j.id);
        return copies.length ? `<p class="muted small">Merged into this job: ${copies.map(x => esc((x.name || x.address || x.id) + ' (started ' + fmtWhen(x.createdAt) + (x.createdBy ? ' by ' + x.createdBy : '') + ')')).join(', ')}.</p>` : '';
      })()}
      <details class="jp-entries"><summary><strong>Every entry on this job</strong> <span class="muted small">remove one entered by mistake</span></summary>
        ${entryList(S.events.filter(e => {
          const ids = new Set([j.id, ...(S.catalog.jobs || []).filter(x => x.mergedInto === j.id).map(x => x.id)]);
          return ids.has(e.jobId) || ids.has(e.fromJobId) || ids.has(e.toJobId);
        }))}
      </details>
    </div>`;
  }

  AM.after['#/jobs'] = function () {
    $$('.jc-dl').forEach(b => b.onclick = () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (j) jobCostCSV(j);
    });
    $$('.jclose').forEach(b => b.onclick = async () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (!j) return;
      j.closed = !j.closed;
      await AM.saveCatalog();
      AM.render();
    });
    $$('.jlink').forEach(b => b.onclick = () => AM.go('#/link'));
    wireEntryFixes();
    /* Jen, 14 Dec: 12732 116st, Jussila three times. The copies are marked as
       the same job; what was logged on them reads as the one kept. */
    $$('.jmerge').forEach(b => b.onclick = () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (!j) return;
      const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const others = (S.catalog.jobs || []).filter(x => x.id !== j.id && !x.mergedInto);
      const same = others.filter(x => norm(x.name) === norm(j.name) || (x.address && norm(x.address) === norm(j.address)));
      const rest = others.filter(x => !same.includes(x)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      const opt = x => `<option value="${esc(x.id)}">${esc(jobLabel(x.id))}${x.address && x.address !== x.name ? ' · ' + esc(x.address) : ''}${x.jobtreadId ? ' · in JobTread' : ''}</option>`;
      AM.modal(`
        <h3>${esc(jobLabel(j.id))} is the same job as</h3>
        <p class="muted small">Pick the one to keep. This copy comes off every list, and everything logged on it (gear out, returns, waste) reads as the one kept. Keep the one that is in JobTread if there is one.</p>
        <select id="jmTo">${same.length ? `<optgroup label="Same name or address">${same.map(opt).join('')}</optgroup>` : ''}<optgroup label="Every other job">${rest.map(opt).join('')}</optgroup></select>
        <div class="row"><button class="btn" id="jmGo">Merge into that one</button><button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#jmGo', el).onclick = async () => {
          const to = $('#jmTo', el).value;
          if (!to || to === j.id) return;
          j.mergedInto = to; j.mergedAt = AM.nowISO(); j.mergedBy = S.me || '';
          if (!j.closed) j.closed = AM.nowISO();
          await AM.saveCatalog();
          AM.closeModal();
          jobOpen = to;
          AM.toast('Merged. The copy is off the lists.');
          AM.render();
        };
      });
    });

    /* Reading the estimate. Every line the estimator priced is matched against
       the shelf by name, and anything the match is not sure about is left as
       words rather than pointed at the wrong material. A crew can read words. */
    $$('.jest').forEach(b => b.onclick = async () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (!j || !j.jobtreadId) return;
      b.disabled = true; b.textContent = 'Asking JobTread…';
      try {
        const r = await fetch('/api/jobtread', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'documents', jobtreadJobId: j.jobtreadId })
        });
        const res = await r.json();
        if (res.error) throw new Error(res.error);
        const docs = (res.documents || []).filter(d => d.lines && d.lines.length);
        if (!docs.length) { AM.toast('That job has no priced document on it in JobTread.', 'warn'); b.disabled = false; b.textContent = 'Pull the estimate from JobTread'; return; }
        AM.modal(`
          <h3>Which document</h3>
          <p class="muted small">JobTread's own words for these vary, so pick the one the estimator built.</p>
          <div class="pl-list">${docs.map(d => `<button class="pl-row" data-id="${esc(d.id)}">
            <span>${esc(d.name || d.type || 'document')}</span>
            <span class="line-id">${esc(d.type || '')} · ${d.lines.length} lines</span></button>`).join('')}</div>
          <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button>
        `, el => {
          $$('.pl-row', el).forEach(x => x.onclick = async () => {
            const doc = docs.find(dd => dd.id === x.dataset.id);
            j.pullList = doc.lines.map(l => ({ name: l.name, qty: l.qty, uom: l.uom, itemId: matchShelf(l.name) }));
            j.pullFrom = doc.name || doc.type || '';
            j.pullAt = AM.nowISO();
            await AM.saveCatalog();
            AM.closeModal();
            const hit = j.pullList.filter(l => l.itemId).length;
            AM.toast(`${j.pullList.length} lines read, ${hit} matched to the shelf. The crew sees it when they mobilize.`);
            AM.render();
          });
        });
      } catch (e) {
        AM.toast('JobTread would not answer: ' + e.message, 'bad');
      }
      b.disabled = false;
    });

    /* Opening one closes the last, so the page never grows a second time. */
    $$('.job-head').forEach(b => b.onclick = () => {
      jobOpen = jobOpen === b.dataset.id ? null : b.dataset.id;
      AM.render();
      const el = document.querySelector('.job-fold.open');
      if (el) el.scrollIntoView({ block: 'nearest' });
    });
    const jq = $('#jq');
    if (jq) {
      jq.oninput = () => { jobQuery = jq.value; AM.render({ force: true }); const f = $('#jq'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } };
    }
    const jsc = $('#jShowClosed');
    if (jsc) jsc.onclick = () => { jobsShowClosed = !jobsShowClosed; AM.render(); };
    /* Everything the field is never asked for. Containment type, area, crew
       size, when the gear is due back, and the manual's own pre-mobilization
       checklist. Filled in here, by somebody at a desk who knows. */
    $$('.jdetail').forEach(b => b.onclick = () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (!j) return;
      const rest = j.division === 'restoration';
      const type3 = !rest && String(j.containment) === '3';
      const items = window.SOP.preMob.filter(i => i.appliesTo === 'all' || (i.appliesTo === 'type3' && type3));

      AM.modal(`
        <h3>${esc(jobLabel(j.id))}</h3>
        <p class="muted small">What shape this job is, so the app can work out what it takes. Nothing here comes from JobTread and nothing here waits on it: containment type and floor area are what the equipment counts are calculated from, the mobilization date is what puts the job on the shop's Coming up list, and gear due back is what makes a machine show as overdue rather than merely absent. Leave any of it blank and the app simply stops guessing that part.</p>
        <div class="grid2">
          ${rest ? `<label class="fld">Water category
            <select id="jdWater">${[1,2,3].map(n => `<option value="${n}" ${String(j.waterCategory)===String(n)?'selected':''}>Category ${n}</option>`).join('')}</select></label>`
          : `<label class="fld">Containment
            <select id="jdCont"><option value="">not set</option>
              ${Object.entries(window.SOP.containment).map(([k,v]) => `<option value="${k}" ${String(j.containment)===k?'selected':''}>${esc(v.name)}</option>`).join('')}
            </select></label>`}
          <label class="fld">Area, square feet<input id="jdArea" type="number" value="${j.areaSqFt || ''}"></label>
          <label class="fld">Crew size<input id="jdCrew" type="number" value="${j.crewSize || ''}"></label>
          <label class="fld">Mobilizing on<input id="jdMob" type="date" value="${esc(j.mobDate || '')}"></label>
          <label class="fld">Gear due back<input id="jdDue" type="date" value="${esc(j.expectedReturn || '')}"></label>
        </div>
        <h4 class="grp">Before it leaves the shop</h4>
        <p class="muted small">The manual's Phase 4 pre-mobilization list, word for word: the paperwork and notifications that are supposed to be done the day before a job goes out. It is ticked here, at a desk, by whoever actually did it. A crew loading the van sees the count and is asked once, at the end of the load, but is never stopped by it.</p>
        <div class="chk-list">
          ${items.map(i => `<label class="chk"><input type="checkbox" class="jd-chk" data-id="${esc(i.id)}" ${j.preMob && j.preMob[i.id] ? 'checked' : ''}>
            <span><strong>${esc(i.text)}</strong>${i.note ? `<em class="muted small">${esc(i.note)}</em>` : ''}</span></label>`).join('')}
        </div>
        <div class="row"><button class="btn" id="jdGo">Save</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#jdGo', el).onclick = async () => {
          if (rest) j.waterCategory = $('#jdWater', el).value;
          else j.containment = $('#jdCont', el).value || null;
          j.areaSqFt = parseFloat($('#jdArea', el).value) || null;
          j.crewSize = parseInt($('#jdCrew', el).value, 10) || null;
          j.expectedReturn = $('#jdDue', el).value || null;
          j.mobDate = $('#jdMob', el).value || null;
          j.preMob = j.preMob || {};
          $$('.jd-chk', el).forEach(c => {
            j.preMob[c.dataset.id] = c.checked ? { by: S.me, at: AM.nowISO() } : null;
          });
          await AM.saveCatalog();
          AM.closeModal(); AM.render();
        };
      });
    });

    $$('.jphase').forEach(b => b.onclick = () => {
      const j = S.catalog.jobs.find(x => x.id === b.dataset.id);
      if (!j) return;
      const phases = window.SOP.phasesFor(j.division);
      AM.modal(`<h3>Where is this job?</h3>
        <p class="muted small">Straight off A&amp;M's own manual. The phase decides who owes what next.</p>
        <div class="who-list">${phases.map(p => `<button class="who-pick ${p.id === j.phase ? 'on' : ''}" data-p="${esc(p.id)}">
          <strong>${esc(p.id)} ${esc(p.name)}</strong><div class="muted small">${esc(p.who)}</div></button>`).join('')}</div>`,
        el => $$('.who-pick', el).forEach(x => x.onclick = async () => {
          j.phase = x.dataset.p;
          await AM.saveCatalog();
          AM.closeModal(); AM.render();
        }));
    });
  };

  /* --------------------------------------------------------------- order --- */

  /* Stock arriving. It adds, and it carries what was paid, which is where the
     last paid price on the shelf comes from and what the order screen prices
     the next order at. */
  /* COUNT (Jen, 11 Dec): "Does he change on hand from 10 to 12 and hit
     Arrived? ... I want to make sure nobody ends up adding stock twice or
     reducing the amount that is there." Counting is its own button, it asks
     only what is on the shelf, and it says what the numbers will become
     before anything is saved. Stock pulled for a mob is not on the shelf, so
     it is kept out of the count and added back on for the total. */
  function countModal(id) {
    const s = S.catalog.stock.find(x => String(x.id) === String(id));
    if (!s) return;
    const n = AM.derive().onHand.get(s.id);
    const held = AM.heldOf ? AM.heldOf(s.id) : 0;
    const shelf = n == null ? null : Math.round((n - held) * 10000) / 10000;
    const u = q => AM.qtyLabel(s, q);
    AM.modal(`
      <h3>Count: ${esc(s.name)}</h3>
      <p class="muted small">${esc(s.id)} · counted by the ${esc(AM.uomWord(s.uom, 1))}. Only for when you have stood at the shelf and counted it. A delivery goes in with Arrived instead.</p>
      <p>The app shows <b>${shelf == null ? 'no count yet' : esc(u(shelf))}</b> on the shelf${held ? `, and <b>${esc(u(held))}</b> pulled for mobs on the shop floor (not on the shelf, do not count it)` : ''}.</p>
      <label class="fld">How many are on the shelf right now<input id="cnN" type="number" inputmode="decimal" step="0.25" min="0" placeholder="what you counted"></label>
      <p class="muted" id="cnEcho"></p>
      <div class="row"><button class="btn big" id="cnGo" disabled>Save the count</button>
      <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
    `, el => {
      const inp = $('#cnN', el), echo = $('#cnEcho', el), go = $('#cnGo', el);
      const show = () => {
        const v = parseFloat(inp.value);
        if (!isFinite(v) || v < 0) { echo.textContent = ''; go.disabled = true; return; }
        go.disabled = false;
        const diff = shelf == null ? null : Math.round((v - shelf) * 10000) / 10000;
        echo.innerHTML = `The shelf goes ${shelf == null ? 'to' : 'from ' + esc(u(shelf)) + ' to'} <b>${esc(u(v))}</b>` +
          (held ? `, and the total to <b>${esc(u(v + held))}</b>` : '') + '.' +
          (diff ? ` That is ${diff > 0 ? esc(u(diff)) + ' more' : esc(u(-diff)) + ' fewer'} than the app thought.` : '');
      };
      inp.oninput = show;
      go.onclick = async () => {
        const v = parseFloat(inp.value);
        if (!isFinite(v) || v < 0) return;
        await AM.record({ type: 'COUNT', itemId: s.id, qty: Math.round(v * 10000) / 10000, heldAtCount: held || 0, shelfBefore: shelf });
        AM.closeModal();
        AM.toast(`Counted: ${u(v)} on the shelf.`, 'ok');
      };
      setTimeout(() => inp.focus(), 60);
    });
  }
  AM.countModal = countModal;

  function receiveModal(id, after) {
    const s = S.catalog.stock.find(x => String(x.id) === String(id));
    if (!s) return;
    const d = AM.derive();
    const n = d.onHand.get(s.id);
    AM.modal(`
      <h3>${esc(s.name)}</h3>
      <p class="muted small">${esc(s.id)} · sold by the ${esc(AM.uomLabel(s, 1))} · ${n == null
        ? 'never counted' + (d.movedSince && d.movedSince.get(s.id) ? ', and ' + esc(AM.qtyLabel(s, d.movedSince.get(s.id))) + ' has gone out since' : '')
        : esc(AM.qtyLabel(s, AM.shelfOf ? AM.shelfOf(s.id) : n)) + ' on the shelf now'}</p>
      <p class="muted small">Type only how many came in. It is added to the shelf. Do not change the count as well.</p>
      <div class="grid2">
        <label class="fld">How many arrived<input id="rvQty" type="number" inputmode="decimal" step="0.25" placeholder="0"></label>
        <label class="fld">What each one cost<input id="rvCost" type="number" inputmode="decimal" step="0.01" value="${s.price != null ? s.price : ''}"></label>
      </div>
      <div class="row"><button class="btn big" id="rvGo">On the shelf</button>
      <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
    `, el => {
      $('#rvGo', el).onclick = async () => {
        const q = parseFloat($('#rvQty', el).value);
        if (!isFinite(q) || q <= 0) { AM.toast('How many arrived?', 'warn'); return; }
        const c = parseFloat($('#rvCost', el).value);
        await AM.record({ type: 'RECEIVE', itemId: s.id, qty: q, unitCost: isFinite(c) ? c : undefined });
        /* A price held from the price sheet (Jen, 16 Dec) is not moved by a
           delivery. Paying more shows on Prices from a sheet, to ask for a credit. */
        const pr = isFinite(c) ? (AM.setPaidPrice ? AM.setPaidPrice(s, c) : (s.price = c, { set: true })) : { set: false };
        if (pr.set) await AM.saveCatalog();
        if (pr.over) AM.toast(`Paid ${AM.money(c)}, more than our price of ${AM.money(pr.held)}. Listed under Prices from a sheet, to ask for a credit.`, 'warn');
        AM.closeModal();
        AM.toast(`${AM.qtyLabel(s, q)} added. The shelf now shows ${AM.qtyLabel(s, AM.shelfOf ? AM.shelfOf(s.id) : AM.derive().onHand.get(s.id))}.`);
        if (after) after();
        AM.render();
      };
      setTimeout(() => { const el_ = $('#rvQty', el); el_ && el_.focus(); }, 60);
    });
  }
  AM.receiveModal = receiveModal;

  AM.screens['#/order'] = function () {
    const low = belowMin();
    const byVendor = new Map();
    for (const s of low) {
      const v = vendorName(s);
      if (!byVendor.has(v)) byVendor.set(v, []);
      byVendor.get(v).push(s);
    }
    return `
    <div class="wrap wide">
      <div class="panel note">
        <h2>Nothing here sends itself</h2>
        <p>This screen drafts an order. It never places one. Somebody walks the shelf, confirms it with their own eyes, then sends it.</p>
      </div>
      ${low.length ? [...byVendor].map(([v, items]) => `
        <div class="panel">
          <div class="panel-head">
            <div><h2>${esc(v)}</h2><p class="muted">${items.length} line${items.length === 1 ? '' : 's'} below minimum</p></div>
            <button class="btn copy-po" data-v="${esc(v)}">Copy this order</button>
            <button class="btn-ghost arrived-po" data-v="${esc(v)}">It arrived</button>
          </div>
          <table class="tbl"><thead><tr><th>Item</th><th>Code</th><th class="n">On hand</th><th class="n">Order</th><th class="n">Last paid</th><th class="n">Roughly</th></tr></thead><tbody>
            ${items.map(s => {
              const want = Math.max(1, Math.ceil((s.max != null ? s.max : s.min * 2) - s.onHand));
              return `<tr><td><strong>${esc(s.name)}</strong></td><td class="line-id">${esc(s.id)}</td>
                <td class="n">${qty(s.onHand)}</td><td class="n"><strong>${want}</strong> ${esc(AM.uomWord(s.uom, want))}</td>
                <td class="n">${s.price != null ? money(s.price) : '—'}</td>
                <td class="n">${s.price != null ? money(want * s.price) : '—'}</td></tr>`;
            }).join('')}
          </tbody></table>
        </div>`).join('')
      : (() => {
          /* An empty screen has to say which empty it is, and carry the button
             that fixes it. "The minimums have not been set yet" with nowhere
             to go and set them is how a screen gets written off as broken. */
          const withMin = S.catalog.stock.filter(s => s.min != null).length;
          const total = S.catalog.stock.length;
          if (!withMin) return `<div class="panel">
            <h2>Nothing to order yet, because nothing has a minimum</h2>
            <p class="muted">None of the ${total} lines on the shelf has a reorder level against it, so the app has nothing to compare a count to. Setting them is an afternoon in Excel, once.</p>
            <div class="row"><a class="btn" href="#/sheet">Set the minimums in Excel</a>
            <a class="btn-ghost" href="#/shelf">Or do it on the shelf screen</a></div>
          </div>`;
          if (withMin < total) return `<div class="panel">
            <h2>Nothing is below minimum</h2>
            <p class="muted">Of ${total} lines on the shelf, ${withMin} have a reorder level against them. The other ${total - withMin} cannot go low, because nothing has told the app what low means for them.</p>
            <div class="row"><a class="btn-ghost" href="#/sheet">Set the rest in Excel</a></div>
          </div>`;
          return `<div class="panel"><p class="clear-note">Nothing is below minimum. The shelf is healthy.</p></div>`;
        })()}
    </div>`;
  };

  AM.after['#/order'] = function () {
    /* The whole delivery in one go, with what was actually sent rather than
       what was asked for, because those are not the same often enough to
       matter. */
    $$('.arrived-po').forEach(b => b.onclick = () => {
      const v = b.dataset.v;
      const items = belowMin().filter(x => vendorName(x) === v);
      AM.modal(`
        <h3>What arrived from ${esc(v)}</h3>
        <p class="muted small">Set anything that came short or came over. Leave a line at zero and it is not counted as arrived.</p>
        <table class="tbl"><thead><tr><th>Item</th><th class="n">Ordered</th><th class="n">Arrived</th></tr></thead><tbody>
          ${items.map(x => {
            const want = Math.max(1, Math.ceil((x.max != null ? x.max : x.min * 2) - x.onHand));
            return `<tr><td>${esc(x.name)}</td><td class="n">${want}</td>
              <td class="n"><input class="cell arv" data-id="${esc(x.id)}" type="number" step="0.25" value="${want}"></td></tr>`;
          }).join('')}
        </tbody></table>
        <div class="row"><button class="btn big" id="arvGo">Put it on the shelf</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#arvGo', el).onclick = async () => {
          let n = 0;
          for (const inp of $$('.arv', el)) {
            const q = parseFloat(inp.value);
            if (!isFinite(q) || q <= 0) continue;
            await AM.record({ type: 'RECEIVE', itemId: inp.dataset.id, qty: q });
            n++;
          }
          AM.closeModal();
          AM.toast(n ? `${n} line${n === 1 ? '' : 's'} on the shelf.` : 'Nothing was marked as arrived.', n ? 'ok' : 'warn');
          AM.render();
        };
      });
    });
    $$('.copy-po').forEach(b => b.onclick = () => {
      const v = b.dataset.v;
      const items = belowMin().filter(s => vendorName(s) === v);
      const lines = items.map(s => {
        const want = Math.max(1, Math.ceil((s.max != null ? s.max : s.min * 2) - s.onHand));
        return `${want} ${s.uom || 'EA'}\t${s.name}\t${s.id}`;
      });
      const text = `A&M Abatement Services\nOrder draft, ${AM.dayISO()}\nVendor: ${v}\nNot yet approved.\n\n` + lines.join('\n');
      navigator.clipboard.writeText(text).then(
        () => AM.toast('Copied. Paste it into the email, check it, then send.'),
        () => AM.toast('Could not copy on this device.', 'bad')
      );
    });
  };

  /* -------------------------------------------------------- certificates --- */

  AM.screens['#/dop'] = function () {
    const units = S.catalog.units.filter(u => u.dop);
    const rows = units.map(u => ({ u, st: AM.dopState(u.id) }));
    const order = { fail: 0, none: 1, overdue: 2, due: 3, ok: 4 };
    rows.sort((a, b) => order[a.st.state] - order[b.st.state]);

    return `
    <div class="wrap wide">
      <div class="panel">
        <div class="panel-head"><div>
          <h2>${rows.filter(r => r.st.state !== 'ok').length} machines need a filter test</h2>
          ${(() => {
            /* Which of the four problems this is. On the day this went in, all
               85 were the same one: nothing has ever been tested in here, so
               every negative air unit, air scrubber and HEPA vacuum reads as
               having no certificate on file. That is a true statement about the
               register, not about the machines, and it is worth saying out loud
               rather than leaving somebody to read 85 red rows and assume the
               app is broken. */
            const c = st => rows.filter(r => r.st.state === st).length;
            const bits = [];
            if (c('fail')) bits.push(c('fail') + ' failed a test');
            if (c('overdue')) bits.push(c('overdue') + ' out of date');
            if (c('none')) bits.push(c('none') + ' never tested in here');
            if (c('due')) bits.push(c('due') + ' due within five days');
            return `<p class="muted">Out of ${units.length} subject to the test: ${bits.join(', ') || 'all in date'}. Worst first.</p>
              ${c('none') === units.length ? `<p class="muted small">Nothing has been recorded against any of them yet, which is what this reads as. Log a test on a machine and it turns green; the count is a starting position, not 85 separate faults.</p>` : ''}`;
          })()}</div>
          <input id="dopq" class="search" placeholder="Filter" autocomplete="off">
        </div>
        ${AM.why('Alberta wants a DOP or PAO test on a HEPA vacuum or a negative air unit at least every 30 days while it is running, at least once a year while it is sitting, whenever a filter is changed, and on site before a negative air system starts filtering. Nothing sold as inventory software keeps this register. A failed unit cannot be checked out of here without somebody deliberately overriding it.')}

        <!-- 85 rows down one page is unreadable, and this is the most urgent
             list in the app. Folded by machine type, worst type first, with
             what is outstanding on the heading so it reads shut. -->
        ${(() => {
          const types = [...new Set(rows.map(r => r.u.group))];
          const bad = g => rows.filter(r => r.u.group === g && r.st.state !== 'ok').length;
          types.sort((a, b) => bad(b) - bad(a));
          return types.map(g => {
            const inG = rows.filter(r => r.u.group === g);
            const n = bad(g);
            return `<details class="grp-fold" ${n ? 'open' : ''}>
              <summary><span class="grp">${esc(g)}</span>
                <span class="grp-tally">${inG.length} machine${inG.length === 1 ? '' : 's'}${n ? ' · <b class="bad-text">' + n + ' to sort</b>' : ' · all in date'}</span>
              </summary>
              <table class="tbl"><thead><tr><th>Unit</th><th>Serial</th><th>Where</th><th>Certificate</th><th></th></tr></thead><tbody>
              ${inG.map(({ u, st }) => {
                const d = AM.derive();
                const a = d.unitAt.get(u.id);
                const rec = d.dop.get(u.id);
                return `<tr data-name="${esc((u.name + ' ' + (u.unitNo || '') + ' ' + u.id + ' ' + (u.serial || '')).toLowerCase())}" class="${st.state === 'ok' ? '' : 'low'}">
                  <td><strong>${esc(u.name)} ${esc(u.unitNo || '')}</strong><div class="line-id">${esc(u.id)}</div></td>
                  <td class="small">${esc(u.serial || '—')}</td>
                  <td class="small">${!a || a.where === 'shop' ? 'Shop' : a.where === 'missing' ? 'MISSING' : esc(jobLabel(a.jobId))}</td>
                  <td><span class="cert ${st.state}">${esc(st.label)}</span>${rec && rec.cert ? `<div class="muted small">cert ${esc(rec.cert)}${rec.tech ? ' · ' + esc(rec.tech) : ''}</div>` : ''}</td>
                  <td><button class="btn-ghost dop-log" data-id="${esc(u.id)}">Record a test</button></td>
                </tr>`;
              }).join('')}
              </tbody></table>
            </details>`;
          }).join('');
        })()}
      </div>
    </div>`;
  };

  AM.after['#/dop'] = function () {
    const dq = $('#dopq');
    if (dq) dq.oninput = e => {
      const t = e.target.value.trim().toLowerCase();
      $$('tr[data-name]').forEach(tr => { tr.style.display = !t || tr.dataset.name.includes(t) ? '' : 'none'; });
      $$('.grp-fold').forEach(f => {
        if (!t) { f.style.display = ''; return; }
        const hits = [...f.querySelectorAll('tr[data-name]')].filter(tr => tr.style.display !== 'none').length;
        f.style.display = hits ? '' : 'none';
        if (hits) f.open = true;
      });
    };
    $$('.dop-log').forEach(b => b.onclick = () => {
      const id = b.dataset.id;
      const u = S.catalog.units.find(x => x.id === id);
      AM.modal(`
        <h3>${esc(u.name)} ${esc(u.unitNo || '')}</h3>
        <p class="muted small">${esc(u.id)}${u.serial ? ' · ' + esc(u.serial) : ''}</p>
        <label class="fld">What happened
          <select id="dType"><option value="DOP">DOP or PAO test</option><option value="FILTER">Filter change</option></select></label>
        <label class="fld">Result
          <select id="dRes"><option value="pass">Passed</option><option value="fail">Failed</option></select></label>
        <label class="fld">Certificate number<input id="dCert" placeholder="off the certificate" autocomplete="off"></label>
        <label class="fld">Efficiency<input id="dEff" placeholder="e.g. 99.97%" autocomplete="off"></label>
        <label class="fld">Who tested it<input id="dTech" placeholder="technician and company" autocomplete="off"></label>
        <label class="fld">Date<input id="dDate" type="date" value="${AM.dayISO()}"></label>
        <div class="row"><button class="btn" id="dGo">Record it</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#dGo', el).onclick = async () => {
          await AM.record({
            type: $('#dType', el).value,
            itemId: id,
            result: $('#dRes', el).value,
            cert: $('#dCert', el).value.trim(),
            efficiency: $('#dEff', el).value.trim(),
            tech: $('#dTech', el).value.trim(),
            at: new Date($('#dDate', el).value + 'T12:00:00').toISOString()
          });
          AM.closeModal();
          AM.toast('On the record');
        };
      });
    });
  };

  /* -------------------------------------------------------------- labels --- */

  /* ------------------------------------------------------------- add gear ---
     Adding one machine is a form. Adding forty is a paste. Everybody in this
     shop already keeps lists in a spreadsheet, so the fastest way in is the
     one where they highlight the rows they already typed and drop them here.
     Nothing is written until the office has looked at the table underneath. */

  /* Used only when a group has nothing in it yet to learn from. These used to
     be the only rule, and two of them were wrong for the list the shop really
     has: Air Movers are AMV on every machine, not AFM, and the scrubber group
     is called "Air Scrubbers & Hydroxyl", so its entry never matched. */
  const PREFIXES = { 'Dehumidifiers': 'DEH', 'Negative Air': 'NEG', 'Air Movers': 'AMV', 'Vacuums': 'VAC',
    'Air Scrubbers & Hydroxyl': 'SCRB', 'Air Scrubbers': 'SCRB', 'Ladders & Scaffold': 'LAD', 'Ladders': 'LAD',
    'Showers, Heat & Water': 'SHWR', 'Showers': 'SHW', 'Bins, Carts & Dollies': 'BIN', 'Bins': 'BIN', 'Hand tools': 'TLS' };

  let addParsed = { units: [], stock: [], problems: [] };
  /* What the one-at-a-time form is set to. Kept here rather than read off the
     screen, because the screen is redrawn whenever the phone syncs, and a
     redraw used to put the group back to the first one in the list. */
  let addDraft = { kind: 'unit', group: '', name: '' };
  let addedNow = [];   // tags added on this visit, so they can be printed together

  const wordsIn = t => String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w => w.length > 3 ? w.replace(/s$/, '') : w);
  const prefixOf = id => (/^([A-Z]+)-/.exec(String(id)) || [])[1] || '';

  /* Every tag that is taken, including ones deliberately removed. A removed
     tag stays removed on every phone, so it must never be handed out again. */
  function takenIds() {
    const t = new Set([...S.catalog.units.map(u => String(u.id)), ...S.catalog.stock.map(x => String(x.id))]);
    const dead = S.catalog.deleted || {};
    ['units', 'stock'].forEach(k => Object.keys(dead[k] || {}).forEach(id => t.add(String(id))));
    return t;
  }

  /* Which letters a new tag starts with. The machines already in the group
     are the best guide: a new Tiger Vacuum is TVAC like the other Tiger
     Vacuums, and a HEPA vacuum is HVAC like the HEPA vacuum already on file.
     Words the group name already says ("vacuum" in Vacuums) do not count,
     or every vacuum would match every other vacuum. */
  function suggestPrefix(group, name, kind) {
    const list = kind === 'stock' ? S.catalog.stock : S.catalog.units;
    const inGroup = list.filter(x => x.group === group && prefixOf(x.id));
    const nm = String(name || '').trim().toLowerCase();
    if (nm) {
      const same = inGroup.find(x => String(x.name || '').trim().toLowerCase() === nm);
      if (same) return prefixOf(same.id);
      const gw = new Set(wordsIn(group));
      const mine = new Set(wordsIn(name).filter(w => !gw.has(w) && w.length > 1));
      let best = null, score = 0;
      for (const x of inGroup) {
        const hit = wordsIn(x.name).filter(w => mine.has(w)).length;
        if (hit > score) { score = hit; best = x; }
      }
      if (best) return prefixOf(best.id);
    }
    if (PREFIXES[group]) return PREFIXES[group];
    const counts = {};
    inGroup.forEach(x => { const p = prefixOf(x.id); counts[p] = (counts[p] || 0) + 1; });
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    return top || (String(group).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'ITM');
  }

  /* The next tag, carried on from the highest number with those letters
     anywhere on the list, so nobody ends up with two DEH-804 on two machines. */
  function nextTag(group, kind, opts = {}) {
    const prefix = String(opts.prefix || suggestPrefix(group, opts.name, kind)).toUpperCase().replace(/[^A-Z]/g, '') || 'ITM';
    const taken = opts.taken || takenIds();
    let max = 0;
    taken.forEach(id => { const m = /^([A-Z]+)-(\d+)$/.exec(id); if (m && m[1] === prefix) max = Math.max(max, parseInt(m[2], 10)); });
    let n = max + 1;
    let id = `${prefix}-${String(n).padStart(2, '0')}`;
    while (taken.has(id)) { n++; id = `${prefix}-${String(n).padStart(2, '0')}`; }
    return id;
  }
  AM.nextTag = nextTag;

  /* A tag typed by a person, put in the house form so it scans and sorts
     like the rest: "amv #9118" becomes AMV-9118, "AMV9118" too. */
  function cleanTag(t) {
    return String(t || '').toUpperCase().trim()
      .replace(/[#\s_\/.]+/g, '-').replace(/[^A-Z0-9-]/g, '')
      .replace(/-+/g, '-').replace(/^-|-$/g, '')
      .replace(/^([A-Z]+)(\d)/, '$1-$2');
  }
  AM.cleanTag = cleanTag;

  /* The tag a new machine gets when nobody types one. The shop's list has
     always tagged a machine by its own number (Air Mover #1 is AMV-1, Large
     Dehumidifier #801 is DEH-801), so a unit number given here is used the
     same way: Air Mover #9118 is AMV-9118. Only when there is no unit number,
     or that tag is already taken, does it fall back to the next free number.
     Typing the letters into the unit number ("AMV #9118") is understood too. */
  function suggestTag(group, kind, opts = {}) {
    const taken = opts.taken || takenIds();
    const prefix = String(opts.prefix || suggestPrefix(group, opts.name, kind)).toUpperCase().replace(/[^A-Z]/g, '') || 'ITM';
    let no = String(opts.unitNo || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
    if (no.length > prefix.length && no.startsWith(prefix) && /\d/.test(no[prefix.length])) no = no.slice(prefix.length);
    if (kind !== 'stock' && no) {
      const id = `${prefix}-${no}`;
      if (!taken.has(id)) return { id, fromNo: true };
      return { id: nextTag(group, kind, { prefix, taken }), fromNo: false, wanted: id };
    }
    return { id: nextTag(group, kind, { prefix, taken }), fromNo: false };
  }
  AM.suggestTag = suggestTag;

  /* Names already on the list, for the Name drop-down. The group's own names
     first, then every other name of that kind, so a name used in one group can
     still be picked in another. A new name typed once is on the list from then
     on, because the list is read off the machines themselves. */
  function namesOnList(kind, group) {
    const list = kind === 'stock' ? S.catalog.stock : S.catalog.units;
    const tidy = n => String(n || '').trim();
    const inGroup = [...new Set(list.filter(x => group && x.group === group).map(x => tidy(x.name)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const mine = new Set(inGroup.map(n => n.toLowerCase()));
    const rest = [...new Set(list.map(x => tidy(x.name)).filter(n => n && !mine.has(n.toLowerCase())))].sort((a, b) => a.localeCompare(b));
    return { inGroup, rest };
  }
  AM.namesOnList = namesOnList;

  function nameOptions(kind, group, chosen) {
    const { inGroup, rest } = namesOnList(kind, group);
    const opt = n => `<option value="${esc(n)}" ${n === chosen ? 'selected' : ''}>${esc(n)}</option>`;
    return `<option value="" ${chosen ? '' : 'selected'}>Pick a name</option>` +
      `<option value="__new" ${chosen === '__new' ? 'selected' : ''}>+ Add a new name</option>` +
      (inGroup.length ? `<optgroup label="In ${esc(group)}">${inGroup.map(opt).join('')}</optgroup>` : '') +
      (rest.length ? `<optgroup label="${group ? 'In other groups' : 'Names on the list'}">${rest.map(opt).join('')}</optgroup>` : '');
  }

  /* A name that says one thing and a group that says another is how four HEPA
     vacuums ended up filed as air movers. Said before saving, not after. */
  function groupMismatch(group, name, kind) {
    const list = kind === 'stock' ? S.catalog.stock : S.catalog.units;
    const groups = [...new Set(list.map(x => x.group))];
    const mine = new Set(wordsIn(name).filter(w => w.length >= 5));
    if (!group || !mine.size || wordsIn(group).some(w => mine.has(w))) return '';
    const other = groups.find(g => g !== group && wordsIn(g).some(w => w.length >= 5 && mine.has(w)));
    return other ? `The name sounds like ${other}, but the group is ${group}. Check the group before adding.` : '';
  }

  /* Is this machine already on the list? The same serial is never two
     machines. The same unit number on the same kind of machine almost never
     is either. */
  function alreadyOnList(group, name, unitNo, serial, exceptId) {
    const ser = String(serial || '').trim().toUpperCase();
    if (ser) {
      const hit = S.catalog.units.find(u => u.id !== exceptId && String(u.serial || '').trim().toUpperCase() === ser);
      if (hit) return `Serial ${serial} is already on ${hit.id} (${hit.name}${hit.unitNo ? ' ' + hit.unitNo : ''}).`;
    }
    const no = String(unitNo || '').trim().toLowerCase().replace(/^#/, '');
    if (no) {
      const hit = S.catalog.units.find(u => u.id !== exceptId && u.group === group &&
        String(u.name || '').trim().toLowerCase() === String(name || '').trim().toLowerCase() &&
        String(u.unitNo || '').trim().toLowerCase().replace(/^#/, '') === no);
      if (hit) return `${hit.name} ${hit.unitNo} is already on the list as ${hit.id}.`;
    }
    return '';
  }
  AM.alreadyOnList = alreadyOnList;

  AM.screens['#/add'] = function () {
    const unitKind = addDraft.kind !== 'stock';
    const gs = [...new Set((unitKind ? S.catalog.units : S.catalog.stock).map(x => x.group))].sort();
    if (addDraft.group && !gs.includes(addDraft.group)) addDraft.group = '';
    const justAdded = addedNow.filter(id => S.catalog.units.some(u => u.id === id) || S.catalog.stock.some(x => x.id === id));
    return `
    <div class="wrap wide">
      <div class="panel">
        <a class="back-link" href="#/setup">Back to settings</a>
        <h2>Add gear or materials</h2>
        <p class="muted">One thing is a form. A list is a paste out of Excel. Nothing is added until you have read the table it builds.</p>
        ${S.catalog.settings && S.catalog.settings.equipmentSheet && S.catalog.settings.equipmentSheet.link ? `<div class="panel note">
          <h2>The equipment sheet is the master list</h2>
          <p class="small">Add new machines on <a href="${esc(S.catalog.settings.equipmentSheet.link)}" target="_blank" rel="noopener">the equipment sheet</a>, in sequence. They appear here within 15 minutes in working hours. A machine added here instead must also go on the sheet, or the office sees it listed as missing from the sheet.</p>
        </div>` : ''}
      </div>

      <div class="panel">
        <h2>One at a time</h2>
        <div class="grid2">
          <label class="fld">What is it
            <select id="a1Kind"><option value="unit" ${unitKind ? 'selected' : ''}>A machine</option><option value="stock" ${unitKind ? '' : 'selected'}>A material off the shelf</option></select></label>
          <label class="fld">Group
            <select id="a1Group"><option value="" ${addDraft.group ? '' : 'selected'}>Pick a group</option>${gs.map(g => `<option ${g === addDraft.group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
          <label class="fld">Name
            <select id="a1NameSel">${nameOptions(unitKind ? 'unit' : 'stock', addDraft.group, addDraft.name)}</select></label>
          <label class="fld" id="a1NewWrap" style="${addDraft.name === '__new' ? '' : 'display:none'}">New name<input id="a1Name" placeholder="HEPA Vacuum" autocomplete="off">
            <span class="fld-note">Once it is added, this name is in the Name list for next time.</span></label>
          <label class="fld" id="a1UnitWrap" style="${unitKind ? 'display:none' : ''}">Pulled by
            <select id="a1Unit">${unitOptions(addDraft.group ? usualUnit(addDraft.group) : 'EA')}</select>
            <span class="fld-note">What one scan takes off the shelf: a box of gloves, a roll of poly, each suit.</span></label>
          <label class="fld">Unit number<input id="a1No" placeholder="#9118" autocomplete="off"></label>
          <label class="fld">Serial<input id="a1Ser" placeholder="off the plate" autocomplete="off"></label>
          <label class="fld">Make and model<input id="a1Model" placeholder="Pullman Ermator S26" autocomplete="off"></label>
          <label class="fld">Tag (on the sticker)<input id="a1Id" placeholder="from the unit number" autocomplete="off" maxlength="24">
            <span class="fld-note">Leave it empty and the tag follows the unit number. Type your own, like AMV-9118, to use that instead.</span></label>
        </div>
        <p class="clear-note" id="a1Tag">Pick a group and a name, and the tag it will get shows here before anything is saved.</p>
        <div class="row"><button class="btn" id="a1Go">Add it</button>
          <span class="muted small">The name, group and model stay filled in after each one, so a run of the same machine is just the unit number and the serial each time.</span></div>
        ${justAdded.length ? `<div class="panel note">
          <h2>Added just now: ${justAdded.length}</h2>
          <p class="small">${justAdded.map(esc).join(', ')}</p>
          <div class="row"><a class="btn" href="#/labels?ids=${encodeURIComponent(justAdded.join(','))}&kind=${unitKind ? 'unit' : 'shelf'}">Print stickers for these ${justAdded.length}</a>
          <button class="btn-ghost" id="a1Done">Clear this list</button></div></div>` : ''}
      </div>

      <div class="panel">
        <h2>A list, pasted</h2>
        <div class="lbl-controls">
          <label class="fld">These rows are
            <select id="apKind"><option value="unit">Machines</option><option value="stock">Materials off the shelf</option></select></label>
          <button class="btn-ghost" id="apRead">Read it</button>
        </div>
        <p class="muted small" id="apHint">Machines: group, name, unit number, serial, make and model. One row each, in that order, headers or not. Each machine is tagged from its unit number, like AMV-9118.</p>
        <textarea id="apText" class="paste" rows="8" placeholder="Vacuums&#9;HEPA Vacuum&#9;#4&#9;230784094770013&#9;Pullman Ermator S26"></textarea>
        <div id="apOut"></div>
      </div>
    </div>`;
  };

  AM.after['#/add'] = function () {
    const kindSel = $('#a1Kind'), groupSel = $('#a1Group'), nameSel = $('#a1NameSel'), newWrap = $('#a1NewWrap');
    const kindNow = () => kindSel.value === 'unit' ? 'unit' : 'stock';
    /* The name is the one picked off the list, or the one typed as new. A new
       name that is already on the list in other capitals is the same name. */
    const nameNow = () => {
      if (nameSel.value !== '__new') return nameSel.value.trim();
      const typed = $('#a1Name').value.trim();
      const list = kindNow() === 'stock' ? S.catalog.stock : S.catalog.units;
      const same = list.find(x => String(x.name || '').trim().toLowerCase() === typed.toLowerCase());
      return same ? String(same.name).trim() : typed;
    };
    /* The tag typed by a person wins. Otherwise it follows the unit number. */
    const tagNow = () => {
      const group = groupSel.value, name = nameNow();
      const typed = cleanTag($('#a1Id').value);
      if (typed) return { id: typed, typed: true };
      return suggestTag(group, kindNow(), { name, unitNo: $('#a1No').value });
    };
    const preview = () => {
      const unit = kindNow() === 'unit';
      const group = groupSel.value, name = nameNow();
      const out = $('#a1Tag');
      if (!group) { out.className = 'clear-note'; out.textContent = 'Pick a group and a name, and the tag it will get shows here before anything is saved.'; return; }
      const t = tagNow();
      $('#a1Id').placeholder = t.typed ? 'from the unit number' : t.id;
      const warns = [groupMismatch(group, name, unit ? 'unit' : 'stock'),
        unit ? alreadyOnList(group, name, $('#a1No').value, $('#a1Ser').value) : '',
        t.typed && !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(t.id) ? 'A tag is letters and numbers with a hyphen, like AMV-9118.' : '',
        t.typed && takenIds().has(t.id) ? `${t.id} is already taken, or was used once and removed. Pick another.` : '',
        t.wanted ? `${t.wanted} is already taken, so this one gets the next free number. Type a tag to choose another.` : ''].filter(Boolean);
      out.className = warns.length ? 'clear-note bad' : 'clear-note';
      out.innerHTML = `This one will be tagged <b>${esc(t.id)}</b> in <b>${esc(group)}</b>.` + warns.map(w => `<br><b class="bad">${esc(w)}</b>`).join('');
    };
    const showNew = () => {
      const isNew = nameSel.value === '__new';
      newWrap.style.display = isNew ? '' : 'none';
      return isNew;
    };
    const fillNames = () => {
      const keep = nameSel.value;
      nameSel.innerHTML = nameOptions(kindNow(), groupSel.value, keep);
      if (![...nameSel.options].some(o => o.value === keep)) nameSel.value = '';
      addDraft.name = nameSel.value;
      showNew();
    };
    kindSel.onchange = () => {
      addDraft = { kind: kindSel.value, group: '', name: '' };
      if (unitWrap) unitWrap.style.display = kindSel.value === 'stock' ? '' : 'none';
      const gs = [...new Set((kindNow() === 'unit' ? S.catalog.units : S.catalog.stock).map(x => x.group))].sort();
      groupSel.innerHTML = '<option value="">Pick a group</option>' + gs.map(g => `<option>${esc(g)}</option>`).join('');
      nameSel.value = ''; fillNames();
      preview();
    };
    /* A material's unit starts as the one most used in its group, and the
       person changes it for the line that is different. */
    const unitSel = $('#a1Unit'), unitWrap = $('#a1UnitWrap');
    const unitStart = () => { if (unitSel && unitSel.dataset.picked !== '1' && kindNow() === 'stock') unitSel.innerHTML = unitOptions(groupSel.value ? usualUnit(groupSel.value) : 'EA'); };
    if (unitSel) unitSel.addEventListener('change', () => { unitSel.dataset.picked = '1'; });
    groupSel.onchange = () => { addDraft.group = groupSel.value; fillNames(); unitStart(); preview(); };
    nameSel.onchange = () => {
      addDraft.name = nameSel.value;
      /* A name picked before the group: file it where that name already lives. */
      if (!groupSel.value && nameSel.value && nameSel.value !== '__new') {
        const list = kindNow() === 'stock' ? S.catalog.stock : S.catalog.units;
        const counts = {};
        list.filter(x => String(x.name || '').trim() === nameSel.value).forEach(x => { counts[x.group] = (counts[x.group] || 0) + 1; });
        const g = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
        if (g && [...groupSel.options].some(o => o.value === g || o.textContent === g)) {
          groupSel.value = g; groupSel.dataset.picked = '1'; addDraft.group = g; fillNames();
        }
      }
      if (showNew()) $('#a1Name').focus();
      preview();
    };
    showNew();
    ['a1Name', 'a1No', 'a1Ser', 'a1Id'].forEach(k => { const el = $('#' + k); if (el) el.addEventListener('input', preview); });
    preview();
    const done = $('#a1Done'); if (done) done.onclick = () => { addedNow = []; AM.render(); };

    const go = $('#a1Go');
    go.onclick = async () => {
      if (go.disabled) return;   // a second tap while the first is saving made AFM-05
      const unit = kindNow() === 'unit';
      const name = nameNow();
      const group = groupSel.value;
      if (!group) { AM.toast('Pick a group first. It decides where it is filed and what its tag is.', 'warn'); groupSel.focus(); return; }
      if (!name) {
        AM.toast(nameSel.value === '__new' ? 'Type the new name.' : 'Pick a name, or Add a new name.', 'warn');
        (nameSel.value === '__new' ? $('#a1Name') : nameSel).focus(); return;
      }
      const unitNo = $('#a1No').value.trim(), serial = $('#a1Ser').value.trim(), model = $('#a1Model').value.trim();
      if (unit) {
        const dup = alreadyOnList(group, name, unitNo, serial);
        if (dup) { AM.toast(dup + ' It was not added again.', 'bad'); return; }
      }
      const t = tagNow(), id = t.id;
      if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(id)) { AM.toast('A tag is letters and numbers with a hyphen, like AMV-9118.', 'warn'); $('#a1Id').focus(); return; }
      if (takenIds().has(id)) { AM.toast(`${id} is already taken, or was used once and removed. Pick another tag.`, 'bad'); $('#a1Id').focus(); return; }
      go.disabled = true; go.textContent = 'Saving…';
      try {
        if (unit) {
          S.catalog.units.push({ id, kind: 'unit', group, name, unitNo, serial, model, status: 'Active',
            dop: /negative air|vacuum|scrubber|hepa/i.test(group + ' ' + name), home: 'SHOP', addedBy: S.me || '', addedAt: AM.nowISO() });
        } else {
          S.catalog.stock.push({ id, kind: 'stock', group, name, cls: 'consumed', uom: (unitSel && unitSel.value) || 'EA',
            increments: [], onHand: null, min: null, addedBy: S.me || '', addedAt: AM.nowISO() });
        }
        /* The name stays picked for the next one. A new name is on the list now,
           so it is picked off the list rather than typed again. */
        addDraft = { kind: unit ? 'unit' : 'stock', group, name };
        addedNow.push(id);
        await AM.saveCatalog({ quiet: true });
        AM.toast(`${name}${unitNo ? ' ' + unitNo : ''} is on the list as ${id}.`);
      } finally {
        go.disabled = false; go.textContent = 'Add it';
      }
      // Ready for the next one of the same: the unit number, serial and tag clear.
      ['a1No', 'a1Ser', 'a1Id', 'a1Name'].forEach(k => AM.clearTyped($('#' + k)));
      const ns = $('#a1NameSel'); if (ns) delete ns.dataset.picked;
      AM.render();
      const no = $('#a1No'); if (no) no.focus();
    };

    const hint = $('#apHint');
    $('#apKind').onchange = () => {
      hint.textContent = $('#apKind').value === 'unit'
        ? 'Machines: group, name, unit number, serial, make and model. One row each, in that order, headers or not. Each machine is tagged from its unit number, like AMV-9118.'
        : 'Materials: group, name, unit of measure, minimum, price. One row each, in that order, headers or not.';
    };

    $('#apRead').onclick = () => {
      const unit = $('#apKind').value === 'unit';
      const text = $('#apText').value;
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const rowsIn = lines.map(l => l.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').trim()));
      /* A header row is thrown away rather than added as a machine called
         "Serial", which is exactly the thing that happens otherwise. */
      if (rowsIn.length && /group|item|name|description/i.test(rowsIn[0][0] || '')) rowsIn.shift();

      const seenId = takenIds();
      const seenSerial = new Set(S.catalog.units.filter(u => u.serial).map(u => String(u.serial).toUpperCase()));
      const out = []; const problems = [];

      rowsIn.forEach((r, i) => {
        const group = (r[0] || '').trim();
        const name = (r[1] || '').trim();
        if (!name) { problems.push(`Row ${i + 1} has no name, so it was left out.`); return; }
        if (!group) { problems.push(`Row ${i + 1} (${name}) has no group, so it was left out.`); return; }
        if (unit) {
          const serial = (r[3] || '').trim();
          if (serial && seenSerial.has(serial.toUpperCase())) { problems.push(`${name}: serial ${serial} is already on a machine, so it was left out.`); return; }
          if (serial) seenSerial.add(serial.toUpperCase());
          const unitNo = (r[2] || '').trim();
          const id = suggestTag(group, 'unit', { name, unitNo, taken: seenId }).id;
          seenId.add(id);
          out.push({ id, kind: 'unit', group, name, unitNo, serial,
            model: (r[4] || '').trim(), status: 'Active',
            dop: /negative air|vacuum|scrubber/i.test(group + ' ' + name), home: 'SHOP',
            addedBy: S.me || '', addedAt: AM.nowISO() });
        } else {
          const id = nextTagAvoiding(group, 'stock', seenId, name);
          const min = parseFloat(r[3]); const price = parseFloat(r[4]);
          out.push({ id, kind: 'stock', group, name, cls: 'consumed', uom: (r[2] || 'EA').trim().toUpperCase(),
            increments: [], onHand: null, min: isFinite(min) ? min : null,
            price: isFinite(price) ? price : null, addedBy: S.me || '', addedAt: AM.nowISO() });
        }
      });

      addParsed = unit ? { units: out, stock: [], problems } : { units: [], stock: out, problems };
      drawParsed();
    };

    function nextTagAvoiding(group, kind, seen, name) {
      const id = nextTag(group, kind, { name, taken: seen });
      seen.add(id);
      return id;
    }

    function drawParsed() {
      const list = addParsed.units.length ? addParsed.units : addParsed.stock;
      const unit = !!addParsed.units.length;
      const out = $('#apOut');
      if (!list.length) {
        out.innerHTML = `<p class="muted">Nothing readable in there yet.</p>${addParsed.problems.map(p => `<p class="bad small">${esc(p)}</p>`).join('')}`;
        return;
      }
      out.innerHTML = `
        ${addParsed.problems.length ? `<div class="panel note bad"><h2>${addParsed.problems.length} row${addParsed.problems.length === 1 ? '' : 's'} left out</h2>
          ${addParsed.problems.map(p => `<p class="small">${esc(p)}</p>`).join('')}</div>` : ''}
        <table class="tbl"><thead><tr><th>Tag</th><th>Group</th><th>Name</th>
          ${unit ? '<th>Unit</th><th>Serial</th><th>Model</th>' : '<th>Unit of measure</th><th class="n">Minimum</th><th class="n">Price</th>'}</tr></thead><tbody>
          ${list.map(x => `<tr><td class="line-id">${esc(x.id)}</td><td>${esc(x.group)}</td><td><strong>${esc(x.name)}</strong></td>
            ${unit ? `<td>${esc(x.unitNo || '')}</td><td class="small">${esc(x.serial || '')}</td><td class="small">${esc(x.model || '')}</td>`
                   : `<td>${esc(x.uom)}</td><td class="n">${x.min == null ? '' : qty(x.min)}</td><td class="n">${x.price == null ? '' : money(x.price)}</td>`}</tr>`).join('')}
        </tbody></table>
        <div class="row"><button class="btn big" id="apGo">Add these ${list.length}</button>
        <button class="btn-ghost" id="apCancel">Start again</button></div>`;

      $('#apGo').onclick = async () => {
        S.catalog.units.push(...addParsed.units);
        S.catalog.stock.push(...addParsed.stock);
        const ids = list.map(x => x.id);
        await AM.saveCatalog();
        AM.toast(`${ids.length} added. Print the stickers while you have them in front of you.`);
        addParsed = { units: [], stock: [], problems: [] };
        AM.go('#/labels?ids=' + encodeURIComponent(ids.join(',')));
      };
      $('#apCancel').onclick = () => { $('#apText').value = ''; addParsed = { units: [], stock: [], problems: [] }; drawParsed(); };
    }
  };

  /* ---------------------------------------------------------------- labels ---
     Printing onto real sticker sheets, not onto paper to be cut out with
     scissors. Every measurement below is the label maker's own, in inches, so
     what comes out of the printer lands on the die cut. The offset matters more
     than it sounds: a shop that has to bin two thirds of a sheet to print six
     stickers stops printing stickers. */

  /* An array, not an object: keys that look like numbers get reordered by the
     language itself, which quietly put Jen's sheet fourth in her own list. */
  const SHEETS = [
    /* Jen, 2 Dec 2026: the name badges she buys now. 2 across, 4 down, the
       pitch Avery gives Word for 5395 (3.75 across, 2.5 down). */
    ['5395', { name: 'Avery 5395 name badges · 8 per sheet · 2⅓ × 3⅜ in', cols: 2, rows: 4, w: 3.375, h: 2.333, top: 0.5833, left: 0.6875, gapX: 0.375, gapY: 0.167, size: 'lg' }],
    /* The full sheet Jen buys: one big label, no die cut, so the grid is ours
       to choose and they cut them apart. Eight to a page, cut lines printed. */
    ['5165-8', { name: 'Avery 5165 full sheet · 8 to a page, cut them · 3.9 × 2.5 in', cols: 2, rows: 4, w: 3.9, h: 2.5, top: 0.3, left: 0.3, gapX: 0.2, gapY: 0.15, size: 'lg', cut: true }],
    ['5160', { name: 'Avery 5160 · 30 per sheet · 2⅝ × 1 in', cols: 3, rows: 10, w: 2.625, h: 1, top: 0.5, left: 0.1875, gapX: 0.125, gapY: 0, size: 'sm' }],
    ['5163', { name: 'Avery 5163 · 10 per sheet · 4 × 2 in', cols: 2, rows: 5, w: 4, h: 2, top: 0.5, left: 0.15625, gapX: 0.1875, gapY: 0, size: 'lg' }],
    ['5164', { name: 'Avery 5164 · 6 per sheet · 4 × 3⅓ in', cols: 2, rows: 3, w: 4, h: 3.333, top: 0.5, left: 0.15625, gapX: 0.1875, gapY: 0, size: 'lg' }],
    ['5167', { name: 'Avery 5167 · 80 per sheet · 1¾ × ½ in', cols: 4, rows: 20, w: 1.75, h: 0.5, top: 0.5, left: 0.28125, gapX: 0.3, gapY: 0, size: 'xs' }],
    ['plain', { name: 'Plain paper, cut them out', cols: 3, rows: 8, w: 2.5, h: 1.25, top: 0.5, left: 0.4, gapX: 0.2, gapY: 0.2, size: 'sm', cut: true }]
  ];
  /* Sheets the office set up itself (Jen, 2 Dec 2026: "add a setting where I
     pick the Avery label size myself"). Kept in the catalog settings, so every
     office computer sees the same list. Typed in exactly as Word shows them:
     Mailings, Labels, Options, the Avery number, Details. */
  const ownSheets = () => ((S.catalog.settings && S.catalog.settings.labelSheets) || [])
    .filter(x => x && x.key && x.cols > 0 && x.rows > 0 && x.w > 0 && x.h > 0);
  const sizeFor = h => h < 0.75 ? 'xs' : h < 1.5 ? 'sm' : 'lg';
  const fromOwn = o => ({
    name: o.name + ' · ' + (o.cols * o.rows) + ' per sheet · ' + o.h + ' × ' + o.w + ' in (yours)',
    cols: o.cols, rows: o.rows, w: o.w, h: o.h, top: o.top || 0, left: o.left || 0,
    gapX: Math.max(0, (o.pitchX || o.w) - o.w), gapY: Math.max(0, (o.pitchY || o.h) - o.h),
    size: sizeFor(o.h), own: true
  });
  const allSheets = () => ownSheets().map(o => [o.key, fromOwn(o)]).concat(SHEETS);
  const sheetById = k => (allSheets().find(x => x[0] === k) || SHEETS[0])[1];
  /* The sheet last printed on, so nobody has to pick it again every time. */
  const LB_SHEET_KEY = 'am-label-sheet';
  const lastSheet = () => { try { return localStorage.getItem(LB_SHEET_KEY) || ''; } catch (e) { return ''; } };
  const rememberSheet = k => { try { localStorage.setItem(LB_SHEET_KEY, k); } catch (e) {} };
  /* Does a sheet fit on a letter page. Caught before printing, not after. */
  function sheetProblem(o) {
    const right = o.left + o.cols * o.w + (o.cols - 1) * Math.max(0, o.pitchX - o.w);
    const bottom = o.top + o.rows * o.h + (o.rows - 1) * Math.max(0, o.pitchY - o.h);
    if (o.pitchX < o.w - 0.001) return 'Horizontal pitch cannot be smaller than the label width.';
    if (o.pitchY < o.h - 0.001) return 'Vertical pitch cannot be smaller than the label height.';
    if (right > 8.5 + 0.01) return `That runs to ${right.toFixed(2)} in across, wider than the 8.5 in page. Check the numbers.`;
    if (bottom > 11 + 0.01) return `That runs to ${bottom.toFixed(2)} in down, longer than the 11 in page. Check the numbers.`;
    return '';
  }
  AM.labelSheetProblem = sheetProblem;

  /* Which stickers are ticked to print. Ticks survive the filter box and the
     background redraw, so "these four, on one sheet, tonight" works: tick
     them, build, print. Nothing ticked means everything the filter shows. */
  let lbTicked = new Set();
  let lbTickedFor = '';     // the address the ticks were set up for
  let lbTickedKind = '';

  /* --------------------------------------------------------------- sheet ---
     The shelf, as a spreadsheet, out and back in again.

     Two things made this necessary. Counting 208 lines standing at a shelf with
     a phone is slower than counting them on paper, and the shop already lives
     in Excel. And the shelf grows: somebody buys something nobody has ever
     bought before and it has to get onto the list without waiting for anybody.

     THE CODE IS THE KEY, THE NAME IS NOT. Every row carries the item's code,
     and the code is what the app matches on. Which means a name can be tidied
     up, corrected, spelled the way the shop actually says it, and it is a
     rename rather than a new line appearing beside the old one. That is the
     whole answer to "the naming conventions will get messed up": nothing is
     ever matched on a name, so a name cannot break anything.

     A blank cell means leave it alone. It never means clear it. Somebody who
     only wants to fill in the counts should not have to retype the minimums to
     avoid wiping them, and half a sheet filled in is the normal state of a
     sheet being filled in.

     Nothing on this screen ever deletes a line. A row taken off the sheet is a
     row somebody deleted in Excel, and that is not the same as a decision to
     stop stocking something. */

  const SHEET_COLS = [
    ['code',   'Code',        ['code', 'item code', 'tag', 'id', 'sku']],
    ['name',   'Item',        ['item', 'name', 'description', 'material', 'product']],
    ['group',  'Group',       ['group', 'category', 'section', 'type']],
    ['uom',    'Unit',        ['unit', 'uom', 'unit of measure', 'each']],
    ['onHand', 'In stock',    ['in stock', 'on hand', 'count', 'counted', 'quantity', 'qty', 'stock']],
    ['min',    'Minimum',     ['minimum', 'min', 'reorder at', 'reorder point']],
    ['max',    'Maximum',     ['maximum', 'max', 'order up to']],
    ['shelf',  'Shelf spot',  ['shelf spot', 'shelf', 'location', 'where', 'bin']],
    ['vendor', 'Bought from', ['bought from', 'supplier', 'vendor', 'buy from']],
    ['price',  'Last paid',   ['last paid', 'price', 'cost', 'unit price', 'each cost']],
    ['notes',  'Notes',       ['notes', 'note', 'comment', 'comments']]
  ];

  /* The same idea for machines. Jen's actual job is 125 machines with no serial
     on file, and doing that one at a time on a phone is a day nobody has. On a
     sheet it is an afternoon with the fleet in front of you.

     Status is here because "is this still in circulation or is it dead" cannot
     be answered from a serial number. It is written back as a real movement,
     the same one the app records when somebody pulls a machine at tear down,
     so the history stays true. Nothing is ever deleted from a sheet. */
  const GEAR_COLS = [
    ['code',   'Code',            ['code', 'item code', 'tag', 'id', 'sku']],
    ['name',   'Machine',         ['machine', 'item', 'name', 'description', 'equipment']],
    ['group',  'Group',           ['group', 'category', 'section', 'type']],
    ['unitNo', 'Unit number',     ['unit number', 'unit no', 'unit', 'number', 'asset number']],
    ['serial', 'Serial',          ['serial', 'serial number', 'serial no', 'sn']],
    ['model',  'Make and model',  ['make and model', 'model', 'make', 'make model']],
    ['status', 'Status',          ['status', 'state', 'in circulation', 'condition']],
    ['notes',  'Notes',           ['notes', 'note', 'comment', 'comments']]
  ];

  const STATUSES = ['In service', 'Out of service', 'Lost', 'Written off'];

  const normHead = s => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* Excel writes commas, a copy straight out of Excel writes tabs, and the shop
     will do both. Whichever the first line has more of wins. */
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

  function sheetCSV() {
    const d = AM.derive();
    const head = SHEET_COLS.map(c => c[1]).concat(['Last counted']);
    const lines = [head.map(csvCell).join(',')];
    const stock = S.catalog.stock.slice().sort((a, b) =>
      (a.group || '').localeCompare(b.group || '') || (a.name || '').localeCompare(b.name || ''));
    for (const s of stock) {
      const n = d.onHand.get(s.id);
      lines.push([
        s.id, s.name, s.group, s.uom || 'EA',
        n == null ? '' : n,
        s.min == null ? '' : s.min,
        s.max == null ? '' : s.max,
        s.shelf || '', vendorName(s) === 'Not set' ? '' : vendorName(s),
        s.price == null ? '' : s.price,
        s.notes || '',
        n == null ? 'never counted' : 'counted'
      ].map(csvCell).join(','));
    }
    return lines.join('\r\n');
  }

  function whereNow(id) {
    const a = AM.derive().unitAt.get(id);
    if (!a || a.where === 'shop') return 'In service';
    if (a.where === 'repair') return 'Out of service';
    if (a.where === 'cleaning') return 'Needs cleaning';
    if (a.where === 'missing') return 'Lost';
    if (a.where === 'writeoff') return 'Written off';
    return 'In service';                     // out on a job is still in service
  }

  function gearCSV() {
    const d = AM.derive();
    const head = GEAR_COLS.map(c => c[1]).concat(['Where it is now']);
    const lines = [head.map(csvCell).join(',')];
    const units = S.catalog.units.slice().sort((a, b) =>
      (a.group || '').localeCompare(b.group || '') ||
      String(a.unitNo || '').localeCompare(String(b.unitNo || ''), undefined, { numeric: true }));
    for (const u of units) {
      const a = d.unitAt.get(u.id);
      const at = !a || a.where === 'shop' ? 'Shop'
        : a.where === 'job' ? ('On ' + jobLabel(a.jobId))
        : a.where === 'repair' ? 'Out of service'
        : a.where === 'cleaning' ? 'Needs cleaning'
        : a.where === 'missing' ? 'Lost' : 'Written off';
      lines.push([u.id, u.name, u.group, u.unitNo || '', u.serial || '', u.model || '',
        whereNow(u.id), u.notes || '', at].map(csvCell).join(','));
    }
    return lines.join('\r\n');
  }

  function num(v) {
    const t = String(v == null ? '' : v).replace(/[$,\s]/g, '').trim();
    if (t === '') return undefined;              // blank means leave it alone
    const n = parseFloat(t);
    return isFinite(n) ? n : undefined;
  }

  /* Reads the sheet and works out what it would do, without doing any of it.
     Nothing is applied until somebody has read this back. */
  function readSheet(text) {
    const rows = parseDelim(text);
    if (!rows.length) return { rows: [], problem: 'There is nothing in there to read.' };

    // Where each column sits. If the top row is not headers, fall back to the
    // order the app exports in, which is the order the sheet arrived in.
    let map = {}, start = 0;
    const first = rows[0].map(normHead);
    let hits = 0;
    SHEET_COLS.forEach(([key, , aliases]) => {
      const i = first.findIndex(h => h && aliases.includes(h));
      if (i >= 0) { map[key] = i; hits++; }
    });
    if (hits >= 2) start = 1;
    else { map = {}; SHEET_COLS.forEach(([key], i) => { map[key] = i; }); start = 0; }

    const byId = new Map(S.catalog.stock.map(s => [String(s.id).toUpperCase(), s]));
    const d = AM.derive();
    const seen = new Set();
    const out = [];
    let lastGroup = '';

    for (let r = start; r < rows.length; r++) {
      const cells = rows[r];
      const get = k => (map[k] == null ? '' : String(cells[map[k]] == null ? '' : cells[map[k]]).trim());
      const code = get('code').toUpperCase();
      const name = get('name');
      if (!code && !name) continue;

      const rec = { line: r + 1, code, name, acts: [], warn: '' };
      const existing = code ? byId.get(code) : null;
      if (get('group')) lastGroup = get('group');

      if (code && !existing) {
        // A code the app has never seen. Somebody typed it deliberately, so it
        // is honoured rather than replaced.
        if (!name) { rec.warn = 'A code with no name. Skipped.'; out.push(rec); continue; }
        if (seen.has(code)) { rec.warn = 'That code is on this sheet twice. Skipped.'; out.push(rec); continue; }
        rec.mode = 'new'; rec.id = code;
      } else if (!code) {
        if (!name) { rec.warn = 'No code and no name. Skipped.'; out.push(rec); continue; }
        rec.mode = 'new'; rec.id = null;      // a tag gets worked out on apply
      } else {
        if (seen.has(code)) { rec.warn = 'That code is on this sheet twice. Only the first was read.'; out.push(rec); continue; }
        rec.mode = 'edit'; rec.id = existing.id; rec.item = existing;
      }
      if (code) seen.add(code);

      rec.group = get('group') || lastGroup || 'Shop added';
      rec.uom = get('uom');
      rec.shelf = get('shelf');
      rec.notes = get('notes');
      rec.vendorText = get('vendor');
      rec.onHand = num(get('onHand'));
      rec.min = num(get('min'));
      rec.max = num(get('max'));
      rec.price = num(get('price'));

      if (rec.mode === 'new') {
        rec.acts.push('new line on the shelf');
        if (rec.onHand != null) rec.acts.push('counted at ' + qty(rec.onHand));
      } else {
        const s = rec.item;
        if (name && name !== s.name) rec.acts.push('renamed from "' + s.name + '"');
        const cur = d.onHand.get(s.id);
        if (rec.onHand != null && rec.onHand !== cur) {
          rec.acts.push(cur == null ? 'counted at ' + qty(rec.onHand) : 'count ' + qty(cur) + ' → ' + qty(rec.onHand));
        }
        if (rec.min != null && rec.min !== s.min) rec.acts.push('minimum ' + (s.min == null ? 'set to ' : (s.min + ' → ')) + rec.min);
        if (rec.max != null && rec.max !== s.max) rec.acts.push('maximum ' + (s.max == null ? 'set to ' : (s.max + ' → ')) + rec.max);
        if (rec.shelf && rec.shelf !== (s.shelf || '')) rec.acts.push('shelf spot ' + rec.shelf);
        if (rec.uom && rec.uom !== (s.uom || '')) rec.acts.push('unit ' + rec.uom);
        if (rec.notes && rec.notes !== (s.notes || '')) rec.acts.push('note changed');
        if (rec.price != null && rec.price !== s.price) rec.acts.push('last paid ' + money(rec.price));
        if (rec.vendorText && rec.vendorText !== vendorName(s)) rec.acts.push('bought from ' + rec.vendorText);
      }
      out.push(rec);
    }
    return { rows: out };
  }

  /* Is this sheet machines or materials? Decided on the headers, not on the
     person remembering to say, because they will not. A serial or a unit
     number column means machines; nothing else has one. */
  function sheetKind(text) {
    const first = (parseDelim(text)[0] || []).map(normHead);
    const gear = first.some(h => ['serial', 'serial number', 'unit number', 'make and model', 'machine'].includes(h));
    const shelf = first.some(h => ['in stock', 'on hand', 'minimum', 'bought from'].includes(h));
    return gear && !shelf ? 'gear' : 'shelf';
  }

  function readGear(text) {
    const rows = parseDelim(text);
    if (!rows.length) return { rows: [], problem: 'There is nothing in there to read.' };

    let map = {}, start = 0, hits = 0;
    const first = rows[0].map(normHead);
    GEAR_COLS.forEach(([key, , aliases]) => {
      const i = first.findIndex(h => h && aliases.includes(h));
      if (i >= 0) { map[key] = i; hits++; }
    });
    if (hits >= 2) start = 1;
    else { map = {}; GEAR_COLS.forEach(([key], i) => { map[key] = i; }); start = 0; }

    const byId = new Map(S.catalog.units.map(u => [String(u.id).toUpperCase(), u]));
    const serials = new Map();
    S.catalog.units.forEach(u => { if (u.serial) serials.set(String(u.serial).trim().toUpperCase(), u); });
    const seen = new Set();
    const out = [];
    let lastGroup = '';

    for (let r = start; r < rows.length; r++) {
      const cells = rows[r];
      const get = k => (map[k] == null ? '' : String(cells[map[k]] == null ? '' : cells[map[k]]).trim());
      const code = get('code').toUpperCase();
      const name = get('name');
      if (!code && !name) continue;

      const rec = { line: r + 1, code, name, acts: [], warn: '' };
      const existing = code ? byId.get(code) : null;
      if (get('group')) lastGroup = get('group');

      if (code && seen.has(code)) { rec.warn = 'That code is on this sheet twice. Only the first was read.'; out.push(rec); continue; }
      if (code && !existing) {
        if (!name) { rec.warn = 'A code with no name. Skipped.'; out.push(rec); continue; }
        rec.mode = 'new'; rec.id = code;
      } else if (!code) {
        if (!name) { rec.warn = 'No code and no name. Skipped.'; out.push(rec); continue; }
        rec.mode = 'new'; rec.id = null;
      } else { rec.mode = 'edit'; rec.id = existing.id; rec.item = existing; }
      if (code) seen.add(code);

      rec.group = get('group') || lastGroup || 'Shop added';
      rec.unitNo = get('unitNo');
      rec.serial = get('serial');
      rec.model = get('model');
      rec.notes = get('notes');

      const st = normHead(get('status'));
      rec.status = st ? (STATUSES.find(s => normHead(s) === st) ||
        (/(dead|scrap|retire|written|write)/.test(st) ? 'Written off' :
         /(lost|missing|gone)/.test(st) ? 'Lost' :
         /(broke|repair|out of)/.test(st) ? 'Out of service' :
         /(good|ok|active|in service|circulation|working)/.test(st) ? 'In service' : null)) : null;
      if (get('status') && !rec.status) rec.warn = `"${get('status')}" is not a status the app knows. Use one of: ${STATUSES.join(', ')}.`;

      // A serial already carried by a different machine is nearly always a typo
      // or a row pasted onto the wrong line, and it is the one mistake that is
      // genuinely hard to unpick afterwards.
      if (rec.serial) {
        const owner = serials.get(rec.serial.toUpperCase());
        if (owner && owner.id !== rec.id) {
          rec.warn = `Serial ${rec.serial} is already on ${owner.name} ${owner.unitNo || ''} (${owner.id}). Skipped.`;
          out.push(rec); continue;
        }
      }

      if (rec.mode === 'new') {
        rec.acts.push('new machine on the fleet');
        if (rec.serial) rec.acts.push('serial ' + rec.serial);
      } else {
        const u = rec.item;
        if (name && name !== u.name) rec.acts.push('renamed from "' + u.name + '"');
        if (rec.serial && rec.serial !== (u.serial || '')) rec.acts.push(u.serial ? 'serial ' + u.serial + ' → ' + rec.serial : 'serial set to ' + rec.serial);
        if (rec.unitNo && rec.unitNo !== (u.unitNo || '')) rec.acts.push('unit number ' + rec.unitNo);
        if (rec.model && rec.model !== (u.model || '')) rec.acts.push('model ' + rec.model);
        if (rec.notes && rec.notes !== (u.notes || '')) rec.acts.push('note changed');
        const now = whereNow(u.id);
        if (rec.status && rec.status !== now) rec.acts.push(now.toLowerCase() + ' → ' + rec.status.toLowerCase());
      }
      out.push(rec);
    }
    return { rows: out };
  }

  async function applyGear(recs) {
    let created = 0, changed = 0, moved = 0;
    for (const rec of recs) {
      if (rec.warn || !rec.acts.length) continue;
      let u = rec.item;
      if (rec.mode === 'new') {
        const id = rec.id || nextTag(rec.group, 'unit', { name: rec.name });
        u = {
          id, kind: 'unit', group: rec.group, name: rec.name,
          unitNo: rec.unitNo || '', serial: rec.serial || '', model: rec.model || '',
          status: 'Active', dop: /negative air|vacuum|scrubber/i.test(rec.group + ' ' + rec.name),
          home: 'SHOP', notes: rec.notes || '', source: 'sheet',
          addedBy: S.me || '', addedAt: AM.nowISO()
        };
        S.catalog.units.push(u);
        rec.id = id;
        created++;
      } else {
        if (rec.name && rec.name !== u.name) u.name = rec.name;
        if (rec.serial) u.serial = rec.serial;
        if (rec.unitNo) u.unitNo = rec.unitNo;
        if (rec.model) u.model = rec.model;
        if (rec.notes) u.notes = rec.notes;
        changed++;
      }
    }
    await AM.saveCatalog();

    /* A status change is a movement, not a field. Written off and lost are
       facts about a machine with a date and a name on them, and the rest of the
       app already reads them from the log. */
    for (const rec of recs) {
      if (rec.warn || !rec.status || !rec.id) continue;
      const now = whereNow(rec.id);
      if (now === rec.status) continue;
      const note = 'Set from the equipment sheet' + (rec.notes ? ': ' + rec.notes : '');
      if (rec.status === 'Written off') await AM.record({ type: 'WRITEOFF', itemId: rec.id, note });
      else if (rec.status === 'Lost') await AM.record({ type: 'MISSING', itemId: rec.id, note });
      else if (rec.status === 'Out of service') await AM.record({ type: 'REPAIR', itemId: rec.id, note });
      // Back in service means different things depending on where it was: a
      // broken one is fixed, a lost one has turned up.
      else if (rec.status === 'In service') {
        await AM.record({ type: now === 'Out of service' ? 'FIXED' : 'FOUND', itemId: rec.id, note });
      }
      moved++;
    }
    return { created, changed, moved };
  }

  async function applySheet(recs) {
    let created = 0, changed = 0, counted = 0;
    for (const rec of recs) {
      if (rec.warn || !rec.acts.length) continue;
      let s = rec.item;
      if (rec.mode === 'new') {
        const id = rec.id || nextTag(rec.group, 'stock', { name: rec.name });
        s = {
          id, kind: 'stock', group: rec.group, name: rec.name,
          cls: 'consumed', uom: rec.uom || 'EA', increments: [],
          onHand: null, min: null, max: null, shelf: rec.shelf || '',
          price: rec.price == null ? null : rec.price, notes: rec.notes || '',
          source: 'sheet', addedBy: S.me || '', addedAt: AM.nowISO()
        };
        S.catalog.stock.push(s);
        rec.id = id;
        created++;
      } else {
        if (rec.name && rec.name !== s.name) s.name = rec.name;
        if (rec.uom) s.uom = rec.uom;
        if (rec.shelf) s.shelf = rec.shelf;
        if (rec.notes) s.notes = rec.notes;
        if (rec.price != null) s.price = rec.price;
        changed++;
      }
      if (rec.min != null) s.min = rec.min;
      if (rec.max != null) s.max = rec.max;
      if (rec.vendorText) {
        const v = vendorList().find(x => normHead(x.name) === normHead(rec.vendorText));
        if (v) s.vendorId = v.id; else s.vendor = rec.vendorText;
      }
    }
    await AM.saveCatalog();

    // Counts are movements, not edits, so they go on the record with a name and
    // a time against them like every other count does.
    for (const rec of recs) {
      if (rec.warn || rec.onHand == null) continue;
      const id = rec.id;
      if (!id) continue;
      /* A box that opens into singles is counted on the single, never on its own. */
      const box = S.catalog.stock.find(x => x.id === id);
      if (box && AM.boxOpensInto(box)) continue;
      const cur = AM.derive().onHand.get(id);
      if (cur === rec.onHand) continue;
      await AM.record({ type: 'COUNT', itemId: id, qty: rec.onHand, via: 'sheet' });
      counted++;
    }
    return { created, changed, counted };
  }

  // Exposed so the sheet round trip can be tested without a browser.
  AM.sheetCSV = sheetCSV; AM.readSheet = readSheet; AM.applySheet = applySheet;
  AM.gearCSV = gearCSV; AM.readGear = readGear; AM.applyGear = applyGear; AM.sheetKind = sheetKind;

  let sheetPlan = null;

  AM.screens['#/sheet'] = function () {
    const d = AM.derive();
    const total = S.catalog.stock.length;
    const done = S.catalog.stock.filter(s => d.onHand.get(s.id) != null).length;
    const mins = S.catalog.stock.filter(s => s.min != null).length;
    const noSerial = S.catalog.units.filter(u => !u.serial).length;
    return `
    <div class="wrap wide">
      <div class="panel">
        <a class="back-link" href="#/setup">Back to settings</a>
        <h2>The shop, as a spreadsheet</h2>
        <p class="muted">Take a list out to Excel, work down it, bring the same sheet back in.</p>
        ${AM.why('It goes both ways, for the shelf and for the equipment. Nothing here ever deletes a line: a row taken off the sheet is a row somebody deleted in Excel, which is not the same as a decision to stop stocking something. A blank cell means leave that one alone rather than clear it, because half a sheet filled in is the normal state of a sheet being filled in.', 'What it will and will not do to your list')}
        <div class="stat-row">
          <div class="stat"><b>${total}</b><span>on the shelf</span></div>
          <div class="stat ${done < total ? 'warn' : ''}"><b>${done}</b><span>counted</span></div>
          <div class="stat ${mins < total ? 'warn' : ''}"><b>${mins}</b><span>have a minimum</span></div>
          <div class="stat"><b>${S.catalog.units.length}</b><span>machines</span></div>
          <div class="stat ${noSerial ? 'warn' : ''}"><b>${noSerial}</b><span>with no serial</span></div>
        </div>
      </div>

      <div class="panel">
        <h2>Out to Excel</h2>
        <p class="muted">Two lists, because they are two different jobs. The shelf is counting. The equipment is serial numbers and whether a machine is still in circulation.</p>
        <div class="two-up">
          <div>
            <h3 class="grp">The shelf</h3>
            <p class="muted small">${S.catalog.stock.length} materials, with the counts and minimums already in.</p>
            <div class="row"><button class="btn" id="shGet">Download the shelf</button>
            <button class="btn-ghost" id="shCopy">Copy it</button></div>
          </div>
          <div>
            <h3 class="grp">The equipment</h3>
            <p class="muted small">${S.catalog.units.length} machines. ${noSerial} ${noSerial === 1 ? 'has' : 'have'} no serial on file, which is the column to work down.</p>
            <div class="row"><button class="btn" id="gearGet">Download the equipment</button>
            <button class="btn-ghost" id="gearCopy">Copy it</button></div>
          </div>
        </div>
        <p class="muted small"><b>Leave the Code column alone.</b> Everything else can be changed freely, names included.</p>
      </div>

      <div class="panel">
        <h2>Back in from Excel</h2>
        <p class="muted">Drop the file in, or paste the rows straight out of Excel. Nothing changes until you have read the list it builds.</p>
        <div class="row">
          <label class="btn-ghost file-btn">Choose the file<input type="file" id="shFile" accept=".csv,.txt,.tsv" hidden></label>
          <span class="muted small" id="shFileName"></span>
        </div>
        <textarea id="shText" class="paste" rows="8" placeholder="Code&#9;Item&#9;Group&#9;Unit&#9;In stock&#9;Minimum&#9;…"></textarea>
        <div class="row"><button class="btn-ghost" id="shRead">Read it</button></div>
        <div id="shOut"></div>
      </div>

      <div class="panel note">
        <h2>Adding lines</h2>
        <p>A row with a name and no code is something new, on either sheet. It gets a code of its own when it comes in, worked out from its group and carried on from the last one, and the sticker for it is ready to print straight after. Put it under the group heading it belongs to and the group can be left blank.</p>
        <p>On the equipment sheet, Status answers whether a machine is still in circulation: ${STATUSES.join(', ')}. Changing it is recorded as a real movement with your name and the date on it, the same as pulling a machine at tear down, so nothing quietly disappears off the fleet.</p>
      </div>
    </div>`;
  };

  AM.after['#/sheet'] = function () {
    const out = $('#shOut');

    const save = (csv, what) => {
      const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'A&M ' + what + ' ' + AM.dayISO() + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      AM.toast('Downloaded. Open it in Excel.');
    };
    const copy = csv => navigator.clipboard.writeText(csv).then(
      () => AM.toast('Copied. Paste it into a blank sheet in Excel.'),
      () => AM.toast('Could not copy. Use the download instead.', 'warn'));

    $('#shGet').onclick = () => save(sheetCSV(), 'shelf');
    $('#shCopy').onclick = () => copy(sheetCSV());
    $('#gearGet').onclick = () => save(gearCSV(), 'equipment');
    $('#gearCopy').onclick = () => copy(gearCSV());

    const file = $('#shFile');
    file.onchange = () => {
      const f = file.files && file.files[0];
      if (!f) return;
      $('#shFileName').textContent = f.name;
      const fr = new FileReader();
      fr.onload = () => { $('#shText').value = String(fr.result || ''); draw(); };
      fr.readAsText(f);
    };

    function draw() {
      const text = $('#shText').value;
      if (!text.trim()) { out.innerHTML = ''; sheetPlan = null; return; }
      const kind = sheetKind(text);
      const res = kind === 'gear' ? readGear(text) : readSheet(text);
      if (res.problem) { out.innerHTML = `<p class="muted pad-y">${esc(res.problem)}</p>`; sheetPlan = null; return; }
      sheetPlan = { kind, rows: res.rows };

      const doing = res.rows.filter(r => !r.warn && r.acts.length);
      const quiet = res.rows.filter(r => !r.warn && !r.acts.length).length;
      const bad = res.rows.filter(r => r.warn);
      const newOnes = doing.filter(r => r.mode === 'new').length;

      out.innerHTML = `
        <p class="clear-note">Read as ${kind === 'gear' ? 'the equipment list' : 'the shelf'}.</p>
        <div class="stat-row">
          <div class="stat"><b>${doing.length}</b><span>lines change</span></div>
          <div class="stat"><b>${newOnes}</b><span>new to the ${kind === 'gear' ? 'fleet' : 'shelf'}</span></div>
          <div class="stat"><b>${quiet}</b><span>read, nothing to do</span></div>
          ${bad.length ? `<div class="stat warn"><b>${bad.length}</b><span>could not be read</span></div>` : ''}
        </div>
        ${bad.length ? `<div class="panel note bad"><h2>Skipped</h2>${bad.map(r =>
          `<div class="muted small">Row ${r.line}: ${esc(r.name || r.code || '')} · ${esc(r.warn)}</div>`).join('')}</div>` : ''}
        ${doing.length ? `<table class="tbl"><thead><tr><th>Row</th><th>Item</th><th>Code</th><th>What happens</th></tr></thead><tbody>
          ${doing.slice(0, 400).map(r => `<tr>
            <td class="n">${r.line}</td>
            <td><strong>${esc(r.name || (r.item ? r.item.name : ''))}</strong></td>
            <td class="line-id">${esc(r.id || 'new code')}</td>
            <td class="small">${r.acts.map(esc).join(' · ')}</td>
          </tr>`).join('')}
        </tbody></table>
        ${doing.length > 400 ? `<p class="muted small">Showing the first 400 of ${doing.length}.</p>` : ''}
        <div class="row"><button class="btn big" id="shGo">Bring these ${doing.length} in</button></div>`
        : `<p class="muted pad-y">Read it, and nothing on this sheet is different to what the app already has.</p>`}`;

      const go = $('#shGo');
      if (go) go.onclick = async () => {
        go.disabled = true; go.textContent = 'Working through it…';
        const gear = sheetPlan.kind === 'gear';
        const r = gear ? await applyGear(sheetPlan.rows) : await applySheet(sheetPlan.rows);
        const bits = [];
        if (r.created) bits.push(`${r.created} new ${gear ? 'machine' : 'line'}${r.created === 1 ? '' : 's'}`);
        if (r.changed) bits.push(`${r.changed} updated`);
        if (r.counted) bits.push(`${r.counted} counted`);
        if (r.moved) bits.push(`${r.moved} status change${r.moved === 1 ? '' : 's'}`);
        AM.toast((bits.join(', ') || 'Nothing to do') + '.', 'ok');
        $('#shText').value = '';
        AM.go(gear ? '#/gear' : '#/shelf');
      };
    }

    $('#shRead').onclick = draw;
  };

  AM.screens['#/labels'] = function () {
    const pre = /[?&]ids=([^&]+)/.exec(location.hash);
    if (lbTickedFor !== location.hash) {
      lbTickedFor = location.hash;
      lbTicked = new Set(pre ? decodeURIComponent(pre[1]).split(',').filter(Boolean) : []);
      lbTickedKind = '';
    }
    // Arriving from the shelf or from Find, already knowing what is being
    // printed, so it should not have to be picked again.
    const kindPre = (/[?&]kind=([a-z]+)/.exec(location.hash) || [])[1] || '';
    const cameFrom = /[?&]from=shelf/.test(location.hash) ? '#/shelf'
      : /[?&]from=gear/.test(location.hash) ? '#/gear' : '#/setup';
    return `
    <div class="wrap wide">
      <div class="panel no-print">
        <a class="back-link" href="${cameFrom}">${cameFrom === '#/shelf' ? 'Back to materials' : cameFrom === '#/gear' ? 'Back to the equipment' : 'Back to settings'}</a>
        <h2>Labels</h2>
        <p class="muted">Pick what you are printing, pick the sheet you buy, build it, print it.</p>
        ${AM.why('The code carries the tag and nothing else. A short code means a coarse pattern, and a coarse pattern is what still reads after spray glue, grit and a scratched face. The serial is printed underneath on purpose, so that when a tag is unreadable somebody can still read the number out over the radio.', 'Why the stickers look like that')}
        <div class="lbl-controls">
          <label class="fld">What are you printing
            <select id="lbKind">
              <option value="unit" ${kindPre === 'unit' ? 'selected' : ''}>Machine stickers</option>
              <option value="shelf" ${kindPre === 'shelf' ? 'selected' : ''}>Material stickers, for the shelf edge</option>
              <option value="book" ${kindPre === 'book' ? 'selected' : ''}>A printed book of codes, for anything too small to sticker</option>
            </select></label>
          <label class="fld">Sticker sheet
            <select id="lbSheet">
              ${(() => { const pick = lastSheet(); const known = allSheets().some(x => x[0] === pick);
                return allSheets().map(([k, v]) => `<option value="${esc(k)}" ${(known ? pick === k : k === SHEETS[0][0]) ? 'selected' : ''}>${esc(v.name)}</option>`).join(''); })()}
            </select></label>
          <label class="fld">Start at sticker<input id="lbStart" type="number" min="1" value="1"></label>
          <button class="btn" id="lbGo">Build the sheet</button>
          <button class="btn-ghost" id="lbPrint">Print</button>
        </div>
        <div class="row list-acts">
          <label class="chk"><input type="checkbox" id="lbOutline"> Test page: boxes only, on plain paper</label>
          <button class="btn-ghost" id="lbSizes">My label sizes</button>
        </div>
        <p class="muted small" id="lbCount"></p>
        <p class="muted small"><b>Print at 100%, page scaling off</b>, or nothing lines up. New labels? Print the test page on plain paper and hold it over a label sheet against a window first.</p>
      </div>
      <div class="panel no-print" id="lbPickPanel">
        <div class="panel-head">
          <div><h2>Pick which ones</h2>
          <p class="muted small" id="lbPickHelp">Search, then tick the ones you want on the sheet. Nothing ticked prints everything the search shows.</p></div>
        </div>
        <!-- The search sits on top of the list it searches (Jen, 2026-11-25).
             It used to be a "Filter to" box off to the right under "What are
             you printing", where nobody took it for a search. -->
        <input id="lbFilter" class="search lb-search" type="search" placeholder="Search by name, code, serial or group, for example gloves, DEH or PPE" autocomplete="off">
        <div class="row list-acts" id="lbActs">
          <button class="btn-ghost" id="lbToday">Added today</button>
          <button class="btn-ghost" id="lbWeek">Added this week</button>
          <button class="btn-ghost" id="lbAllShown">Tick all shown</button>
          <button class="btn-ghost" id="lbNone">Untick all</button>
        </div>
        <p class="clear-note" id="lbTickNote"></p>
        <div id="lbPick" class="lb-pick"></div>
        ${AM.why('First sheet on plain paper held over the label stock against a window tells you in five seconds whether the printer is honest. Polyester face with a polycarbonate overlaminate, permanent 3M adhesive on the powder-coated housings, applied on a degreased flat face away from the handle, with clear tape over the top. Anything you had to scan twice gets replaced, not left.', 'How to stick them on so they last')}
      </div>
      <div id="lbOut"></div>
    </div>`;
  };

  /* Setting up a sheet size, so a new box of labels does not need Bruce. */
  function sizesModal() {
    const own = ownSheets();
    const n = id => parseFloat(($('#' + id) || {}).value);
    AM.modal(`
      <h3>My label sizes</h3>
      <p class="muted small">Find the numbers in Word: <b>Mailings</b>, <b>Labels</b>, <b>Options</b>, pick the Avery number, then <b>Details</b>. Or on avery.com, search the number and look under Template Specifications. All in inches.</p>
      ${own.length ? `<table class="tbl"><thead><tr><th>Sheet</th><th class="n">Per sheet</th><th class="n">Size</th><th></th></tr></thead><tbody>
        ${own.map(o => `<tr><td><strong>${esc(o.name)}</strong></td><td class="n">${o.cols * o.rows}</td><td class="n">${o.h} × ${o.w}</td>
          <td><button class="btn-ghost lsDel" data-k="${esc(o.key)}">Remove</button></td></tr>`).join('')}
      </tbody></table>` : ''}
      <h4>Add a sheet</h4>
      <label class="fld">Start from the numbers of
        <select id="lsFrom"><option value="">nothing, I will type them</option>
          ${SHEETS.filter(([k, v]) => !v.cut).map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)}</option>`).join('')}
        </select></label>
      <label class="fld">Name<input id="lsName" placeholder="for example Avery 5395" autocomplete="off"></label>
      <div class="grid2">
        <label class="fld">Number across<input id="lsCols" type="number" min="1" step="1"></label>
        <label class="fld">Number down<input id="lsRows" type="number" min="1" step="1"></label>
        <label class="fld">Label width<input id="lsW" type="number" min="0" step="0.001"></label>
        <label class="fld">Label height<input id="lsH" type="number" min="0" step="0.001"></label>
        <label class="fld">Top margin<input id="lsTop" type="number" min="0" step="0.001"></label>
        <label class="fld">Side margin<input id="lsLeft" type="number" min="0" step="0.001"></label>
        <label class="fld">Horizontal pitch<input id="lsPX" type="number" min="0" step="0.001"></label>
        <label class="fld">Vertical pitch<input id="lsPY" type="number" min="0" step="0.001"></label>
      </div>
      <p class="muted small">Pitch is a label plus the gap to the next one. With no gap, the pitch is the same as the label.</p>
      <p class="small" id="lsSay"></p>
      <div class="row"><button class="btn big" id="lsSave">Save this size</button>
      <button class="btn-ghost" onclick="AM.closeModal()">Close</button></div>
    `, el => {
      const read = () => ({ name: ($('#lsName', el).value || '').trim(), cols: Math.round(n('lsCols')), rows: Math.round(n('lsRows')),
        w: n('lsW'), h: n('lsH'), top: n('lsTop') || 0, left: n('lsLeft') || 0, pitchX: n('lsPX'), pitchY: n('lsPY') });
      const say = () => {
        const o = read(), out = $('#lsSay', el);
        if (!(o.cols > 0 && o.rows > 0 && o.w > 0 && o.h > 0)) { out.textContent = ''; return; }
        if (!(o.pitchX > 0)) o.pitchX = o.w;
        if (!(o.pitchY > 0)) o.pitchY = o.h;
        const p = sheetProblem(o);
        out.className = 'small ' + (p ? 'bad-text' : 'good-text');
        out.textContent = p || `Fits the page: ${o.cols * o.rows} labels, ${o.h} × ${o.w} in.`;
      };
      $$('input', el).forEach(i => i.oninput = say);
      $('#lsFrom', el).onchange = () => {
        const k = $('#lsFrom', el).value; if (!k) return;
        const v = sheetById(k);
        const put = (id, x) => { $('#' + id, el).value = String(+Number(x).toFixed(4)); };
        $('#lsName', el).value = v.name.split(' · ')[0];
        put('lsCols', v.cols); put('lsRows', v.rows); put('lsW', v.w); put('lsH', v.h);
        put('lsTop', v.top); put('lsLeft', v.left); put('lsPX', v.w + v.gapX); put('lsPY', v.h + v.gapY);
        say();
      };
      $$('.lsDel', el).forEach(b => b.onclick = async () => {
        S.catalog.settings = S.catalog.settings || {};
        S.catalog.settings.labelSheets = ownSheets().filter(x => x.key !== b.dataset.k);
        await AM.saveCatalog();
        AM.closeModal(); AM.render();
      });
      $('#lsSave', el).onclick = async () => {
        const o = read();
        if (!o.name) { AM.toast('Give it a name, like Avery 5395.', 'warn'); return; }
        if (!(o.cols > 0 && o.rows > 0)) { AM.toast('How many across and how many down?', 'warn'); return; }
        if (!(o.w > 0 && o.h > 0)) { AM.toast('Type the label width and height.', 'warn'); return; }
        if (!(o.pitchX > 0)) o.pitchX = o.w;
        if (!(o.pitchY > 0)) o.pitchY = o.h;
        const p = sheetProblem(o);
        if (p) { AM.toast(p, 'bad'); return; }
        const key = 'own-' + Date.now().toString(36);
        S.catalog.settings = S.catalog.settings || {};
        S.catalog.settings.labelSheets = ownSheets().concat([{ key, ...o, addedBy: S.me || '', addedAt: AM.nowISO() }]);
        const saved = await AM.saveCatalog();
        if (saved === false) return;
        rememberSheet(key);
        AM.closeModal();
        AM.toast(`${o.name} saved. It is picked on Sticker sheet now. Print the test page first.`);
        AM.render();
      };
    });
  }

  AM.after['#/labels'] = function () {
    const draw = () => {
      const kind = $('#lbKind').value;
      const sheet = sheetById($('#lbSheet').value);
      const skip = Math.max(0, (parseInt($('#lbStart').value, 10) || 1) - 1);
      const f = $('#lbFilter').value.trim().toLowerCase();
      /* Every word typed has to be there, in any order: "nitrile l" finds
         Nitrile Gloves L. */
      const words = f.split(/\s+/).filter(Boolean);
      const hits = text => { const t = String(text || '').toLowerCase(); return words.every(w => t.includes(w)); };
      const out = $('#lbOut');
      /* The book has no ticking, but it is still searched, so the search box
         stays and only the tick list goes. */
      const isBook = kind === 'book';
      ['lbPick', 'lbActs', 'lbTickNote'].forEach(k => { const el = $('#' + k); if (el) el.style.display = isBook ? 'none' : ''; });
      const help = $('#lbPickHelp');
      if (help) help.textContent = isBook ? 'Search to narrow the book down, or leave it empty for every material.' : 'Search, then tick the ones you want on the sheet. Nothing ticked prints everything the search shows.';

      /* The book is a different animal: it is a page somebody flips through at
         the shelf, not a die cut sheet, so it keeps the flowing layout. */
      if (kind === 'book') {
        const list = S.catalog.stock.filter(s => hits(s.id + ' ' + s.name + ' ' + s.group));
        out.className = 'lbl-sheet book';
        out.innerHTML = list.map(s => `
          <div class="bk">
            <div class="bk-qr">${AM.makeQR(s.id, 6)}</div>
            <div class="bk-nm">${esc(s.name)}</div>
            <div class="bk-tag">${esc(s.id)}</div>
          </div>`).join('');
        $('#lbCount').textContent = `${list.length} in the book.`;
        return;
      }

      const pool = kind === 'unit' ? S.catalog.units : S.catalog.stock;
      if (lbTickedKind && lbTickedKind !== kind) lbTicked.clear();
      lbTickedKind = kind;
      const shown = pool.filter(x => hits(x.id + ' ' + x.name + ' ' + (x.unitNo || '') + ' ' + (x.serial || '') + ' ' + (x.group || '') + ' ' + (x.model || '')));
      const ticked = pool.filter(x => lbTicked.has(String(x.id)));
      const list = ticked.length ? ticked : shown;
      drawPick(shown, ticked.length);

      const cell = sheet.size === 'xs' ? 2 : sheet.size === 'lg' ? 5 : 3;
      const face = x => {
        const qr = `<div class="lb-qr">${AM.makeQR(x.id, cell)}</div>`;
        if (sheet.size === 'xs') {
          return qr + `<div class="lb-t"><div class="lb-tag">${esc(x.id)}</div></div>`;
        }
        if (kind === 'unit') {
          return qr + `<div class="lb-t">
            <div class="lb-tag">${esc(x.id)}</div>
            <div class="lb-nm">${esc(x.name)}${x.unitNo ? ' ' + esc(x.unitNo) : ''}</div>
            ${x.serial ? `<div class="lb-ser">${esc(x.serial)}</div>` : ''}
            <div class="lb-own">A&amp;M Abatement Services</div>
          </div>`;
        }
        /* What one scan takes, as big as the name (Jen, 2026-11-25): the
           person pulling an order has to see at a glance whether this sticker
           is a box, a roll or a single. */
        const p = AM.packOf(x);
        return qr + `<div class="lb-t">
          <div class="lb-unit">${esc(String(AM.uomWord(x.uom, 1) || 'each').toUpperCase())}<span>per scan</span></div>
          ${p ? `<div class="lb-pack">${esc(p.size + ' ' + p.piece)} in one</div>` : ''}
          <div class="lb-nm big">${esc(x.name)}</div>
          <div class="lb-tag">${esc(x.id)}</div>
          ${x.min != null ? `<div class="lb-ser">minimum ${qty(x.min)}</div>` : ''}
        </div>`;
      };

      const per = sheet.cols * sheet.rows;
      const at = (i) => {
        const c = i % sheet.cols, r = Math.floor(i / sheet.cols);
        return `left:${(sheet.left + c * (sheet.w + sheet.gapX)).toFixed(4)}in;top:${(sheet.top + r * (sheet.h + sheet.gapY)).toFixed(4)}in;width:${sheet.w}in;height:${sheet.h}in`;
      };
      /* The test page: every label drawn as an empty numbered box, so a new
         sheet can be checked on plain paper before a real one is spent. */
      if ($('#lbOutline') && $('#lbOutline').checked) {
        let t = `<div class="sheet">`;
        for (let i = 0; i < per; i++) t += `<div class="lb test" style="${at(i)}"><span>${i + 1}</span></div>`;
        out.className = 'sheets';
        out.innerHTML = t + `</div>`;
        $('#lbCount').textContent = `Test page for this sheet: ${per} boxes. Print it on plain paper, hold it over a label sheet against a window, and every box should sit on a label.`;
        return;
      }
      /* A big label that is not very wide (the 5395 badge is 3⅜ in): smaller
         words, or a ten letter tag runs off the edge. */
      const narrow = sheet.size === 'lg' && sheet.w < 3.6 ? 'narrow' : '';
      const cells = new Array(skip).fill(null).concat(list);
      const pages = Math.max(1, Math.ceil(cells.length / per));
      let html = '';
      for (let p = 0; p < pages; p++) {
        html += `<div class="sheet">`;
        for (let i = 0; i < per; i++) {
          const x = cells[p * per + i];
          if (!x) continue;
          html += `<div class="lb ${sheet.size} ${narrow} ${sheet.cut ? 'cut' : ''}" style="${at(i)}">${face(x)}</div>`;
        }
        html += `</div>`;
      }
      out.className = 'sheets';
      out.innerHTML = html;
      $('#lbCount').textContent = `${list.length} sticker${list.length === 1 ? '' : 's'} across ${pages} sheet${pages === 1 ? '' : 's'}` +
        (skip ? `, starting at number ${skip + 1} so the rest of a part-used sheet is not wasted.` : '.');
    };

    /* The pick list. Built from what the filter shows, newest first, so the
       ones just added are at the top without anybody scrolling a hundred pages. */
    function drawPick(shown, nTicked) {
      const box = $('#lbPick'), note = $('#lbTickNote');
      if (!box) return;
      const rows = shown.slice().sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')));
      const cap = 200;
      box.innerHTML = rows.length ? `<table class="tbl"><thead><tr><th></th><th>Tag</th><th>Name</th><th>Group</th><th>Added</th></tr></thead><tbody>
        ${rows.slice(0, cap).map(x => `<tr>
          <td><input type="checkbox" class="lbTick" data-id="${esc(x.id)}" ${lbTicked.has(String(x.id)) ? 'checked' : ''} aria-label="Print ${esc(x.id)}"></td>
          <td class="line-id">${esc(x.id)}</td>
          <td><strong>${esc(x.name)}</strong>${x.unitNo ? ' ' + esc(x.unitNo) : ''}${x.serial ? `<div class="muted small">${esc(x.serial)}</div>` : ''}</td>
          <td class="small">${esc(x.group || '')}</td>
          <td class="small">${x.addedAt ? esc(AM.dayISO(x.addedAt)) : ''}</td></tr>`).join('')}
        </tbody></table>${rows.length > cap ? `<p class="muted small">Showing the newest ${cap} of ${rows.length}. Search above to narrow it down.</p>` : ''}`
        : '<p class="muted">Nothing matches that search.</p>';
      note.textContent = nTicked
        ? `${nTicked} ticked. Only the ticked ones go on the sheet.`
        : 'Nothing ticked, so the sheet has everything the search shows.';
      $$('.lbTick', box).forEach(cb => cb.onchange = () => {
        if (cb.checked) lbTicked.add(cb.dataset.id); else lbTicked.delete(cb.dataset.id);
        draw();
      });
    }

    const tickAdded = days => {
      const kind = $('#lbKind').value;
      const pool = kind === 'unit' ? S.catalog.units : S.catalog.stock;
      const since = new Date(Date.now() - days * 86400000);
      const from = days <= 1 ? AM.dayISO() : AM.dayISO(since);
      const hit = pool.filter(x => x.addedAt && AM.dayISO(x.addedAt) >= from);
      lbTicked = new Set(hit.map(x => String(x.id)));
      $('#lbFilter').value = ''; AM.clearTyped($('#lbFilter'));
      if (!hit.length) AM.toast(days <= 1 ? 'Nothing was added today.' : 'Nothing was added in the last seven days.', 'warn');
      draw();
    };
    $('#lbToday').onclick = () => tickAdded(1);
    $('#lbWeek').onclick = () => tickAdded(7);
    $('#lbAllShown').onclick = () => { $$('.lbTick').forEach(cb => lbTicked.add(cb.dataset.id)); draw(); };
    $('#lbNone').onclick = () => { lbTicked.clear(); draw(); };

    ['lbKind', 'lbSheet', 'lbStart', 'lbFilter', 'lbOutline'].forEach(id => {
      const el = $('#' + id);
      if (el) el.oninput = draw;
    });
    $('#lbOutline').onchange = draw;
    $('#lbSheet').onchange = () => { rememberSheet($('#lbSheet').value); draw(); };
    $('#lbSizes').onclick = () => sizesModal();
    $('#lbGo').onclick = draw;
    $('#lbPrint').onclick = () => window.print();
    draw();
  };

  /* ------------------------------------------------------------ jobtread --- */

  AM.screens['#/link'] = function () {
    const unlinked = (S.catalog.jobs || []).filter(j => !j.jobtreadId && !j.closed);
    return `
    <div class="wrap wide">
      <div class="panel note">
        <a class="back-link" href="#/setup">Back to settings</a>
        <h2>One way, on purpose</h2>
        <p>Cost goes to JobTread. Nothing about where a machine is ever leaves here.</p>
        ${AM.why('JobTread has no equipment, no assets, no serials and no inventory anywhere in it, so where a machine is can only ever live here. Cost goes across as an internal bill that lands in draft for approval, flagged so it never reaches QuickBooks and corrupts what A&M owes.')}
      </div>

      <div class="panel">
        <h2>Setting it up</h2>
        <p class="muted" id="jtState">Checking…</p>

        <div class="setup">
          <div class="step" id="stepKey">
            <div class="step-n">1</div>
            <div class="step-b">
              <strong>Paste a grant key</strong>
              <div class="muted small">In JobTread: Settings, Integrations, API, Grants. It is shown once, so copy it before you close the box. It is kept on the server and never sent to a phone.</div>
              <div class="who-add">
                <input id="jtKey" type="password" placeholder="paste it here" autocomplete="off">
                <button class="btn" id="jtSave">Save</button>
              </div>
            </div>
          </div>

          <div class="step" id="stepOrg">
            <div class="step-n">2</div>
            <div class="step-b">
              <strong>Check it works</strong>
              <div class="muted small">Fills the organisation in by itself. Nothing to look up.</div>
              <button class="btn-ghost" id="jtProbe">Check the connection</button>
              <div id="jtProbeOut"></div>
            </div>
          </div>

          <div class="step" id="stepField">
            <div class="step-n">3</div>
            <div class="step-b">
              <strong>Make the link field</strong>
              <div class="muted small">A text field on Job called Inventory Job ID. It is the only way JobTread can tell whether a job has already been matched, so without it the same emergency job can be linked twice.</div>
              <button class="btn-ghost" id="jtField">Find or create it</button>
              <div id="jtFieldMsg"></div>
            </div>
          </div>

          <div class="step" id="stepStatus">
            <div class="step-n">4</div>
            <div class="step-b">
              <strong>Say which field means won</strong>
              <div class="muted small">JobTread has no real job status. Yours is a text option somebody typed. Match it wrong and it returns nothing at all, which looks exactly like a quiet week.</div>
              <button class="btn-ghost" id="jtFields">Show me the fields</button>
              <div id="jtFieldOut"></div>
            </div>
          </div>

          <div class="step" id="stepVendor">
            <div class="step-n">5</div>
            <div class="step-b">
              <strong>Pick the internal A&amp;M vendor</strong>
              <div class="muted small">Shop consumption goes across as a bill from A&amp;M to A&amp;M, flagged so it never reaches QuickBooks. Pick the account it comes from.</div>
              <div class="who-add">
                <select id="jtVend"><option value="">not set</option></select>
                <button class="btn-ghost" id="jtVendLoad">Load vendors</button>
              </div>
            </div>
          </div>
        </div>
        <p class="muted small">Keys die after three months of no use, not three months of age. A connection that only runs quarterly will stop working on its own.</p>
      </div>

      <div class="panel">
        <div class="panel-head"><div><h2>Waiting to be matched</h2>
          <p class="muted">Emergency work started here at 2am. The office creates the real job in JobTread anyway, because restoration cannot be billed without one. Match them here and everything logged over the weekend goes across.</p></div>
          <input id="jtSearch" placeholder="Job number or name, or leave empty for the newest" autocomplete="off" style="min-width:16rem"> <button class="btn" id="jtPull">Pull jobs from JobTread</button></div>
        ${unlinked.length ? unlinked.map(j => `
          <div class="find-row">
            <div><strong>${esc(jobLabel(j.id))}</strong><div class="muted small">${esc(j.address || '')} · started ${esc(fmtWhen(j.createdAt))} by ${esc(j.createdBy || '')}</div></div>
            <div><select class="jt-pick" data-id="${esc(j.id)}"><option value="">not matched yet</option></select></div>
          </div>`).join('')
        : '<p class="clear-note">Nothing is waiting. Every job here has a JobTread job against it.</p>'}
      </div>

      <div class="panel">
        <h2>Recent pushes</h2>
        <div id="jtLog" class="muted">Nothing yet.</div>
      </div>
    </div>`;
  };

  AM.after['#/link'] = async function () {
    const state = $('#jtState');
    let jtJobs = [];

    const post = (body) => fetch('/api/jobtread', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    }).then(r => r.json());

    const mark = (id, done) => { const el = $('#' + id); if (el) el.classList.toggle('done', !!done); };

    const load = async () => {
      try {
        const s = await fetch('/api/jobtread').then(r => r.json());
        state.textContent = s.connected
          ? `Connected${s.organizationId ? ', organisation ' + s.organizationId : ''}.`
          : 'Not connected yet. Start at step one.';
        mark('stepKey', s.connected);
        mark('stepOrg', !!s.organizationId);
        mark('stepField', !!s.inventoryIdFieldId);
        mark('stepStatus', !!(s.statusFieldId && s.wonOption));
        mark('stepVendor', !!s.internalVendorId);
        if (s.internalVendorId && $('#jtVend').options.length <= 1) {
          $('#jtVend').innerHTML = `<option value="${esc(s.internalVendorId)}" selected>${esc(s.internalVendorId)}</option>`;
        }
        $('#jtLog').innerHTML = (s.recent || []).length
          ? s.recent.map(e => `<div class="ev-row"><span class="ev-t">${esc(fmtWhen(e.at))}</span><span class="ev-d">${esc(e.action || '')} ${esc(e.error || e.result || e.documentId || '')}</span></div>`).join('')
          : 'Nothing yet.';
      } catch (e) { state.textContent = 'Could not reach the server.'; }
    };
    load();

    $('#jtSave').onclick = async () => {
      const key = $('#jtKey').value.trim();
      if (!key) { AM.toast('Paste the key first', 'warn'); return; }
      const res = await post({ action: 'saveKey', grantKey: key });
      $('#jtKey').value = '';
      AM.toast(res.ok ? 'Saved. Now check it works.' : (res.error || 'Did not save'), res.ok ? 'ok' : 'bad');
      load();
    };

    $('#jtProbe').onclick = async () => {
      const out = $('#jtProbeOut');
      out.innerHTML = '<p class="muted small">Asking JobTread…</p>';
      const res = await post({ action: 'probe' });
      if (res.error) { out.innerHTML = `<p class="bad small">${esc(res.error)}</p>`; return; }
      out.innerHTML = res.organizationId
        ? `<p class="good-line">Connected to ${esc(res.organizationName || res.organizationId)}.</p>`
        : `<p class="bad small">JobTread answered, but the key was refused. A dead key and a wrong key look the same from here, so if it was working before, make a new one.</p>`;
      load();
    };

    $('#jtField').onclick = async () => {
      const out = $('#jtFieldMsg');
      out.innerHTML = '<p class="muted small">Looking…</p>';
      const res = await post({ action: 'ensureField' });
      if (res.id) {
        out.innerHTML = `<p class="good-line">${res.created ? 'Created it.' : 'Already there.'}</p>`;
      } else if (res.manual) {
        out.innerHTML = `<p class="bad small">${esc(res.manual)}</p>`;
      } else {
        out.innerHTML = `<p class="bad small">${esc(res.error || 'Could not do that one.')}</p>`;
      }
      load();
    };

    $('#jtVendLoad').onclick = async () => {
      const res = await post({ action: 'vendors' });
      if (res.error) { AM.toast(res.error, 'bad'); return; }
      const sel = $('#jtVend');
      sel.innerHTML = '<option value="">not set</option>' +
        (res.vendors || []).map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
      AM.toast(`${(res.vendors || []).length} vendors`);
      sel.onchange = async () => {
        await post({ action: 'saveKey', internalVendorId: sel.value });
        AM.toast('Set');
        load();
      };
    };

    /* This answers the one question in the spec that nothing can be built
       around. JobTread has no native job status. What A&M calls won is a text
       string somebody typed into an option list. Guess the string wrong and the
       query returns nothing at all, which looks exactly like a quiet week. */
    $('#jtFields').onclick = async () => {
      $('#jtFieldOut').innerHTML = '<p class="muted">Asking JobTread…</p>';
      const res = await post({ action: 'fields' });
      if (res.error) { $('#jtFieldOut').innerHTML = `<p class="bad">${esc(res.error)}</p>`; return; }
      $('#jtFieldOut').innerHTML = `<table class="tbl"><thead><tr><th>Field</th><th>Options</th><th></th></tr></thead><tbody>
        ${(res.fields || []).map(f => `<tr><td><strong>${esc(f.name)}</strong><div class="muted small">${esc(f.type || '')}</div></td>
          <td class="small">${(f.options || []).map(o => esc(o.name)).join(', ') || '<span class="muted">could not read them</span>'}</td>
          <td><button class="btn-ghost pick-status" data-f="${esc(f.id)}">Use this as status</button></td></tr>`).join('')}
      </tbody></table>`;

      $$('.pick-status').forEach(b => b.onclick = async () => {
        const f = (res.fields || []).find(x => x.id === b.dataset.f);
        const opts = f.options || [];
        // If their options came back readable, pick from them. If not, type it,
        // because a wrong string returns nothing at all rather than an error.
        AM.modal(`<h3>Which option means won?</h3>
          ${opts.length
            ? `<div class="who-list">${opts.map(o => `<button class="who-pick" data-o="${esc(o.name)}">${esc(o.name)}</button>`).join('')}</div>`
            : `<p class="muted small">The options for this field could not be read, so type it exactly as it appears in JobTread. Capital letters and spaces matter.</p>
               <div class="who-add"><input id="wonTyped" placeholder="e.g. Won" autocomplete="off"><button class="btn" id="wonGo">Set</button></div>`}`,
          el => {
            $$('.who-pick', el).forEach(x => x.onclick = async () => {
              await post({ action: 'saveKey', statusFieldId: f.id, wonOption: x.dataset.o });
              AM.closeModal(); AM.toast('Set. Won jobs will pull through now.');
              load();
            });
            const g = $('#wonGo', el);
            if (g) g.onclick = async () => {
              const v = $('#wonTyped', el).value.trim();
              if (!v) return;
              await post({ action: 'saveKey', statusFieldId: f.id, wonOption: v });
              AM.closeModal(); AM.toast('Set. Pull jobs to check it returns something.');
              load();
            };
          });
      });
    };

    $('#jtPull').onclick = async () => {
      const r = await fetch('/api/jobtread', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'jobs', search: (($('#jtSearch') || {}).value || '').trim() }) });
      const res = await r.json();
      if (res.error) { AM.toast(res.error, 'bad'); return; }
      jtJobs = res.jobs || [];
      $$('.jt-pick').forEach(sel => {
        sel.innerHTML = '<option value="">not matched yet</option>' +
          jtJobs.filter(j => !j.closed).map(j => `<option value="${esc(j.id)}">${esc((j.number || '') + ' ' + j.name)} ${esc(j.address || '')}</option>`).join('');
        sel.onchange = async () => {
          if (!sel.value) return;
          const local = S.catalog.jobs.find(x => x.id === sel.dataset.id);
          const r2 = await fetch('/api/jobtread', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'linkJob', jobtreadJobId: sel.value, inventoryJobId: local.id })
          });
          const res2 = await r2.json();
          if (res2.error) { AM.toast(res2.error, 'bad'); return; }
          local.jobtreadId = sel.value;
          await AM.saveCatalog();
          AM.toast('Matched, and stamped on the job in JobTread.');
          AM.render();
        };
      });
      AM.toast(`${jtJobs.length} jobs pulled`);
    };
  };

  /* ------------------------------------------------------------- settings --- */

  AM.screens['#/setup'] = function () {
    const st = S.catalog.settings || {};
    return `
    <div class="wrap wide">
      <div class="panel">
        <h2>Set up once, then left alone</h2>
        <p class="muted">The tabs along the top are the work. Everything that gets set up once lives here.</p>
        <div class="setup-links">
          <a class="setup-link" href="#/sheet"><strong>The shelf, as a spreadsheet</strong><span>out to Excel and back in again</span></a>
          <a class="setup-link" href="#/prices"><strong>Prices from a sheet</strong><span>every price at once, with the day it takes effect</span></a>
          <a class="setup-link" href="#/bins"><strong>Waste bins</strong><span>what a full bin costs, bags in a bin, true-up from the real bill</span></a>
          <a class="setup-link" href="#/labels"><strong>Printable labels</strong><span>QR stickers for machines and shelf edges</span></a>
          <a class="setup-link ${S.conn.jobtread ? 'done' : ''}" href="#/link"><strong>JobTread</strong>
            <span>${S.conn.jobtread ? 'connected, and job matching' : 'not connected yet'}</span></a>
        </div>
      </div>

      <div class="panel">
        <h2>Problems phones hit</h2>
        <p class="muted">When a screen goes wrong on a phone, or the office is too busy to take a sync, it is written down here with who, when and which screen. Also what the waste log last did to each job's pickup task in JobTread.</p>
        <button class="btn-ghost" id="hlLoad">Show the latest</button>
        <div id="hlOut"></div>
      </div>

      <div class="panel">
        <h2>Everything the shop holds</h2>
        <p class="muted">Every machine and every material the app knows about.</p>
        ${AM.why('A&M’s own master spreadsheet and the material price list were built into the app, and the shop’s live list was filled from them. The two can drift apart when a new version of the app ships carrying something new, which is the only thing the last button below is for. It only ever adds what is missing, and it never touches a count, a minimum or anything anybody has written.', 'Where this list came from')}
        <div class="stat-row">
          <div class="stat"><b>${S.catalog.units.length}</b><span>machines</span></div>
          <div class="stat"><b>${S.catalog.stock.length}</b><span>shelf items</span></div>
          <div class="stat" id="seedStat"><b>—</b><span>in this version of the app</span></div>
        </div>
        <div class="row">
          <a class="btn" href="#/add">Add gear or materials</a>
          <a class="btn-ghost" href="#/sheet">Count the shelf in Excel</a>
          <button class="btn-ghost" id="seedPull">Bring in anything new from the master list</button>
        </div>
      </div>

      ${(() => {
        /* Two lists built by different people meet here: the shelf we grew off
           Hazmasters invoices, and the material price list the estimators keep.
           Where a line might be the same thing under two names, somebody who
           knows the shelf says so. It is never decided in code. */
        const dup = S.catalog.stock.filter(x => x.maybeSameAs);
        if (!dup.length) return '';
        return `<div class="panel">
          <h2>${dup.length} might be the same thing twice</h2>
          <p class="muted">Same thing means one line, one count. Different means two. Nobody but the shop can tell.</p>
          ${AM.groupFolds(dup, x => x.group || 'Materials', x => {
            const o = S.catalog.stock.find(y => y.id === x.maybeSameAs) || {};
            return `<div class="find-row">
              <div><strong>${esc(x.name)}</strong><span class="line-id">${esc(x.id)}</span>
                <div class="muted small">already on the shelf: ${esc(o.name || x.maybeSameAs)} <span class="line-id">${esc(x.maybeSameAs)}</span></div></div>
              <div class="row tight">
                <button class="btn-ghost dupSame" data-id="${esc(x.id)}">Same thing</button>
                <button class="btn-ghost dupDiff" data-id="${esc(x.id)}">Different</button>
              </div></div>`;
          })}
        </div>`;
      })()}

      <div class="panel" id="whoCanUse">
        <h2>Who can use it</h2>
        <p class="muted">Add a person, issue them a PIN, and every movement carries their name.</p>
        ${AM.why('There are no permission levels inside the app. If somebody has it, they have all of it. The control is at the point of handing it over, and every movement carries a name so a mistake can be traced back and put right rather than argued about. This list is also temporary: people belong to HR, and once HR is connected this reads from there instead, so a name is added once and every system knows. Nothing here is the master record.')}
        ${AM.anyPins() ? '' : `<div class="panel note">
          <h2>Sign-in is not switched on yet</h2>
          <p>Until somebody here has a PIN, the app still works the old way: a name picked off a list, which anybody can pick. Issue the first PIN below and from then on nobody gets in without their own four digits.</p>
        </div>`}
        ${(() => {
          /* Names that were only ever typed in to try the thing out can come
             straight off the list. A name that has actually done something
             cannot, because the log says "Zach took NEG-44 to the Park job" and
             deleting Zach would leave that sentence pointing at nobody. Those
             go quiet instead, and fold away out of the daily list. */
          const did = new Set(S.events.map(e => e.by).filter(Boolean));
          const all = S.catalog.users || [];
          const here = all.filter(u => u.active !== false);
          const gone = all.filter(u => u.active === false);
          /* One tidy line per person: name, a PIN tag, what they have done,
             and one small Actions list (Craig, 2026-11-20: three big buttons
             on every line looked untidy). The old buttons stay, hidden, so
             each action still runs exactly the same code. */
          const row = u => {
            const used = did.has(u.name), pin = AM.hasPin(u), off = u.active === false;
            const when = pin ? (u.pinSetAt ? esc(fmtWhen(u.pinSetAt)) : '') + (u.pinSetBy ? ' by ' + esc(u.pinSetBy) : '') : '';
            return `<div class="user-row${off ? ' off' : ''}">
              <div class="ur-main"><strong>${esc(u.name)}</strong>
                <span class="ur-tag ${pin ? 'ok' : 'no'}">${pin ? 'PIN set' : 'No PIN'}</span>
                ${u.stockIn === true ? '<span class="ur-tag ok" title="Can add a delivery from a packing slip or receipt on Stock arrived">Stock in from slip</span>' : ''}
                <span class="muted small">${pin && when ? 'issued ' + when : pin ? '' : 'cannot sign in yet'}${used ? '' : ' · never used the app'}</span></div>
              <select class="uact" data-n="${esc(u.name)}" aria-label="Actions for ${esc(u.name)}">
                <option value="">Actions</option>
                <option value="pin">${pin ? 'Reset the PIN' : 'Issue a PIN'}</option>
                <option value="tog">${off ? 'Turn access back on' : 'Take access away'}</option>
                <option value="sin">${u.stockIn === true ? 'Stop stock in from a slip' : 'Can stock in from a slip'}</option>
                ${used ? '' : '<option value="del">Remove from the list</option>'}
              </select>
              <span hidden><button class="upin" data-n="${esc(u.name)}"></button><button class="utog" data-n="${esc(u.name)}"></button><button class="usin" data-n="${esc(u.name)}"></button>${used ? '' : `<button class="udel" data-n="${esc(u.name)}"></button>`}</span>
            </div>`;
          };
          return `<div class="user-list">${here.map(row).join('') || '<p class="muted">Nobody on the list yet.</p>'}</div>
            ${gone.length ? `<details class="grp-fold">
              <summary><span class="grp">No longer here</span><span class="grp-tally">${gone.length}</span></summary>
              <div class="user-list">${gone.map(row).join('')}</div>
            </details>` : ''}`;
        })()}
        <div class="who-add"><input id="uNew" placeholder="Add somebody"><button class="btn" id="uAdd">Add</button></div>
        ${(() => {
          /* Everything needed to put the whole crew behind a PIN was already
             here, one person at a time, and nobody had used it once. Eleven
             people times four taps each, with a modal to dismiss between every
             one, is why. So it is one button: everybody who has not got a PIN
             gets one, and the list is shown once, in a form that can be read
             down a tailgate while people sign in.

             Nothing is issued to anybody who already has one. Resetting an
             existing PIN stays deliberate and stays one person at a time,
             because it silently drops that person's fingerprint on their own
             phone and they need telling. */
          const need = (S.catalog.users || []).filter(u => u.active !== false && !AM.hasPin(u));
          if (!need.length) return `<p class="clear-note">Everybody on the list has a PIN. Nobody gets into the app without their own four digits.</p>`;
          return `<div class="panel note">
            <h2>${need.length} ${need.length === 1 ? 'person has' : 'people have'} no PIN yet</h2>
            <p>${need.length === 1 ? 'That person cannot' : 'They cannot'} sign in, so ${need.length === 1 ? 'their' : 'their'} movements cannot carry a name. Issue them all in one go and hand them out in person.</p>
            <div class="row"><button class="btn big" id="pinAll">Issue a PIN to all ${need.length}</button></div>
          </div>`;
        })()}
        ${AM.why('Four digits each, generated here, shown once, and never readable again by anybody including this screen. Give them out face to face, watch each person sign in on their own phone, and let them put a fingerprint behind it when the app offers on that first sign-in. From then on they touch the sensor and nothing else. If somebody forgets theirs it is reset, not looked up, and a reset also clears the fingerprint on whatever phone they were using so they start again. Nobody shares a PIN: the whole reason the app knows who took a machine is that a PIN belongs to one person.', 'How to hand out PINs, and what to tell people')}
      </div>

      <div class="panel">
        <div class="panel-head"><div><h2>Who you buy from</h2>
        <p class="muted">Add a supplier in JobTread, then refresh here.</p></div>
        <button class="btn" id="vPull">Refresh from JobTread</button></div>

        <div class="muted small">
          ${vendorList().length
            ? `${vendorList().length} suppliers${S.catalog.vendorsAt ? ', last read ' + esc(fmtWhen(S.catalog.vendorsAt)) : ''}${S.catalog.vendorsFrom ? ' from ' + esc(S.catalog.vendorsFrom) : ''}.`
            : 'Nothing yet. Press refresh.'}
        </div>

        ${vendorList().length ? `<details class="grp-fold">
          <summary><span class="grp">The suppliers themselves</span>
          <span class="grp-tally">${vendorList().length}</span></summary>
          <div class="vend-list">
          ${vendorList().slice(0, 400).map(v => {
            const used = S.catalog.stock.filter(s => s.vendorId === v.id).length;
            return `<div class="vend-row"><span>${esc(v.name)}</span>
              <span class="muted small">${used ? used + ' item' + (used === 1 ? '' : 's') : ''}</span></div>`;
          }).join('')}
          </div>
        </details>` : ''}

        ${AM.why('This is a copy of JobTread’s supplier list, kept here only so the shop still works with no signal. JobTread owns it, so do not keep a list here by hand: two lists means one of them is wrong and nobody can tell which. The only thing this app owns is which supplier each shelf item is bought from, because JobTread has no idea your shelf exists.', 'Why this list is a copy and not the real one')}
      </div>

      <div class="panel">
        <h2>Numbers the app works off</h2>
        <div class="grid2">
          <label class="fld">Bags in a full asbestos bin<input id="sBags" type="number" value="${st.bagsPerBin || 600}">
            ${st.bagsPerBinConfirmed ? '' : '<em class="fld-note">600 is a placeholder that shipped with the app. Save this page to confirm it or correct it.</em>'}</label>
          <label class="fld">Cost of one certificate test<input id="sDop" type="number" value="${st.dopCostPerUnit || 50}">
            ${st.dopCostConfirmed ? '' : '<em class="fld-note warn-text">A&amp;M has never set this. Until it is saved here, the app shows it as a guess and leaves it out of any job total.</em>'}</label>
          <label class="fld">Days between tests while running<input id="sIn" type="number" value="${st.dopDaysInService || 30}"></label>
          <label class="fld">Days between tests while sitting<input id="sIdle" type="number" value="${st.dopDaysIdle || 365}"></label>
          <label class="fld">Minutes idle before a phone locks<input id="sLock" type="number" value="${st.lockMinutes || 60}"></label>
          <label class="fld">Who pulls what the crews ask for
            <select id="sLead">
              ${(S.catalog.users || []).filter(u => u.active !== false).map(u =>
                `<option value="${esc(u.name)}" ${((st.shopLead || 'Max') === u.name) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
            </select></label>
        </div>
        <p class="muted small">That name is on the shop's own ask list and on every ask a crew sends, so there is one person it belongs to rather than a list everybody assumes somebody else is walking.</p>
        <button class="btn" id="sSave">Save</button>
      </div>

      <div class="panel">
        <div class="panel-head"><div><h2>QuickBooks</h2>
        <p class="muted" id="qState">Checking…</p></div></div>
        <p class="muted small">Read only. It reads what an item last cost and who it came from, and it cannot change anything.</p>
        ${AM.why('JobTread already sends vendor bills and expenses into the same QuickBooks file. If this app posted the same purchases too, every one would be counted twice, margin would read worse than it is, and one payment would sit against two payables.', 'Why it never writes')}

        <div class="setup" id="qbSetup">
          <div class="step">
            <div class="step-n">1</div>
            <div class="step-b">
              <strong>Reuse the Intuit app you already have</strong>
              <div class="muted small">The one behind the financial console. In Netlify, on this site, set two environment variables: <code>QBO_CLIENT_ID</code> and <code>QBO_CLIENT_SECRET</code>, copied from that app. Do not send them to anybody, including me.</div>
            </div>
          </div>
          <div class="step">
            <div class="step-n">2</div>
            <div class="step-b">
              <strong>Add this address to that Intuit app</strong>
              <div class="muted small">Its list of allowed redirect addresses. Copy it exactly.</div>
              <div class="who-add">
                <input id="qbRedirect" readonly value="">
                <button class="btn-ghost" id="qbCopy">Copy</button>
              </div>
              <div class="muted small">Then set that same address as <code>QBO_REDIRECT_URI</code> in Netlify.</div>
            </div>
          </div>
          <div class="step">
            <div class="step-n">3</div>
            <div class="step-b">
              <strong>Sign in once</strong>
              <div class="row"><button class="btn" id="qConnect">Connect QuickBooks</button>
              <button class="btn-ghost" id="qPrices">Pull what things last cost</button>
              <button class="btn-ghost" id="qOff">Disconnect</button></div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <h2>This phone</h2>
        <div class="muted small">
          Running ${esc(S.version || 'an unknown build')}.
          Signed in as ${esc(S.me || 'nobody')}.
          ${S.outbox.length} movement${S.outbox.length === 1 ? '' : 's'} waiting to reach the office.
          ${S.events.length} known.
          Storage ${S.storagePersisted ? 'is protected' : 'is not protected, so add the app to the home screen'}.
          ${S.installed ? 'Installed to the home screen.' : 'Running in a browser tab. Anything waiting can be thrown away after a week like this.'}
        </div>
        <div class="row">
          <button class="btn-ghost" id="pSync">Sync now</button>
          <button class="btn-ghost" id="pTour">Run the walkthrough again</button>
        </div>
        <p class="muted small">The walkthrough puts anything you do during it on a job called Walkthrough practice, so nothing lands on real work.</p>
      </div>
    </div>`;
  };

  AM.after['#/setup'] = function () {
    const hl = $('#hlLoad');
    if (hl) hl.onclick = async () => {
      const out = $('#hlOut');
      hl.disabled = true;
      try {
        const r = await fetch('/api/sync?health=1').then(x => x.json());
        if (r.error) throw new Error(r.error);
        const rows = (r.entries || []).slice(0, 60);
        const picks = Object.entries(r.wastePickup || {}).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, 20);
        out.innerHTML = (rows.length ? `<table class="tbl"><thead><tr><th>When</th><th>What</th><th>Who</th><th>Detail</th></tr></thead><tbody>${rows.map(e =>
          `<tr><td class="nowrap">${esc(fmtWhen(e.at))}</td><td>${e.kind === 'busy' ? 'Office busy, phone retried' : 'Screen problem'}</td><td>${esc(e.who || '')}</td>
           <td class="small">${esc(e.route || '')} ${esc(e.message || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing written down yet.</p>') +
          (picks.length ? `<h4 class="grp">Waste pickup tasks</h4><table class="tbl"><tbody>${picks.map(([jid, p]) =>
            `<tr><td>${esc(AM.jobLabel(jid))}</td><td>${esc(fmtWhen(p.at))}</td><td class="small">${p.error ? '<span class="bad-text">' + esc(p.error) + '</span>' : p.skipped ? esc(p.skipped) : esc((p.action || '') + (p.dispatcher ? ', ' + p.dispatcher + ' on it' : ', no dispatcher found'))}${p.emailed ? ', emailed' : ''}</td></tr>`).join('')}</tbody></table>` : '');
      } catch (e) { out.innerHTML = `<p class="bad-text">${esc(e.message)}</p>`; }
      hl.disabled = false;
    };
    /* Sent here from the command centre's Shop PINs button: straight to the people. */
    if (/[?&]at=pins\b/.test(location.hash) && !AM.state.scrolledToPins) {
      AM.state.scrolledToPins = true;
      const w = document.getElementById('whoCanUse'); if (w) setTimeout(() => w.scrollIntoView({ block: 'start' }), 50);
    }
    /* The Actions list on each person's line runs the same handlers as the
       old buttons. Taking access away asks first: a slip on a drop-down is
       easier than on a button. */
    $$('.uact').forEach(sel => sel.onchange = () => {
      const v = sel.value, name = sel.dataset.n, line = sel.closest('.user-row');
      sel.value = ''; delete sel.dataset.picked;
      if (!v || !line) return;
      const btn = $('.u' + v, line);
      if (!btn) return;
      const u = (S.catalog.users || []).find(x => x.name === name);
      if (v === 'tog' && u && u.active !== false) {
        AM.modal(`<h3>Take access away from ${esc(name)}?</h3>
          <p class="muted small">${esc(name)} cannot sign in on any phone until you turn it back on. Everything already done under this name stays.</p>
          <div class="row"><button class="btn big" id="utYes">Take access away</button><button class="btn-ghost" onclick="AM.closeModal()">Keep it</button></div>`,
          el => { $('#utYes', el).onclick = () => { AM.closeModal(); btn.click(); }; });
        return;
      }
      btn.click();
    });
    /* Jen, 2026-12-03: Jake, Max, Zach, Carlos, Ryan and Pat stock in from a
       packing slip. The office always can; everybody else is ticked here. */
    $$('.usin').forEach(b => b.onclick = async () => {
      const u = S.catalog.users.find(x => x.name === b.dataset.n);
      if (!u) return;
      if (u.stockIn === true) delete u.stockIn; else u.stockIn = true;
      await AM.saveCatalog();
      AM.toast(u.stockIn ? `${u.name} can now stock in from a packing slip.` : `${u.name} can no longer stock in from a slip.`);
      AM.render();
    });
    $$('.utog').forEach(b => b.onclick = async () => {
      const u = S.catalog.users.find(x => x.name === b.dataset.n);
      u.active = u.active === false;
      await AM.saveCatalog(); AM.render();
    });
    /* Taking a name off for good. Only offered where nothing in the log carries
       that name, and it still asks, because the one thing worse than a test
       name on the list is a real person quietly disappearing off it. */
    $$('.udel').forEach(b => b.onclick = async () => {
      const name = b.dataset.n;
      if (S.events.some(e => e.by === name)) {
        AM.toast('That name has movements against it now, so it stays. Take its access away instead.', 'warn');
        return;
      }
      if (name === S.me) { AM.toast('That is the name this phone is signed in as.', 'warn'); return; }
      AM.modal(`
        <h3>Remove ${esc(name)}?</h3>
        <p class="muted small">Nothing in the app was ever done under this name, so there is nothing to lose. It comes straight off the list.</p>
        <div class="row"><button class="btn big" id="udYes">Remove ${esc(name)}</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Keep it</button></div>
      `, el => {
        $('#udYes', el).onclick = async () => {
          S.catalog.users = S.catalog.users.filter(x => x.name !== name);
          /* Written down as a deliberate removal, or the next phone to sync
             puts the name straight back. */
          AM.markDeleted('users', name);
          await AM.saveCatalog();
          AM.closeModal();
          AM.toast(name + ' is off the list.');
          AM.render();
        };
      });
    });

    $('#uAdd').onclick = async () => {
      const n = $('#uNew').value.trim(); if (!n) return;
      if ((S.catalog.users || []).some(x => x.name.toLowerCase() === n.toLowerCase())) {
        AM.toast('That name is already on the list.', 'warn'); return;
      }
      /* Added on purpose, so any old removal of the same spelling no longer
         applies. The addedAt is what tells other phones that, since they may
         still hold the old removal. */
      const dead = S.catalog.deleted && S.catalog.deleted.users;
      if (dead) for (const k of Object.keys(dead)) if (k.toLowerCase() === n.toLowerCase()) delete dead[k];
      S.catalog.users.push({ id: AM.uid(), name: n, active: true, addedAt: AM.nowISO() });
      $('#uNew').value = '';
      await AM.saveCatalog(); AM.render();
    };

    /* Issuing a PIN. Four digits, shown once, and what is kept is a scramble of
       it rather than the number itself, so nobody who opens this file later can
       read anybody's PIN back out of it. */
    /* What ships inside this version of the app, against what the shop is
       running. Read from the file rather than assumed, so the number is the
       truth even when somebody has been editing. */
    (async () => {
      const st = $('#seedStat');
      if (!st) return;
      try {
        const seed = window.AM_SEED || await (await fetch('seed.json', { cache: 'no-store' })).json();
        const newUnits = seed.units.filter(u => !S.catalog.units.some(x => x.id === u.id)).length;
        const newStock = seed.stock.filter(u => !S.catalog.stock.some(x => String(x.id) === String(u.id))).length;
        st.innerHTML = `<b>${newUnits + newStock}</b><span>${newUnits + newStock ? 'not in your list yet' : 'nothing missing'}</span>`;
        if (newUnits + newStock) st.classList.add('warn');

        /* A button whose only job is to tell you it has nothing to do is a
           button that should not be on the screen. When there is nothing to
           bring across, say so in words instead, and say what the sentence
           actually means, because "the master list" means nothing to anybody
           who was not there when it was built. */
        const sp2 = $('#seedPull');
        if (sp2) {
          const n = newUnits + newStock;
          if (!n) {
            sp2.outerHTML = `<span class="muted small">Everything the app was built with is already on the shop's list. This is not about counting: it only means nothing new arrived in the last update.</span>`;
          } else {
            sp2.textContent = `Bring in the ${n} the app knows about and your list does not`;
          }
        }
      } catch (e) { st.innerHTML = '<b>—</b><span>could not read it</span>'; }
    })();

    const sp = $('#seedPull');
    if (sp) sp.onclick = async () => {
      sp.disabled = true; sp.textContent = 'Reading…';
      try {
        const seed = window.AM_SEED || await (await fetch('seed.json', { cache: 'no-store' })).json();
        const addU = seed.units.filter(u => !S.catalog.units.some(x => x.id === u.id));
        const addS = seed.stock.filter(u => !S.catalog.stock.some(x => String(x.id) === String(u.id)));
        if (!addU.length && !addS.length) { AM.toast('Nothing missing. Your list already has all of it.'); sp.disabled = false; sp.textContent = 'Bring in anything new from the master list'; return; }
        S.catalog.units.push(...addU);
        S.catalog.stock.push(...addS);
        await AM.saveCatalog();
        AM.toast(`Added ${addU.length} machine${addU.length === 1 ? '' : 's'} and ${addS.length} shelf item${addS.length === 1 ? '' : 's'}. Nothing was overwritten.`);
        AM.render();
      } catch (e) {
        AM.toast('Could not read the list that ships with the app.', 'bad');
        sp.disabled = false; sp.textContent = 'Bring in anything new from the master list';
      }
    };

    /* Same thing: the invoice line keeps the shelf, and the price list's
       suppliers move onto it, because the prices are the half the old line
       never had. */
    $$('.dupSame').forEach(b => b.onclick = async () => {
      const x = S.catalog.stock.find(y => y.id === b.dataset.id);
      const keep = S.catalog.stock.find(y => y.id === (x || {}).maybeSameAs);
      if (!x || !keep) return;
      keep.prices = (keep.prices && keep.prices.length ? keep.prices : []).concat(x.prices || []);
      if (keep.price == null && x.price != null) { keep.price = x.price; keep.vendor = keep.vendor || x.vendor; }
      S.catalog.stock = S.catalog.stock.filter(y => y.id !== x.id);
      /* Written down as a deliberate removal. Merging is additive now, so a row
         that simply vanishes from one phone comes straight back from the next
         one to sync; saying it was removed on purpose is what makes it stay
         removed everywhere. */
      AM.markDeleted('stock', x.id);
      await AM.saveCatalog();
      AM.toast(`One line now: ${keep.name}, with the supplier prices on it.`);
      AM.render();
    });

    $$('.dupDiff').forEach(b => b.onclick = async () => {
      const x = S.catalog.stock.find(y => y.id === b.dataset.id);
      if (!x) return;
      delete x.maybeSameAs; delete x.maybeScore;
      await AM.saveCatalog();
      AM.render();
    });

    /* Issuing the lot in one go. The PINs exist only inside this function and
       inside the modal it draws: what gets written to the catalog is a salted
       hash of each one, exactly as the single-person path does, so thirty
       seconds after this screen is closed nobody can read any of them back,
       including whoever ran it. That is the point, and it is why the sheet says
       so on it. */
    const pinAll = $('#pinAll');
    if (pinAll) pinAll.onclick = async () => {
      const need = (S.catalog.users || []).filter(u => u.active !== false && !AM.hasPin(u));
      if (!need.length) return;

      /* Not the first thing anybody would try, and no two people the same, so a
         PIN read over a shoulder is not somebody else's as well. */
      const taken = new Set();
      const fresh = () => {
        for (let i = 0; i < 500; i++) {
          const v = String(Math.floor(1000 + Math.random() * 9000));
          if (taken.has(v)) continue;
          if (/^(\d)\1{3}$/.test(v) || v === '1234' || v === '0000') continue;
          taken.add(v); return v;
        }
        return String(Math.floor(1000 + Math.random() * 9000));
      };

      pinAll.disabled = true;
      pinAll.textContent = 'Making them…';
      const issued = [];
      for (const u of need) {
        const v = fresh();
        const salt = AM.newSalt();
        u.id = u.id || AM.uid();
        u.pin = { salt, hash: await AM.pinHash(v, salt) };
        u.pinSetAt = AM.nowISO();
        u.pinSetBy = S.me || '';
        issued.push({ name: u.name, pin: v });
      }
      const ok = await AM.saveCatalog();
      if (ok === 'pinsRefused') {
        for (const u of need) { delete u.pin; delete u.pinSetAt; delete u.pinSetBy; }
        pinAll.disabled = false; AM.render(); return;
      }

      AM.modal(`
        <h3>${issued.length} PIN${issued.length === 1 ? '' : 's'} issued</h3>
        <p class="muted small">This is the only time these are readable. Once this box is closed they cannot be recovered from anywhere, by anybody, and a forgotten one is reset rather than looked up.</p>
        <div class="pin-sheet">
          ${issued.map(x => `<div class="pin-sheet-row"><span>${esc(x.name)}</span><b>${esc(x.pin)}</b></div>`).join('')}
        </div>
        <p class="muted small">Give each person theirs face to face. Have them open the app, tap their own name, type the four digits, and say yes when the phone offers to use their fingerprint. After that they touch the sensor and nothing else. Nobody shares a PIN, because the only reason the app can say who took a machine is that a PIN belongs to one person.</p>
        ${ok ? '' : '<p class="bad small">These are saved on this device but have not reached the office yet. Stay on this screen until the status bar says Online, or they will not work on anybody else’s phone.</p>'}
        <button class="btn big" id="pinSheetDone">I have written them down</button>
      `, el => {
        $('#pinSheetDone', el).onclick = () => { AM.closeModal(); AM.render(); };
      });
    };

    $$('.upin').forEach(b => b.onclick = () => {
      const u = S.catalog.users.find(x => x.name === b.dataset.n);
      if (!u) return;
      const suggested = String(Math.floor(1000 + Math.random() * 9000));
      AM.modal(`
        <h3>${AM.hasPin(u) ? 'Reset' : 'Issue'} a PIN for ${esc(u.name)}</h3>
        <p class="muted small">Four digits. Tell ${esc(u.name.split(' ')[0])} in person, and this is the only time it is shown. ${AM.hasPin(u) ? 'Resetting it also drops the fingerprint on whatever phone they were using, so they sign in again from scratch.' : ''}</p>
        <label class="fld">PIN<input id="pnVal" inputmode="numeric" maxlength="4" value="${suggested}"></label>
        <div class="row"><button class="btn big" id="pnGo">Set it</button>
        <button class="btn-ghost" onclick="AM.closeModal()">Cancel</button></div>
      `, el => {
        $('#pnGo', el).onclick = async () => {
          const v = String($('#pnVal', el).value || '').trim();
          if (!/^\d{4}$/.test(v)) { AM.toast('Four digits.', 'warn'); return; }
          if (/^(\d)\1{3}$/.test(v) || v === '1234' || v === '0000') {
            AM.toast('Pick something that is not the first thing anybody would try.', 'warn'); return;
          }
          const salt = AM.newSalt();
          u.id = u.id || AM.uid();
          u.pin = { salt, hash: await AM.pinHash(v, salt) };
          u.pinSetAt = AM.nowISO();
          u.pinSetBy = S.me || '';
          const saved = await AM.saveCatalog();
          AM.closeModal();
          if (saved === 'pinsRefused') { delete u.pin; AM.render(); return; }
          AM.modal(`
            <h3>${esc(u.name)}: ${esc(v)}</h3>
            <p class="muted small">Write it nowhere. Tell them, watch them sign in once, and it is done. This is the last time it is readable.</p>
            <button class="btn big" onclick="AM.closeModal()">Done</button>
          `);
          AM.render();
        };
      });
    });
    /* Reads JobTread's list and replaces ours with it. Anything a shelf item is
       already pointed at is matched across by name, so re-reading does not
       quietly unhook sixty four items. */
    const vPull = $('#vPull');
    if (vPull) vPull.onclick = async () => {
      vPull.disabled = true;
      vPull.textContent = 'Reading…';
      try {
        const res = await fetch('/api/jobtread', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'vendors' })
        }).then(r => r.json());

        if (res.error) { AM.toast(res.error, 'bad'); return; }
        const fresh = res.vendors || [];
        if (!fresh.length) { AM.toast('JobTread returned no suppliers.', 'warn'); return; }

        const oldById = new Map((S.catalog.vendors || []).map(v => [v.id, v.name]));
        const byName = new Map(fresh.map(v => [String(v.name).trim().toLowerCase(), v.id]));
        let rehooked = 0, lost = 0;
        for (const s of S.catalog.stock) {
          if (!s.vendorId) continue;
          if (fresh.some(v => v.id === s.vendorId)) continue;   // already a JobTread id
          const oldName = oldById.get(s.vendorId);
          const match = oldName ? byName.get(String(oldName).trim().toLowerCase()) : null;
          if (match) { s.vendorId = match; rehooked++; }
          else { s.vendorId = null; lost++; }
        }

        S.catalog.vendors = fresh;
        S.catalog.vendorsAt = AM.nowISO();
        S.catalog.vendorsFrom = 'JobTread';
        await AM.saveCatalog();
        AM.toast(`${fresh.length} suppliers from JobTread` +
          (rehooked ? `, ${rehooked} items rematched` : '') +
          (lost ? `, ${lost} need a supplier again` : ''));
        AM.render();
      } catch (e) {
        AM.toast('Could not reach JobTread.', 'bad');
      } finally {
        if (vPull) { vPull.disabled = false; vPull.textContent = 'Refresh from JobTread'; }
      }
    };

    $('#sSave').onclick = async () => {
      S.catalog.settings = S.catalog.settings || {};
      /* Saving this page is a person putting their name to these numbers, which
         is the only thing that turns them from a shipped placeholder into a rate
         the app is allowed to add up. */
      S.catalog.settings.bagsPerBin = parseFloat($('#sBags').value) || 600;
      S.catalog.settings.dopCostPerUnit = parseFloat($('#sDop').value) || 50;
      S.catalog.settings.bagsPerBinConfirmed = true;
      S.catalog.settings.dopCostConfirmed = true;
      S.catalog.settings.dopDaysInService = parseFloat($('#sIn').value) || 30;
      S.catalog.settings.dopDaysIdle = parseFloat($('#sIdle').value) || 365;
      S.catalog.settings.lockMinutes = parseFloat($('#sLock').value) || 60;
      const lead = $('#sLead');
      if (lead && lead.value) S.catalog.settings.shopLead = lead.value;
      await AM.saveCatalog();
    };
    $('#pSync').onclick = () => AM.sync();
    const pt = $('#pTour');
    if (pt) pt.onclick = () => { if (window.TOUR) TOUR.replay(); };

    const redirect = location.origin + '/api/qbo?action=callback';
    const rEl = $('#qbRedirect');
    if (rEl) rEl.value = redirect;
    const cp = $('#qbCopy');
    if (cp) cp.onclick = () => navigator.clipboard.writeText(redirect).then(
      () => AM.toast('Copied'), () => AM.toast('Could not copy on this device', 'bad'));

    /* Asks the office for the Intuit address with this sign-in attached, then
       goes there. A plain link could not prove who started the connection. */
    const qc = $('#qConnect');
    if (qc) qc.onclick = async () => {
      qc.disabled = true;
      try {
        const r = await fetch('/api/qbo?action=connect&mode=url');
        const b = await r.json().catch(() => ({}));
        if (r.ok && b.url) { location.href = b.url; return; }
        AM.toast(b.message || b.error || 'Could not start the QuickBooks connection.', 'bad');
      } catch (e) { AM.toast('No signal. Try again with a bar.', 'warn'); }
      qc.disabled = false;
    };
    $('#qOff').onclick = async () => { await fetch('/api/qbo?action=disconnect'); AM.toast('Disconnected'); };
    $('#qPrices').onclick = async () => {
      const r = await fetch('/api/qbo?action=prices');
      const res = await r.json();
      if (res.error) { AM.toast(res.error, 'bad'); return; }
      AM.toast(`${(res.prices || []).length} purchase lines read`);
    };
    fetch('/api/qbo?action=status').then(r => r.json()).then(s => {
      const el = $('#qState'); if (!el) return;
      el.textContent = s.connected
        ? `Connected to company ${s.realmId}. Read only.`
        : (s.missingEnv && s.missingEnv.length ? `Not set up yet. Missing: ${s.missingEnv.join(', ')}` : 'Not connected yet.');
    }).catch(() => {});
  };

})();
