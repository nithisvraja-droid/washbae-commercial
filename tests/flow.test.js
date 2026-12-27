// A month of business through the real server. On GitHub this runs on a real MongoDB, elsewhere on data in memory.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { addDays, addMonths, monthEnd, monthOf, today, daysInMonth, money } from '../server/core.js';
const PORT = 4311, URL_ = `http://127.0.0.1:${PORT}`; const real = process.env.TEST_MONGODB_URI; let srv;
const client = () => { let cookie = ''; const call = async (method, path, body) => { const r = await fetch(URL_ + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie }, body: body && JSON.stringify(body), redirect: 'manual' }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; const type = r.headers.get('content-type') || ''; return { status: r.status, type, data: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; }; const ok = (m) => async (p, b) => { const r = await call(m, p, b); assert.ok(r.status < 300, `${m} ${p} ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; }; return { call, get: ok('GET'), post: ok('POST'), patch: ok('PATCH'), put: ok('PUT') }; };
const O = client(), L = client(); const T = today(), PM = addMonths(monthOf(T), -1); let items, grand, inn, labour;
before(async () => {
  srv = spawn('node', [...(real ? [] : ['--import', './tests/memdb.mjs']), 'server/index.js'], { env: { ...process.env, PORT, OWNER_PIN: '4321', APP_ENV: 'test', MONGODB_URI: real || 'memory', DB_NAME: `flow_${Date.now()}`}, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 100; i++) { try { if ((await (await fetch(`${URL_}/healthz`)).json()).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  await O.post('/api/login', { pin: '4321' });
});
after(() => srv.kill());
const id = (name) => items.find((i) => i.name === name)._id; const lines = (o) => Object.entries(o).map(([k, qty]) => ({ item: id(k), qty }));

test('set up: two hotels, rates, a labour login', async () => {
  items = await O.get('/api/items'); assert.ok(items.length > 10); assert.ok(items.every((i) => i.ratePaise === null), 'no made-up prices');
  grand = await O.post('/api/hotels', { name: 'Hotel Grand', type: 'monthly', phone: '9876543210', gstin: '33AAACH7409R1Z8', address: 'Brough Road, Erode', opening: '1000' }); inn = await O.post('/api/hotels', { name: 'Star Inn', type: 'daily', phone: '9876543211' });
  await O.put(`/api/hotels/${grand._id}/rates`, { rates: [{ item: id('Bed sheet, single'), rate: '12' }, { item: id('Pillow cover'), rate: '5' }] }); await O.put(`/api/hotels/${inn._id}/rates`, { rates: [{ item: id('Bed sheet, single'), rate: '15' }] });
  assert.equal((await O.call('POST', '/api/hotels', { name: 'Hotel Grand', type: 'daily' })).status, 409); assert.equal((await O.call('POST', '/api/users', { name: 'x', pin: '1111' })).status, 400);
  labour = await O.post('/api/users', { name: 'Kumar', pin: '2580' }); await L.post('/api/login', { pin: '2580' });
});
test('labour can only enter inward and outward, and never sees money', async () => {
  for (const p of ['/api/hotels', '/api/bills', '/api/payments', '/api/expenses', '/api/dashboard', '/api/settings', '/api/dues', '/api/users', '/api/cashbook', '/api/salary', '/api/reports/profit', '/api/activity', '/api/export/backup.json', `/api/hotels/${grand._id}`, '/api/items', '/api/export/month.xlsx']) assert.equal((await L.call('GET', p)).status, 403, p);
  for (const p of ['/api/bills', '/api/payments', '/api/expenses', '/api/users', '/api/fresh-start']) assert.equal((await L.call('POST', p, {})).status, 403, p);
  const boot = await L.get('/api/boot'); assert.equal(boot.hotels.length, 2); assert.doesNotMatch(JSON.stringify(boot), /ratePaise|"phone"|duePaise/);
  const e = await L.post('/api/entries', { kind: 'in', hotel: grand._id, lines: lines({ 'Bed sheet, single': 40, 'Pillow cover': 60 }), clientId: 'phone-1' }); assert.equal(e.no, 'IN-0001'); assert.doesNotMatch(JSON.stringify(e), /ratePaise|valuePaise/);
  assert.equal((await L.post('/api/entries', { kind: 'in', hotel: grand._id, lines: lines({ 'Bed sheet, single': 40 }), clientId: 'phone-1' }))._id, e._id, 'sent twice, saved once');
  const more = await L.call('POST', '/api/entries', { kind: 'out', hotel: grand._id, lines: lines({ 'Bed sheet, single': 41 }) }); assert.equal(more.status, 409); assert.match(more.data.error, /only 40 with us/);
  assert.equal((await L.call('POST', '/api/entries', { kind: 'in', hotel: grand._id, date: addDays(T, -5), lines: lines({ 'Pillow cover': 1 }) })).status, 400); assert.equal((await L.call('POST', '/api/entries', { kind: 'adjust', hotel: grand._id, note: 'x', lines: lines({ 'Pillow cover': 1 }) })).status, 400);
  const fixed = await L.patch(`/api/entries/${e._id}`, { lines: lines({ 'Bed sheet, single': 42, 'Pillow cover': 60 }) }); assert.equal(fixed.lines[0].qty, 42); const seen = await O.get(`/api/entries/${e._id}`); assert.equal(seen.by.name, 'Kumar'); assert.equal(seen.edits.length, 1); assert.equal(seen.edits[0].was.lines[0].qty, 40);
  const mine = await O.post('/api/entries', { kind: 'in', hotel: grand._id, lines: lines({ 'Pillow cover': 1 }) }); assert.equal((await L.call('GET', `/api/entries/${mine._id}`)).status, 403); assert.equal((await L.call('PATCH', `/api/entries/${mine._id}`, { lines: lines({ 'Pillow cover': 2 }) })).status, 403);
  await L.post(`/api/entries/${e._id}/ask`, { text: 'Two sheets were torn' }); assert.equal((await O.get('/api/dashboard')).asks.length, 1); await O.post(`/api/entries/${e._id}/void`, { reason: 'test' }); await O.post(`/api/entries/${mine._id}/void`, { reason: 'test' }); assert.equal((await L.get('/api/boot')).linen.length, 0);
});
test('a full month of challans becomes one GST bill', async () => {
  const n = daysInMonth(PM);
  for (let d = `${PM}-01`; d <= monthEnd(PM); d = addDays(d, 1)) { await O.post('/api/entries', { kind: 'in', hotel: grand._id, date: d, lines: lines({ 'Bed sheet, single': 20, 'Pillow cover': 40 }) }); const c = await O.post('/api/entries', { kind: 'out', hotel: grand._id, date: d, lines: lines({ 'Bed sheet, single': 20, 'Pillow cover': 38 }) }); assert.match(c.no, /^DC-/); }
  const todo = (await O.get('/api/bills/todo')).list; assert.equal(todo.length, 1); assert.equal(todo[0].deliveries, n); const gross = n * (20 * 1200 + 38 * 500); assert.equal(todo[0].taxablePaise, gross);
  const no = await O.call('POST', '/api/bills', { hotel: grand._id, to: monthEnd(PM) }); assert.match(no.data.error, /GSTIN/); await O.patch('/api/settings', { gstin: '33AAPFU0939F1Z2', upiId: 'washbae@okaxis', address: 'Thindal, Erode' });
  const d = await O.post('/api/bills/draft', { hotel: grand._id, to: monthEnd(PM), discount: '100' }); assert.equal(d.taxablePaise, gross - 10000); assert.equal((await O.call('GET', `/api/bills/draft.pdf?hotel=${grand._id}&to=${monthEnd(PM)}`)).type, 'application/pdf');
  assert.equal((await O.call('POST', '/api/bills', { hotel: grand._id, to: monthEnd(PM), expect: 5 })).status, 409);
  const [x, y] = await Promise.all([1, 2].map(() => O.call('POST', '/api/bills', { hotel: grand._id, to: monthEnd(PM), discount: '100', expect: d.totalPaise }))); assert.deepEqual([x.status, y.status].sort(), [201, 400], 'pressed twice, billed once');
  const b = (x.status === 201 ? x : y).data; assert.match(b.no, /^WC\/\d\d-\d\d\/0001$/); assert.equal(b.cgstPaise, Math.round((gross - 10000) * 0.09)); assert.equal(b.igstPaise, 0); assert.equal(b.from, `${PM}-01`); assert.equal(b.to, monthEnd(PM));
  const full = await O.get(`/api/bills/${b._id}`); assert.equal(full.entries.length, n); assert.equal(full.state, 'pending'); assert.match(decodeURIComponent(full.wa), /Hotel Grand/); const pdf = await O.call('GET', `/api/bills/${b._id}/pdf`); assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await O.call('GET', `/api/bills/${b._id}/sheet.xlsx`)).data.subarray(0, 2).toString(), 'PK'); const locked = await O.call('PATCH', `/api/entries/${full.entries[0]._id}`, { lines: lines({ 'Pillow cover': 1 }) }); assert.match(locked.data.error, /already on a bill/);
  // the hotel opens its link without a login, and nothing else
  const anon = client(); const pub = await anon.call('GET', new URL(full.link).pathname); assert.equal(pub.status, 200); assert.match(pub.data.toString(), /upi:\/\/pay/); assert.equal((await anon.call('GET', `/api/bills/${b._id}`)).status, 401); assert.equal((await anon.call('GET', '/b/aaaaaaaaaaaaaaaaaaaaaa')).status, 404);
  const linen = (await O.get(`/api/hotels/${grand._id}`)).linen; assert.deepEqual(linen.map((l) => [l.name, l.qty]), [['Pillow cover', n * 2]]);
});
test('a daily hotel gets a cash bill without GST, marked collected', async () => {
  await L.post('/api/entries', { kind: 'in', hotel: inn._id, lines: lines({ 'Bed sheet, single': 30, 'Bath towel': 10 }) }); const s = await L.post('/api/entries', { kind: 'out', hotel: inn._id, lines: lines({ 'Bed sheet, single': 30, 'Bath towel': 10 }) }); assert.match(s.no, /^DS-/);
  let g = (await O.get('/api/dashboard')).cashBills; assert.equal(g.length, 1); assert.deepEqual(g[0].missing, ['Bath towel']); assert.match((await O.call('POST', '/api/bills', { hotel: inn._id })).data.error, /Set the rate for: Bath towel/);
  await O.put(`/api/hotels/${inn._id}/rates`, { rates: [{ item: id('Bed sheet, single'), rate: '15' }, { item: id('Bath towel'), rate: '8.50' }] }); const b = await O.post('/api/bills', { hotel: inn._id }); assert.match(b.no, /^CB\//); assert.equal(b.totalPaise, 53500); assert.equal(b.cgstPaise + b.sgstPaise + b.igstPaise, 0);
  await O.post(`/api/bills/${b._id}/sent`); const p = await O.post('/api/payments', { hotel: inn._id, bill: b._id, amount: '535', mode: 'cash', clientId: 'pay-1' }); assert.equal(p.no, 'RC-0001'); await O.post('/api/payments', { hotel: inn._id, bill: b._id, amount: '535', mode: 'cash', clientId: 'pay-1' });
  assert.equal((await O.get(`/api/bills/${b._id}`)).state, 'collected'); assert.match((await O.call('POST', `/api/bills/${b._id}/cancel`, { reason: 'x' })).data.error, /Money was received/); assert.equal((await O.get('/api/dashboard')).cashToday, 53500);
});
test('payments, TDS and a credit note agree in the ledger, dues and the bill', async () => {
  const [bill] = (await O.get('/api/bills?from=2020-01-01&to=2020-01-02').catch(() => [])).concat((await O.get(`/api/hotels/${grand._id}`)).bills); const before = (await O.get(`/api/hotels/${grand._id}/ledger`)).closing; assert.equal(before, bill.totalPaise + 100000);
  await O.post('/api/payments', { hotel: grand._id, amount: '5000', tds: '100', mode: 'bank', ref: 'NEFT1' }); const c = await O.post(`/api/bills/${bill._id}/credit`, { amount: '200', reason: 'Two sheets lost' }); assert.equal(c.totalPaise, 23600);
  const l = await O.get(`/api/hotels/${grand._id}/ledger`); assert.equal(l.closing, before - 510000 - 23600); const h = await O.get(`/api/hotels/${grand._id}`); assert.equal(h.balancePaise, l.closing); assert.equal(h.openingDuePaise, 0, 'oldest first'); assert.equal((await O.get('/api/dues')).total, l.closing); assert.equal((await O.call('POST', `/api/bills/${bill._id}/credit`, { amount: '9999999', reason: 'x' })).status, 400);
  for (const f of ['pdf', 'csv']) assert.equal((await O.call('GET', `/api/hotels/${grand._id}/ledger.${f}`)).status, 200); const g = await O.get(`/api/reports/gst?month=${PM}`); assert.equal(g.docs.total, 1); assert.equal(g.output, bill.totalPaise && g.bills[0].cgstPaise * 2);
});
test('a cancelled bill gives its challans back, and its number is never used again', async () => {
  await O.post('/api/entries', { kind: 'in', hotel: inn._id, lines: lines({ 'Bed sheet, single': 5 }) }); await O.post('/api/entries', { kind: 'out', hotel: inn._id, lines: lines({ 'Bed sheet, single': 5 }) }); const b = await O.post('/api/bills', { hotel: inn._id }); await O.post(`/api/bills/${b._id}/cancel`, { reason: 'Wrong count' }); const again = await O.post('/api/bills', { hotel: inn._id }); assert.notEqual(again.no, b.no); assert.equal(again.totalPaise, b.totalPaise);
});
test('a new rate can start from a chosen day', async () => {
  const day = addDays(T, -1); await O.post('/api/entries', { kind: 'in', hotel: grand._id, date: day, lines: lines({ 'Bed sheet, single': 10 }) }); for (const d of [day, T]) await O.post('/api/entries', { kind: 'out', hotel: grand._id, date: d, lines: lines({ 'Bed sheet, single': 5 }) });
  await O.put(`/api/hotels/${grand._id}/rates`, { rates: [{ item: id('Bed sheet, single'), rate: '14' }, { item: id('Pillow cover'), rate: '5' }], applyFrom: T }); const d = await O.post('/api/bills/draft', { hotel: grand._id, to: T }); assert.deepEqual(d.lines.map((l) => l.ratePaise), [1200, 1400]);
});
test('raw materials, salary, rent and EB reach stock, cash book and profit', async () => {
  await O.patch('/api/settings', { books: { startDate: addDays(T, -1), openingCash: '20000', openingBank: '0' }, fixed: [{ category: 'rent', amount: '15000', dueDay: 1 }] }); assert.equal((await O.get('/api/dashboard')).fixed.length, 1);
  const sup = await O.post('/api/suppliers', { name: 'Sri Chemicals' }); const [m] = (await O.get('/api/stock')).filter((x) => x.name === 'Detergent'); const x = await O.post('/api/expenses', { category: 'material', supplier: sup._id, billNo: '77', lines: [{ material: m._id, qty: '50', amount: '4000' }], gst: '720', paid: '2000', mode: 'cash' }); assert.equal(x.totalPaise, 472000);
  assert.match((await O.call('POST', `/api/expenses/${x._id}/pay`, { amount: '9999', mode: 'cash' })).data.error, /Only/); await O.post(`/api/expenses/${x._id}/pay`, { amount: '2720', mode: 'upi' }); await O.post('/api/stock/use', { material: m._id, qty: '12.5' }); assert.equal((await O.get('/api/stock')).find((s) => s.name === 'Detergent').left, 37.5); assert.equal((await O.call('POST', '/api/stock/use', { material: m._id, qty: '99' })).status, 400);
  const w = await O.post('/api/workers', { name: 'Kumar', work: 'Ironing', wage: 'monthly', rate: '15000' }); await O.put(`/api/attendance/${T}`, { marks: { [w._id]: 'A' } }); await O.post('/api/expenses', { category: 'salary', worker: w._id, payKind: 'advance', amount: '1000', mode: 'cash' });
  const s = (await O.get('/api/salary')).list[0]; assert.equal(s.absent, 1); assert.equal(s.leftPaise, s.earnedPaise - 100000); await O.post('/api/expenses', { category: 'rent', amount: '15000', mode: 'bank' }); await O.post('/api/expenses', { category: 'eb', amount: '3200', mode: 'upi' }); assert.equal((await O.get('/api/dashboard')).fixed.length, 0);
  await O.post('/api/cash-entries', { type: 'deposit', amount: '5000', note: 'SBI' }); const c = await O.get(`/api/cashbook?from=${addDays(T, -1)}&to=${T}`); assert.equal(c.closing.cash, money('20000') + 53500 - 200000 - 100000 - 500000); const p = await O.get(`/api/reports/profit?from=${monthOf(T)}-01&to=${T}`); assert.deepEqual(p.costs.map((k) => k.key), ['material', 'salary', 'rent', 'eb']); assert.equal(p.costTotal, 400000 + 100000 + 1500000 + 320000); assert.equal(p.profit, p.sales - p.costTotal);
});
test('reports, downloads, activity and backup', async () => {
  const r = await O.get(`/api/reports/linen?from=${PM}-01&to=${monthEnd(PM)}&hotel=${grand._id}`); const pc = r.list.find((x) => x.item === 'Pillow cover'); assert.equal(pc.closing, pc.in - pc.out); await O.get(`/api/reports/register?hotel=${grand._id}&month=${PM}`);
  for (const p of [`/api/export/month.xlsx?month=${PM}`, `/api/hotels/${grand._id}/month.xlsx?month=${PM}`]) assert.equal((await O.call('GET', p)).data.subarray(0, 2).toString(), 'PK'); assert.match((await O.call('GET', `/api/reports/gst.csv?month=${PM}`)).data.toString(), /WC\//);
  const b = (await O.call('GET', '/api/export/backup.json')).data; assert.equal(b.complete, true); assert.equal(b.hotels.length, 2); assert.doesNotMatch(JSON.stringify(b.users), /pinKey/); assert.equal(b.settings.secret, undefined); const a = await O.get('/api/activity'); assert.ok(a.some((x) => x.action === 'Backup downloaded')); assert.doesNotMatch(JSON.stringify(a), /2580|4321/); assert.equal((await O.get('/api/activity/check')).ok, true);
});
test('nightly copy: made by itself, checked, listed, downloadable, and the outside key works only as itself', async () => {
  for (let i = 0; i < 60 && !(await (await fetch(`${URL_}/healthz`)).json()).copied; i++) await new Promise((r) => setTimeout(r, 200));
  const first = await O.get('/api/backups'); assert.equal(first.list.length, 1); assert.equal(first.list[0].why, ''); assert.equal(first.key, false);
  const c = await O.post('/api/backups', {}); assert.ok(c.counts.bills > 0); const d = (await O.call('GET', `/api/backups/${encodeURIComponent(c._id)}.json`)).data; assert.equal(d.complete, true); assert.equal(d.bills.length, c.counts.bills); assert.doesNotMatch(JSON.stringify(d.users), /pinKey/);
  assert.equal((await L.call('GET', '/api/backups')).status, 403); assert.equal((await O.call('POST', '/api/backup-key', { pin: '0000' })).status, 400); const { key } = await O.post('/api/backup-key', { pin: '4321' });
  const by = (k, p = '/api/export/backup.json') => fetch(URL_ + p, { headers: { authorization: `Bearer ${k}` } }); assert.equal((await by('x'.repeat(43))).status, 401); assert.equal((await by(key, '/api/hotels')).status, 401); const ok = await by(key); assert.equal(ok.status, 200); const t = await ok.text(); assert.equal(JSON.parse(t).complete, true); assert.doesNotMatch(t, /backupKeyHash|"secret"/);
  const s = await O.get('/api/settings'); assert.equal(s.backupKeyHash, undefined); assert.equal(s.secret, undefined); assert.ok((await O.get('/api/backups')).outsideAt); assert.equal(JSON.stringify(await O.get('/api/activity')).includes(key), false);
});
test('items: own types, order, and delete only when never used', async () => {
  const L0 = await O.get('/api/items'); assert.equal(L0.find((i) => i.name === 'Pillow cover').group, 'Bedroom'); const it = await O.post('/api/items', { name: 'Sofa cover', group: 'Lobby', rate: '25' }); assert.equal(it.group, 'Lobby');
  const ids = (await O.get('/api/items')).map((i) => i._id); assert.equal((await O.call('PUT', '/api/items-order', { ids: [it._id, ...ids.filter((x) => x !== it._id)] })).status, 200); assert.equal((await O.get('/api/boot')).items[0].name, 'Sofa cover'); assert.equal((await O.call('PUT', '/api/items-order', { ids: ids.slice(1) })).status, 409);
  await O.call('PATCH', '/api/item-types', { from: 'Lobby', to: 'Front office' }); assert.equal((await O.get('/api/items'))[0].group, 'Front office');
  const used = (await O.get('/api/items')).find((i) => i.used); assert.equal((await O.call('DELETE', `/api/items/${used._id}`)).status, 409); assert.equal((await L.call('DELETE', `/api/items/${it._id}`)).status, 403); assert.equal((await O.call('DELETE', `/api/items/${it._id}`)).status, 200); assert.ok(!(await O.get('/api/items')).some((i) => i.name === 'Sofa cover'));
});
test('each phone app takes its own people only', async () => {
  const X = client(); assert.equal((await X.call('POST', '/api/login', { pin: '4321', app: 'staff' })).status, 403); assert.equal((await X.get('/api/session')).user, null); assert.equal((await X.call('POST', '/api/login', { pin: '2580', app: 'owner' })).status, 403); assert.equal((await X.call('POST', '/api/login', { pin: '4321', app: 'owner' })).status, 200);
  const p = await fetch(`${URL_}/get`); assert.equal(p.status, 200); assert.match(await p.text(), /staff\.apk[\s\S]*owner\.apk/); assert.deepEqual((await (await fetch(`${URL_}/.well-known/assetlinks.json`)).json()).map((x) => x.target.package_name), ['com.washbae.commercial', 'com.washbae.commercial.staff', 'com.washbae.commercial.owner']);
});
test('switching a labour login off works at once; a fresh start keeps the setup', async () => {
  await O.patch(`/api/users/${labour._id}`, { active: false }); assert.equal((await L.call('GET', '/api/boot')).status, 401); assert.equal((await O.call('POST', '/api/fresh-start', { confirm: 'START FRESH', pin: '0000' })).status, 400); await O.post('/api/fresh-start', { confirm: 'START FRESH', pin: '4321' });
  const h = await O.get('/api/hotels'); assert.equal(h.length, 2); assert.equal((await O.get('/api/bills/todo')).list.length, 0); assert.equal((await O.post('/api/entries', { kind: 'in', hotel: inn._id, lines: lines({ 'Bed sheet, single': 1 }) })).no, 'IN-0001'); assert.equal((await O.call('POST', '/api/fresh-start', { confirm: 'START FRESH', pin: '4321' })).status, 400);
});
