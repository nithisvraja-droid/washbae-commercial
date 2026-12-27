// Inward and outward: the only screens labour uses. Works without internet: entries wait on the phone and go by themselves.
import { $, $$, view, esc, num, api, post, patch, act, click, store, newId, today, addDays, day, time, late, toast, seg, bindSeg, sheet, field, input, pill, empty, rupees, head } from './lib.js';
import { TA } from './tamil.js';
export const state = { user: null, shop: {}, boot: null, lang: store.get('wc-lang', 'en') };
export const isOwner = () => state.user?.role === 'owner';
export const setLang = (l) => { state.lang = l; store.set('wc-lang', l); document.documentElement.lang = l; };
document.documentElement.lang = state.lang;
export const t = (s, v = {}) => { let x = state.lang === 'ta' && !isOwner() ? TA[s] || s : s; for (const [k, y] of Object.entries(v)) x = x.replace(`{${k}}`, y); return x; };
export const itemName = (i) => (state.lang === 'ta' && !isOwner() && i.nameTa ? i.nameTa : i.name);
const lineName = (l) => { const i = state.boot?.items.find((x) => x._id === l.item); return esc(i ? itemName(i) : l.name); };
// Hotels, items and the linen count. When the server is slow or asleep, the copy on this phone is used and the new one lands when it comes.
let asked = 0, seen = 0, slowTill = 0;
export async function loadBoot() {
  const n = ++asked; const kept = state.boot || store.get('wc-boot', null);
  const fresh = api('/api/boot', { stay: true, wait: 90000 }).then((b) => { slowTill = 0; queue().filter((x) => !x.error && x.by === state.user?.id).forEach((x) => overlay(b, x.body)); if (n > seen && state.user) { seen = n; state.boot = b; store.set('wc-boot', b); } return b; });
  if (!kept) { await fresh; return state.boot; }
  fresh.catch(() => {}); try { if (await Promise.race([fresh, late(Date.now() < slowTill ? 0 : 4000)]) === 'late' && !slowTill) slowTill = Date.now() + 60000; } catch (e) { if (!e.offline) throw e; }
  state.boot = state.boot || kept; return state.boot;
}
export const beSlow = () => { slowTill = Date.now() + 60000; };

