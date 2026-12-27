// The work behind the screens: linen counts, entries, bills and what each hotel owes. Used by the routes in app.js.
import mongoose from 'mongoose';
import { Settings, Item, Hotel, Entry, Bill, Payment, Credit, entryNo, billNo } from './models.js';
import {
  InputError, today, day, addDays, monthOf, monthStart, monthEnd, text, qty, q2, billLines, billTotals, settle, optMoney, daysBetween, lineAmount, showDay, money } from './core.js';

export const oid = (v, what = 'record') => { if (!mongoose.isValidObjectId(v) || String(v).length !== 24) throw new InputError(`This ${what} was not found`); return new mongoose.Types.ObjectId(String(v)); };
export const live = { 'void.at': { $exists: false } };
export async function need(Model, id, what) { const d = await Model.findById(oid(id, what)); if (!d) throw new InputError(`This ${what} was not found`); return d; }
let cache = null;
export const resetShop = () => { cache = null; };
export async function shop() { cache ||= await Settings.findById('shop').lean(); return cache; }

/** One change at a time per hotel, so two people saving together can never bill or deliver the same pieces twice. */
const locks = new Map();
export function serial(key, fn) {
  const k = String(key); const p = (locks.get(k) || Promise.resolve()).then(fn, fn); const tail = p.catch(() => {});
  locks.set(k, tail); tail.then(() => { if (locks.get(k) === tail) locks.delete(k); });
  return p;
}

// ---------- linen with us ----------
const signed = { $cond: [{ $eq: ['$kind', 'out'] }, { $multiply: ['$lines.qty', -1] }, '$lines.qty'] };
/** Pieces of each hotel that are at the laundry now: taken in, less given back, plus or less the owner's corrections. */
export async function linen(hotel) {
  const rows = await Entry.aggregate([{ $match: { ...live, ...(hotel ? { hotel: oid(hotel, 'hotel') } : {}) } }, { $unwind: '$lines' }, { $group: { _id: { hotel: '$hotel', item: '$lines.item' }, qty: { $sum: signed } } }]);
  return rows.map((r) => ({ hotel: String(r._id.hotel), item: String(r._id.item), qty: q2(r.qty) })).filter((r) => r.qty);
}
/** Linen counts, and every inward that still has pieces with us: { _id, no, date, lines: [{ item, soiled, left }] }.
 *  An outward made from an inward reduces that inward. Any other outward or correction uses up the oldest ones first.
 *  loose: pieces with us that came by no inward, such as the first count. */
