// Loads a prepared list of items, hotels and rates once, at start, from SETUP_ONCE on Render (the list is private, so it is never in the code).
// It only fills what is missing. What the owner typed is never changed, and a backup is made first.
import { Settings, Item, Hotel, AuditLog } from './models.js';
import { text, gstin, money, UNITS, contactNo } from './core.js';
import { makeCopy } from './backup.js';
import { audit } from './audit.js';
const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); const hkey = (s) => key(s).replace(/^hotel|hotel$/g, '');

export async function setupOnce(raw) {
  if (!raw) return null; const d = JSON.parse(raw); const id = text(d.id, 60, 'the setup name', true); const s = await Settings.findById('shop').lean(); if (s.setupsDone?.includes(id)) return null;
  await makeCopy('before setup', { name: 'Washbae', role: 'system' }); const n = { items: 0, renamed: 0, hotels: 0, filled: 0, rates: 0 };
  // Business details: an empty field, or one still holding the value named in "replace".
  const set = {}; for (const [k, f] of [['shopName', (v) => text(v, 60, 'name')], ['address', (v) => text(v, 200, 'address')], ['phone', contactNo], ['gstin', gstin]]) if (d.shop?.[k] && (!s[k] || s[k] === d.replace?.[k]) && s[k] !== d.shop[k]) set[k] = f(d.shop[k]);
  if (Object.keys(set).length) await Settings.updateOne({ _id: 'shop' }, { $set: set });
  const ids = []; let all = await Item.find(); const find = (name) => all.find((i) => key(i.name) === key(name));
  for (const x of d.items || []) {
    const name = text(x.name, 50, 'item', true); let it = find(name); const old = !it && x.was && all.find((i) => i.name === x.was);
    if (old) { old.name = name; old.nameTa = text(x.ta, 60, 'Tamil name') || old.nameTa; old.group = text(x.group, 40, 'type'); it = old; await it.save(); n.renamed += 1; }
    else if (!it) { it = await Item.create({ name, nameTa: text(x.ta, 60, 'Tamil name'), unit: UNITS.includes(x.unit) ? x.unit : 'pc', group: text(x.group, 40, 'type'), varies: Boolean(x.varies), sort: 1000 + ids.length }); all.push(it); n.items += 1; }
    else if (!it.group && x.group) { it.group = text(x.group, 40, 'type'); await it.save(); }
    ids.push(String(it._id));
  }
  for (const x of d.items || []) if (x.same) { const it = find(x.name), base = find(x.same); if (!base) throw new Error(`No item called ${x.same}`); if (!it.sameAs) { it.sameAs = base._id; await it.save(); } }
  if (d.order) { all = await Item.find().sort({ sort: 1 }); const first = d.order.map((name) => { const it = find(name); if (!it) throw new Error(`No item called ${name}`); return String(it._id); }); for (const [i, x] of [...first, ...all.map((i) => String(i._id)).filter((i) => !first.includes(i))].entries()) await Item.updateOne({ _id: x }, { $set: { sort: i + 1 } }); }
  else if (ids.length && !(await AuditLog.exists({ action: 'Item order changed' }))) { all = await Item.find().sort({ sort: 1 }); const order = [...ids, ...all.map((i) => String(i._id)).filter((i) => !ids.includes(i))]; for (const [i, x] of order.entries()) await Item.updateOne({ _id: x }, { $set: { sort: i + 1 } }); }
  all = await Item.find(); const hotels = await Hotel.find();
  for (const x of d.hotels || []) {
    const g = x.gstin ? gstin(x.gstin) : ''; let h = hotels.find((o) => (g && o.gstin === g) || hkey(o.name) === hkey(x.name));
    if (!h) { h = new Hotel({ name: text(x.name, 80, 'hotel', true), type: x.type === 'daily' ? 'daily' : 'monthly', noGst: x.type === 'plain' }); n.hotels += 1; }
    for (const [k, v] of [['address', text(x.address, 200, 'address')], ['gstin', g], ['phone', x.phone ? contactNo(x.phone) : ''], ['contact', text(x.contact, 60, 'contact')]]) if (v && !h[k]) { h[k] = v; if (!h.isNew) n.filled += 1; }
    for (const [name, rate] of Object.entries(x.rates || {})) { const it = find(name); if (!it) throw new Error(`No item called ${name}`); if (!h.rates.some((r) => String(r.item) === String(it._id))) { h.rates.push({ item: it._id, paise: money(String(rate), 'rate') }); n.rates += 1; } }
    await h.save();
  }
  await Settings.updateOne({ _id: 'shop' }, { $addToSet: { setupsDone: id } });
  audit({ action: 'Setup list loaded', kind: 'setup', ref: id, summary: `${n.hotels} hotels, ${n.items} new items, ${n.renamed} renamed, ${n.rates} rates`, by: { name: 'Washbae', role: 'system' } }); return n;
}
