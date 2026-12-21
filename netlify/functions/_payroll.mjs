/* A&M - the payroll split, worked out from JobTread timesheets.

   Danielle (Your Tax Gal) needs, for each pay period, every employee's hours
   split into the cost of sales buckets: each service line, Edmonton or
   Calgary, with shop, office, training and safety time kept apart so it can
   stay in general payroll expense. QuickBooks payroll can only code a pay
   cheque to one class, so today that split is typed by hand into the Net
   Payroll by Period sheet and posted as a journal entry. This file does the
   split. payroll.mjs serves it and posts the entry through A&M's QuickBooks
   connection.

   Pure functions only, so the rules can be tested without JobTread or
   QuickBooks.

   The rules, agreed 2026-10-10, changed 2026-11-15 to Danielle's "Journal
   hours by cost code" process (built with Craig the week of 2 November):
   - Service line comes from the job's Job Type in JobTread. If a job could
     fit two types (asbestos work on a mitigation job), the hours stay under
     the job's type (Danielle). Only when Job Type is blank does the cost code
     on the time entry decide (51 Demolition, 53 Asbestos, 54 Lead, 55 Mould,
     56 Sampling, 59 Restoration, anything else Other), and the job is listed.
   - Pay periods run 14 days from Saturday 19 September 2026 (paid Friday
     9 October), the periods in Craig's 6 November workbook. Payroll is
     processed on the Tuesday and paid on the Friday after a period ends.
   - Calgary jobs worked by the Edmonton crew count as Calgary: the job's
     city decides (Craig, 15 November 2026). His 6 November run had counted
     them as Edmonton. The setting (crewRule) stays, default "job", and the
     hours affected are always listed.
   - Overtime counts at 1.5 when net pay is spread, because overtime is paid
     at 1.5 (Craig, 15 November 2026).
   - City comes from the job's Estimating branch field. If it is blank, a job
     whose address city is Calgary goes to Calgary and everything else to
     Edmonton, and the job is listed so the field can be filled in.
   - The overhead jobs in settings (General Shop and Office Work to start with)
     always stay in general payroll, whatever cost code is on the entry.
   - Time entry types with "temp" in the name are ACES staffing, not A&M
     payroll, and are reported separately. So is anyone whose JobTread name
     names a staffing agency, such as "Mo (Aces)" (added 2026-11-10).
   - People in "leave out" are not hourly payroll and stay out of the split:
     Ryan Mirandilla (salaried) and Maxim (subcontractor), per Craig on
     2026-11-06. Their hours are listed so nothing disappears silently.
   - Anyone still clocked in is left out until they clock out.
   - Overtime counts at the multiplier (1.5) when the pay is split, because
     an overtime hour costs one and a half regular hours.

   Changed 2026-12-21, to match the run Craig still does by hand in Claude
   for Danielle (the "Payroll hours by cost code" chat, Nov 4 to 18), after
   he reported the command centre was not pulling the hours properly:
   - Hours on TEST jobs (job numbers starting 99-) are left out and listed.
     Tyler had 5 hours on TEST job 99-00009 in the period paid 18 Dec, which
     the split counted as asbestos labour.
   - The pay stubs decide who is on the hourly payroll. Someone with hours
     but no net pay typed (salaried staff who clock in, like Jen) and
     someone paid with no hours (Byron) no longer stop the journal entry:
     their pay stays in 67000 and they are listed under "Stays in 67000".
   - The entry is dated on the pay date (the Friday a week after the period
     ends), not the last day of the period.
   - Salaried staff Craig named are left out by default: Amir Faiz, Patrick
     Brost, Edgar Brichaux, Do Hyun Kang, Dennis Vries, Brenda Williams. */

export const LINE_BY_DIVISION = { "51": "Demolition", "53": "Asbestos", "54": "Lead", "55": "Mould", "56": "Sampling", "59": "Restoration" };
/* JobTread's Job Type options (read 2026-11-15) to service lines. Mitigation
   is the Restoration division (account 59100 "Mitigation labour"). */
