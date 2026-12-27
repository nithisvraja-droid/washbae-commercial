// The rules of the business as plain functions: no database, no web. Everything here is unit-tested.
// Money is always whole paise. Days are 'YYYY-MM-DD' in Indian time, months 'YYYY-MM'.
export class InputError extends Error { constructor(m, extra) { super(m); this.status = 400; Object.assign(this, extra); } }

// ---------- days ----------
const IST = 330 * 60000;
export const today = (d = new Date()) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s));
export function day(v, what = 'date') { if (!isDay(v)) throw new InputError(`Pick a valid ${what}`); return v; }
export function month(v) { if (!isMonth(v)) throw new InputError('Pick a valid month'); return v; }
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export const monthOf = (d) => d.slice(0, 7);
export const daysInMonth = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
export const monthEnd = (m) => `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
export const monthStart = (m) => `${m}-01`;
export const addMonths = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
/** Financial year (April to March) as printed in bill numbers: 26-27. */
export function finYear(d) { const y = +d.slice(0, 4) - (+d.slice(5, 7) < 4 ? 1 : 0); return `${String(y).slice(2)}-${String(y + 1).slice(2)}`; }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const showDay = (d) => (d ? `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : '');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const showMonth = (m) => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;

// ---------- input checks ----------
export function text(v, max, what, need = false) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (need && !s) throw new InputError(`Enter ${what}`);
  if (s.length > max) throw new InputError(`${what[0].toUpperCase()}${what.slice(1)} is too long`);
  return s;
}
export function money(v, what = 'amount', { zero = false } = {}) {
  const s = String(v ?? '').replace(/[,₹\s]/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) throw new InputError(`Enter a valid ${what}`);
  const p = Math.round(Number(s) * 100);
  if (!p && !zero) throw new InputError(`The ${what} must be more than zero`);
  return p;
}
export const optMoney = (v, what) => (String(v ?? '').trim() === '' ? 0 : money(v, what, { zero: true }));
export function phone(v, need = false) {
  const s = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!s && !need) return '';
  if (!/^[6-9]\d{9}$/.test(s)) throw new InputError('Enter a 10-digit mobile number');
  return s;
}
/** Landline or mobile, as it should be printed. */
export function contactNo(v) { const s = String(v ?? '').trim(); if (s && !/^[\d+\-\s()/,]{6,30}$/.test(s)) throw new InputError('Enter a valid phone number'); return s; }
const G36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** GSTIN with its check digit, so a typing mistake is caught before it is printed on an invoice. */
export function gstin(v) {
  const s = String(v ?? '').toUpperCase().replace(/\s/g, '');
  if (!s) return '';
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) throw new InputError('This GSTIN is not in the right format (15 characters)');
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = G36.indexOf(s[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  if (G36[(36 - (sum % 36)) % 36] !== s[14]) throw new InputError('This GSTIN has a typing mistake (the last character does not match)');
  return s;
}
export const MODES = ['cash', 'upi', 'bank', 'cheque'];
export function mode(v) { if (!MODES.includes(v)) throw new InputError('Choose cash, UPI, bank or cheque'); return v; }
export const accountOf = (m) => (m === 'cash' ? 'cash' : 'bank');
/** Whole pieces, or kilos with up to 2 decimals. */
export function qty(v, unit, name) {
  const s = String(v ?? '').trim();
  if (!s || /^0+(\.0+)?$/.test(s)) return 0;
  if (unit === 'kg' ? !/^\d{1,5}(\.\d{1,2})?$/.test(s) : !/^\d{1,5}$/.test(s)) throw new InputError(unit === 'kg' ? `Enter the weight of ${name} in kg` : `${name}: enter whole pieces`);
  return Number(s);
}
export const q2 = (n) => Math.round(n * 100) / 100; // kilos add up without 0.30000000004

// ---------- showing money ----------
export const rupees = (p) => `${p < 0 ? '−' : ''}₹${(Math.abs(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const plainAmount = (p) => ((p || 0) / 100).toFixed(2);
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', two(n % 100)].filter(Boolean).join(' ');
export function inWords(paise) {
  let n = Math.floor(paise / 100); const ps = paise % 100; const out = [];
  if (n >= 1e7) { out.push(`${inCrores(Math.floor(n / 1e7))} Crore`); n %= 1e7; }
  if (n >= 1e5) { out.push(`${two(Math.floor(n / 1e5))} Lakh`); n %= 1e5; }
  if (n >= 1e3) { out.push(`${two(Math.floor(n / 1e3))} Thousand`); n %= 1e3; }
  if (n) out.push(three(n));
  return `Rupees ${out.join(' ') || 'Zero'}${ps ? ` and ${two(ps)} Paise` : ''} Only`;
}
const inCrores = (n) => (n < 1000 ? three(n) : `${n}`);

// ---------- bills ----------
export const lineAmount = (n, ratePaise) => Math.round(n * ratePaise);
/** Adds up many deliveries into bill lines: one line per item and rate, in the order the items are listed. */
/** varies: items without a fixed price, such as guest laundry. Their amount is typed on the bill, in amounts; until then they are in ask. */
export function billLines(entries, varies = new Set(), amounts = {}) {
  const map = new Map(); const missing = new Set(); const open = new Map();
  for (const e of entries) for (const l of e.lines) {
    if (!(l.qty > 0)) continue;
    const id = l.as || l.item, name = l.asName || l.name; // colour pieces are billed together with the white ones
    if (l.ratePaise == null && varies.has(String(id))) { const x = open.get(String(id)) || { item: String(id), name, unit: l.unit, qty: 0, ratePaise: null, sort: l.sort ?? 999 }; x.qty = q2(x.qty + l.qty); open.set(x.item, x); continue; }
    if (l.ratePaise == null) { missing.add(name); continue; }
    const k = `${id}|${l.ratePaise}`;
    const x = map.get(k) || { item: id, name, unit: l.unit, qty: 0, ratePaise: l.ratePaise, sort: l.sort ?? 999 };
    x.qty = q2(x.qty + l.qty); x.sort = Math.min(x.sort, l.sort ?? 999); map.set(k, x);
  }
  const ask = [...open.values()].map((x) => ({ item: x.item, name: x.name, unit: x.unit, qty: x.qty, amountPaise: amounts[x.item] ?? null }));
  const lines = [...map.values(), ...[...open.values()].filter((x) => amounts[x.item] != null)].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name) || a.ratePaise - b.ratePaise)
    .map(({ sort, ...l }) => ({ ...l, amountPaise: l.ratePaise == null ? amounts[String(l.item)] : lineAmount(l.qty, l.ratePaise) }));
  return { lines, missing: [...missing], ask };
}
/** GST on top of the taxable value; the total is rounded to a rupee as on a printed invoice. kind 'cash' has no GST. */
export function billTotals({ lines, extras = [], discountPaise = 0, kind, gstRate = 0, interState = false }) {
  const grossPaise = [...lines, ...extras].reduce((n, l) => n + l.amountPaise, 0);
  if (discountPaise > grossPaise) throw new InputError('The discount is more than the bill');
  const taxablePaise = grossPaise - discountPaise;
  const rate = kind === 'gst' ? gstRate : 0;
  const igstPaise = interState ? Math.round((taxablePaise * rate) / 100) : 0;
  const half = interState ? 0 : Math.round((taxablePaise * rate) / 200);
  const raw = taxablePaise + igstPaise + 2 * half;
  const totalPaise = Math.round(raw / 100) * 100;
  return { grossPaise, discountPaise, taxablePaise, gstRate: rate, cgstPaise: half, sgstPaise: half, igstPaise, roundOffPaise: totalPaise - raw, totalPaise };
}
/** A credit note reverses the tax in the same proportion as the bill it corrects. */
export function creditTotals(bill, taxablePaise) {
  const r = bill.gstRate || 0; const inter = bill.igstPaise > 0;
  const igstPaise = inter ? Math.round((taxablePaise * r) / 100) : 0;
  const half = inter ? 0 : Math.round((taxablePaise * r) / 200);
  return { taxablePaise, gstRate: r, cgstPaise: half, sgstPaise: half, igstPaise, totalPaise: Math.round((taxablePaise + igstPaise + 2 * half) / 100) * 100 };
}

// ---------- what each hotel owes ----------
/** Money received settles the bill it was given for; anything else settles the oldest dues first.
 *  bills [{ id, date, totalPaise }], receipts [{ bill?, paise }] (payments, TDS and credit notes alike). */
export function settle({ openingPaise = 0, bills = [], receipts = [] }) {
  const left = new Map(bills.map((b) => [String(b.id), b.totalPaise]));
  let pool = 0;
  for (const r of receipts) {
    const k = r.bill ? String(r.bill) : null; const due = k && left.get(k);
    const use = due ? Math.min(due, r.paise) : 0;
    if (use) left.set(k, due - use);
    pool += r.paise - use;
  }
  let opening = openingPaise;
  if (opening < 0) { pool += -opening; opening = 0; }
  const useOpening = Math.min(opening, pool); opening -= useOpening; pool -= useOpening;
  for (const b of [...bills].sort((a, c) => a.date.localeCompare(c.date) || String(a.no || '').localeCompare(String(c.no || '')))) {
    const k = String(b.id); const use = Math.min(left.get(k), pool);
    left.set(k, left.get(k) - use); pool -= use;
  }
  const out = {};
  for (const b of bills) { const bal = left.get(String(b.id)); out[b.id] = { balancePaise: bal, paidPaise: b.totalPaise - bal, state: bal <= 0 ? 'collected' : bal < b.totalPaise ? 'part' : 'pending' }; }
  const due = opening + [...left.values()].reduce((a, b) => a + b, 0);
  return { bills: out, openingDuePaise: opening, advancePaise: pool, duePaise: due, balancePaise: due - pool };
}
/** The ledger: every bill, receipt, TDS and credit note in date order with a running balance. */
export function ledger({ openingPaise = 0, bills = [], payments = [], credits = [] }, from = '', to = '9999-12-31') {
  const rows = [
    ...bills.map((b) => ({ date: b.date, rank: 0, type: 'bill', id: b._id, no: b.no, detail: b.kind === 'gst' ? `Bill for ${showDay(b.from)} to ${showDay(b.to)}` : 'Cash bill', debit: b.totalPaise, credit: 0 })),
    ...credits.map((c) => ({ date: c.date, rank: 1, type: 'credit', id: c._id, no: c.no, detail: `Credit note on ${c.billNo}: ${c.reason}`, debit: 0, credit: c.totalPaise })),
    ...payments.flatMap((p) => [
      ...(p.amountPaise ? [{ date: p.date, rank: 2, type: 'payment', id: p._id, no: p.no, detail: `Received, ${MODE_NAME[p.mode]}${p.ref ? ` ${p.ref}` : ''}`, debit: 0, credit: p.amountPaise }] : []),
      ...(p.tdsPaise ? [{ date: p.date, rank: 3, type: 'tds', id: p._id, no: p.no, detail: 'TDS deducted', debit: 0, credit: p.tdsPaise }] : []),
    ]),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || String(a.no).localeCompare(String(b.no)));
  let bal = openingPaise; const shown = []; let start = openingPaise; let debit = 0; let credit = 0;
  for (const { rank, ...r } of rows) {
    bal += r.debit - r.credit;
    if (r.date < from) { start = bal; continue; }
    if (r.date > to) { bal -= r.debit - r.credit; continue; }
    debit += r.debit; credit += r.credit; shown.push({ ...r, balance: bal });
  }
  return { opening: start, rows: shown, debit, credit, closing: start + debit - credit };
}
export const MODE_NAME = { cash: 'cash', upi: 'UPI', bank: 'bank transfer', cheque: 'cheque' };
/** How old the unpaid money is, counted from each bill's due date. */
export function ageing(list, on) {
  const out = { notDue: 0, d30: 0, d60: 0, d90: 0, older: 0 };
  for (const { dueDate, balancePaise } of list) {
    const n = daysBetween(dueDate, on);
    out[n <= 0 ? 'notDue' : n <= 30 ? 'd30' : n <= 60 ? 'd60' : n <= 90 ? 'd90' : 'older'] += balancePaise;
  }
  return out;
}

// ---------- salary ----------
/** marks { 'YYYY-MM-DD': 'P'|'H'|'A' }. A monthly worker is paid in full less absent days (a day = salary / days in the month).
 *  A daily worker is paid for the days marked present. */
export function salary({ wage, ratePaise }, marks, m, upto = monthEnd(m)) {
  const n = { P: 0, H: 0, A: 0 };
  for (const [d, v] of Object.entries(marks || {})) if (monthOf(d) === m && d <= upto && n[v] !== undefined) n[v] += 1;
  const lost = n.A + n.H / 2;
  const earnedPaise = wage === 'daily' ? Math.round(ratePaise * (n.P + n.H / 2)) : Math.max(0, ratePaise - Math.round((ratePaise * lost) / daysInMonth(m)));
  return { present: n.P, half: n.H, absent: n.A, earnedPaise: Math.round(earnedPaise / 100) * 100 };
}

// ---------- cash and bank ----------
/** moves [{ date, account: 'cash'|'bank', paise (+in, -out), ... }] */
export function cashBook({ startDate = '', openingCash = 0, openingBank = 0, moves = [], from, to }) {
  const bal = { cash: openingCash, bank: openingBank }; let start = { ...bal }; const rows = []; const sum = { cashIn: 0, cashOut: 0, bankIn: 0, bankOut: 0 };
  for (const m of moves.filter((x) => x.date >= startDate && x.date <= to).sort((a, b) => a.date.localeCompare(b.date) || String(a.at || '').localeCompare(String(b.at || '')))) {
    bal[m.account] += m.paise;
    if (m.date < from) { start = { ...bal }; continue; }
    sum[`${m.account}${m.paise > 0 ? 'In' : 'Out'}`] += Math.abs(m.paise);
    rows.push({ ...m, cash: bal.cash, bank: bal.bank });
  }
  return { opening: start, closing: { ...bal }, rows, ...sum };
}

export const CATEGORIES = [['material', 'Raw materials'], ['salary', 'Labour salary'], ['rent', 'Rent'], ['eb', 'Electricity (EB)'], ['water', 'Water'], ['fuel', 'Fuel and transport'], ['repair', 'Repairs and service'], ['packing', 'Packing'], ['other', 'Other']];
export const categoryName = (k) => CATEGORIES.find((c) => c[0] === k)?.[1] || k;
export const UNITS = ['pc', 'kg'];
/** Items in the owner's order, with each type kept together. A type stands where its first item stands. */
export function arrange(items) {
  const L = [...items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)); const at = new Map(); L.forEach((i, n) => { const g = i.group || ''; if (!at.has(g)) at.set(g, n); });
  return L.map((i, n) => [at.get(i.group || ''), n, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}
export const csv = (rows) => `\ufeff${rows.map((r) => r.map((v) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s) && !/^-?[\d.]+$/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n')}`;
export const upiLink = (upi, name, paise, note) => `upi://pay?${new URLSearchParams({ pa: upi, pn: name, am: (paise / 100).toFixed(2), cu: 'INR', tn: note })}`;
export const waLink = (phone10, msg) => `https://wa.me/${phone10 ? `91${phone10}` : ''}?text=${encodeURIComponent(msg)}`;