// ---------- entries waiting on this phone ----------
export const queue = () => store.get('wc-queue', []); const setQueue = (q) => { const ok = store.set('wc-queue', q); showSync(); return ok; };
export function showSync() { const q = queue(); const bar = $('#sync'); bar.classList.toggle('hidden', !q.length || !state.user); if (!q.length) return; const bad = q.find((x) => x.error); bar.innerHTML = `<span>${esc(bad ? `${bad.hotelName}: ${bad.error}` : t('{n} entries on this phone are waiting to be sent', { n: q.length }))}</span><button class="btn sm" type="button">${t('Send now')}</button>${bad ? '<button class="link" type="button" data-drop>Remove</button>' : ''}`; $('.btn', bar).onclick = () => syncQueue(true); const drop = $('[data-drop]', bar); if (drop) drop.onclick = () => { if (confirm('Remove this entry from the phone? It was never saved on the server.')) setQueue(queue().filter((x) => x.body.clientId !== bad.body.clientId)); }; }
let syncing = false;
export async function syncQueue(loud) {
  if (syncing || !state.user || !queue().length) return; syncing = true; let sent = 0;
  try { for (const x of queue()) { if (x.by !== state.user.id || (x.error && !loud)) continue; try { await post('/api/entries', x.body, { wait: 90000 }); setQueue(queue().filter((y) => y.body.clientId !== x.body.clientId)); sent += 1; } catch (e) { if (e.offline || !state.user) { if (loud) toast(e.message, true); break; } setQueue(queue().map((y) => (y.body.clientId === x.body.clientId ? { ...y, error: e.message } : y))); } } } finally { syncing = false; }
  if (sent) { toast(sent === 1 ? 'Entry sent' : `${sent} entries sent`); await loadBoot().catch(() => {}); if (!/^#\/(in|out)/.test(location.hash)) state.reload(); }
}

// ---------- home for labour ----------
export async function labourHome() {
  view.innerHTML = `${head(t('Hello, {name}', { name: esc(state.user.name) }), t('What do you want to enter?'))}
    <div class="bigpick"><a class="big" href="#/in"><span class="ic in"></span><b>${t('Inward')}</b><small>${t('Clothes taken from a hotel')}</small></a><a class="big" href="#/out"><span class="ic out"></span><b>${t('Outward')}</b><small>${t('Clean clothes given back')}</small>${waitingOf().length ? `<span class="tag gold">${t('{n} waiting', { n: waitingOf().length })}</span>` : ''}</a></div><h2>${t('My entries')} <span class="muted">${t('Last 7 days')}</span></h2><div id="mine"></div>`;
  await myList();
}
export async function mine() { view.innerHTML = `${head(t('My entries'), t('Last 7 days'))}<div id="mine"></div>`; await myList(); }
export const entryRow = (e) => ({ a: `<span class="kind ${e.kind}">${e.kind === 'in' ? t('Inward') : e.kind === 'out' ? t('Outward') : 'Correction'}</span> ${esc(e.hotelName)}`, b: `<b class="no">${amountOf(e)}</b>`, c: `${e.no}${e.srcNo ? ` (${e.srcNo})` : ''} · ${day(e.date)}${isOwner() && e.by?.name ? ` · ${esc(e.by.name)}` : ''}`, d: e.void?.at ? t('Cancelled') : e.ask?.at ? `<span class="tag warn">${t('Asked the owner')}</span>` : sentTag(e) });
/** Beside an inward: still with us, part sent, or sent. */
export const sentTag = (e) => { if (e.kind !== 'in' || e.void?.at || !state.boot?.open) return ''; const o = state.boot.open.find((x) => isSame(x, e._id)); return !o ? `<span class="tag ok">${t('Sent out')}</span>` : o.lines.some((l) => l.left < l.soiled) ? `<span class="tag warn">${t('Part sent')}</span>` : `<span class="tag">${t('With us')}</span>`; };
export const amountOf = (e) => [e.pieces || !e.kilos ? `${num(e.pieces)} ${t('pc')}` : '', e.kilos ? `${num(e.kilos)} ${t('kg')}` : ''].filter(Boolean).join(' + ');
async function myList() { const el0 = $('#mine'); el0.innerHTML = `<p class="empty">${t('Loading…')}</p>`; let list; try { list = await api('/api/entries'); } catch (e) { if (!e.offline) throw e; if (el0.isConnected) el0.innerHTML = empty(t('Your list appears when the server answers. You can enter pickups and deliveries now.')); return; } const el = $('#mine'); if (el) el.innerHTML = list.length ? `<div class="list">${list.map((e) => { const c = entryRow(e); return `<a class="o ${e.void?.at ? 'void' : ''}" href="#/entry/${e._id}"><div class="l1"><b>${c.a}</b><span>${c.b}</span></div><div class="l2"><span>${c.c}</span><span>${c.d}</span></div></a>`; }).join('')}</div>` : empty(t('Nothing entered in the last 7 days')); }

// ---------- the challan: Soiled, Fresh, Balance, Remark, as on the paper one ----------
const withUs = (hotel, item) => state.boot.linen.find((l) => l.hotel === hotel && l.item === item)?.qty || 0;
const r2 = (n) => Math.round(n * 100) / 100;
const waitingOf = (hotel) => (state.boot.open || []).filter((o) => !hotel || o.hotel === hotel);
const looseOf = (hotel) => (state.boot.loose || []).filter((l) => l.hotel === hotel && l.qty > 0);
const itemOf = (l) => state.boot.items.find((i) => i._id === l.item) || { _id: l.item, name: l.name || '', unit: l.unit || 'pc' };
const sumOf = (L, k) => { let p = 0, g = 0; L.forEach((l) => { const q = Number(l[k]) || 0; if (itemOf(l).unit === 'kg') g += q; else p += q; }); return [p || !g ? `${num(p)} ${t('pc')}` : '', g ? `${num(r2(g))} ${t('kg')}` : ''].filter(Boolean).join(' + '); };
const isSame = (o, id) => o._id === id || (o.cid && o.cid === id);
const inNo = (o) => o.no || t('Not sent yet');

export async function entryForm(kind, hotelId, which) {
  await loadBoot(); const b = state.boot; const h = b.hotels.find((x) => x._id === hotelId);
  if (kind === 'in') return h ? challanForm('in', h, null) : chooseHotel();
  if (!h) return outward(); const W = waitingOf(h._id);
  if (!which) { if (W.length > 1 || (W.length && looseOf(h._id).length)) return outward(h); which = W[0]?._id || 'all'; }
  if (which === 'all') return challanForm('out', h, null); const src = W.find((o) => isSame(o, which)); if (src) return challanForm('out', h, src);
  view.innerHTML = `${head(t('Outward'), esc(h.name))}${empty(t('This inward is already sent out'), `<a class="btn primary" href="#/out">${t('Outward')}</a>`)}`;
}

function challanForm(kind, h, src) {
  const b = state.boot, own = isOwner(), out = kind === 'out', roomy = innerWidth >= 760; let date = today(), all = false; const got = new Map(), bad = new Map(), rem = new Map(), openRem = new Set(); const clientId = newId();
  if (src) src.lines.forEach((l) => { if (l.left > 0) { got.set(l.item, String(l.left)); if (l.remark) rem.set(l.item, l.remark); } });
  const due = (id) => (src ? src.lines.find((l) => l.item === id)?.left || 0 : Math.max(0, withUs(h._id, id)));
  const mineIds = new Set(h.items); const rows = () => (src ? src.lines.filter((l) => l.left > 0).map(itemOf) : b.items.filter((i) => all || got.has(i._id) || (out ? withUs(h._id, i._id) > 0 : !h.items.length || mineIds.has(i._id) || mineIds.has(i.sameAs))));
  view.innerHTML = `${head(out ? t('Outward') : t('Inward'), `<b>${esc(h.name)}</b> <a href="#/${kind}">${t('Change')}</a>`)}
    <div class="entrygrid"><div><section class="card challan"><div class="chead"><div><b>${out ? t('Delivery challan') : t('Inward slip')}</b><small>${src ? t('For inward {no} of {d}', { no: inNo(src), d: day(src.date) }) : out ? t('All linen of this hotel with us') : t('Count the soiled linen')}</small></div>${own ? `<input type="date" id="ed" value="${date}" max="${date}" ${src ? `min="${src.date}"` : ''} aria-label="Date">` : seg('eseg', [[date, t('Today')], ...(src && src.date === date ? [] : [[addDays(date, -1), t('Yesterday')]])], date, t('Date'))}</div>
    ${out ? `<div class="cquick"><button class="btn sm" type="button" id="fill">${t('Everything is sent')}</button><button class="btn sm ghost" type="button" id="none">${t('Clear')}</button></div>` : ''}<div id="rows"></div>${src ? '' : `<div class="rowlinks"><button class="link" type="button" id="all">${t('Show all items')}</button></div>`}</section></div>
    <div><details class="card" ${out ? 'open' : ''}><summary>${t('Sign, name and note')}</summary><div class="sbody2">${field(t('Name of the person at the hotel'), input('person', '', 'maxlength="60" autocomplete="off"'))}<div class="field"><span class="flab">${t('Signature of the hotel staff')}</span><canvas id="sig" class="sig"></canvas><button class="link" type="button" id="sigx">${t('Clear')}</button></div>${field(t('Vehicle number'), input('vehicle', store.get('wc-vehicle', ''), 'maxlength="20" autocomplete="off"'))}${field(t('Note'), input('note', '', 'maxlength="200" autocomplete="off"'))}${own && out ? '<label class="mini"><input type="checkbox" id="nc"> No charge (rewash)</label>' : ''}</div></details></div></div>
    <div class="sum"><div class="in"><div class="tot"><b id="tot">0</b><span id="tots">${esc(h.name)}</span></div><button class="btn primary" type="button" id="save">${out ? t('Sent outward') : t('Save inward')}</button></div></div>`;
  const lines = () => [...got].map(([item, qty]) => ({ item, qty, damaged: bad.get(item) || undefined, remark: rem.get(item)?.trim() || undefined }));
  const total = () => {
    const L = rows(); const count = lines(); $('#tot').textContent = sumOf(count, 'qty'); $('#save').disabled = !count.length; const foot = $('#tfoot'); if (!foot) return; const D = L.map((i) => ({ item: i._id, name: i.name, unit: i.unit, due: due(i._id), bal: Math.max(0, r2(due(i._id) - (Number(got.get(i._id)) || 0))) })); const cell = (k, X = D) => sumOf(X, k).replace(` ${t('pc')}`, '');
    foot.innerHTML = `<td colspan="2">${t('Total')}</td>${out ? `<td class="r">${cell('due')}</td>` : ''}<td class="c">${cell('qty', count)}</td>${out ? `<td class="r">${cell('bal')}</td>` : ''}<td></td>`;
    if (out) { const left = sumOf(D, 'bal'); $('#tots').textContent = D.some((x) => x.bal > 0) ? t('{n} stay with us', { n: left }) : t('Nothing stays behind'); }
  };
  const draw = () => {
    const L = rows(); if (!L.length) { $('#rows').innerHTML = `<p class="calm">${t('Nothing from this hotel is with us')}</p>`; total(); return; }
    $('#rows').innerHTML = `<table class="ctab ${kind}"><thead><tr><th class="sn">${out ? '' : t('No.')}</th><th>${t('Particulars')}</th><th class="${out ? 'r' : 'c'}">${t('Soiled')}</th>${out ? `<th class="c">${t('Fresh')}</th><th class="r">${t('Balance')}</th>` : ''}<th class="rm">${t('Remark')}</th></tr></thead><tbody>${L.map((i, n) => { const id = i._id, q = got.get(id) || '', kg = i.unit === 'kg'; const was = src?.lines.find((l) => l.item === id)?.remark; const nm = esc(itemName(i));
      const box = `<td class="q"><input data-q inputmode="${kg ? 'decimal' : 'numeric'}" value="${q}" placeholder="0" aria-label="${nm}, ${out ? t('Fresh') : t('Soiled')}" maxlength="8" autocomplete="off" enterkeyhint="next"></td>`; const extra = out ? '' : `<label>${t('Damaged')} <input data-d inputmode="numeric" value="${bad.get(id) || ''}" placeholder="0" maxlength="5"></label>`; const note = `<input data-r value="${esc(rem.get(id) || '')}" maxlength="60" autocomplete="off" placeholder="${t('Torn, stain, missing…')}" aria-label="${nm}, ${t('Remark')}">`;
      return `<tr class="cr" data-id="${id}"><td class="sn">${out ? `<input type="checkbox" data-all aria-label="${nm}: ${t('Everything is sent')}">` : n + 1}</td><td class="nm">${out ? `<i>${n + 1}</i>` : ''}<b>${nm}</b>${kg ? ` <small>${t('kg')}</small>` : ''}${was ? `<small class="warnv">${esc(was)}</small>` : ''}</td>${out ? `<td class="r due">${num(due(id))}</td>` : ''}${box}${out ? '<td class="r bal"></td>' : ''}<td class="rm">${roomy ? `<div class="rin">${note}${extra}</div>` : `<button type="button" data-o aria-label="${nm}, ${t('Remark')}">${rem.get(id) || bad.get(id) ? '✎' : '+'}</button>`}</td></tr>${!roomy && openRem.has(id) ? `<tr class="cx" data-x="${id}"><td></td><td colspan="${out ? 5 : 3}"><div class="rin">${note}${extra}</div></td></tr>` : ''}`; }).join('')}</tbody><tfoot><tr id="tfoot"></tr></tfoot></table>`;
    const boxes = $$('[data-q]'); $$('.cr').forEach((r, at) => {
      const id = r.dataset.id, inp = $('[data-q]', r), tick = $('[data-all]', r), kg = itemOf({ item: id }).unit === 'kg'; const x = roomy ? r : $(`[data-x="${id}"]`);
      const mark = () => { const q = Number(got.get(id)) || 0; r.classList.toggle('has', q > 0); if (out) { const bal = r2(due(id) - q); r.classList.toggle('over', bal < 0); r.classList.toggle('part', q > 0 && bal > 0); $('.bal', r).textContent = bal < 0 ? `+${num(-bal)}` : bal ? num(bal) : '0'; tick.checked = q > 0 && bal <= 0; tick.indeterminate = q > 0 && bal > 0; } total(); };
      const set = (v) => { if (Number(v)) got.set(id, String(v)); else got.delete(id); mark(); };
      inp.oninput = () => { inp.value = inp.value.replace(kg ? /[^\d.]/g : /\D/g, ''); set(inp.value); }; inp.onfocus = () => inp.select(); inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (boxes[at + 1]) boxes[at + 1].focus(); else inp.blur(); } };
      if (tick) { tick.onchange = () => { const v = tick.checked ? due(id) : 0; inp.value = v || ''; set(v); }; $('.nm', r).onclick = $('.due', r).onclick = () => tick.click(); }
      const o = $('[data-o]', r); if (o) o.onclick = () => { if (openRem.has(id)) openRem.delete(id); else openRem.add(id); draw(); if (openRem.has(id)) $(`[data-x="${id}"] [data-r]`)?.focus(); };
      if (x) { $('[data-r]', x).oninput = (e) => { rem.set(id, e.target.value); }; const d = $('[data-d]', x); if (d) d.oninput = () => { d.value = d.value.replace(/\D/g, ''); bad.set(id, d.value); }; } mark();
    });
  };
  draw(); if ($('#all')) $('#all').onclick = () => { all = true; draw(); $('#all').remove(); };
  if (out) { $('#fill').onclick = () => { rows().forEach((i) => { if (due(i._id) > 0) got.set(i._id, String(due(i._id))); }); draw(); }; $('#none').onclick = () => { got.clear(); draw(); }; }
  bindSeg('eseg', (v) => { date = v; }); if ($('#ed')) $('#ed').onchange = (e) => { date = e.target.value; };
  const pad = signature($('#sig'), $('#sigx')); $('details').addEventListener('toggle', () => pad.size());
  $('#save').onclick = () => act(async () => {
    const f = (n) => $(`[name=${n}]`).value.trim(); store.set('wc-vehicle', f('vehicle')); const body = { kind, hotel: h._id, src: src?._id, date, clientId, lines: lines(), person: f('person'), vehicle: f('vehicle'), note: f('note'), sign: pad.data() || undefined, noCharge: $('#nc')?.checked || undefined };
    const sb = $('#save'), was = sb.textContent; sb.textContent = t('Saving…'); sb.disabled = true; try { await send(body, h); } finally { if (sb.isConnected) { sb.textContent = was; sb.disabled = false; } }
  });
}
/** Saves an entry, or keeps it on the phone when there is no internet. Then shows the result. false = the owner decided not to. */
async function send(body, h) {
  const b = state.boot;
  // Entries already waiting go first, so an outward never overtakes the inward it belongs to.
  try { if (queue().some((x) => !x.error && x.by === state.user.id)) throw Object.assign(new Error('waiting'), { offline: true }); const e = await post('/api/entries', body, { wait: 12000 }); await loadBoot().catch(() => {}); await saved(e, body.kind); return true; } catch (e) {
    if (e.offline) { if (!setQueue([...queue(), { body, hotelName: h.name, by: state.user.id, at: Date.now() }])) throw new Error('This phone is out of space. Keep a note and enter it when the internet is back.'); overlay(b, body); store.set('wc-boot', b); setTimeout(() => syncQueue(), 4000); view.innerHTML = `<section class="card done"><span class="tick wait"></span><h1>${t('Saved on this phone')}</h1><p>${esc(h.name)} · ${sumOf(body.lines, 'qty')}</p><p class="muted">${t('It will be sent by itself when the internet is back.')}</p><a class="btn primary block" href="#/">${t('Done')}</a></section>`; return true; }
    if (e.short && isOwner()) { if (confirm(`${e.message}\n\nSave anyway? The linen count will go below zero until it is corrected.`)) return send({ ...body, force: true }, h); return false; }
    if (e.status === 409) loadBoot().catch(() => {}); throw e;
  }
}
/** What an entry still on this phone changes: the linen count, and what is waiting to go out. */
function overlay(b, body) {
  const sign = body.kind === 'out' ? -1 : 1; b.linen = b.linen.map((l) => ({ ...l })); b.open = (b.open || []).map((o) => ({ ...o, lines: o.lines.map((l) => ({ ...l })) }));
  body.lines.forEach((l) => { const q = Number(l.qty); const x = b.linen.find((y) => y.hotel === body.hotel && y.item === l.item); if (x) x.qty = r2(x.qty + sign * q); else b.linen.push({ hotel: body.hotel, item: l.item, qty: sign * q }); if (sign < 0) { let n = q; for (const o of b.open) { if (o.hotel !== body.hotel || (body.src && !isSame(o, body.src))) continue; const y = o.lines.find((z) => z.item === l.item); if (!y) continue; const used = Math.min(y.left, n); y.left = r2(y.left - used); n = r2(n - used); } } });
  if (sign > 0 && !b.open.some((o) => isSame(o, body.clientId))) b.open.push({ _id: body.clientId, cid: body.clientId, no: '', hotel: body.hotel, date: body.date, by: state.user.name, lines: body.lines.map((l) => ({ item: l.item, soiled: Number(l.qty), left: Number(l.qty), remark: l.remark })) });
  b.open = b.open.filter((o) => o.lines.some((l) => l.left > 0)); return b;
}