export const LINE_BY_JOB_TYPE = { "Demolition Services": "Demolition", "Clean Demolition": "Demolition", "Asbestos Abatement": "Asbestos", "Lead Abatement": "Lead", "Mould Remediation": "Mould", "Sampling": "Sampling", "Mitigation": "Restoration" };
/* The three periods Danielle already posted on 2026-11-10 from Craig's
   6 November workbook (period 1 combined Canopy and JobTread hours, which this
   app cannot read). Recorded so they are never posted twice. */
export const POSTED_ELSEWHERE = [
  { start: "2026-09-19", end: "2026-10-02", paid: "2026-10-09", moved: 29377.36 },
  { start: "2026-10-03", end: "2026-10-16", paid: "2026-10-23", moved: 23407.85 },
  { start: "2026-10-17", end: "2026-10-30", paid: "2026-11-06", moved: 22710.70 }
];
export const LINES = ["Demolition", "Asbestos", "Lead", "Mould", "Sampling", "Restoration", "Other"];
export const CITIES = ["Edmonton", "Calgary"];
export const COS_BUCKETS = LINES.flatMap(l => CITIES.map(c => `${l} ${c}`));

export const DEFAULTS = {
  anchor: "2026-09-19",          /* first day of a pay period; periods run 14 days from here */
  crewRule: "job",               /* "job": a Calgary job's hours are Calgary; "crew": the person's home city */
  calgaryCrew: [],               /* names of the people based in Calgary, for crewRule "crew" */
  periodDays: 14,
  otMultiplier: 1.5,
  tz: "America/Edmonton",
  overheadJobs: { "26-00000": "Shop (overhead)", "26-0000": "Office and admin" },
  leaveOut: { "Ryan Mirandilla": "Salaried", "Maxim": "Subcontractor", "Amir Faiz": "Salaried", "Patrick Brost": "Salaried", "Edgar Brichaux": "Salaried", "Do Hyun Kang": "Salaried", "Dennis Vries": "Salaried", "Brenda Williams": "Salaried" },
  map: {},                       /* bucket -> { accountId, accountName, classId, className, departmentId, departmentName } */
  credit: null                   /* { accountId, accountName, classId, className } the payroll expense line the entry takes the money out of */
};

/* A&M's labour accounts in QuickBooks (read 2026-11-17), one per service
   line, no city accounts. Used to show the entry when none is chosen. */
export const DEFAULT_ACCOUNTS = { Demolition: "51100 Demo labour", Asbestos: "53100 Asbestos labour", Lead: "54100 Lead labour", Mould: "55100 Mould labour", Sampling: "56100 Sampling labour", Restoration: "59100 Mitigation labour" };
export const DEFAULT_CREDIT = "67000 Payroll Expenses";
/* Pick A&M's labour accounts out of QuickBooks by their numbers, for any
   service line (and the payroll expense account) not chosen by hand under
   Payroll settings (2026-12-21, so posting works without setting it up).
   A choice made by hand always wins. `accounts` is QuickBooks' Account list. */
