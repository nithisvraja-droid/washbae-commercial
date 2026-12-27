import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { audit, verifyAudit } from './audit.js';
import * as B from './backup.js';
import { ALL, User, Settings, Item, Hotel, Entry, Bill, Payment, Credit, Supplier, Worker, Attendance, Expense, Material, MaterialUse, CashEntry, AuditLog, ErrorLog, Counter, creditNo, paymentNo, expenseNo, cashNo } from './models.js';
import * as C from './core.js';
import { InputError, today, addDays, addMonths, monthOf, monthStart, monthEnd, showDay, showMonth, rupees, text, money, optMoney, q2 } from './core.js';
import { oid, live, need, shop, resetShop, serial, linen, stock, challanNames, saveEntry, changeEntry, voidEntry, reRate, draft, makeBill, cancelBill, toBill, accounts, valueOf, pieces, kilos, mayEdit } from './service.js';
import { challanPdf, billPdf, ledgerPdf } from './docs.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROD = process.env.NODE_ENV === 'production';
const lim = (n) => (process.env.APP_ENV === 'test' ? n * 200 : n);
const e_ = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

let SECRET = '';
const hmac = (s) => createHmac('sha256', Buffer.from(SECRET, 'hex')).update(s).digest('base64url');
const pinKey = (pin) => hmac(`pin|${pin}`);
const sign = (u) => `${u._id}.${hmac(`${u._id}|${u.pinKey}`)}`;
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const COOKIE = { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 30 * 86400000 };
export async function startAuth() {
  SECRET = (await Settings.findById('shop').lean()).secret;
  const key = pinKey(process.env.OWNER_PIN.trim()); const u = await User.findOne({ builtIn: true });
  if (!u) await User.create({ name: 'Owner', role: 'owner', pinKey: key, builtIn: true });
  else if (u.pinKey !== key) { u.pinKey = key; await u.save(); }
}

export const app = express();
app.set('trust proxy', 1); app.disable('x-powered-by');
app.use(compression()); app.use(express.json({ limit: '150kb' })); app.use(cookieParser());
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-App': 'washbae-commercial', // lets the phone tell our reply from the host's "loading" page
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()', ...(PROD ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(['/api', '/b', '/c'], wrap(async (req, res, next) => {
  const id = String(req.cookies.wcm || '').split('.')[0];
  if (id && mongoose.isValidObjectId(id)) { const u = await User.findById(id).lean(); if (u?.active && same(req.cookies.wcm, sign(u))) req.user = u; }
  next();
}));
// Changes must come from the app itself, not from another website open in the same browser.
app.use('/api', (req, res, next) => { const o = req.get('origin'); if (req.method !== 'GET' && o && new URL(o).host !== req.get('host')) return res.status(403).json({ error: 'Not allowed' }); next(); });

const anyone = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please log in' }));
const owner = (req, res, next) => (!req.user ? res.status(401).json({ error: 'Please log in' }) : req.user.role === 'owner' ? next() : res.status(403).json({ error: 'Only the owner can do this' }));
const me = (req) => ({ id: req.user._id, name: req.user.name });
const log = (req, action, kind, ref, summary, before, after) => audit({ action, kind, ref, summary, before, after, by: { id: req.user?._id, name: req.user?.name, role: req.user?.role }, ip: req.ip });
const origin = (req) => `${req.protocol}://${req.get('host')}`;
const range = (q) => { const to = q.to ? C.day(q.to) : today(); const from = q.from ? C.day(q.from) : monthStart(monthOf(to)); if (from > to) throw new InputError('The first date is after the last date'); if (C.daysBetween(from, to) > 800) throw new InputError('Choose a shorter period'); return { from, to }; };
const file = (res, name, type) => res.set({ 'Content-Type': type, 'Content-Disposition': `${type === 'application/pdf' ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w.\- ]+/g, '-')}"` });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ---------- login ----------
app.post('/api/login', rateLimit({ windowMs: 15 * 60000, max: lim(10), standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, message: { error: 'Too many wrong tries. Wait 15 minutes.' } }), wrap(async (req, res) => {
  const pin = String(req.body?.pin || '').trim(); const u = /^\d{4,12}$/.test(pin) ? await User.findOne({ pinKey: pinKey(pin), active: true }).lean() : null;
  if (!u) { audit({ action: 'Wrong PIN', kind: 'login', ip: req.ip, ok: false }); return res.status(401).json({ error: 'Wrong PIN' }); }
  // Each app takes its own people only: an owner PIN typed on a labour phone opens nothing.
  const forApp = req.body?.app; if ((forApp === 'staff' && u.role === 'owner') || (forApp === 'owner' && u.role !== 'owner')) { audit({ action: 'Wrong app', kind: 'login', by: { id: u._id, name: u.name, role: u.role }, ip: req.ip, ok: false }); return res.status(403).json({ error: forApp === 'staff' ? 'This is the staff app. The owner uses the Washbae Owner app.' : 'This is the owner app. Please use the Washbae Staff app.' }); }
  await User.updateOne({ _id: u._id }, { $set: { seenAt: new Date() } });
  res.cookie('wcm', sign(u), COOKIE); audit({ action: 'Logged in', kind: 'login', by: { id: u._id, name: u.name, role: u.role }, ip: req.ip }); res.json({ ok: true, role: u.role });
}));
app.post('/api/logout', (req, res) => { res.clearCookie('wcm'); res.json({ ok: true }); });
app.get('/api/session', wrap(async (req, res) => {
  const s = await shop(); const o = req.user?.role === 'owner';
  res.json({ user: req.user ? { id: req.user._id, name: req.user.name, role: req.user.role } : null, today: today(), shop: { shopName: s.shopName, ...(o ? { gstin: s.gstin, gstRate: s.gstRate, creditDays: s.creditDays, upiId: s.upiId, address: s.address, phone: s.phone } : {}) } });
}));

// What the entry screens need. Labour gets names and counts only: no rates, dues or phone numbers.
app.get('/api/boot', anyone, wrap(async (req, res) => {
  const o = req.user.role === 'owner'; const [hotels, items, st] = await Promise.all([Hotel.find({ active: true }).sort({ name: 1 }).lean(), Item.find({ active: true }).sort({ sort: 1, name: 1 }).lean(), stock()]); const label = challanNames(items);
  res.json({ today: today(), hotels: hotels.map((h) => ({ _id: h._id, name: h.name, type: h.type, items: (h.rates || []).map((r) => r.item), address: h.address, ...(o ? { phone: h.phone } : {}) })), items: C.arrange(items).map((i) => ({ _id: i._id, ...label(i), unit: i.unit, group: i.group || '', sameAs: i.sameAs || undefined })), ...st });
}));

// ---------- inward and outward ----------
const entryView = (req, e) => {
  const o = req.user.role === 'owner'; const x = e.toObject ? e.toObject() : e; const { sign: sg, clientId, token, ...r } = x;
  return { ...r, lines: r.lines.map(({ ratePaise, ...l }) => (o ? { ...l, ratePaise } : l)), pieces: pieces(x), kilos: kilos(x), signed: Boolean(sg), mayEdit: mayEdit(x, req.user), ...(o ? { valuePaise: x.kind === 'out' ? valueOf(x) : 0 } : { bill: undefined, edits: undefined }) };
};
const KIND = { in: 'Inward', out: 'Outward', adjust: 'Linen correction' };
const sumLines = (e) => e.lines.map((l) => `${l.name} ${l.qty}`).join(', ');
app.get('/api/entries', anyone, wrap(async (req, res) => {
  const f = {}; const { from, to } = range({ from: req.query.from || addDays(today(), -6), to: req.query.to });
  f.date = { $gte: from, $lte: to };
  if (req.query.kind) f.kind = String(req.query.kind); if (req.query.hotel) f.hotel = oid(req.query.hotel, 'hotel');
  if (req.query.ask === '1') { f['ask.at'] = { $exists: true }; delete f.date; }
  if (req.user.role !== 'owner') { f['by.id'] = req.user._id; f.date = { $gte: addDays(today(), -6), $lte: today() }; }
  const q = text(req.query.q, 40, 'search'); if (q) { f.no = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); delete f.date; }
  res.json((await Entry.find(f).select('-sign -edits').sort({ date: -1, createdAt: -1 }).limit(1500).lean()).map((e) => entryView(req, e)));
}));
app.post('/api/entries', anyone, wrap(async (req, res) => {
  const { entry, twin } = await saveEntry(req.body || {}, req.user);
  if (!twin) log(req, `${KIND[entry.kind]} entered`, 'entry', entry.no, `${entry.hotelName}: ${sumLines(entry)}`);
  res.status(twin ? 200 : 201).json(entryView(req, entry));
}));
/** For an inward: what is still to be given back, and the outwards made from it. */
async function given(e) {
  if (e.kind !== 'in' || e.void?.at) return {}; const [st, outs] = await Promise.all([stock(String(e.hotel)), Entry.find({ src: e._id, ...live }).select('no date by').sort({ date: 1, no: 1 }).lean()]);
  return { left: Object.fromEntries((st.open.find((x) => x._id === String(e._id))?.lines || []).map((l) => [l.item, l.left])), outs: outs.map((x) => ({ _id: x._id, no: x.no, date: x.date, by: x.by?.name })) };
}
const balanceOf = (l) => Math.max(0, q2((l.soiled ?? l.qty ?? 0) - (l.qty || 0)));
async function readable(req) { const e = await need(Entry, req.params.id, 'entry'); if (req.user.role !== 'owner' && String(e.by?.id) !== String(req.user._id)) throw new InputError('This entry was made by someone else', { status: 403 }); return e; }
app.get('/api/entries/:id', anyone, wrap(async (req, res) => {
  const e = await readable(req); const h = await Hotel.findById(e.hotel).lean(); const b = e.bill && req.user.role === 'owner' ? await Bill.findById(e.bill).select('no').lean() : null;
  const link = e.kind === 'adjust' ? '' : `${origin(req)}/c/${e.token}`; const s = await shop(); const back = await given(e); const bal = [...e.lines, ...(e.rest || [])].map((l) => [l.name, balanceOf(l)]).filter((x) => x[1] > 0);
  res.json({ ...entryView(req, e), sign: e.sign, ...back, billNo: b?.no, link, wa: link && C.waLink(h?.phone, `${s.shopName}\n${e.kind === 'in' ? 'Pickup' : 'Delivery challan'} ${e.no}, ${showDay(e.date)}\n${e.hotelName}\n${e.lines.map((l) => `${l.name}: ${l.qty}${l.unit === 'kg' ? ' kg' : ''}`).join('\n')}${e.kind === 'out' && bal.length ? `\nBalance: ${bal.map((x) => x.join(' ')).join(', ')}` : ''}\n${link}`) });
}));
app.patch('/api/entries/:id', anyone, wrap(async (req, res) => { const { entry, was } = await changeEntry(req.params.id, req.body || {}, req.user); log(req, `${KIND[entry.kind]} corrected`, 'entry', entry.no, `${entry.hotelName}: ${sumLines(entry)}`, was, { date: entry.date, lines: entry.toObject().lines }); res.json(entryView(req, entry)); }));
app.post('/api/entries/:id/void', anyone, wrap(async (req, res) => { const e = await voidEntry(req.params.id, req.body?.reason, req.user, req.body?.force); log(req, `${KIND[e.kind]} cancelled`, 'entry', e.no, e.void.reason); res.json(entryView(req, e)); }));
app.post('/api/entries/:id/ask', anyone, wrap(async (req, res) => {
  const e = await readable(req); if (e.void?.at) throw new InputError('This entry was cancelled');
  e.ask = { text: text(req.body?.text, 200, 'what is wrong', true), by: me(req), at: new Date() }; await e.save(); log(req, 'Correction asked', 'entry', e.no, e.ask.text); res.json(entryView(req, e));
}));
app.post('/api/entries/:id/ask/done', owner, wrap(async (req, res) => { const e = await need(Entry, req.params.id, 'entry'); e.ask = undefined; await e.save(); res.json({ ok: true }); }));
const sendChallan = async (e, res) => { file(res, `${e.no}.pdf`, 'application/pdf'); challanPdf({ ...e, ...await given(e) }, await Hotel.findById(e.hotel).lean() || {}, await shop(), res); };
app.get('/api/entries/:id/challan.pdf', anyone, wrap(async (req, res) => sendChallan((await readable(req)).toObject(), res)));

