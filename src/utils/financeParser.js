// src/utils/financeParser.js
//
// Turns any requirement's payout sheet (TCS, a Project, a Recruitment drive …)
// into Finance documents. Every sheet is mapped onto the same fixed fields, so
// the Finance tab can add them up together:
//
//   Month, Zone, State, City, Resource Name, Mobile, Email,
//   Client Payout (what the client pays us), Ground Payout (what we pay the person)
//
// plus two optional helpers: Resource ID (to tell people apart) and Date.
// Bank, PAN and Aadhar columns are never read.
//
// Storage (one pair of documents per person per requirement):
//   financemaster/{sourceKey}__{personKey}   summary: totals + per-month map
//   financeentries/{same id}                 every row for that person (for re-merging)
//   financesources/{sourceKey}               one per requirement: type, name, totals, months
//
// Pure JS (no browser APIs) so the upload page and Node import scripts share it.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

export const SOURCE_TYPES = ['TCS', 'Project', 'Recruitment'];

// The fixed fields. `aliases` are header spellings matched automatically
// (compared lower-case with spaces/punctuation removed).
export const FINANCE_FIELDS = [
  { key: 'month', label: 'Month', required: true, aliases: ['month', 'monthyear', 'payoutmonth'] },
  { key: 'zone', label: 'Zone', aliases: ['zone', 'region'] },
  { key: 'state', label: 'State', aliases: ['state'] },
  { key: 'city', label: 'City', aliases: ['city', 'location', 'district'] },
  { key: 'resource_name', label: 'Resource Name', required: true, aliases: ['resourcename', 'name', 'fullname', 'candidatename', 'employeename', 'membername'] },
  { key: 'mobile', label: 'Mobile', aliases: ['mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'phonenumber', 'contactno', 'contactnumber'] },
  { key: 'email', label: 'Email', aliases: ['email', 'emailid', 'emailaddress', 'mailid'] },
  { key: 'client_payout', label: 'Client Payout', required: true, aliases: ['clientpayout', 'tcspayout', 'clientamount', 'billingamount', 'billing', 'billrate', 'revenue'] },
  { key: 'ground_payout', label: 'Ground Payout', required: true, aliases: ['groundpayout', 'resourcepayout', 'payouttoresource', 'userpayout', 'memberpayout', 'salary'] },
  { key: 'resource_id', label: 'Resource ID (optional)', helper: true, aliases: ['resourceid', 'employeeid', 'empid', 'candidateid', 'memberid'] },
  { key: 'date', label: 'Date (optional)', helper: true, aliases: ['date', 'workdate', 'shiftdate'] },
];

const normalizeKey = (key) => String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (value) => String(value ?? '').trim();
const pad = (n) => String(n).padStart(2, '0');

export const slugify = (value) =>
  String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

export const sourceKeyFor = (type, name) => `${slugify(type)}--${slugify(name)}`;

// { fieldKey: headerName | '' } — best automatic guess for each fixed field.
export function autoMapColumns(headers) {
  const byNorm = new Map(headers.map((h) => [normalizeKey(h), h]));
  const mapping = {};
  for (const field of FINANCE_FIELDS) {
    const hit = field.aliases.find((a) => byNorm.has(a));
    mapping[field.key] = hit ? byNorm.get(hit) : '';
  }
  return mapping;
}

// Payouts arrive as numbers or as text such as "1,275" / "₹ 630"; blanks count as 0.
export function parseAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const n = Number(String(value ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function parseMobile(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

// -> "YYYY-MM-DD" or ''. Accepts Date objects, "01-Apr-2026", "01/04/2026", "2026-04-01".
export function parseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = text(value);
  let m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]*(\d{2,4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  }
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

// -> "YYYY-MM" or ''. Accepts "Apr-26", "Apr 2026", "April-2026", "04/2026",
// "2026-04", a Date (Excel month cell) or a full date.
export function parseMonth(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}`;
  }
  const s = text(value);
  if (!s) return '';
  let m = s.match(/^([A-Za-z]{3})[A-Za-z]*[-\s/']*(\d{2}|\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const year = m[2].length === 2 ? `20${m[2]}` : m[2];
    return `${year}-${pad(MONTHS[m[1].toLowerCase()])}`;
  }
  m = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${pad(m[2])}`;
  m = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${pad(m[1])}`;
  const date = parseDate(s);
  return date ? date.slice(0, 7) : '';
}

// Raw sheet rows + column mapping -> flat entries (one per row).
// Entry keys are short to keep financeentries documents small:
//   m month, d date, z zone, s state, c city, n name, mo mobile, e email,
//   r resource id, cp client payout, gp ground payout
export function parseFinanceRows(rawRows, mapping) {
  const missing = FINANCE_FIELDS.filter((f) => f.required && !mapping[f.key] && !(f.key === 'month' && mapping.date));
  if (missing.length) return { error: `Choose a column for: ${missing.map((f) => f.label).join(', ')}` };

  const get = (row, key) => (mapping[key] ? row[mapping[key]] : '');
  const skipped = { noMonth: 0, noName: 0 };
  const entries = [];
  for (const row of rawRows) {
    const date = parseDate(get(row, 'date'));
    const month = parseMonth(get(row, 'month')) || (date ? date.slice(0, 7) : '');
    if (!month) {
      skipped.noMonth += 1;
      continue;
    }
    const name = text(get(row, 'resource_name')).replace(/\s+/g, ' ');
    const mobile = parseMobile(get(row, 'mobile'));
    const email = text(get(row, 'email')).toLowerCase();
    const resourceId = text(get(row, 'resource_id'));
    // A row without a name still counts if it can be tied to a person (its
    // payout is real money); the name then comes from that person's other rows.
    if (!name && !resourceId && !mobile && !email) {
      skipped.noName += 1;
      continue;
    }
    entries.push({
      m: month,
      d: date,
      z: text(get(row, 'zone')),
      s: text(get(row, 'state')),
      c: text(get(row, 'city')),
      n: name,
      mo: mobile,
      e: email,
      r: resourceId,
      cp: parseAmount(get(row, 'client_payout')),
      gp: parseAmount(get(row, 'ground_payout')),
    });
  }
  return { entries, skipped, totalRows: rawRows.length };
}

// Same person across rows (and across uploads): Resource ID, else mobile + name
// (two people can share one family mobile), else email, else name.
const personKey = (e) => slugify(e.r ? `id-${e.r}` : e.mo ? `m-${e.mo}-${e.n}` : e.e ? `e-${e.e}` : `n-${e.n}`);

const mostCommon = (counts) => {
  let best = '';
  let bestN = 0;
  for (const [value, n] of counts) {
    if (value && n > bestN) {
      best = value;
      bestN = n;
    }
  }
  return best;
};
const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

// Entries of ONE requirement -> one { id, summary, entries } per person.
export function buildPeople(entries, source) {
  const people = new Map();
  for (const e of entries) {
    const key = personKey(e);
    let p = people.get(key);
    if (!p) {
      p = { key, names: new Map(), mobiles: new Map(), emails: new Map(), ids: new Map(), states: new Map(), cities: new Map(), zones: new Map(), months: {}, entries: [], client: 0, ground: 0 };
      people.set(key, p);
    }
    bump(p.names, e.n);
    bump(p.mobiles, e.mo);
    bump(p.emails, e.e);
    bump(p.ids, e.r);
    bump(p.states, e.s);
    bump(p.cities, e.c);
    bump(p.zones, e.z);
    const b = (p.months[e.m] = p.months[e.m] || { client: 0, ground: 0, days: 0 });
    b.client += e.cp;
    b.ground += e.gp;
    b.days += 1;
    p.client += e.cp;
    p.ground += e.gp;
    p.entries.push(e);
  }

  return Array.from(people.values()).map((p) => {
    p.entries.sort((a, b) => (a.d || a.m).localeCompare(b.d || b.m));
    return {
      id: `${source.key}__${p.key}`,
      summary: {
        source_key: source.key,
        source_type: source.type,
        source_name: source.name,
        resource_id: mostCommon(p.ids),
        resource_name: mostCommon(p.names) || 'Unnamed',
        mobile: mostCommon(p.mobiles),
        email: mostCommon(p.emails),
        state: mostCommon(p.states),
        city: mostCommon(p.cities),
        zone: mostCommon(p.zones),
        months: p.months,
        days: p.entries.length,
        client_total: p.client,
        ground_total: p.ground,
      },
      entries: p.entries,
    };
  });
}

// "Replace only those months": existing entries of this requirement whose month
// is in the new file are dropped, everything else is kept, then the new rows
// are added. Returns the merged entries and the months that were replaced.
export function mergeEntries(existingEntries, newEntries) {
  const newMonths = new Set(newEntries.map((e) => e.m));
  const kept = existingEntries.filter((e) => !newMonths.has(e.m));
  return { entries: [...kept, ...newEntries], replacedMonths: Array.from(newMonths).sort() };
}

// Totals for the financesources document / upload preview.
export function summarize(entries) {
  const months = {};
  let client = 0;
  let ground = 0;
  for (const e of entries) {
    const b = (months[e.m] = months[e.m] || { client: 0, ground: 0, rows: 0 });
    b.client += e.cp;
    b.ground += e.gp;
    b.rows += 1;
    client += e.cp;
    ground += e.gp;
  }
  return { months, client_total: client, ground_total: ground, rows: entries.length };
}