export function autoAccounts(settings, accounts) {
  const out = { ...settings, map: { ...(settings.map || {}) }, auto: [] };
  const byNum = n => {
    const hits = (accounts || []).filter(a => a && a.Active !== false && (String(a.AcctNum || "") === n || new RegExp("^" + n + "\\b").test(String(a.Name || "")) || new RegExp("^" + n + "\\b").test(String(a.FullyQualifiedName || ""))));
    return hits.find(a => /cost of goods sold/i.test(a.AccountType || "")) || hits[0] || null;
  };
  const label = a => (a.AcctNum && !String(a.Name).startsWith(a.AcctNum) ? a.AcctNum + " " : "") + (a.FullyQualifiedName || a.Name);
  for (const b of COS_BUCKETS) {
    if (out.map[b] && out.map[b].accountId) continue;
    const n = (DEFAULT_ACCOUNTS[b.split(" ")[0]] || "").split(" ")[0];
    const a = n && byNum(n);
    if (a) { out.map[b] = { ...(out.map[b] || {}), accountId: a.Id, accountName: label(a), auto: true }; out.auto.push(b); }
  }
  if (!(out.credit && out.credit.accountId)) {
    const a = byNum(DEFAULT_CREDIT.split(" ")[0]);
    if (a) { out.credit = { ...(out.credit || {}), accountId: a.Id, accountName: label(a), auto: true }; out.auto.push("Payroll expense"); }
  }
  return out;
}
const SALARIED_2026_12_21 = { "Amir Faiz": "Salaried", "Patrick Brost": "Salaried", "Edgar Brichaux": "Salaried", "Do Hyun Kang": "Salaried", "Dennis Vries": "Salaried", "Brenda Williams": "Salaried" };
/* TEST jobs (99-00001 and the like) are never real work. */
export const isTestJob = number => /^99-/.test(String(number || ""));
/* The day a period is paid: the Friday a week after it ends. */
export const payDateOf = end => new Date(Date.parse(end + "T12:00:00Z") + 7 * DAY).toISOString().slice(0, 10);
export function withDefaults(s) {
  const out = { ...DEFAULTS, ...(s || {}) };
  out.overheadJobs = { ...(s && s.overheadJobs ? s.overheadJobs : DEFAULTS.overheadJobs) };
  out.map = { ...(s && s.map ? s.map : {}) };
  out.leaveOut = { ...(s && s.leaveOut ? s.leaveOut : DEFAULTS.leaveOut) };
  /* Settings saved before 21 Dec get the salaried staff added once; after
     the next save the list is exactly what the office chose. */
  if (s && s.leaveOut && !s.leaveOutChecked) for (const [k, v] of Object.entries(SALARIED_2026_12_21)) if (!(k in out.leaveOut)) out.leaveOut[k] = v;
  out.calgaryCrew = Array.isArray(s && s.calgaryCrew) ? s.calgaryCrew.slice() : [];
  out.crewRule = s && s.crewRule === "crew" ? "crew" : "job";
  /* Before 2026-11-15 the periods were counted from 28 September (the day
     JobTread time started), which put them out of step with A&M's real pay
     periods. Moved once to 19 September, unless someone chose another date. */
  if (out.anchor === "2026-09-28" && !(s && s.anchorConfirmed)) { out.anchor = "2026-09-19"; out.anchorMoved = true; }
  return out;
}

export function overheadBuckets(settings) {
  return [...new Set(Object.values(settings.overheadJobs))];
}
export function allBuckets(settings) {
  return COS_BUCKETS.concat(overheadBuckets(settings));
}

/* ----------------------------------------------------------- dates */
const DAY = 86400000;
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);

/* The UTC instant of local midnight on a date in a time zone. */
export function localMidnightUtc(date, tz) {
  const guess = dayNum(date) * DAY;
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (shown - guess));
}

/* The pay period containing `date` (or the one starting there). */
export function periodFor(date, settings) {
  const s = withDefaults(settings);
  const d = isDate(date) ? date : dayStr(Math.floor(Date.now() / DAY));
  const a = dayNum(s.anchor), n = dayNum(d);
  const k = Math.floor((n - a) / s.periodDays);
  const start = dayStr(a + k * s.periodDays), end = dayStr(a + k * s.periodDays + s.periodDays - 1);
  return {
    start, end,
    startUtc: localMidnightUtc(start, s.tz).toISOString(),
    endUtc: localMidnightUtc(dayStr(dayNum(end) + 1), s.tz).toISOString(),
    previous: dayStr(dayNum(start) - s.periodDays),
    next: dayStr(dayNum(start) + s.periodDays)
  };
}

/* ----------------------------------------------------------- classify */
export const isTemp = type => /temp/i.test(String(type || ""));
export const isAgencyName = name => /\((aces|cerkal|staffing|agency)\)/i.test(String(name || ""));
/* The reason a person is left out of the split, or null. Matches the JobTread
   name exactly, ignoring case and extra spaces. */