// ---------- items and hotels ----------
app.get('/api/items', owner, wrap(async (req, res) => {
  const [L, used] = await Promise.all([Item.find().lean(), Entry.aggregate([{ $unwind: '$lines' }, { $group: { _id: '$lines.item' } }])]); const u = new Set(used.map((x) => String(x._id)));
  res.json(C.arrange(L).map((i) => ({ ...i, group: i.group || '', used: u.has(String(i._id)) })));
}));
const rateIn = (v) => (String(v ?? '').trim() === '' ? null : money(v, 'rate'));
async function billedWith(v, self) { if (!v) return null; const it = await need(Item, v, 'item'); if (it.sameAs || String(it._id) === String(self)) throw new InputError('Choose an item that has its own rate'); if (self && await Item.exists({ sameAs: self })) throw new InputError('Another item is already billed with this one'); return it._id; }
app.post('/api/items', owner, wrap(async (req, res) => {
  const b = req.body || {}; const last = await Item.findOne().sort({ sort: -1 }).lean();
  const it = await Item.create({ name: text(b.name, 50, 'the item name', true), nameTa: text(b.nameTa, 60, 'Tamil name'), unit: C.UNITS.includes(b.unit) ? b.unit : 'pc', group: text(b.group, 40, 'the type'), varies: b.varies === true || b.varies === 'on', sameAs: await billedWith(b.sameAs), ratePaise: rateIn(b.rate), sort: (last?.sort || 0) + 1 });
  log(req, 'Item added', 'setup', it.name); res.status(201).json(it);
}));
app.patch('/api/items/:id', owner, wrap(async (req, res) => {
  const it = await need(Item, req.params.id, 'item'); const b = req.body || {}; const was = it.toObject();
  if (b.name !== undefined) it.name = text(b.name, 50, 'the item name', true); if (b.nameTa !== undefined) it.nameTa = text(b.nameTa, 60, 'Tamil name'); if (b.group !== undefined) it.group = text(b.group, 40, 'the type');
  if (b.unit !== undefined && b.unit !== it.unit) { if (await Entry.exists({ 'lines.item': it._id })) throw new InputError('This item already has entries, so its unit cannot change. Add a new item instead.'); it.unit = C.UNITS.includes(b.unit) ? b.unit : it.unit; }
  if (b.rate !== undefined) it.ratePaise = rateIn(b.rate); if (b.active !== undefined) it.active = Boolean(b.active); if (b.varies !== undefined) it.varies = Boolean(b.varies);
  if (b.sameAs !== undefined) it.sameAs = await billedWith(b.sameAs, it._id);
  await it.save(); const filled = b.rate !== undefined ? await reRate(await Hotel.find().lean()) : 0;
  log(req, 'Item changed', 'setup', it.name, '', { name: was.name, type: was.group, rate: was.ratePaise, active: was.active }, { name: it.name, type: it.group, rate: it.ratePaise, active: it.active }); res.json({ ...it.toObject(), filled });
}));
// Only an item that was never used can be deleted. One with entries is switched off, so old challans and bills stay whole.
app.delete('/api/items/:id', owner, wrap(async (req, res) => {
  const it = await need(Item, req.params.id, 'item'); if (await Entry.exists({ 'lines.item': it._id })) throw new InputError('This item is already in entries, so it cannot be deleted. Switch off "In use" and it will not be shown any more.', { status: 409 });
  for (const h of await Hotel.find({ 'rates.item': it._id })) { h.rates = h.rates.filter((x) => String(x.item) !== String(it._id)); await h.save(); }
  if (await Item.exists({ sameAs: it._id })) throw new InputError('Another item is billed together with this one. Change that first.', { status: 409 });
  await Item.deleteOne({ _id: it._id }); log(req, 'Item deleted', 'setup', it.name); res.json({ ok: true });
}));
app.put('/api/items-order', owner, wrap(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(String); const all = (await Item.find().select('_id').lean()).map((i) => String(i._id));
  if (ids.length !== all.length || new Set(ids).size !== all.length || !all.every((i) => ids.includes(i))) throw new InputError('The list has changed meanwhile. Open the page again.', { status: 409 });
  for (const [n, id] of ids.entries()) await Item.updateOne({ _id: id }, { $set: { sort: n + 1 } }); log(req, 'Item order changed', 'setup'); res.json({ ok: true });
}));
// Renames a type everywhere. Giving the name of another type joins the two.
app.patch('/api/item-types', owner, wrap(async (req, res) => {
  const from = text(req.body?.from, 40, 'the type'), to = text(req.body?.to, 40, 'the type'); const n = (await Item.updateMany({ group: from }, { $set: { group: to } })).modifiedCount; log(req, 'Item type renamed', 'setup', from || 'No type', to || 'No type'); res.json({ changed: n });
}));
function hotelFields(b, h) {
  const set = (k, v) => { if (b[k] !== undefined) h[k] = v(b[k]); };
  set('name', (v) => text(v, 80, 'the hotel name', true)); set('contact', (v) => text(v, 60, 'contact person')); set('phone', (v) => C.phone(v)); set('address', (v) => text(v, 200, 'address')); set('gstin', C.gstin); set('notes', (v) => text(v, 300, 'notes'));
  set('active', Boolean); set('type', (v) => { if (!['monthly', 'plain', 'daily'].includes(v)) throw new InputError('Choose how this hotel is billed'); h.noGst = v === 'plain'; return v === 'plain' ? 'monthly' : v; });
  set('creditDays', (v) => { if (String(v).trim() === '') return undefined; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 180) throw new InputError('Days to pay must be 0 to 180'); return n; });
  if (b.opening !== undefined) h.openingPaise = (b.openingSide === 'advance' ? -1 : 1) * optMoney(b.opening, 'opening balance');
}
app.get('/api/hotels', owner, wrap(async (req, res) => {
  const [acc, stock] = await Promise.all([accounts(), linen()]); const pcs = {}; stock.forEach((r) => { pcs[r.hotel] = q2((pcs[r.hotel] || 0) + r.qty); });
  res.json(acc.map((a) => ({ ...a.hotel, duePaise: a.duePaise, latePaise: a.latePaise, advancePaise: a.advancePaise, lastPaid: a.lastPaid, linen: pcs[a.hotel._id] || 0 })).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name)));
}));
app.post('/api/hotels', owner, wrap(async (req, res) => { const h = new Hotel(); hotelFields({ name: '', type: '', ...req.body }, h); await h.save(); log(req, 'Hotel added', 'setup', h.name, h.type === 'daily' ? 'Daily cash bill' : h.noGst ? 'Monthly bill, no GST' : 'Monthly GST bill'); res.status(201).json(h); }));
app.patch('/api/hotels/:id', owner, wrap(async (req, res) => {
  const h = await need(Hotel, req.params.id, 'hotel'); const was = h.toObject(); hotelFields(req.body || {}, h); await h.save();
  if (was.name !== h.name) await Entry.updateMany({ hotel: h._id, bill: null }, { $set: { hotelName: h.name } });
  const pick = (x) => ({ name: x.name, type: x.type, noGst: Boolean(x.noGst), phone: x.phone, address: x.address, gstin: x.gstin, opening: x.openingPaise, creditDays: x.creditDays, active: x.active }); log(req, 'Hotel changed', 'setup', h.name, '', pick(was), pick(h)); res.json(h);
}));
app.put('/api/hotels/:id/rates', owner, wrap(async (req, res) => {
  const h = await need(Hotel, req.params.id, 'hotel'); const was = h.toObject().rates; const list = Array.isArray(req.body?.rates) ? req.body.rates : []; const known = new Set((await Item.find().select('_id').lean()).map((i) => String(i._id)));
  h.rates = list.filter((r) => known.has(String(r.item)) && String(r.rate ?? '').trim() !== '').map((r) => ({ item: oid(r.item, 'item'), paise: money(r.rate, 'rate') })); await h.save();
  const changed = await reRate([h.toObject()], req.body?.applyFrom ? C.day(req.body.applyFrom) : null); log(req, 'Hotel rates changed', 'setup', h.name, req.body?.applyFrom ? `From ${showDay(req.body.applyFrom)}` : '', was, h.toObject().rates); res.json({ hotel: h, changed });
}));
app.get('/api/hotels/:id', owner, wrap(async (req, res) => {
  const [a] = await accounts(oid(req.params.id, 'hotel')); if (!a) throw new InputError('This hotel was not found');
  const [stock, items, recent, open] = await Promise.all([linen(req.params.id), Item.find().lean().then(C.arrange), Entry.find({ hotel: a.hotel._id }).select('-sign -edits').sort({ date: -1, createdAt: -1 }).limit(12).lean(), Entry.find({ hotel: a.hotel._id, kind: 'out', bill: null, ...live }).select('lines noCharge').lean()]);
  res.json({ ...a, bills: a.bills.sort((x, y) => y.date.localeCompare(x.date) || y.no.localeCompare(x.no)), payments: undefined, credits: undefined, items, linen: stock.map((r) => ({ ...r, name: items.find((i) => String(i._id) === r.item)?.name, unit: items.find((i) => String(i._id) === r.item)?.unit })), recent: recent.map((e) => entryView(req, e)), unbilledPaise: open.reduce((n, e) => n + valueOf(e), 0), unbilledCount: open.length });
}));
async function ledgerOf(req) { const q = req.query; const [a] = await accounts(oid(req.params.id, 'hotel')); if (!a) throw new InputError('This hotel was not found'); const to = q.to ? C.day(q.to) : today(); const from = q.from ? C.day(q.from) : ''; return { a, from, to, l: C.ledger({ openingPaise: a.hotel.openingPaise, bills: a.bills, payments: a.payments, credits: a.credits }, from, to) }; }
app.get('/api/hotels/:id/ledger', owner, wrap(async (req, res) => { const { a, l } = await ledgerOf(req); const s = await shop(); res.json({ ...l, hotel: a.hotel, wa: C.waLink(a.hotel.phone, `${s.shopName}\nDear ${a.hotel.name}, your balance with us is ${rupees(Math.max(0, a.balancePaise))} as on ${showDay(today())}.${a.bills.filter((b) => b.balancePaise > 0).map((b) => `\n${b.no}, ${showDay(b.date)}: ${rupees(b.balancePaise)}\n${origin(req)}/b/${b.token}`).join('')}`) }); }));
app.get('/api/hotels/:id/ledger.pdf', owner, wrap(async (req, res) => { const { a, l, from, to } = await ledgerOf(req); file(res, `Statement ${a.hotel.name} ${to}.pdf`, 'application/pdf'); ledgerPdf(a.hotel, l, await shop(), from, to, res); }));
app.get('/api/hotels/:id/ledger.csv', owner, wrap(async (req, res) => { const { a, l, to } = await ledgerOf(req); file(res, `Ledger ${a.hotel.name} ${to}.csv`, 'text/csv; charset=utf-8'); res.send(C.csv([['Date', 'No.', 'Details', 'Billed', 'Received', 'Balance'], ['', '', 'Opening balance', '', '', C.plainAmount(l.opening)], ...l.rows.map((r) => [showDay(r.date), r.no, r.detail, r.debit ? C.plainAmount(r.debit) : '', r.credit ? C.plainAmount(r.credit) : '', C.plainAmount(r.balance)])])); }));
const monthEntries = (hotel, m) => Entry.find({ hotel, kind: 'out', date: { $gte: monthStart(m), $lte: monthEnd(m) }, ...live }).select('-sign -edits').sort({ date: 1, no: 1 }).lean();
app.get('/api/hotels/:id/month.xlsx', owner, wrap(async (req, res) => {
  const h = await need(Hotel, req.params.id, 'hotel'); const m = C.month(req.query.month || monthOf(today())); const X = await import('./excel.js'); const wb = X.book();
  X.daySheet(wb, showMonth(m), `${h.name}, ${showMonth(m)}`, await monthEntries(h._id, m), monthStart(m), monthEnd(m)); file(res, `${h.name} ${showMonth(m)}.xlsx`, XLSX); await wb.xlsx.write(res); res.end();
}));