// ---------- outward: every inward still with us, ready to be sent ----------
function outward(h) {
  const b = state.boot; const H = b.hotels.filter((x) => !h || x._id === h._id).map((x) => ({ h: x, W: waitingOf(x._id), loose: looseOf(x._id) })).filter((x) => x.W.length || x.loose.length).sort((x, y) => (x.W[0]?.date || '9').localeCompare(y.W[0]?.date || '9')); const n = H.reduce((k, x) => k + x.W.length, 0); const old = addDays(today(), -2);
  view.innerHTML = `${head(t('Outward'), h ? `<b>${esc(h.name)}</b> <a href="#/out">${t('All hotels')}</a>` : n ? t('Pick what is sent out now') : '')}${H.length > 6 ? `<div class="toolbar"><input type="search" id="hq" placeholder="${t('Find a hotel')}" aria-label="${t('Find a hotel')}"></div>` : ''}<div id="wl" class="waits"></div>`;
  const card = (x, o) => { const left = o.lines.filter((l) => l.left > 0); const part = o.lines.some((l) => l.left < l.soiled);
    return `<article class="card wait" data-o="${o._id}"><div class="wh"><div><b>${esc(x.name)}</b><small>${inNo(o)}, ${day(o.date)}${o.by ? `, ${esc(o.by)}` : ''}</small></div><div class="wn"><b>${sumOf(left, 'left')}</b>${part ? `<span class="tag warn">${t('Part sent')}</span>` : o.date <= old ? `<span class="tag warn">${t('{n} days', { n: Math.round((Date.parse(today()) - Date.parse(o.date)) / 86400000) })}</span>` : ''}</div></div><p class="wl">${left.map((l) => `${esc(itemName(itemOf(l)))} <b>${num(l.left)}</b>`).join(', ')}</p><div class="wb"><button class="btn primary" type="button" data-send="${o._id}">${t('Send all')}</button><a class="btn" href="#/out/${x._id}/${o._id}">${t('Send some')}</a></div></article>`; };
  const draw = (q = '') => { const L = H.filter((x) => `${x.h.name} ${x.h.address}`.toLowerCase().includes(q.toLowerCase())); $('#wl').innerHTML = L.length ? L.map((x) => `${x.W.map((o) => card(x.h, o)).join('')}${x.W.length > 1 || x.loose.length ? `<a class="wmore" href="#/out/${x.h._id}/all">${x.W.length ? t('Send all linen of {h} on one challan', { h: esc(x.h.name) }) : `${esc(x.h.name)}: ${t('{n} with us', { n: sumOf(x.loose, 'qty') })}`}</a>` : ''}`).join('') : empty(t('Nothing is waiting. An inward appears here as soon as it is saved.'), `<a class="btn primary" href="#/in">${t('Inward')}</a>`);
    $$('[data-send]').forEach((s) => (s.onclick = () => { const o = waitingOf().find((y) => y._id === s.dataset.send); const x = b.hotels.find((y) => y._id === o.hotel); const left = o.lines.filter((l) => l.left > 0); const clientId = newId();
      sheet(t('Send all outward?'), `<p><b>${esc(x.name)}</b>, ${inNo(o)}</p><table class="lines">${left.map((l) => `<tr><td>${esc(itemName(itemOf(l)))}</td><td class="r"><b>${num(l.left)}</b></td></tr>`).join('')}<tr class="tr"><td><b>${t('Total')}</b></td><td class="r"><b>${sumOf(left, 'left')}</b></td></tr></table>${field(t('Name of the person at the hotel'), input('person', '', 'maxlength="60" autocomplete="off"'))}`, { label: t('Sent outward'), save: (v) => send({ kind: 'out', hotel: x._id, src: o._id, date: today(), clientId, lines: left.map((l) => ({ item: l.item, qty: String(l.left), remark: l.remark })), person: v.person, vehicle: store.get('wc-vehicle', '') }, x) }); })); };
  draw(); if ($('#hq')) $('#hq').oninput = (e) => draw(e.target.value);
}
function chooseHotel() {
  const b = state.boot; const pcs = (h) => sumOf(b.linen.filter((l) => l.hotel === h._id && l.qty > 0), 'qty');
  view.innerHTML = `${head(t('Inward'), t('Which hotel?'))}${b.hotels.length > 6 ? `<div class="toolbar"><input type="search" id="hq" placeholder="${t('Find a hotel')}" aria-label="${t('Find a hotel')}"></div>` : ''}<div class="list picks" id="hl"></div>`;
  const draw = (q = '') => { const L = b.hotels.filter((h) => `${h.name} ${h.address}`.toLowerCase().includes(q.toLowerCase())); $('#hl').innerHTML = L.length ? L.map((h) => `<a class="o" href="#/in/${h._id}"><div class="l1"><b>${esc(h.name)}</b><span class="muted">${b.linen.some((l) => l.hotel === h._id && l.qty > 0) ? t('{n} with us', { n: pcs(h) }) : ''}</span></div>${h.address ? `<div class="l2"><span>${esc(h.address)}</span></div>` : ''}</a>`).join('') : empty(isOwner() ? 'No hotels yet' : 'No hotels here. Ask the owner.', isOwner() ? '<a class="btn primary" href="#/hotels">Add a hotel</a>' : ''); }; draw(); if ($('#hq')) $('#hq').oninput = (e) => draw(e.target.value);
}
async function saved(e, kind) {
  const full = await api(`/api/entries/${e._id}`).catch(() => ({ ...e, wa: '' }));
  view.innerHTML = `<section class="card done"><span class="tick"></span><h1>${kind === 'out' ? t('Sent outward') : t('Saved')}: ${e.no}</h1><p>${esc(e.hotelName)} · ${amountOf(e)}</p>${kind === 'in' ? `<p class="muted">${t('It now waits in Outward.')}</p>` : e.rest?.length || e.lines.some((l) => l.soiled > l.qty) ? `<p class="muted">${t('The balance still waits in Outward.')}</p>` : ''}<div class="actions">${full.wa ? `<a class="btn wa block" target="_blank" rel="noopener" href="${esc(full.wa)}">${t('Send on WhatsApp')}</a>` : ''}<a class="btn block" target="_blank" rel="noopener" href="/api/entries/${e._id}/challan.pdf">${t('Open or print the challan')}</a>${isOwner() && e.hotelType === 'daily' && e.kind === 'out' ? `<a class="btn primary block" href="#/draft/${e.hotel}/${e.date}">Make the cash bill</a>` : ''}<button class="btn ${isOwner() && e.hotelType === 'daily' ? '' : 'primary'} block" type="button" id="more">${t('Another entry')}</button><a class="btn ghost block" href="#/">${t('Done')}</a></div></section>`;
  $('#more').onclick = () => { if (location.hash === `#/${kind}`) state.reload(); else location.hash = `#/${kind}`; };
}
function signature(c, clear) {
  let used = false, last = null; const g = c.getContext('2d'); const size = () => { if (used || !c.offsetWidth) return; c.width = Math.min(480, c.offsetWidth); c.height = 150; g.lineWidth = 2.2; g.lineCap = 'round'; g.strokeStyle = '#1d1a16'; }; size(); requestAnimationFrame(size);
  const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
  c.onpointerdown = (e) => { size(); c.setPointerCapture(e.pointerId); last = at(e); e.preventDefault(); }; c.onpointermove = (e) => { if (!last) return; const p = at(e); g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; used = true; }; c.onpointerup = c.onpointercancel = () => { last = null; }; clear.onclick = () => { g.clearRect(0, 0, c.width, c.height); used = false; }; return { size, data: () => (used ? c.toDataURL('image/png') : '') };
}