export function leftOutReason(name, settings) {
  const n = String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
  for (const [k, v] of Object.entries((settings && settings.leaveOut) || {})) if (k.trim().replace(/\s+/g, " ").toLowerCase() === n) return v || "Left out";
  return null;
}
export const isOvertime = type => /overtime/i.test(String(type || ""));

/* A job custom field by name. Older reads carried only the branch, with no
   field name, so a nameless value is taken as the branch. */
function fieldOf(job, name) {
  const nodes = (job && job.customFieldValues && job.customFieldValues.nodes) || [];
  const hit = nodes.find(n => n && n.customField && n.customField.name === name) || (name === "Estimating branch" ? nodes.find(n => n && !n.customField) : null);
  return hit ? hit.value : null;
}
function branchOf(job) {
  const b = String(fieldOf(job, "Estimating branch") || "").trim();
  return CITIES.includes(b) ? b : null;
}
/* The job's service line from its Job Type. A job with more than one type
   uses the one matching the time entry's cost code if there is one, else the
   first. */
export function lineOfJob(job, codeLine) {
  const v = fieldOf(job, "Job Type");
  const types = (Array.isArray(v) ? v : [v]).map(x => String(x || "").trim()).filter(Boolean);
  const lines = types.map(t => LINE_BY_JOB_TYPE[t]).filter(Boolean);
  if (!lines.length) return null;
  return lines.includes(codeLine) ? codeLine : lines[0];
}
const sameName = (a, b) => String(a || "").trim().replace(/\s+/g, " ").toLowerCase() === String(b || "").trim().replace(/\s+/g, " ").toLowerCase();
export const homeCity = (person, settings) => (settings.calgaryCrew || []).some(n => sameName(n, person)) ? "Calgary" : "Edmonton";

export function classify(entry, settings) {
  const job = entry.job || {};
  const number = String(job.number || "");
  if (settings.overheadJobs[number]) return { bucket: settings.overheadJobs[number], overhead: true, assumed: false };
  const code = String((entry.costItem && entry.costItem.costCode && entry.costItem.costCode.number) || "");
  const codeLine = LINE_BY_DIVISION[code.slice(0, 2)] || "Other";
  const typeLine = lineOfJob(job, codeLine);
  const line = typeLine || codeLine;
  let city = branchOf(job), assumed = false;
  if (!city) { assumed = true; city = /^calgary$/i.test(String((job.location && job.location.city) || "").trim()) ? "Calgary" : "Edmonton"; }
  const person = entry.user && entry.user.name;
  const home = homeCity(person, settings);
  const crossCrew = city === "Calgary" && home === "Edmonton";
  if (crossCrew && settings.crewRule === "crew") city = "Edmonton";
  return { bucket: `${line} ${city}`, overhead: false, assumed, noCode: !code, noType: !typeLine, typeDiffers: !!typeLine && !!code && typeLine !== codeLine, crossCrew };
}

/* ----------------------------------------------------------- the report */
const h = m => Math.round(m / 60 * 100) / 100;