// ---------- bills ----------
app.get('/api/bills/todo', owner, wrap(async (req, res) => res.json({ list: await toBill(), gstin: Boolean((await shop()).gstin), today: today() })));
app.post('/api/bills/draft', owner, wrap(async (req, res) => { const d = await draft(req.body?.hotel, req.body); res.json({ ...d, entries: d.entries.map((e) => entryView(req, e)) }); }));
app.get('/api/bills/draft.pdf', owner, wrap(async (req, res) => {
  const d = await draft(req.query.hotel, req.query); const blank = d.ask.filter((x) => x.amountPaise == null); if (blank.length) throw new InputError(`Type the amount for: ${blank.map((x) => x.name).join(', ')}`); if (!d.lines.length) throw new InputError(d.missing.length ? `Set the rate for: ${d.missing.join(', ')}` : 'There is nothing to bill');
  file(res, `Draft ${d.hotel.name}.pdf`, 'application/pdf'); await billPdf({ ...d, party: d.hotel, shop: await shop() }, d.entries, null, res, { isDraft: true });
}));
const billMsg = (b, link, bal) => `${b.shop.shopName}\n${b.kind === 'gst' ? `Bill ${b.no} for ${showDay(b.from)} to ${showDay(b.to)}` : `Cash bill ${b.no}, ${showDay(b.date)}`}\n${b.party.name}\nAmount: ${rupees(b.totalPaise)}${bal < b.totalPaise ? `\nTo pay: ${rupees(bal)}` : b.kind === 'gst' ? `\nPlease pay by ${showDay(b.dueDate)}` : ''}\n${link}`;
app.post('/api/bills', owner, wrap(async (req, res) => { const b = await makeBill(req.body?.hotel, req.body, req.user); log(req, b.kind === 'gst' ? 'GST bill made' : 'Cash bill made', 'money', b.no, `${b.party.name}, ${rupees(b.totalPaise)}`); res.status(201).json(b); }));
// Month end in one go: every monthly hotel that is ready. Those with a problem are listed, not skipped silently.
app.post('/api/bills/all', owner, wrap(async (req, res) => {
  const period = String(req.body?.period || ''); const list = (await toBill()).filter((g) => g.period === period); if (!list.length) throw new InputError('There is nothing to bill for this period');
  const made = [], failed = [];
  for (const g of list) try { const b = await makeBill(g.hotel, { to: g.to }, req.user); log(req, b.kind === 'gst' ? 'GST bill made' : 'Cash bill made', 'money', b.no, `${b.party.name}, ${rupees(b.totalPaise)}`); made.push({ no: b.no, name: g.name, totalPaise: b.totalPaise }); } catch (x) { if (!(x instanceof InputError)) throw x; failed.push({ name: g.name, why: x.message }); }
  res.json({ made, failed });
}));
app.get('/api/bills', owner, wrap(async (req, res) => {
  const { from, to } = range({ from: req.query.from || monthStart(addMonths(monthOf(today()), -2)), to: req.query.to }); const st = new Map(); (await accounts()).forEach((a) => a.bills.forEach((b) => st.set(String(b._id), b)));
  const list = await Bill.find({ date: { $gte: from, $lte: to } }).select('no kind date dueDate from to party.name hotel totalPaise void sentAt').sort({ date: -1, createdAt: -1 }).limit(2000).lean();
  res.json(list.map((b) => { const x = st.get(String(b._id)); return { ...b, name: b.party.name, state: b.void?.at ? 'cancelled' : x.state, balancePaise: x?.balancePaise || 0, late: x?.late || 0 }; }));
}));
async function billParts(b) { const [a] = await accounts(b.hotel); return { acc: a?.bills.find((x) => String(x._id) === String(b._id)), entries: await Entry.find({ _id: { $in: b.entries } }).select('-sign -edits').sort({ date: 1, no: 1 }).lean() }; }
app.get('/api/bills/:id', owner, wrap(async (req, res) => {
  const b = (await need(Bill, req.params.id, 'bill')).toObject(); const { acc, entries } = await billParts(b); const link = `${origin(req)}/b/${b.token}`; const bal = acc?.balancePaise || 0;
  const [payments, credits, h] = await Promise.all([Payment.find({ bill: b._id }).sort({ date: 1 }).lean(), Credit.find({ bill: b._id }).lean(), Hotel.findById(b.hotel).lean()]);
  res.json({ ...b, state: b.void?.at ? 'cancelled' : acc.state, balancePaise: bal, paidPaise: acc?.paidPaise || 0, late: acc?.late || 0, entries: entries.map((e) => entryView(req, e)), payments, credits, link, wa: C.waLink(h?.phone, billMsg(b, link, bal)) });
}));
const sendBill = async (b, res) => { const { acc, entries } = await billParts(b); file(res, `${b.no} ${b.party.name}.pdf`, 'application/pdf'); await billPdf(b, entries, acc, res); };
app.get('/api/bills/:id/pdf', owner, wrap(async (req, res) => sendBill((await need(Bill, req.params.id, 'bill')).toObject(), res)));
app.get('/api/bills/:id/sheet.xlsx', owner, wrap(async (req, res) => { const b = (await need(Bill, req.params.id, 'bill')).toObject(); const { entries } = await billParts(b); const X = await import('./excel.js'); const wb = X.book(); X.daySheet(wb, b.no, `${b.party.name}, ${b.no}`, entries, b.from, b.to); file(res, `${b.no} ${b.party.name}.xlsx`, XLSX); await wb.xlsx.write(res); res.end(); }));
app.post('/api/bills/:id/sent', owner, wrap(async (req, res) => { const b = await need(Bill, req.params.id, 'bill'); if (!b.sentAt) { b.sentAt = new Date(); await b.save(); log(req, 'Bill sent', 'money', b.no, b.party.name); } res.json({ ok: true }); }));
app.post('/api/bills/:id/cancel', owner, wrap(async (req, res) => { const b = await cancelBill(req.params.id, req.body?.reason, req.user); log(req, 'Bill cancelled', 'money', b.no, `${b.party.name}, ${rupees(b.totalPaise)}: ${b.void.reason}`); res.json({ ok: true }); }));
app.post('/api/bills/:id/credit', owner, wrap(async (req, res) => {
  const first = await need(Bill, req.params.id, 'bill');
  const c = await serial(first.hotel, async () => {
    const b = (await need(Bill, req.params.id, 'bill')).toObject(); if (b.void?.at) throw new InputError('This bill was cancelled');
    const t = C.creditTotals(b, money(req.body?.amount, 'amount')); const before = await Credit.find({ bill: b._id, ...live }).lean();
    if (before.reduce((n, x) => n + x.taxablePaise, 0) + t.taxablePaise > b.taxablePaise) throw new InputError('Credit notes cannot be more than the bill'); const date = today();
    return Credit.create({ no: await creditNo(date), hotel: b.hotel, hotelName: b.party.name, bill: b._id, billNo: b.no, billDate: b.date, date, reason: text(req.body?.reason, 120, 'the reason', true), ...t, by: me(req) });
  });
  log(req, 'Credit note given', 'money', c.no, `${c.hotelName}, ${rupees(c.totalPaise)} on ${c.billNo}`); res.status(201).json(c);
}));