export async function stock(hotel) {
  const rows = await Entry.aggregate([{ $match: { ...live, ...(hotel ? { hotel: oid(hotel, 'hotel') } : {}) } }, { $unwind: '$lines' }, { $group: { _id: { hotel: '$hotel', item: '$lines.item', src: { $cond: [{ $ne: ['$kind', 'out'] }, '$_id', { $ifNull: ['$src', ''] }] } }, qty: { $sum: signed } } }]);
  const ids = [...new Set(rows.filter((r) => r._id.src && r.qty > 0).map((r) => String(r._id.src)))];
  const ins = await Entry.find({ _id: { $in: ids }, kind: { $ne: 'out' }, ...live }).select('kind no hotel date createdAt lines clientId by').sort({ date: 1, createdAt: 1 }).lean(); const known = new Map(ins.map((e) => [String(e._id), e]));
  const groups = new Map(); for (const r of rows) { const k = `${r._id.hotel}|${r._id.item}`; const g = groups.get(k) || { hotel: String(r._id.hotel), item: String(r._id.item), qty: 0, pool: 0, open: new Map() }; g.qty = q2(g.qty + r.qty); if (r.qty > 0 && known.has(String(r._id.src))) g.open.set(String(r._id.src), q2(r.qty)); else g.pool = q2(g.pool + r.qty); groups.set(k, g); }
  const left = new Map(ins.map((e) => [String(e._id), {}])); const loose = [];
  for (const g of groups.values()) { let owed = Math.max(0, -g.pool), more = 0; for (const e of ins) { const q = g.open.get(String(e._id)); if (!q) continue; const used = Math.min(q, owed); owed = q2(owed - used); if (e.kind === 'in') left.get(String(e._id))[g.item] = q2(q - used); else more = q2(more + q - used); } if (more > 0) loose.push({ hotel: g.hotel, item: g.item, qty: more }); }
  const open = ins.filter((e) => e.kind === 'in').map((e) => ({ _id: String(e._id), cid: e.clientId, no: e.no, hotel: String(e.hotel), date: e.date, by: e.by?.name || '', lines: e.lines.map((l) => ({ item: String(l.item), name: l.name, unit: l.unit, soiled: l.qty, left: left.get(String(e._id))[String(l.item)] || 0, remark: l.remark || undefined })) })).filter((e) => e.lines.some((l) => l.left > 0));
  return { linen: [...groups.values()].filter((g) => g.qty).map(({ hotel: h, item, qty: n }) => ({ hotel: h, item, qty: n })), open, loose };
}
/** The hotel's own rate, or that of the item it is billed with (base), or the common rate. */
export const rateFor = (hotel, item, base) => { const own = (i) => i && hotel.rates?.find((r) => String(r.item) === String(i._id))?.paise; return own(item) ?? own(base) ?? item.ratePaise ?? base?.ratePaise ?? null; };
const baseOf = (it, items) => (it.sameAs ? items.get(String(it.sameAs)) : undefined);
/** "Pillow cover" reads "Pillow cover (white)" on the challan when there is also a "Pillow cover (colour)". */
export function challanNames(items) { const twins = new Set(items.filter((i) => i.active !== false && i.sameAs && /\(colou?r\)\s*$/i.test(i.name)).map((i) => String(i.sameAs))); return (i) => (twins.has(String(i._id)) ? { name: `${i.name} (white)`, nameTa: i.nameTa && `${i.nameTa} (வெள்ளை)` } : { name: i.name, nameTa: i.nameTa }); }

async function readLines(raw, hotel, { adjust = false } = {}) {
  if (!Array.isArray(raw) || raw.length > 80) throw new InputError('Enter the pieces');
  const items = new Map((await Item.find().lean()).map((i) => [String(i._id), i])); const seen = new Set(); const out = []; const label = challanNames([...items.values()]);
  for (const l of raw) {
    const it = items.get(String(l.item)); if (!it) throw new InputError('One of the items is not in the item list any more');
    const neg = adjust && String(l.qty).trim().startsWith('-');
    const n = qty(neg ? String(l.qty).trim().slice(1) : l.qty, it.unit, it.name);
    if (!n) continue;
    if (seen.has(String(it._id))) throw new InputError(`${it.name} is entered twice`); seen.add(String(it._id));
    const damaged = qty(l.damaged, it.unit, it.name);
    if (damaged > n) throw new InputError(`${it.name}: damaged pieces are more than the total`);
    const base = baseOf(it, items); const { name } = label(it);
    out.push({ item: it._id, name, unit: it.unit, sort: it.sort, qty: neg ? -n : n, damaged: damaged || undefined, remark: text(l.remark, 60, 'remark') || undefined, ...(base ? { as: base._id, asName: base.name } : name !== it.name ? { asName: it.name } : {}), ratePaise: rateFor(hotel, it, base) });
  }
  if (!out.length) throw new InputError('Enter at least one item');
  return out.sort((a, b) => a.sort - b.sort);
}
/** Would this change give back more than was taken in? skip = the entry being replaced. */
async function shortage(hotel, kind, lines, skip) {
  const have = new Map((await linen(hotel)).map((r) => [r.item, r.qty]));
  const add = (ls, k, sign) => ls.forEach((l) => have.set(String(l.item), q2((have.get(String(l.item)) || 0) + sign * (k === 'out' ? -l.qty : l.qty))));
  const names = new Map(); [...lines, ...(skip?.lines || [])].forEach((l) => names.set(String(l.item), l));
  if (skip) add(skip.lines, skip.kind, -1);
  const before = new Map(have); add(lines, kind, 1);
  return [...names].filter(([k]) => (have.get(k) || 0) < 0 && (have.get(k) || 0) < (before.get(k) || 0) || (skip && (have.get(k) || 0) < 0)).map(([k, l]) => ({ item: k, name: l.name, unit: l.unit, have: Math.max(0, before.get(k) || 0), short: -(have.get(k) || 0) }));
}
const shortMsg = (s) => s.map((x) => `${x.name}: only ${x.have} ${x.unit === 'kg' ? 'kg' : ''} with us`.replace('  ', ' ')).join('; ');