// ---------- one entry ----------
/** The saved challan as on paper. An inward shows how much of it has gone back so far. */
function entryTable(e, own) {
  const inn = e.kind === 'in', live = !e.void?.at; const L = [...e.lines.map((l) => { const soiled = inn ? l.qty : l.soiled ?? l.qty; const fresh = inn ? (live ? r2(l.qty - (e.left?.[l.item] || 0)) : 0) : l.qty; return { ...l, soiled, fresh }; }), ...(e.rest || []).map((l) => ({ ...l, fresh: 0 }))].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map((l) => ({ ...l, bal: Math.max(0, r2(l.soiled - l.fresh)) }));
  const note = (l) => [l.remark && esc(l.remark), l.damaged && `${t('Damaged')}: ${l.damaged}`].filter(Boolean).join(', '); const tot = (k) => { const p = L.filter((l) => l.unit !== 'kg').reduce((n, l) => n + l[k], 0), g = r2(L.filter((l) => l.unit === 'kg').reduce((n, l) => n + l[k], 0)); return [p || !g ? num(p) : '', g ? `${num(g)} ${t('kg')}` : ''].filter(Boolean).join(' + '); };
  return `<section class="card challan"><table class="ctab show"><thead><tr><th class="sn">${t('No.')}</th><th>${t('Particulars')}</th><th class="r">${t('Soiled')}</th><th class="r">${t('Fresh')}</th><th class="r">${t('Balance')}</th><th class="rm wideonly">${t('Remark')}</th></tr></thead><tbody>${L.map((l, i) => `<tr class="${l.bal ? 'part' : ''}"><td class="sn">${i + 1}</td><td class="nm"><b>${lineName(l)}</b>${l.unit === 'kg' ? ` <small>${t('kg')}</small>` : ''}${note(l) ? `<small class="warnv narrowonly">${note(l)}</small>` : ''}${own && !inn && l.fresh ? `<small>${l.ratePaise == null ? '<span class="warnv">No rate set</span>' : `× ${rupees(l.ratePaise)} = ${rupees(Math.round(l.fresh * l.ratePaise))}`}</small>` : ''}</td><td class="r">${num(l.soiled)}</td><td class="r"><b>${l.fresh ? num(l.fresh) : '–'}</b></td><td class="r bal">${num(l.bal)}</td><td class="rm wideonly">${note(l)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">${t('Total')}</td><td class="r">${tot('soiled')}</td><td class="r">${tot('fresh')}</td><td class="r">${tot('bal')}</td><td class="wideonly"></td></tr></tfoot></table></section>`;
}
export async function entryPage(id) {
  const [e] = await Promise.all([api(`/api/entries/${id}`), state.boot || loadBoot()]); const own = isOwner(); const dead = e.void?.at; const kind = e.kind === 'in' ? t('Inward') : e.kind === 'out' ? t('Outward') : 'Linen correction';
  view.innerHTML = `${head(`${e.no}`, `${kind}, ${own ? `<a href="#/hotel/${e.hotel}">${esc(e.hotelName)}</a>` : esc(e.hotelName)}`, dead ? pill('cancelled', t('Cancelled')) : e.billNo ? pill('delivered', `On bill ${e.billNo}`) : e.noCharge ? pill('', 'No charge') : '')}
    ${e.ask?.at ? `<section class="card attn"><b>${t('Asked the owner')}</b><p>${esc(e.ask.text)}</p><p class="muted">${esc(e.ask.by?.name || '')}, ${time(e.ask.at)}</p>${own ? '<button class="btn sm" type="button" id="askok">Nothing to change</button>' : ''}</section>` : ''}
    ${e.kind === 'adjust' ? `<section class="card"><table class="lines">${e.lines.map((l) => `<tr><td>${lineName(l)}</td><td class="r"><b>${num(l.qty)}</b> ${t(l.unit)}</td></tr>`).join('')}</table></section>` : entryTable(e, own)}${own && e.kind === 'out' && !e.noCharge ? `<section class="card"><div class="kv big"><span>${e.hotelType === 'monthly' ? 'Value before GST' : 'Value'}</span><span>${rupees(e.valuePaise)}</span></div></section>` : ''}
    <section class="card"><div class="kv"><span>${t('Date')}</span><b>${day(e.date, 1)}</b></div>${e.srcNo ? `<div class="kv"><span>${t('Inward')}</span><b>${own ? `<a href="#/entry/${e.src}">${e.srcNo}</a>` : e.srcNo}</b></div>` : ''}${e.outs?.length ? `<div class="kv"><span>${t('Sent out')}</span><b>${e.outs.map((o) => (own ? `<a href="#/entry/${o._id}">${o.no}</a>` : o.no) + `, ${day(o.date)}`).join('<br>')}</b></div>` : ''}${[[t('Name of the person at the hotel'), e.person], [t('Vehicle number'), e.vehicle], [t('Note'), e.note]].filter((x) => x[1]).map(([k, v]) => `<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}${e.sign ? `<div class="kv"><span>${t('Signature of the hotel staff')}</span><img class="signed" src="${esc(e.sign)}" alt=""></div>` : ''}<p class="muted">${t('Entered by {name}', { name: esc(e.by?.name || '') })}, ${time(e.createdAt)}</p>${dead ? `<p class="warnv">${t('Cancelled')}: ${esc(e.void.reason)} (${esc(e.void.by?.name || '')}, ${time(e.void.at)})</p>` : ''}${(e.edits || []).map((x) => `<p class="muted">Changed by ${esc(x.by?.name || '')}, ${time(x.at)}. It was: ${x.was.lines.map((l) => `${esc(l.name)} ${num(l.qty)}`).join(', ')}</p>`).join('')}</section>
    <div class="actions">${!dead && e.kind === 'in' && Object.values(e.left || {}).some((q) => q > 0) ? `<a class="btn primary block" href="#/out/${e.hotel}/${e._id}">${t('Send outward')}</a>` : ''}${e.wa && !dead ? `<a class="btn wa block" target="_blank" rel="noopener" href="${esc(e.wa)}">${t('Send on WhatsApp')}</a><a class="btn block" target="_blank" rel="noopener" href="/api/entries/${e._id}/challan.pdf">${t('Open or print the challan')}</a>` : ''}${e.mayEdit ? `<button class="btn block" type="button" id="edit">${t('Correct the count')}</button><button class="btn ghost block" type="button" id="void">${t('Cancel this entry')}</button>` : !own && !dead && !e.ask?.at ? `<button class="btn block" type="button" id="ask">${t('Ask the owner to correct')}</button>` : ''}</div>`;
  const again = async () => { await loadBoot().catch(() => {}); await entryPage(id); };
  if ($('#askok')) click('#askok', async () => { await post(`/api/entries/${id}/ask/done`); await again(); });
  if ($('#ask')) $('#ask').onclick = () => sheet(t('Ask the owner to correct'), field(t('What is wrong?'), input('text', '', 'maxlength="200"')), { label: t('Ask'), save: async (v) => { await post(`/api/entries/${id}/ask`, v); await again(); } });
  if ($('#void')) $('#void').onclick = () => sheet(t('Cancel this entry'), field(t('Reason'), input('reason', '', 'maxlength="120"')), { label: t('Cancel this entry'), danger: true, save: async (v) => { try { await post(`/api/entries/${id}/void`, v); } catch (x) { if (x.short && own && confirm(`${x.message}\n\nCancel it anyway?`)) await post(`/api/entries/${id}/void`, { ...v, force: true }); else throw x; } await again(); } });
  if ($('#edit')) $('#edit').onclick = () => { const L = state.boot.items.filter((i) => e.lines.some((l) => l.item === i._id)); const rest = state.boot.items.filter((i) => !L.includes(i)); const row = (i, q = '') => `<label class="qrow flat"><span class="nm"><b>${esc(itemName(i))}</b></span><input data-id="${i._id}" inputmode="decimal" value="${q}" placeholder="0"><small class="unit">${t(i.unit)}</small></label>`;
    sheet(t('Correct the count'), `${own ? field('Date', `<input type="date" name="date" value="${e.date}" max="${today()}">`) : ''}<div class="qrows">${e.lines.map((l) => row(state.boot.items.find((i) => i._id === l.item) || { _id: l.item, name: l.name, unit: l.unit }, l.qty)).join('')}</div><details><summary>${t('Show all items')}</summary><div class="qrows">${rest.map((i) => row(i)).join('')}</div></details>${field(t('Note'), input('note', e.note))}${own && e.kind === 'out' ? `<label class="mini"><input type="checkbox" name="noCharge" ${e.noCharge ? 'checked' : ''}> No charge (rewash)</label>` : ''}`, { label: t('Save'), save: async (v, d) => { const body = { date: v.date, note: v.note, person: e.person, vehicle: e.vehicle, noCharge: v.noCharge === 'on', lines: $$('[data-id]', d).filter((x) => x.value.trim()).map((x) => ({ item: x.dataset.id, qty: x.value, damaged: e.lines.find((l) => l.item === x.dataset.id)?.damaged, remark: e.lines.find((l) => l.item === x.dataset.id)?.remark })) }; try { await patch(`/api/entries/${id}`, body); } catch (x) { if (x.short && own && confirm(`${x.message}\n\nSave anyway?`)) await patch(`/api/entries/${id}`, { ...body, force: true }); else throw x; } await again(); } }); };
}