// ---------- money received ----------
app.get('/api/payments', owner, wrap(async (req, res) => { const { from, to } = range(req.query); const f = { date: { $gte: from, $lte: to } }; if (req.query.hotel) f.hotel = oid(req.query.hotel, 'hotel'); res.json(await Payment.find(f).sort({ date: -1, createdAt: -1 }).limit(2000).lean()); }));
app.post('/api/payments', owner, wrap(async (req, res) => {
  const b = req.body || {}; const h = await need(Hotel, b.hotel, 'hotel');
  const p = await serial(h._id, async () => {
    const clientId = b.clientId ? text(b.clientId, 60, 'id') : undefined; if (clientId) { const twin = await Payment.findOne({ clientId }).lean(); if (twin) return { ...twin, twin: true }; }
    const bill = b.bill ? await need(Bill, b.bill, 'bill') : null; if (bill && (String(bill.hotel) !== String(h._id) || bill.void?.at)) throw new InputError('This bill cannot take a payment');
    const amountPaise = optMoney(b.amount, 'amount'), tdsPaise = optMoney(b.tds, 'TDS'); if (!amountPaise && !tdsPaise) throw new InputError('Enter the amount received');
    const date = b.date ? C.day(b.date) : today(); if (date > today()) throw new InputError('The date cannot be in the future');
    return (await Payment.create({ no: await paymentNo(), hotel: h._id, hotelName: h.name, bill: bill?._id, billNo: bill?.no, date, amountPaise, tdsPaise, mode: C.mode(b.mode), ref: text(b.ref, 40, 'reference'), note: text(b.note, 120, 'note'), by: me(req), clientId })).toObject();
  });
  if (!p.twin) log(req, 'Money received', 'money', p.no, `${h.name}, ${rupees(p.amountPaise)} by ${C.MODE_NAME[p.mode]}${p.tdsPaise ? `, TDS ${rupees(p.tdsPaise)}` : ''}`);
  const [a] = await accounts(h._id); const s = await shop(); res.status(p.twin ? 200 : 201).json({ ...p, wa: C.waLink(h.phone, `${s.shopName}\nReceived ${rupees(p.amountPaise)} by ${C.MODE_NAME[p.mode]} on ${showDay(p.date)}. Receipt ${p.no}.\n${a.balancePaise > 0 ? `Balance: ${rupees(a.balancePaise)}` : 'No balance due. Thank you.'}`) });
}));
/** Cancelling anything that holds money keeps the record, with who and why. */
const canceller = (route, Model, what, label) => app.post(route, owner, wrap(async (req, res) => {
  const first = await need(Model, req.params.id, what);
  const d = await serial(first.hotel || first._id, async () => { const x = await need(Model, req.params.id, what); if (x.void?.at) throw new InputError('Already cancelled'); x.void = { at: new Date(), by: me(req), reason: text(req.body?.reason, 120, 'the reason', true) }; await x.save(); return x; });
  log(req, label, 'money', d.no, `${d.hotelName || d.detail || ''} ${rupees(d.amountPaise ?? d.totalPaise)}: ${d.void.reason}`.trim()); res.json({ ok: true });
}));
canceller('/api/payments/:id/void', Payment, 'receipt', 'Receipt cancelled');
canceller('/api/credits/:id/void', Credit, 'credit note', 'Credit note cancelled');
canceller('/api/expenses/:id/void', Expense, 'expense', 'Expense cancelled');
canceller('/api/cash-entries/:id/void', CashEntry, 'entry', 'Cash entry cancelled');
app.get('/api/dues', owner, wrap(async (req, res) => {
  const acc = (await accounts()).filter((a) => a.duePaise > 0 || a.advancePaise > 0); const s = await shop();
  res.json({ total: acc.reduce((n, a) => n + a.duePaise, 0), late: acc.reduce((n, a) => n + a.latePaise, 0), ageing: C.ageing(acc.flatMap((a) => a.bills.filter((b) => b.balancePaise > 0)), today()),
    list: acc.map((a) => ({ hotel: a.hotel._id, name: a.hotel.name, phone: a.hotel.phone, duePaise: a.duePaise, latePaise: a.latePaise, advancePaise: a.advancePaise, lastPaid: a.lastPaid, bills: a.bills.filter((b) => b.balancePaise > 0).map((b) => ({ _id: b._id, no: b.no, date: b.date, dueDate: b.dueDate, balancePaise: b.balancePaise, late: b.late })), wa: C.waLink(a.hotel.phone, `${s.shopName}\nDear ${a.hotel.name}, a gentle reminder: ${rupees(a.duePaise)} is pending.${a.bills.filter((b) => b.balancePaise > 0).map((b) => `\n${b.no}, ${showDay(b.date)}: ${rupees(b.balancePaise)}\n${origin(req)}/b/${b.token}`).join('')}\nThank you.`) })).sort((x, y) => y.latePaise - x.latePaise || y.duePaise - x.duePaise) });
}));