/** The inward an outward answers: by its id, or by the phone's own id when it was entered without internet. */
async function inwardOf(v, hotel) {
  if (!v) return null; const s = text(v, 60, 'inward'); const e = await Entry.findOne({ ...(/^[0-9a-f]{24}$/.test(s) ? { _id: oid(s) } : { clientId: s }), kind: 'in', hotel, ...live }).lean();
  if (!e) throw new InputError('This inward was cancelled or is not found. Open Outward again.', { status: 409 }); return e;
}
/** What the challan prints beside each item: how many were due, and which items stayed behind. was = this outward before a correction. */
async function against(hotel, src, lines, was) {
  const s = await stock(hotel); const o = src && s.open.find((x) => x._id === String(src)); const have = new Map((src ? o?.lines || [] : s.linen).map((l) => [String(l.item), Math.max(0, src ? l.left : l.qty)]));
  if (was) { was.lines.forEach((l) => have.set(String(l.item), q2((have.get(String(l.item)) || 0) + l.qty))); }
  const short = src ? lines.filter((l) => l.qty > (have.get(String(l.item)) || 0)).map((l) => ({ item: String(l.item), name: l.name, unit: l.unit, have: have.get(String(l.item)) || 0, short: q2(l.qty - (have.get(String(l.item)) || 0)) })) : [];
  const due = was ? new Map([...was.lines, ...(was.rest || [])].map((l) => [String(l.item), l.soiled ?? l.qty])) : have; lines.forEach((l) => { l.soiled = due.get(String(l.item)) || 0; });
  const items = await Item.find().lean(); const label = challanNames(items); const rest = items.filter((i) => due.get(String(i._id)) > 0 && !lines.some((l) => String(l.item) === String(i._id))).map((i) => ({ item: i._id, name: label(i).name, unit: i.unit, sort: i.sort, soiled: due.get(String(i._id)) })).sort((a, b) => a.sort - b.sort);
  return { short, rest };
}
const SIGN = /^data:image\/png;base64,[A-Za-z0-9+/=]{50,60000}$/;
function people(b) {
  if (b.sign && !SIGN.test(b.sign)) throw new InputError('The signature could not be read. Please sign again.');
  return { person: text(b.person, 60, 'name'), vehicle: text(b.vehicle, 20, 'vehicle number'), note: text(b.note, 200, 'note'), ...(b.sign ? { sign: b.sign } : {}) };
}
const owner = (u) => u.role === 'owner';
export function entryDay(v, user) {
  const d = v ? day(v) : today();
  if (d > today()) throw new InputError('The date cannot be in the future');
  if (!owner(user) && d < addDays(today(), -1)) throw new InputError('Only the owner can enter older dates');
  return d;
}
export async function saveEntry(b, user) {
  const clientId = b.clientId ? text(b.clientId, 60, 'id') : undefined;
  const kind = b.kind; if (!['in', 'out', 'adjust'].includes(kind) || (kind === 'adjust' && !owner(user))) throw new InputError('Choose inward or outward');
  const hotel = await need(Hotel, b.hotel, 'hotel');
  return serial(hotel._id, async () => {
    // Sent twice by a phone with a weak signal: give back the one already saved.
    if (clientId) { const twin = await Entry.findOne({ clientId }); if (twin) return { entry: twin, twin: true }; }
    if (!hotel.active) throw new InputError(`${hotel.name} is switched off. Ask the owner.`);
    const date = entryDay(b.date, user); const lines = await readLines(b.lines, hotel, { adjust: kind === 'adjust' });
    if (kind === 'adjust') text(b.note, 200, 'the reason', true);
    const src = kind === 'out' ? await inwardOf(b.src, hotel._id) : null; let rest;
    if (kind !== 'in') {
      if (src && date < src.date) throw new InputError(`This cannot go out before it came in (${showDay(src.date)})`);
      const a = kind === 'out' ? await against(hotel._id, src?._id, lines) : { short: [] }; rest = a.rest;
      if (a.short.length && !(owner(user) && b.force)) throw new InputError(`${a.short.map((x) => `${x.name}: only ${x.have} left from ${src.no}`).join('; ')}.${owner(user) ? '' : ' Check the count, or ask the owner.'}`, { short: a.short, status: 409 });
      const short = await shortage(hotel._id, kind, lines);
      if (short.length && !(owner(user) && b.force)) throw new InputError(`${shortMsg(short)}.${owner(user) ? '' : ' Check the count, or ask the owner.'}`, { short, status: 409 });
    }
    const entry = await Entry.create({ kind, no: await entryNo(kind, hotel.type), hotel: hotel._id, hotelName: hotel.name, hotelType: hotel.type, date, lines, ...(src ? { src: src._id, srcNo: src.no } : {}), ...(rest ? { rest } : {}), ...people(b), noCharge: owner(user) && kind === 'out' && b.noCharge ? true : undefined, by: { id: user._id, name: user.name }, clientId });
    return { entry };
  });
}
const EDIT_MINUTES = 30;
export const mayEdit = (e, u) => !e.bill && !e.void?.at && (owner(u) || (String(e.by?.id) === String(u._id) && Date.now() - new Date(e.createdAt) < EDIT_MINUTES * 60000));
export async function changeEntry(id, b, user) {
  const first = await need(Entry, id, 'entry');
  return serial(first.hotel, async () => {
    const e = await need(Entry, id, 'entry');
    if (e.bill) throw new InputError('This is already on a bill. Cancel the bill first.');
    if (e.void?.at) throw new InputError('This entry was cancelled');
    if (!mayEdit(e, user)) throw new InputError('Only the owner can change this now. Use "Ask the owner to correct".', { status: 403 });
    const hotel = await need(Hotel, e.hotel, 'hotel'); const was = { date: e.date, lines: e.toObject().lines, note: e.note, noCharge: e.noCharge };
    const lines = await readLines(b.lines, hotel, { adjust: e.kind === 'adjust' });
    lines.forEach((l) => { const old = e.lines.find((x) => String(x.item) === String(l.item)); if (old?.ratePaise != null) l.ratePaise = old.ratePaise; });
    const a = e.kind === 'out' ? await against(e.hotel, e.src, lines, e.toObject()) : { short: [] };
    const short = [...a.short, ...await shortage(e.hotel, e.kind, lines, e)].filter((x, i, L) => L.findIndex((y) => y.item === x.item) === i);
    if (short.length && !(owner(user) && b.force)) throw new InputError(`${shortMsg(short)}. Check the count.`, { short, status: 409 });
    if (b.date && b.date !== e.date) e.date = entryDay(b.date, user);
    Object.assign(e, { lines, ...(a.rest ? { rest: a.rest } : {}), ...people({ ...b, sign: undefined }) });
    if (owner(user) && e.kind === 'out') e.noCharge = b.noCharge ? true : undefined;
    e.ask = undefined; e.edits.push({ at: new Date(), by: { id: user._id, name: user.name }, was });
    await e.save(); return { entry: e, was };
  });
}
export async function voidEntry(id, reason, user, force) {
  const first = await need(Entry, id, 'entry');
  return serial(first.hotel, async () => {
    const e = await need(Entry, id, 'entry');
    if (e.void?.at) throw new InputError('Already cancelled');
    if (e.bill) throw new InputError('This is already on a bill. Cancel the bill first.');
    const outs = e.kind === 'in' ? await Entry.find({ src: e._id, ...live }).select('no').lean() : []; if (outs.length) throw new InputError(`${outs.map((x) => x.no).join(', ')} was sent out from this inward. Cancel that first.`, { status: 409 });
    if (!mayEdit(e, user)) throw new InputError('Only the owner can cancel this now', { status: 403 });
    const short = await shortage(e.hotel, e.kind, [], e);
    if (short.length && !(owner(user) && force)) throw new InputError('Some of these pieces were already given back, so this cannot be cancelled', { short, status: 409 });
    e.void = { at: new Date(), by: { id: user._id, name: user.name }, reason: text(reason, 120, 'the reason', true) }; e.ask = undefined;
    await e.save(); return e;
  });
}
/** New rates fill every unbilled delivery that had none; with applyFrom they also replace the old rate from that day on. */
export async function reRate(hotels, applyFrom) {
  const items = new Map((await Item.find().lean()).map((i) => [String(i._id), i])); let n = 0;
  for (const h of hotels) await serial(h._id, async () => {
    for (const e of await Entry.find({ hotel: h._id, kind: 'out', bill: null, ...live })) {
      let hit = false;
      e.lines.forEach((l) => { const it = items.get(String(l.item)); const r = it && rateFor(h, it, baseOf(it, items)); if (r != null && r !== l.ratePaise && (l.ratePaise == null || (applyFrom && e.date >= applyFrom))) { l.ratePaise = r; hit = true; } });
      if (hit) { e.markModified('lines'); await e.save(); n += 1; }
    }
  });
  return n;
}