export function buildReport(entries, settingsIn, period) {
  const settings = withDefaults(settingsIn);
  const buckets = allBuckets(settings);
  const emp = new Map(), temps = new Map(), detail = new Map(), left = new Map();
  const open = [], assumedJobs = new Map(), conflicts = new Map(), noCode = [], noType = new Map(), cross = new Map(), testJobs = new Map();

  for (const e of entries || []) {
    const user = (e.user && e.user.name) || "Unknown person";
    const job = e.job || {};
    if (!e.endedAt) {
      open.push({ person: user, job: job.number || "", jobName: job.name || "", since: e.startedAt, temp: isTemp(e.type) });
      continue;
    }
    const mins = Math.max(0, Math.round(Number(e.minutes) || 0));
    if (isTestJob(job.number)) { const k = user + "|" + job.number; const t = testJobs.get(k) || { person: user, job: job.number, jobName: job.name || "", minutes: 0 }; t.minutes += mins; testJobs.set(k, t); continue; }
    const c = classify(e, settings);
    const why = leftOutReason(user, settings);
    if (why) {
      const l = left.get(user) || { name: user, reason: why, minutes: 0 };
      l.minutes += mins; left.set(user, l);
      continue;
    }
    const ot = isOvertime(e.type);
    if (c.assumed && job.number) assumedJobs.set(job.number, { job: job.number, jobName: job.name || "", city: (job.location && job.location.city) || "", countedAs: c.bucket.split(" ").pop() });
    const br = branchOf(job), city = job.location && job.location.city;
    if (br && city && CITIES.includes(city) && city !== br && !settings.overheadJobs[job.number]) conflicts.set(job.number, { job: job.number, jobName: job.name || "", branch: br, city });
    if (c.noCode) noCode.push({ person: user, job: job.number || "" });
    if (!c.overhead && c.noType && job.number) noType.set(job.number, { job: job.number, jobName: job.name || "", countedAs: c.bucket.split(" ")[0] });
    if (!c.overhead && c.crossCrew && !isTemp(e.type) && !isAgencyName(user)) { const k = user + "|" + job.number; const x = cross.get(k) || { person: user, job: job.number || "", jobName: job.name || "", minutes: 0, countedAs: c.bucket.split(" ").pop() }; x.minutes += mins; cross.set(k, x); }

    if (isTemp(e.type) || isAgencyName(user)) {
      const t = temps.get(user) || { name: user, minutes: 0, byBucket: {} };
      t.minutes += mins; t.byBucket[c.bucket] = (t.byBucket[c.bucket] || 0) + mins; temps.set(user, t);
      continue;
    }
    const r = emp.get(user) || { name: user, userId: e.user && e.user.id, reg: 0, ot: 0, unapproved: 0, byBucket: {} };
    if (ot) r.ot += mins; else r.reg += mins;
    if (!e.isApproved) r.unapproved += mins;
    const b = r.byBucket[c.bucket] || { reg: 0, ot: 0 };
    if (ot) b.ot += mins; else b.reg += mins;
    r.byBucket[c.bucket] = b; emp.set(user, r);

    const code = (e.costItem && e.costItem.costCode) || {};
    const k = [user, job.number, code.number || ""].join("|");
    const d = detail.get(k) || { person: user, job: job.number || "", jobName: job.name || "", costCode: [code.number, code.name].filter(Boolean).join(" "), bucket: c.bucket, assumed: c.assumed, reg: 0, ot: 0, unapproved: 0 };
    if (ot) d.ot += mins; else d.reg += mins;
    if (!e.isApproved) d.unapproved += mins;
    detail.set(k, d);
  }

  const mult = Number(settings.otMultiplier) || 1;
  const employees = [...emp.values()].sort((a, b) => a.name.localeCompare(b.name)).map(r => {
    const pay = r.reg + mult * r.ot;
    const byBucket = {}, share = {};
    for (const b of buckets) {
      const x = r.byBucket[b]; if (!x) continue;
      byBucket[b] = { reg: h(x.reg), ot: h(x.ot), total: h(x.reg + x.ot) };
      share[b] = pay ? (x.reg + mult * x.ot) / pay : 0;
    }
    return { name: r.name, userId: r.userId, regular: h(r.reg), overtime: h(r.ot), total: h(r.reg + r.ot), unapproved: h(r.unapproved), payHours: h(pay), byBucket, share };
  });
  const bucketTotals = {};
  for (const b of buckets) bucketTotals[b] = h([...emp.values()].reduce((s, r) => s + (r.byBucket[b] ? r.byBucket[b].reg + r.byBucket[b].ot : 0), 0));
  const totalMin = [...emp.values()].reduce((s, r) => s + r.reg + r.ot, 0);

  return {
    period, buckets, cosBuckets: COS_BUCKETS, overheadBuckets: overheadBuckets(settings), otMultiplier: mult,
    employees,
    totals: { hours: h(totalMin), unapproved: h([...emp.values()].reduce((s, r) => s + r.unapproved, 0)), byBucket: bucketTotals, people: employees.length },
    detail: [...detail.values()].sort((a, b) => a.person.localeCompare(b.person) || a.job.localeCompare(b.job)).map(d => ({ ...d, reg: h(d.reg), ot: h(d.ot), total: h(d.reg + d.ot), unapproved: h(d.unapproved) })),
    temps: [...temps.values()].sort((a, b) => a.name.localeCompare(b.name)).map(t => ({ name: t.name, total: h(t.minutes), byBucket: Object.fromEntries(Object.entries(t.byBucket).map(([k, v]) => [k, h(v)])) })),
    tempHours: h([...temps.values()].reduce((s, t) => s + t.minutes, 0)),
    leftOut: [...left.values()].sort((a, b) => a.name.localeCompare(b.name)).map(l => ({ name: l.name, reason: l.reason, total: h(l.minutes) })),
    open: open.sort((a, b) => String(a.since).localeCompare(String(b.since))),
    assumedJobs: [...assumedJobs.values()].sort((a, b) => a.job.localeCompare(b.job)),
    conflicts: [...conflicts.values()],
    noCode,
    noJobType: [...noType.values()].sort((a, b) => a.job.localeCompare(b.job)),
    crewOnCalgary: [...cross.values()].map(x => ({ ...x, hours: h(x.minutes) })),
    testJobs: [...testJobs.values()].map(x => ({ person: x.person, job: x.job, jobName: x.jobName, hours: h(x.minutes) })),
    crewRule: settings.crewRule
  };
}