// ---------- expenses ----------
app.get('/api/expenses', owner, wrap(async (req, res) => {
  const { from, to } = range(req.query); const f = { date: { $gte: from, $lte: to } }; if (req.query.category) f.category = String(req.query.category);
  if (req.query.unpaid === '1') { delete f.date; f['void.at'] = { $exists: false }; }
  const list = (await Expense.find(f).sort({ date: -1, createdAt: -1 }).limit(3000).lean()).map((x) => ({ ...x, paidPaise: x.payments.reduce((n, p) => n + p.amountPaise, 0) })).map((x) => ({ ...x, balancePaise: x.void?.at ? 0 : x.totalPaise - x.paidPaise }));
  res.json(req.query.unpaid === '1' ? list.filter((x) => x.balancePaise > 0) : list);
}));
app.post('/api/expenses', owner, wrap(async (req, res) => {
  const b = req.body || {}; if (!C.CATEGORIES.some((c) => c[0] === b.category)) throw new InputError('Choose what this expense is for');
  const date = b.date ? C.day(b.date) : today(); if (date > today()) throw new InputError('The date cannot be in the future'); const x = { date, category: b.category, detail: text(b.detail, 120, 'details'), billNo: text(b.billNo, 30, 'bill number'), by: me(req) };
  if (b.supplier) { const s = await need(Supplier, b.supplier, 'supplier'); x.supplier = s._id; x.supplierName = s.name; }
  if (b.category === 'salary') { const w = await need(Worker, b.worker, 'worker'); Object.assign(x, { worker: w._id, workerName: w.name, forMonth: C.month(b.forMonth || monthOf(date)), payKind: b.payKind === 'advance' ? 'advance' : 'salary' }); }
  if (Array.isArray(b.lines) && b.lines.length) {
    const mats = new Map((await Material.find().lean()).map((m) => [String(m._id), m]));
    x.lines = b.lines.slice(0, 40).map((l) => { const m = mats.get(String(l.material)); if (!m) throw new InputError('Choose the material'); const n = Number(l.qty); if (!(n > 0 && n < 1e6)) throw new InputError(`Enter how much ${m.name} was bought`); return { material: m._id, name: m.name, unit: m.unit, qty: q2(n), amountPaise: money(l.amount, `amount for ${m.name}`) }; });
  }
  x.taxablePaise = x.lines ? x.lines.reduce((n, l) => n + l.amountPaise, 0) : money(b.amount, 'amount'); x.gstPaise = optMoney(b.gst, 'GST'); if (x.gstPaise > x.taxablePaise) throw new InputError('GST is more than the amount'); x.totalPaise = x.taxablePaise + x.gstPaise;
  const paid = String(b.paid ?? '').trim() === '' ? x.totalPaise : optMoney(b.paid, 'amount paid'); if (paid > x.totalPaise) throw new InputError('The amount paid is more than the total'); if (paid < x.totalPaise && !x.supplier) throw new InputError('Choose the supplier when part of the money is still to be paid');
  x.payments = paid ? [{ date, amountPaise: paid, mode: C.mode(b.mode), ref: text(b.ref, 40, 'reference'), by: me(req), at: new Date() }] : [];
  const d = await Expense.create({ no: await expenseNo(), ...x }); log(req, 'Expense entered', 'money', d.no, `${C.categoryName(d.category)}, ${[d.workerName, d.supplierName, d.detail].filter(Boolean).join(', ')} ${rupees(d.totalPaise)}`); res.status(201).json(d);
}));
app.post('/api/expenses/:id/pay', owner, wrap(async (req, res) => {
  const d = await serial(req.params.id, async () => {
    const x = await need(Expense, req.params.id, 'expense'); if (x.void?.at) throw new InputError('This expense was cancelled'); const left = x.totalPaise - x.payments.reduce((n, p) => n + p.amountPaise, 0); const amountPaise = money(req.body?.amount, 'amount'); if (amountPaise > left) throw new InputError(`Only ${rupees(left)} is left to pay`);
    const date = req.body.date ? C.day(req.body.date) : today(); if (date > today()) throw new InputError('The date cannot be in the future'); x.payments.push({ date, amountPaise, mode: C.mode(req.body.mode), ref: text(req.body.ref, 40, 'reference'), by: me(req), at: new Date() }); await x.save(); return x;
  });
  log(req, 'Supplier paid', 'money', d.no, `${d.supplierName || ''} ${rupees(d.payments.at(-1).amountPaise)}`); res.json(d);
}));
/** Plain lists that are only added to and changed. */
function simple(route, Model, what, read) {
  app.get(route, owner, wrap(async (req, res) => res.json(await Model.find().sort({ active: -1, name: 1 }).lean())));
  app.post(route, owner, wrap(async (req, res) => { const d = await Model.create(read(req.body || {}, {})); log(req, `${what} added`, 'setup', d.name); res.status(201).json(d); }));
  app.patch(`${route}/:id`, owner, wrap(async (req, res) => { const d = await need(Model, req.params.id, what.toLowerCase()); const was = d.toObject(); Object.assign(d, read(req.body || {}, was)); if (req.body?.active !== undefined) d.active = Boolean(req.body.active); await d.save(); log(req, `${what} changed`, 'setup', d.name, '', read(was, was), read(d.toObject(), was)); res.json(d); }));
}
const has = (b, w, k) => (b[k] !== undefined ? b[k] : w[k]);
simple('/api/suppliers', Supplier, 'Supplier', (b, w) => ({ name: text(has(b, w, 'name'), 80, 'the supplier name', true), phone: C.phone(has(b, w, 'phone')), gstin: C.gstin(has(b, w, 'gstin')) }));
simple('/api/workers', Worker, 'Worker', (b, w) => ({ name: text(has(b, w, 'name'), 60, 'the name', true), phone: C.phone(has(b, w, 'phone')), work: text(has(b, w, 'work'), 40, 'work'), wage: has(b, w, 'wage') === 'daily' ? 'daily' : 'monthly', ratePaise: b.rate !== undefined ? money(b.rate, 'salary') : w.ratePaise ?? money('', 'salary'), joined: b.joined ? C.day(b.joined) : w.joined }));
const qtyIn = (v, what) => { const n = Number(v || 0); if (!(n >= 0 && n < 1e7)) throw new InputError(`Enter a valid ${what}`); return q2(n); };
simple('/api/materials', Material, 'Material', (b, w) => ({ name: text(has(b, w, 'name'), 50, 'the material name', true), unit: text(has(b, w, 'unit') || 'kg', 10, 'unit'), openingQty: qtyIn(has(b, w, 'openingQty'), 'opening stock'), lowAt: qtyIn(has(b, w, 'lowAt'), 'low stock level') }));
async function stockNow() {
  const [mats, used, bought] = await Promise.all([Material.find().sort({ name: 1 }).lean(), MaterialUse.find(live).lean(), Expense.find({ category: 'material', ...live }).select('lines date').lean()]); const from = addDays(today(), -30);
  return mats.map((m) => { const k = String(m._id); const u = used.filter((x) => String(x.material) === k); const inn = bought.flatMap((x) => x.lines.filter((l) => String(l.material) === k)); return { ...m, bought: q2(inn.reduce((n, l) => n + l.qty, 0)), used: q2(u.reduce((n, x) => n + x.qty, 0)), used30: q2(u.filter((x) => x.date > from).reduce((n, x) => n + x.qty, 0)), left: q2(m.openingQty + inn.reduce((n, l) => n + l.qty, 0) - u.reduce((n, x) => n + x.qty, 0)) }; });
}
app.get('/api/stock', owner, wrap(async (req, res) => res.json(await stockNow())));
app.post('/api/stock/use', owner, wrap(async (req, res) => serial('stock', async () => {
  const m = (await stockNow()).find((x) => String(x._id) === String(req.body?.material)); if (!m) throw new InputError('Choose the material'); const n = Number(req.body.qty); if (!(n > 0)) throw new InputError('Enter how much was used'); if (n > m.left) throw new InputError(`Only ${m.left} ${m.unit} of ${m.name} is left`);
  const date = req.body.date ? C.day(req.body.date) : today(); if (date > today()) throw new InputError('The date cannot be in the future'); await MaterialUse.create({ material: m._id, qty: q2(n), date, note: text(req.body.note, 80, 'note'), by: me(req) }); log(req, 'Material used', 'entry', m.name, `${n} ${m.unit}`); res.status(201).json({ ok: true });
})));

// ---------- attendance and salary ----------
app.get('/api/salary', owner, wrap(async (req, res) => {
  const m = C.month(req.query.month || monthOf(today())); const [workers, days, paid] = await Promise.all([Worker.find().sort({ active: -1, name: 1 }).lean(), Attendance.find({ _id: { $gte: monthStart(m), $lte: monthEnd(m) } }).lean(), Expense.find({ category: 'salary', forMonth: m, ...live }).lean()]);
  const mark = (id) => Object.fromEntries(days.map((d) => [d._id, d.marks?.[id] ?? d.marks?.get?.(id)]).filter((x) => x[1]));
  res.json({ month: m, list: workers.map((w) => { const marks = mark(String(w._id)); const s = C.salary(w, marks, m); const mine = paid.filter((p) => String(p.worker) === String(w._id)); const sum = (k) => mine.filter((p) => p.payKind === k).reduce((n, p) => n + p.totalPaise, 0); return { ...w, marks, ...s, advancePaise: sum('advance'), paidPaise: sum('salary'), leftPaise: s.earnedPaise - sum('advance') - sum('salary') }; }).filter((w) => w.active || w.advancePaise || w.paidPaise || Object.keys(w.marks).length) });
}));
app.put('/api/attendance/:day', owner, wrap(async (req, res) => {
  const d = C.day(req.params.day); if (d > today()) throw new InputError('The date cannot be in the future'); const set = {}, unset = {};
  for (const [id, v] of Object.entries(req.body?.marks || {})) { oid(id, 'worker'); if (['P', 'H', 'A'].includes(v)) set[`marks.${id}`] = v; else unset[`marks.${id}`] = 1; }
  if (Object.keys(set).length + Object.keys(unset).length) await Attendance.updateOne({ _id: d }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { upsert: true }); res.json({ ok: true });
}));

// ---------- cash and bank ----------
async function moves() {
  const [p, x, c] = await Promise.all([Payment.find({ ...live, amountPaise: { $gt: 0 } }).lean(), Expense.find(live).lean(), CashEntry.find(live).lean()]);
  return [...p.map((d) => ({ date: d.date, at: d.createdAt, account: C.accountOf(d.mode), paise: d.amountPaise, no: d.no, detail: `Received from ${d.hotelName}`, mode: d.mode })),
    ...x.flatMap((d) => d.payments.map((q) => ({ date: q.date, at: q.at || d.createdAt, account: C.accountOf(q.mode), paise: -q.amountPaise, no: d.no, detail: [C.categoryName(d.category), d.workerName, d.supplierName, d.detail].filter(Boolean).join(', '), mode: q.mode }))),
    ...c.flatMap((d) => { const r = { date: d.date, at: d.createdAt, no: d.no, id: d._id }; const t = d.note ? `, ${d.note}` : ''; return d.type === 'deposit' ? [{ ...r, account: 'cash', paise: -d.amountPaise, detail: `Deposited in bank${t}` }, { ...r, account: 'bank', paise: d.amountPaise, detail: `Cash deposited${t}` }] : d.type === 'withdraw' ? [{ ...r, account: 'bank', paise: -d.amountPaise, detail: `Cash withdrawn${t}` }, { ...r, account: 'cash', paise: d.amountPaise, detail: `Withdrawn from bank${t}` }] : [{ ...r, account: d.account, paise: d.type === 'in' ? d.amountPaise : -d.amountPaise, detail: `${d.type === 'in' ? 'Money put in' : 'Money taken out'}${t}` }]; })];
}
app.get('/api/cashbook', owner, wrap(async (req, res) => { const { from, to } = range({ from: req.query.from || today(), to: req.query.to || req.query.from || today() }); const b = (await shop()).books || {}; res.json({ from, to, books: b, ...C.cashBook({ startDate: b.startDate || '', openingCash: b.openingCashPaise || 0, openingBank: b.openingBankPaise || 0, moves: await moves(), from, to }) }); }));
app.post('/api/cash-entries', owner, wrap(async (req, res) => {
  const b = req.body || {}; if (!['deposit', 'withdraw', 'in', 'out'].includes(b.type)) throw new InputError('Choose what kind of entry this is'); const date = b.date ? C.day(b.date) : today(); if (date > today()) throw new InputError('The date cannot be in the future');
  const d = await CashEntry.create({ no: await cashNo(), date, type: b.type, account: b.account === 'bank' ? 'bank' : 'cash', amountPaise: money(b.amount), note: text(b.note, 100, 'note'), by: me(req) }); log(req, 'Cash entry', 'money', d.no, `${b.type} ${rupees(d.amountPaise)}`); res.status(201).json(d);
}));