// ---------- bills ----------
const stateOf = (g) => (g ? g.slice(0, 2) : '');
export const interState = (s, h) => Boolean(s.gstin && h.gstin && stateOf(s.gstin) !== stateOf(h.gstin));
function readExtras(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 10) throw new InputError('Too many extra charges');
  return raw.filter((x) => String(x?.name ?? '').trim() || String(x?.amount ?? '').trim()).map((x) => ({ name: text(x.name, 60, 'what the extra charge is for', true), amountPaise: optMoney(x.amount, 'extra charge') })).filter((x) => x.amountPaise);
}
/** The bill as it would be made now. Monthly hotels: every unbilled delivery up to `to`. Daily hotels: those of that day (and any missed before it). */
const varying = async () => new Set((await Item.find({ varies: true }).select('_id').lean()).map((i) => String(i._id)));
const kindOf = (h) => (h.type === 'monthly' && !h.noGst ? 'gst' : 'cash');
export async function draft(hotelId, b = {}) {
  const s = await shop(); const h = (await need(Hotel, hotelId, 'hotel')).toObject();
  const monthly = h.type === 'monthly'; const kind = kindOf(h); const to = b.to ? day(b.to) : today();
  const entries = await Entry.find({ hotel: h._id, kind: 'out', bill: null, date: { $lte: to }, ...live }).select('-sign -edits').sort({ date: 1, no: 1 }).lean();
  const first = entries[0]?.date || to;
  const from = monthly && monthStart(monthOf(to)) < first ? monthStart(monthOf(to)) : first;
  const typed = typeof b.amounts === 'string' ? JSON.parse(b.amounts || '{}') : b.amounts || {}; const amounts = Object.fromEntries(Object.entries(typed).filter(([, v]) => String(v ?? '').trim() !== '').map(([k, v]) => [k, money(v, 'amount')]));
  const { lines, missing, ask } = billLines(entries.filter((e) => !e.noCharge), await varying(), amounts); const extras = readExtras(b.extras);
  const totals = billTotals({ lines, extras, discountPaise: optMoney(b.discount, 'discount'), kind, gstRate: s.gstRate, interState: interState(s, h) });
  const last = to < today() ? to : today();
  return { hotel: h, kind, from, to, date: last, dueDate: addDays(last, monthly ? h.creditDays ?? s.creditDays : 0), entries, lines, extras, missing, ask, needsGstin: kind === 'gst' && !s.gstin, ...totals };
}
export async function makeBill(hotelId, b, user) {
  return serial(hotelId, async () => {
    const s = await shop(); const d = await draft(hotelId, b);
    const blank = d.ask.filter((x) => x.amountPaise == null); if (blank.length) throw new InputError(`Type the amount for: ${blank.map((x) => x.name).join(', ')}`);
    if (!d.lines.length) throw new InputError(d.entries.length && d.missing.length ? `Set the rate for: ${d.missing.join(', ')}` : 'There is nothing to bill');
    if (d.missing.length) throw new InputError(`Set the rate for: ${d.missing.join(', ')}`);
    if (d.needsGstin) throw new InputError('Add your GSTIN in Settings first. A GST bill is not valid without it.');
    if (d.totalPaise <= 0) throw new InputError('The bill comes to zero');
    if (b.expect !== undefined && Number(b.expect) !== d.totalPaise) throw new InputError('An entry was added or changed meanwhile. Check the new total.', { status: 409, changed: true });
    const date = b.date ? day(b.date) : d.date; if (date > today()) throw new InputError('The bill date cannot be in the future');
    if (date < d.entries.at(-1).date) throw new InputError(`The bill date cannot be before the last delivery (${showDay(d.entries.at(-1).date)})`);
    const h = d.hotel; const by = { id: user._id, name: user.name };
    const bill = await Bill.create({
      no: await billNo(d.kind, date), kind: d.kind, date, dueDate: addDays(date, h.type === 'monthly' ? h.creditDays ?? s.creditDays : 0), from: d.from, to: d.to, hotel: h._id,
      party: { name: h.name, contact: h.contact, phone: h.phone, address: h.address, gstin: h.gstin },
      shop: { shopName: s.shopName, address: s.address, phone: s.phone, email: s.email, gstin: d.kind === 'gst' ? s.gstin : '', sac: s.sac, upiId: s.upiId, bank: s.bank, terms: s.terms },
      lines: d.lines, extras: d.extras, grossPaise: d.grossPaise, discountPaise: d.discountPaise, taxablePaise: d.taxablePaise, gstRate: d.gstRate, cgstPaise: d.cgstPaise, sgstPaise: d.sgstPaise, igstPaise: d.igstPaise, roundOffPaise: d.roundOffPaise, totalPaise: d.totalPaise,
      entries: d.entries.map((e) => e._id), note: text(b.note, 200, 'note'), by,
    });
    await Entry.updateMany({ _id: { $in: bill.entries } }, { $set: { bill: bill._id } });
    return bill;
  });
}
export async function cancelBill(id, reason, user) {
  const first = await need(Bill, id, 'bill');
  return serial(first.hotel, async () => {
    const b = await need(Bill, id, 'bill');
    if (b.void?.at) throw new InputError('Already cancelled');
    if (await Payment.exists({ bill: b._id, ...live })) throw new InputError('Money was received on this bill. Cancel that receipt first, or give a credit note.');
    if (await Credit.exists({ bill: b._id, ...live })) throw new InputError('This bill has a credit note. Cancel that first.');
    b.void = { at: new Date(), by: { id: user._id, name: user.name }, reason: text(reason, 120, 'the reason', true) }; await b.save();
    await Entry.updateMany({ bill: b._id }, { $set: { bill: null } });
    return b;
  });
}
/** If the server stopped between saving a bill and marking its deliveries, finish the marking. */
export async function repair() {
  const recent = await Bill.find({ ...live, createdAt: { $gte: new Date(Date.now() - 3 * 86400000) } }).select('entries').lean();
  for (const b of recent) await Entry.updateMany({ _id: { $in: b.entries }, bill: null }, { $set: { bill: b._id } });
}
/** Everything delivered and not billed yet, grouped the way it will be billed: monthly hotels by month, daily hotels by day. */
export async function toBill() {
  const s = await shop(); const vs = await varying(); const hotels = new Map((await Hotel.find().lean()).map((h) => [String(h._id), h])); const groups = new Map();
  for (const e of await Entry.find({ kind: 'out', bill: null, ...live }).select('hotel date lines noCharge').sort({ date: 1 }).lean()) {
    const h = hotels.get(String(e.hotel)); if (!h) continue;
    const period = h.type === 'monthly' ? monthOf(e.date) : e.date; const k = `${h._id}|${period}`;
    if (!groups.has(k)) groups.set(k, { hotel: h._id, name: h.name, type: h.type, noGst: Boolean(h.noGst), period, to: h.type === 'monthly' ? monthEnd(period) : period, interState: interState(s, h), entries: [] });
    groups.get(k).entries.push(e);
  }
  return [...groups.values()].map(({ entries, interState: inter, ...g }) => {
    const { lines, missing, ask } = billLines(entries.filter((e) => !e.noCharge), vs); const kind = kindOf(g);
    return { ...g, kind, deliveries: entries.length, pieces: q2(lines.reduce((n, l) => n + (l.unit === 'pc' ? l.qty : 0), 0)), missing, ask: ask.map((x) => x.name), ...billTotals({ lines, kind, gstRate: s.gstRate, interState: inter }) };
  }).sort((a, b) => a.period.localeCompare(b.period) || a.name.localeCompare(b.name));
}