/* ----------------------------------------------------------- the journal entry */
const cents = v => Math.round(v * 100);

/* costs: { "Employee name": 2400.00, ... } typed by Danielle from QuickBooks payroll.
   Returns the entry ready to post, or the reasons it cannot be posted yet. */
export function buildJournal(report, costs, settingsIn) {
  const settings = withDefaults(settingsIn);
  const errors = [], warnings = [], stays = [], perEmployee = [], byBucket = {};
  for (const b of COS_BUCKETS) byBucket[b] = 0;

  for (const e of report.employees) {
    const raw = costs ? costs[e.name] : undefined;
    /* No net pay on the stubs: not on the hourly payroll this period (2026-12-21). */
    if (raw === undefined || raw === null || raw === "") { if (e.total > 0) warnings.push(`${e.name} has ${e.total} hours but no net pay typed, so nothing of theirs moves. Type it if they are hourly.`); continue; }
    const cost = Number(raw);
    if (!isFinite(cost) || cost < 0) { errors.push(`The payroll cost for ${e.name} is not a number.`); continue; }
    const total = cents(cost);
    /* Split the whole cost across every bucket (overhead included) so it adds up
       to the cent, then only the cost of sales part moves. */
    const parts = Object.entries(e.share).map(([b, s]) => ({ b, c: Math.floor(total * s), r: total * s - Math.floor(total * s) }));
    let left = total - parts.reduce((s, p) => s + p.c, 0);
    parts.sort((x, y) => y.r - x.r).forEach(p => { if (left > 0) { p.c += 1; left -= 1; } });
    const row = { name: e.name, cost: total / 100, buckets: {} };
    for (const p of parts) { row.buckets[p.b] = p.c / 100; if (byBucket[p.b] !== undefined) byBucket[p.b] += p.c; }
    row.moved = COS_BUCKETS.reduce((s, b) => s + (row.buckets[b] ? cents(row.buckets[b]) : 0), 0) / 100;
    perEmployee.push(row);
  }
  for (const name of Object.keys(costs || {})) {
    if (!report.employees.some(e => e.name === name) && costs[name] !== "" && costs[name] !== null && costs[name] !== undefined) {
      /* Paid with no hours logged (Byron): the pay stays in 67000 (2026-12-21). */
      const v = Number(costs[name]);
      if (isFinite(v) && v > 0) { stays.push({ name, amount: Math.round(v * 100) / 100, why: "Paid, but no hours in JobTread" }); warnings.push(`${name} was paid but has no hours in JobTread this period, so their pay stays in 67000.`); }
    }
  }

  /* With no QuickBooks account chosen (or QuickBooks not connected, so the
     list cannot be read), the entry still shows with A&M's labour account
     numbers, ready to key by hand the way Danielle does now. Only posting
     from the app needs the accounts chosen (2026-12-21). */
  const lines = [];
  let needsAccounts = false;
  for (const b of COS_BUCKETS) {
    const amt = byBucket[b]; if (!amt) continue;
    const m = settings.map[b], dflt = DEFAULT_ACCOUNTS[b.split(" ")[0]];
    if (!m || !m.accountId) {
      if (!dflt) { errors.push(`${b}: ${amt / 100} has no labour account. Give the jobs a Job Type in JobTread.`); continue; }
      needsAccounts = true;
      lines.push({ bucket: b, amount: amt / 100, posting: "Debit", accountId: null, accountName: dflt, classId: null, className: null, departmentId: null, departmentName: null });
      continue;
    }
    lines.push({ bucket: b, amount: amt / 100, posting: "Debit", accountId: m.accountId, accountName: m.accountName, classId: m.classId || null, className: m.className || null, departmentId: m.departmentId || null, departmentName: m.departmentName || null });
  }
  const moved = lines.reduce((s, l) => s + cents(l.amount), 0);
  if (moved) {
    const c = settings.credit && settings.credit.accountId ? settings.credit : null;
    if (!c) needsAccounts = true;
    lines.push({ bucket: "Payroll expense", amount: moved / 100, posting: "Credit", accountId: c ? c.accountId : null, accountName: c ? c.accountName : DEFAULT_CREDIT, classId: c && c.classId || null, className: c && c.className || null, departmentId: null });
  }

  const p = report.period;
  const docNumber = "PAYSPLIT-" + p.start.replace(/-/g, "").slice(2);
  const payload = {
    TxnDate: payDateOf(p.end),
    DocNumber: docNumber,
    PrivateNote: `Net pay moved to labour by cost code, pay period ${p.start} to ${p.end}, paid ${payDateOf(p.end)}. From JobTread timesheets through the A&M app.`,
    Line: lines.map((l, i) => ({
      Id: String(i),
      DetailType: "JournalEntryLineDetail",
      Amount: l.amount,
      Description: l.posting === "Debit" ? `${l.bucket} labour, pay period ${p.start} to ${p.end}` : `Payroll moved to cost of sales, ${p.start} to ${p.end}`,
      JournalEntryLineDetail: Object.assign(
        { PostingType: l.posting, AccountRef: { value: String(l.accountId) } },
        l.classId ? { ClassRef: { value: String(l.classId) } } : {},
        l.departmentId ? { DepartmentRef: { value: String(l.departmentId) } } : {}
      )
    }))
  };
  /* Overhead time (shop, office) stays in 67000 too. */
  for (const r of perEmployee) { const o = Object.entries(r.buckets).filter(([b]) => !COS_BUCKETS.includes(b)).reduce((t, [, v]) => t + cents(v), 0); if (o) stays.push({ name: r.name, amount: o / 100, why: "Shop and office time" }); }
  if ((report.testJobs || []).length) warnings.push(`Left out: ${report.testJobs.map(t => t.hours + " hours by " + t.person + " on TEST job " + t.job).join("; ")}.`);
  const keyable = errors.length === 0 && moved > 0;
  return { ok: keyable && !needsAccounts, keyable, needsAccounts, postNote: needsAccounts ? "To post from the app, choose the QuickBooks accounts under Payroll settings (QuickBooks has to be connected). Until then, key this entry into QuickBooks by hand." : "", errors, warnings, stays, payDate: payDateOf(p.end), lines, perEmployee, moved: moved / 100, docNumber, payload };
}