// ---------- reports ----------
async function profit(from, to) {
  const f = { date: { $gte: from, $lte: to }, ...live }; const [bills, credits, open, exp, s] = await Promise.all([Bill.find(f).select('kind party.name hotel taxablePaise totalPaise').lean(), Credit.find(f).lean(), Entry.find({ kind: 'out', bill: null, ...f }).select('hotel hotelName lines noCharge').lean(), Expense.find(f).select('category taxablePaise gstPaise totalPaise').lean(), shop()]);
  const cost = {}; exp.forEach((x) => { cost[x.category] = (cost[x.category] || 0) + (s.gstin ? x.taxablePaise : x.totalPaise); }); const hotels = {}; const add = (id, name, p) => { hotels[id] ||= { hotel: id, name, paise: 0 }; hotels[id].paise += p; };
  bills.forEach((b) => add(b.hotel, b.party.name, b.taxablePaise)); credits.forEach((c) => add(c.hotel, c.hotelName, -c.taxablePaise)); open.forEach((e) => add(e.hotel, e.hotelName, valueOf(e)));
  const n = (l, k = 'taxablePaise') => l.reduce((t, x) => t + x[k], 0); const gst = n(bills.filter((b) => b.kind === 'gst')), cash = n(bills.filter((b) => b.kind === 'cash')), notes = n(credits), unbilled = open.reduce((t, e) => t + valueOf(e), 0), costs = Object.values(cost).reduce((a, b) => a + b, 0);
  return { from, to, gstSales: gst, cashSales: cash, creditNotes: notes, unbilled, sales: gst + cash - notes + unbilled, costs: C.CATEGORIES.filter(([k]) => cost[k]).map(([k, name]) => ({ key: k, name, paise: cost[k] })), costTotal: costs, profit: gst + cash - notes + unbilled - costs, hotels: Object.values(hotels).sort((a, b) => b.paise - a.paise) };
}
app.get('/api/reports/profit', owner, wrap(async (req, res) => {
  const { from, to } = range(req.query); const base = await profit(from, to); const months = []; const end = monthOf(to); for (let i = 5; i >= 0; i--) { const m = addMonths(end, -i); const p = await profit(monthStart(m), monthEnd(m)); months.push({ month: m, sales: p.sales, costs: p.costTotal, profit: p.profit }); }
  const items = {}; (await Entry.find({ kind: 'out', date: { $gte: from, $lte: to }, ...live }).select('lines noCharge').lean()).forEach((e) => e.lines.forEach((l) => { const x = (items[l.item] ||= { name: l.name, unit: l.unit, qty: 0, paise: 0 }); x.qty = q2(x.qty + l.qty); if (!e.noCharge && l.ratePaise != null) x.paise += C.lineAmount(l.qty, l.ratePaise); })); res.json({ ...base, months, items: Object.values(items).sort((a, b) => b.paise - a.paise || b.qty - a.qty) });
}));
async function gstReport(m) {
  const f = { date: { $gte: monthStart(m), $lte: monthEnd(m) } }; const [all, credits, exp, s] = await Promise.all([Bill.find(f).select('-entries -lines -shop').sort({ no: 1 }).lean(), Credit.find({ ...f, ...live }).sort({ no: 1 }).lean(), Expense.find({ ...f, ...live, gstPaise: { $gt: 0 } }).lean(), shop()]);
  const gst = all.filter((b) => b.kind === 'gst'), ok = gst.filter((b) => !b.void?.at), cash = all.filter((b) => b.kind === 'cash' && !b.void?.at); const t = (l, k) => l.reduce((n, x) => n + (x[k] || 0), 0); const net = (k) => t(ok, k) - t(credits, k); const partyGst = new Map(ok.map((b) => [String(b._id), b.party.gstin]));
  const tax = { taxablePaise: net('taxablePaise'), cgstPaise: net('cgstPaise'), sgstPaise: net('sgstPaise'), igstPaise: net('igstPaise') }; const output = tax.cgstPaise + tax.sgstPaise + tax.igstPaise, input = t(exp, 'gstPaise');
  return { month: m, gstin: s.gstin, sac: s.sac, bills: ok, credits: credits.map((c) => ({ ...c, partyGstin: partyGst.get(String(c.bill)) })), docs: gst.length ? { from: gst[0].no, to: gst.at(-1).no, total: gst.length, cancelled: gst.length - ok.length } : null, tax, b2b: ok.filter((b) => b.party.gstin).length, output, input, net: output - input, purchases: exp, cash: { count: cash.length, totalPaise: t(cash, 'totalPaise') } };
}
app.get('/api/reports/gst', owner, wrap(async (req, res) => res.json(await gstReport(C.month(req.query.month || monthOf(today()))))));
app.get('/api/reports/gst.csv', owner, wrap(async (req, res) => {
  const g = await gstReport(C.month(req.query.month || monthOf(today()))); const p = C.plainAmount; file(res, `GST ${g.month}.csv`, 'text/csv; charset=utf-8');
  res.send(C.csv([['GST summary', showMonth(g.month), 'GSTIN', g.gstin], [], ['Tax invoices'], ['Hotel GSTIN', 'Hotel', 'Invoice no.', 'Date', 'Invoice value', 'SAC', 'Rate %', 'Taxable', 'CGST', 'SGST', 'IGST'], ...g.bills.map((b) => [b.party.gstin, b.party.name, b.no, showDay(b.date), p(b.totalPaise), g.sac, b.gstRate, p(b.taxablePaise), p(b.cgstPaise), p(b.sgstPaise), p(b.igstPaise)]), [], ['Credit notes'], ['Hotel GSTIN', 'Hotel', 'Note no.', 'Date', 'Against invoice', 'Value', 'Rate %', 'Taxable', 'CGST', 'SGST', 'IGST'], ...g.credits.map((c) => [c.partyGstin, c.hotelName, c.no, showDay(c.date), c.billNo, p(c.totalPaise), c.gstRate, p(c.taxablePaise), p(c.cgstPaise), p(c.sgstPaise), p(c.igstPaise)]), [], ['Invoice numbers used', g.docs?.from, g.docs?.to, 'Total', g.docs?.total, 'Cancelled', g.docs?.cancelled], [], ['Purchases with GST'], ['Supplier', 'Bill no.', 'Date', 'Taxable', 'GST'], ...g.purchases.map((x) => [x.supplierName, x.billNo, showDay(x.date), p(x.taxablePaise), p(x.gstPaise)]), [], ['Tax on sales', p(g.output)], ['Tax on purchases', p(g.input)], ['Difference', p(g.net)], [], ['Cash bills without GST', g.cash.count, p(g.cash.totalPaise)]]));
}));
app.get('/api/reports/linen', owner, wrap(async (req, res) => {
  const { from, to } = range(req.query); const f = { date: { $lte: to }, ...live }; if (req.query.hotel) f.hotel = oid(req.query.hotel, 'hotel');
  const rows = await Entry.aggregate([{ $match: f }, { $unwind: '$lines' }, { $group: { _id: { hotel: '$hotel', item: '$lines.item', kind: '$kind', now: { $cond: [{ $gte: ['$date', from] }, 1, 0] } }, qty: { $sum: '$lines.qty' }, damaged: { $sum: { $ifNull: ['$lines.damaged', 0] } } } }]); const [hotels, items] = await Promise.all([Hotel.find().select('name').lean(), Item.find().lean()]); const out = new Map();
  for (const r of rows) { const k = `${r._id.hotel}|${r._id.item}`; const it = items.find((i) => String(i._id) === String(r._id.item)); const x = out.get(k) || { hotel: r._id.hotel, hotelName: hotels.find((h) => String(h._id) === String(r._id.hotel))?.name, item: it?.name, unit: it?.unit, sort: it?.sort || 0, opening: 0, in: 0, out: 0, adjust: 0, damaged: 0 }; if (r._id.now) { x[r._id.kind] += r.qty; x.damaged += r.damaged; } else x.opening += r._id.kind === 'out' ? -r.qty : r.qty; out.set(k, x); }
  res.json({ from, to, list: [...out.values()].map((x) => ({ ...x, opening: q2(x.opening), in: q2(x.in), out: q2(x.out), adjust: q2(x.adjust), closing: q2(x.opening + x.in - x.out + x.adjust) })).sort((a, b) => a.hotelName.localeCompare(b.hotelName) || a.sort - b.sort) });
}));
app.get('/api/reports/register', owner, wrap(async (req, res) => {
  const h = await need(Hotel, req.query.hotel, 'hotel'); const m = C.month(req.query.month || monthOf(today())); const list = await Entry.find({ hotel: h._id, kind: { $in: ['in', 'out'] }, date: { $gte: monthStart(m), $lte: monthEnd(m) }, ...live }).select('-sign -edits').sort({ date: 1, no: 1 }).lean(); const items = []; list.forEach((e) => e.lines.forEach((l) => { if (!items.some((i) => String(i.item) === String(l.item))) items.push({ item: l.item, name: l.name, unit: l.unit, sort: l.sort }); }));
  const days = {}; list.forEach((e) => { const d = (days[e.date] ||= { date: e.date, nos: [], in: {}, out: {} }); d.nos.push({ id: e._id, no: e.no }); e.lines.forEach((l) => { d[e.kind][l.item] = q2((d[e.kind][l.item] || 0) + l.qty); }); }); res.json({ hotel: h, month: m, items: items.sort((a, b) => a.sort - b.sort), days: Object.values(days) });
}));
app.get('/api/export/month.xlsx', owner, wrap(async (req, res) => {
  const m = C.month(req.query.month || monthOf(today())); const f = { date: { $gte: monthStart(m), $lte: monthEnd(m) } }; const X = await import('./excel.js');
  const [bills, payments, credits, expenses, acc] = await Promise.all([Bill.find(f).select('-entries').sort({ date: 1, no: 1 }).lean(), Payment.find({ ...f, ...live }).sort({ date: 1 }).lean(), Credit.find({ ...f, ...live }).lean(), Expense.find({ ...f, ...live }).sort({ date: 1 }).lean(), accounts()]);
  const wb = await X.monthBook({ label: showMonth(m), bills, payments, credits, expenses, dues: acc.filter((a) => a.duePaise || a.advancePaise) }); log(req, 'Accounts downloaded', 'export', m); file(res, `Accounts ${showMonth(m)}.xlsx`, XLSX); await wb.xlsx.write(res); res.end();
}));