// ---------- what each hotel owes ----------
export async function accounts(hotelId) {
  const f = hotelId ? { hotel: oid(hotelId, 'hotel') } : {};
  const [hotels, bills, payments, credits] = await Promise.all([
    Hotel.find(hotelId ? { _id: f.hotel } : {}).lean(), Bill.find({ ...f, ...live }).select('no kind hotel date dueDate from to totalPaise token sentAt').lean(),
    Payment.find({ ...f, ...live }).lean(), Credit.find({ ...f, ...live }).lean()]);
  const by = (list) => { const m = new Map(); list.forEach((x) => { const k = String(x.hotel); m.set(k, [...(m.get(k) || []), x]); }); return m; };
  const B = by(bills), P = by(payments), C = by(credits); const on = today();
  return hotels.map((h) => {
    const k = String(h._id); const hb = B.get(k) || [], hp = P.get(k) || [], hc = C.get(k) || [];
    const r = settle({ openingPaise: h.openingPaise, bills: hb.map((b) => ({ id: b._id, no: b.no, date: b.date, totalPaise: b.totalPaise })), receipts: [...hp.map((p) => ({ bill: p.bill, paise: p.amountPaise + (p.tdsPaise || 0) })), ...hc.map((c) => ({ bill: c.bill, paise: c.totalPaise }))] });
    const withState = hb.map((b) => ({ ...b, ...r.bills[b._id], late: r.bills[b._id].balancePaise > 0 ? Math.max(0, daysBetween(b.dueDate, on)) : 0 }));
    return { hotel: h, bills: withState, payments: hp, credits: hc, duePaise: r.duePaise, advancePaise: r.advancePaise, balancePaise: r.balancePaise, openingDuePaise: r.openingDuePaise, latePaise: withState.filter((b) => b.late > 0).reduce((n, b) => n + b.balancePaise, 0), lastPaid: hp.map((p) => p.date).sort().at(-1) || null };
  });
}
export const valueOf = (e) => (e.noCharge ? 0 : e.lines.reduce((n, l) => n + (l.ratePaise == null ? 0 : lineAmount(l.qty, l.ratePaise)), 0));
export const pieces = (e) => e.lines.reduce((n, l) => n + (l.unit === 'kg' ? 0 : l.qty), 0);
export const kilos = (e) => q2(e.lines.reduce((n, l) => n + (l.unit === 'kg' ? l.qty : 0), 0));