// ---------- today ----------
app.get('/api/dashboard', owner, wrap(async (req, res) => {
  const on = today(), m = monthOf(on), start = addDays(on, -13); const [s, acc, stock, todo, last, asks, paid, exp, mats, hotels, items] = await Promise.all([shop(), accounts(), linen(), toBill(), Entry.find({ date: { $gte: start }, kind: { $in: ['in', 'out'] }, ...live }).select('-sign -edits').sort({ createdAt: -1 }).lean(), Entry.find({ 'ask.at': { $exists: true }, ...live }).select('no hotelName ask kind').lean(), Payment.find({ date: { $gte: monthStart(m) }, ...live }).lean(), Expense.find({ date: { $gte: monthStart(m) }, ...live }).select('category totalPaise date').lean(), stockNow(), Hotel.find({ active: true }).select('name').lean(), Item.find().select('unit').lean()]);
  const kg = new Set(items.filter((i) => i.unit === 'kg').map((i) => String(i._id))); const pcs = (l) => l.reduce((n, e) => n + pieces(e), 0); const T = last.filter((e) => e.date === on); const sum = (l, k) => l.reduce((n, x) => n + (x[k] || 0), 0); const dayNo = +on.slice(8); const prev = addMonths(m, -1);
  const bills = acc.flatMap((a) => a.bills.map((b) => ({ ...b, name: a.hotel.name }))); const seen = new Set(T.map((e) => String(e.hotel)));
  res.json({
    today: on, in: { n: T.filter((e) => e.kind === 'in').length, pieces: pcs(T.filter((e) => e.kind === 'in')) }, out: { n: T.filter((e) => e.kind === 'out').length, pieces: pcs(T.filter((e) => e.kind === 'out')) }, withUs: stock.filter((r) => !kg.has(r.item)).reduce((n, r) => n + r.qty, 0), withUsKg: q2(stock.filter((r) => kg.has(r.item)).reduce((n, r) => n + r.qty, 0)),
    collectedToday: sum(paid.filter((p) => p.date === on), 'amountPaise'), cashToday: sum(paid.filter((p) => p.date === on && p.mode === 'cash'), 'amountPaise'), collectedMonth: sum(paid, 'amountPaise'), expensesMonth: sum(exp, 'totalPaise'), billedMonth: sum(bills.filter((b) => b.date >= monthStart(m)), 'totalPaise'), unbilled: sum(todo, 'taxablePaise'), due: sum(acc, 'duePaise'), late: sum(acc, 'latePaise'),
    cashBills: todo.filter((g) => g.type === 'daily'), monthBills: todo.filter((g) => g.type === 'monthly' && (g.period < m || on === monthEnd(m))), missingRates: [...new Set(todo.flatMap((g) => g.missing.map((x) => `${g.name}: ${x}`)))], asks, unsent: bills.filter((b) => !b.sentAt && b.balancePaise > 0).map((b) => ({ _id: b._id, no: b.no, name: b.name, totalPaise: b.totalPaise })).slice(-20), lateBills: bills.filter((b) => b.late > 0).sort((a, b) => b.late - a.late).slice(0, 8),
    fixed: (s.fixed || []).filter((x) => dayNo >= (x.dueDay || 1) && !exp.some((e) => e.category === x.category)).map((x) => ({ ...x, label: C.categoryName(x.category) })), lowStock: mats.filter((x) => x.active && x.lowAt > 0 && x.left <= x.lowAt).map((x) => ({ name: x.name, left: x.left, unit: x.unit })),
    backup: s.lastBackupAt || null, outside: s.keptOutsideAt || null, copy: (await B.copies())[0]?.at || null, setup: { gstin: Boolean(s.gstin), address: Boolean(s.address), hotels: hotels.length, labour: await User.countDocuments({ role: 'labour', active: true }), started: Boolean(await Entry.exists({})) }, notSeen: hotels.filter((h) => !seen.has(String(h._id))).length, prevMonth: prev,
    days: Array.from({ length: 14 }, (_, i) => { const d = addDays(start, i); const l = last.filter((e) => e.date === d); return { date: d, in: pcs(l.filter((e) => e.kind === 'in')), out: pcs(l.filter((e) => e.kind === 'out')) }; }), recent: last.slice(0, 8).map((e) => entryView(req, e)),
  });
}));

// ---------- people, settings, safety ----------
const PIN = (v) => { const p = String(v ?? '').trim(); if (!/^\d{4,8}$/.test(p)) throw new InputError('A PIN has 4 to 8 digits'); if (/^(\d)\1+$/.test(p) || '01234567890'.includes(p)) throw new InputError('Choose a PIN that is harder to guess'); return p; };
const userView = (u) => ({ _id: u._id, name: u.name, role: u.role, active: u.active, builtIn: Boolean(u.builtIn), seenAt: u.seenAt });
app.get('/api/users', owner, wrap(async (req, res) => res.json((await User.find().sort({ role: -1, active: -1, name: 1 }).lean()).map(userView))));
app.post('/api/users', owner, wrap(async (req, res) => { const key = pinKey(PIN(req.body?.pin)); if (await User.exists({ pinKey: key })) throw new InputError('Choose a different PIN'); const u = await User.create({ name: text(req.body?.name, 40, 'the name', true), role: 'labour', pinKey: key }); log(req, 'Labour login added', 'setup', u.name); res.status(201).json(userView(u)); }));
app.patch('/api/users/:id', owner, wrap(async (req, res) => {
  const u = await need(User, req.params.id, 'login'); if (u.builtIn) throw new InputError('The owner PIN is changed on the hosting page, not here');
  if (req.body?.name !== undefined) u.name = text(req.body.name, 40, 'the name', true); if (req.body?.active !== undefined) u.active = Boolean(req.body.active); if (req.body?.pin) { const key = pinKey(PIN(req.body.pin)); if (await User.exists({ pinKey: key, _id: { $ne: u._id } })) throw new InputError('Choose a different PIN'); u.pinKey = key; }
  await u.save(); log(req, req.body?.pin ? 'Labour PIN changed' : 'Labour login changed', 'setup', u.name, u.active ? '' : 'Switched off'); res.json(userView(u));
}));
app.get('/api/settings', owner, wrap(async (req, res) => { res.json(B.openSettings(await shop())); }));
app.patch('/api/settings', owner, wrap(async (req, res) => {
  const b = req.body || {}; const set = {}; const put = (k, fn, to = k) => { if (b[k] !== undefined) set[to] = fn(b[k]); };
  put('shopName', (v) => text(v, 60, 'the business name', true)); put('address', (v) => text(v, 200, 'address')); put('phone', C.contactNo); put('email', (v) => { const e = text(v, 80, 'email'); if (e && !/^\S+@\S+\.\S+$/.test(e)) throw new InputError('Enter a valid email'); return e; }); put('gstin', C.gstin);
  put('gstRate', (v) => { const n = Number(v); if (!(n >= 0 && n <= 40)) throw new InputError('Enter a valid GST rate'); return n; }); put('sac', (v) => { const x = text(v, 8, 'SAC code'); if (!/^\d{4,8}$/.test(x)) throw new InputError('The SAC code has 4 to 8 digits'); return x; });
  put('upiId', (v) => { const x = text(v, 60, 'UPI ID'); if (x && !/^[\w.\-]{2,}@[a-zA-Z][\w.]+$/.test(x)) throw new InputError('Enter a valid UPI ID, like name@bank'); return x; }); put('bank', (v) => String(v).trim().slice(0, 300)); put('terms', (v) => String(v).trim().slice(0, 500));
  put('creditDays', (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 180) throw new InputError('Days to pay must be 0 to 180'); return n; });
  if (b.books) { set['books.startDate'] = b.books.startDate ? C.day(b.books.startDate) : ''; set['books.openingCashPaise'] = optMoney(b.books.openingCash, 'opening cash'); set['books.openingBankPaise'] = optMoney(b.books.openingBank, 'opening bank balance'); }
  if (b.fixed) set.fixed = b.fixed.slice(0, 20).filter((x) => C.CATEGORIES.some((c) => c[0] === x.category)).map((x) => ({ category: x.category, amountPaise: optMoney(x.amount, 'amount'), dueDay: Math.min(28, Math.max(1, Number(x.dueDay) || 1)) }));
  const was = await shop(); await Settings.updateOne({ _id: 'shop' }, { $set: set }); resetShop(); log(req, 'Settings changed', 'setup', '', Object.keys(set).join(', '), ...[was, set].map((x) => Object.fromEntries(Object.keys(set).filter((k) => !k.includes('.')).map((k) => [k, x[k]])))); res.json(B.openSettings(await shop()));
}));
app.get('/api/activity', owner, wrap(async (req, res) => { const f = {}; if (req.query.kind) f.kind = String(req.query.kind); if (req.query.before) f.seq = { $lt: Number(req.query.before) }; res.json(await AuditLog.find(f).sort({ seq: -1 }).limit(60).select('-hash -prevHash').lean()); }));
app.get('/api/activity/check', owner, wrap(async (req, res) => res.json(await verifyAudit())));
// The owner downloads it, or the nightly GitHub job does with the backup key.
const backupKey = wrap(async (req, res, next) => {
  const key = /^Bearer (.{20,100})$/.exec(req.get('authorization') || '')?.[1]; if (!key) return owner(req, res, next);
  const s = await Settings.findById('shop').lean(); if (s.backupKeyHash && same(createHash('sha256').update(key).digest('hex'), s.backupKeyHash)) { req.byKey = true; return next(); }
  res.status(401).json({ error: 'Wrong backup key' });
});
app.get('/api/export/backup.json', rateLimit({ windowMs: 3600000, max: lim(30) }), backupKey, wrap(async (req, res) => {
  file(res, `Washbae Commercial backup ${today()}.json`, 'application/json'); for await (const t of B.backupText()) res.write(t); res.end();
  await Settings.updateOne({ _id: 'shop' }, { $set: { [req.byKey ? 'keptOutsideAt' : 'lastBackupAt']: new Date() } }); resetShop();
  audit({ action: req.byKey ? 'Backup kept on GitHub' : 'Backup downloaded', kind: 'export', by: req.byKey ? { name: 'Nightly job', role: 'system' } : { id: req.user._id, name: req.user.name, role: req.user.role }, ip: req.ip });
}));
app.get('/api/backups', owner, wrap(async (req, res) => { const s = await shop(); res.json({ list: (await B.copies()).map(({ sha, parts, ...b }) => b), key: Boolean(s.backupKeyHash), outsideAt: s.keptOutsideAt || null, downloadedAt: s.lastBackupAt || null }); }));
app.post('/api/backups', owner, rateLimit({ windowMs: 3600000, max: lim(6), message: { error: 'Enough copies for now. Try again in an hour.' } }), wrap(async (req, res) => { const { sha, parts, ...b } = (await B.makeCopy('by hand', { ...me(req), role: 'owner' })).toObject(); res.status(201).json(b); }));
app.get('/api/backups/:id.json', owner, wrap(async (req, res) => { const b = (await B.copies()).find((x) => x._id === req.params.id); if (!b) throw new InputError('This copy is not here any more', { status: 404 }); const t = await B.readCopy(b); file(res, `Washbae Commercial backup ${b.day}.json`, 'application/json'); res.send(t); log(req, 'Backup downloaded', 'export', b.day); }));
// Shown once and stored only as a fingerprint. A new key replaces the old one.
app.post('/api/backup-key', owner, wrap(async (req, res) => {
  if (pinKey(String(req.body?.pin || '').trim()) !== req.user.pinKey) throw new InputError('Wrong PIN');
  const key = randomBytes(32).toString('base64url'); await Settings.updateOne({ _id: 'shop' }, { $set: { backupKeyHash: createHash('sha256').update(key).digest('hex') } }); resetShop(); log(req, 'Backup key made', 'setup'); res.status(201).json({ key });
}));
// Once, before the first real month: removes what was typed in while trying the app. Hotels, rates, items and logins stay.
const TRIAL_MAX = 60;
app.post('/api/fresh-start', owner, rateLimit({ windowMs: 3600000, max: lim(8) }), wrap(async (req, res) => {
  const s = await shop(); if (s.wentLiveAt) throw new InputError('This was already done once. Real records are never deleted from the app.'); if (String(req.body?.confirm || '').trim().toUpperCase() !== 'START FRESH') throw new InputError('Type START FRESH to confirm'); if (pinKey(String(req.body?.pin || '').trim()) !== req.user.pinKey) throw new InputError('Wrong PIN');
  if (await Bill.countDocuments() > TRIAL_MAX) throw new InputError(`There are more than ${TRIAL_MAX} bills here. That is more than a trial, so nothing was deleted.`);
  await B.makeCopy('before clearing', { ...me(req), role: 'owner' }); // even this can be undone
  for (const M of [Entry, Bill, Payment, Credit, Expense, MaterialUse, CashEntry, Attendance, Counter]) await M.deleteMany({}); await Settings.updateOne({ _id: 'shop' }, { $set: { wentLiveAt: new Date() } }); resetShop(); log(req, 'Trial data cleared', 'setup', '', 'The app starts for real'); res.json({ ok: true });
}));

// ---------- links sent to hotels: no login, a long random code in the address ----------
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e_(title)}</title><link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/app.css?v=1"><link rel="stylesheet" href="/commercial.css?v=4"></head><body class="pub"><main>${body}</main></body></html>`;
const pubLimit = rateLimit({ windowMs: 60000, max: lim(60), standardHeaders: true, legacyHeaders: false, message: 'Too many tries. Wait a minute.' });
const byToken = async (M, t) => { const d = /^[\w-]{20,30}$/.test(t) ? await M.findOne({ token: t }).lean() : null; if (!d) throw new InputError('This link does not open anything. Please ask us for a new one.', { status: 404 }); return d; };
app.get('/b/:token', pubLimit, wrap(async (req, res) => {
  const b = await byToken(Bill, req.params.token); const { acc } = await billParts(b); const bal = acc?.balancePaise || 0; const dead = b.void?.at;
  res.send(page(`${b.no} ${b.shop.shopName}`, `<img class="publogo" src="/brand/washbae-wordmark.png" alt="${e_(b.shop.shopName)}"><section class="card"><p class="muted">${b.kind === 'gst' ? 'Tax invoice' : 'Cash bill'} ${e_(b.no)}</p><h1>${e_(b.party.name)}</h1><p class="pubamt">${rupees(b.totalPaise)}</p><p class="muted">${b.kind === 'gst' ? `${showDay(b.from)} to ${showDay(b.to)}` : showDay(b.date)}</p>
  <p class="pubstate ${dead ? 'warnv' : ''}">${dead ? 'This bill was cancelled. Please do not pay it.' : bal <= 0 ? 'Paid. Thank you.' : `${bal < b.totalPaise ? `${rupees(b.totalPaise - bal)} received. ` : ''}To pay: ${rupees(bal)}${b.kind === 'gst' ? ` by ${showDay(b.dueDate)}` : ''}`}</p>
  <div class="actions"><a class="btn primary block" href="/b/${e_(b.token)}/pdf">Open the bill (PDF)</a>${!dead && bal > 0 && b.shop.upiId ? `<a class="btn block" href="${e_(C.upiLink(b.shop.upiId, b.shop.shopName, bal, b.no))}">Pay ${rupees(bal)} with a UPI app</a>` : ''}</div></section>
  <section class="card"><table class="lines">${b.lines.map((l) => `<tr><td>${e_(l.name)}<br><small>${l.qty} ${l.unit}${l.ratePaise == null ? '' : ` × ${rupees(l.ratePaise)}`}</small></td><td class="r">${rupees(l.amountPaise)}</td></tr>`).join('')}${b.extras.map((x) => `<tr><td>${e_(x.name)}</td><td class="r">${rupees(x.amountPaise)}</td></tr>`).join('')}</table></section><p class="muted pubfoot">${[b.shop.address, b.shop.phone].filter(Boolean).map(e_).join('<br>')}</p>`));
}));
app.get('/b/:token/pdf', pubLimit, wrap(async (req, res) => sendBill(await byToken(Bill, req.params.token), res)));
app.get('/c/:token', pubLimit, wrap(async (req, res) => sendChallan(await byToken(Entry, req.params.token), res)));

// ---------- the app itself ----------
const LINKS = path.join(ROOT, 'server/assetlinks.json');
app.get('/.well-known/assetlinks.json', (req, res) => { let own = []; try { own = JSON.parse(readFileSync(LINKS, 'utf8')).fingerprints; } catch { /* no Android build yet */ } const all = [...own, ...String(process.env.ANDROID_SHA256 || '').split(',').map((x) => x.trim()).filter(Boolean)]; res.json(all.length ? ['com.washbae.commercial', 'com.washbae.commercial.staff', 'com.washbae.commercial.owner'].map((name) => ({ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: name, sha256_cert_fingerprints: all } })) : []); });
for (const k of ['staff', 'owner']) app.get(`/${k}.apk`, (req, res, next) => { const f = path.join(ROOT, `public/washbae-${k}.apk`); if (!existsSync(f)) return next(); res.set({ 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': `attachment; filename="Washbae-${k === 'owner' ? 'Owner' : 'Staff'}.apk"` }); res.sendFile(f); });
app.get('/app.apk', (req, res) => res.redirect('/get'));
app.get('/get', (req, res) => res.send(page('Washbae apps', `<img class="publogo" src="/brand/washbae-wordmark.png" alt="Washbae"><h1>Get the app</h1>
  ${[['staff', 'Washbae Staff', 'For labour: pickup and delivery', 'பணியாளர்களுக்கு: பிக்கப், டெலிவரி'], ['owner', 'Washbae Owner', 'For the owner: bills, dues, expenses, profit', 'உரிமையாளருக்கு']].map(([k, n, t, ta]) => `<section class="card"><div class="getapp"><img src="/brand/app-${k}.png" alt="" width="64" height="64"><div><b>${n}</b><br><small class="muted">${t}<br><span lang="ta">${ta}</span></small></div></div><a class="btn ${k === 'staff' ? 'primary' : ''} block" href="/${k}.apk">Download ${n}</a></section>`).join('')}
  <section class="card"><b>To install on Android</b><p>1. Download, then open the file.<br>2. If the phone asks, allow installing from this browser.<br>3. If Play Protect shows a warning, choose More details, then Install anyway. It appears because the app is not from the Play Store.<br>4. Open the app and enter your own PIN.</p><p><b>iPhone:</b> open <a href="/">the website</a> in Safari, tap Share, then Add to Home Screen.</p></section>`)));
app.use(express.static(path.join(ROOT, 'public'), { setHeaders: (res, f) => res.set('Cache-Control', /\.(woff2|png|ico)$/.test(f) ? 'public, max-age=604800' : 'no-cache') }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => res.status(404).send(page('Not found', '<section class="card"><h1>Page not found</h1><p><a href="/">Open the app</a></p></section>')));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  let status = err.status || err.statusCode || 500, msg = err.message;
  if (err.code === 11000) { status = 409; msg = err.keyPattern?.name ? 'That name is already in the list' : 'This was already saved. Refresh and check.'; } else if (err.type === 'entity.too.large') msg = 'That is too big to save'; else if (err.type === 'entity.parse.failed') msg = 'Not allowed';
  if (status >= 500) { console.error(req.method, req.path, err); ErrorLog.create({ message: String(err.message).slice(0, 300), where: `${req.method} ${req.route?.path || req.path}`.slice(0, 120) }).catch(() => {}); msg = 'Something went wrong. Please try again.'; }
  if (res.headersSent) return res.destroy();
  if (req.path.startsWith('/api/') && !/\.(pdf|xlsx|csv)$/.test(req.path) && !req.path.endsWith('/pdf')) return res.status(status).json({ error: msg, ...(err.short ? { short: err.short } : {}), ...(err.changed ? { changed: true } : {}) });
  res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'inline' }).send(page('Washbae Commercial', `<section class="card"><h1>${e_(msg)}</h1><p><a href="/">Open the app</a></p></section>`));
});
