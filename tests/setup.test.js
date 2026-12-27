// A prepared list of hotels, and items without a fixed rate, through the real server. On GitHub this runs on a real MongoDB, elsewhere on data in memory.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { addDays, addMonths, monthEnd, monthOf, today, daysInMonth, money } from '../server/core.js';
const PORT = 4312, URL_ = `http://127.0.0.1:${PORT}`; const real = process.env.TEST_MONGODB_URI; let srv;
const client = () => { let cookie = ''; const call = async (method, path, body) => { const r = await fetch(URL_ + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie }, body: body && JSON.stringify(body), redirect: 'manual' }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; const type = r.headers.get('content-type') || ''; return { status: r.status, type, data: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; }; const ok = (m) => async (p, b) => { const r = await call(m, p, b); assert.ok(r.status < 300, `${m} ${p} ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; }; return { call, get: ok('GET'), post: ok('POST'), patch: ok('PATCH'), put: ok('PUT') }; };
const O = client(), L = client(); const T = today(), PM = addMonths(monthOf(T), -1); let items, grand, inn, labour;
before(async () => {
  srv = spawn('node', [...(real ? [] : ['--import', './tests/memdb.mjs']), 'server/index.js'], { env: { ...process.env, PORT, OWNER_PIN: '4321', APP_ENV: 'test', MONGODB_URI: real || 'memory', DB_NAME: `setup_${Date.now()}`, SETUP_ONCE: JSON.stringify({ id: 't1', shop: { address: 'From the list', gstin: '33AADCW7691M1ZO' }, items: [{ name: 'Lobby rug', group: 'Lobby' }, { name: 'pillow  COVER', group: 'X' }, { name: 'Table spread', was: 'Table cloth', group: 'Dining' }], hotels: [{ name: 'Listed Hotel', type: 'monthly', rates: { 'Lobby rug': 12.5 } }] })}, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 100; i++) { try { if ((await (await fetch(`${URL_}/healthz`)).json()).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  await O.post('/api/login', { pin: '4321' });
});
after(() => srv?.kill());
test('guest laundry: pieces are counted, the amount is typed on the bill', async () => {
  const it = await O.post('/api/items', { name: 'Guest laundry', group: 'Guest', varies: true }); const h = await O.post('/api/hotels', { name: 'Guest Test', type: 'monthly', gstin: '' }); const d1 = `${PM}-05`;
  for (const kind of ['in', 'out']) await O.post('/api/entries', { kind, hotel: h._id, date: d1, lines: [{ item: it._id, qty: '7' }] }); const to = monthEnd(PM); const ask = { hotel: h._id, to };
  const d = await O.post('/api/bills/draft', ask); assert.deepEqual(d.ask.map((x) => [x.name, x.qty, x.amountPaise]), [['Guest laundry', 7, null]]); assert.equal(d.missing.length, 0); assert.match((await O.call('POST', '/api/bills', ask)).data.error, /Type the amount/);
  const amounts = { [it._id]: '1180' }; const e = await O.post('/api/bills/draft', { ...ask, amounts }); assert.equal(e.taxablePaise, 118000); const b = await O.post('/api/bills', { ...ask, amounts, expect: e.totalPaise }); assert.deepEqual(b.lines.map((l) => [l.qty, l.ratePaise ?? null, l.amountPaise]), [[7, null, 118000]]); assert.equal((await O.call('GET', `/api/bills/${b._id}/pdf`)).status, 200); assert.equal((await O.call('GET', `/api/bills/${b._id}/sheet.xlsx`)).status, 200);
});
test('a prepared list is loaded once, and never changes what the owner typed', async () => {
  const s = await O.get('/api/settings'); assert.equal(s.address, 'From the list'); assert.equal((await O.get('/api/items')).filter((i) => i.name === 'Lobby rug').length, 1); const h = (await O.get('/api/hotels')).find((x) => x.name === 'Listed Hotel'); assert.equal((await O.get(`/api/hotels/${h._id}`)).hotel.rates[0].paise, 1250); const names = (await O.get('/api/items')).map((i) => i.name); assert.equal(names[0], 'Lobby rug'); assert.ok(names.includes('Pillow cover') && names.includes('Table spread') && !names.includes('Table cloth') && !names.includes('pillow COVER')); assert.equal((await O.get('/api/backups')).list.filter((b) => b.why === 'before setup').length, 1);
});
test('a monthly hotel without GST: one bill for the month, no GST, with days to pay', async () => {
  const I = await O.get('/api/items'); const it = I.find((i) => i.name === 'Lobby rug'); const h = await O.post('/api/hotels', { name: 'Plain Test', type: 'plain' }); assert.equal(h.type, 'monthly'); assert.equal(h.noGst, true); await O.call('PUT', `/api/hotels/${h._id}/rates`, { rates: [{ item: it._id, rate: '10' }] });
  for (const d of ['05', '20']) for (const kind of ['in', 'out']) await O.post('/api/entries', { kind, hotel: h._id, date: `${PM}-${d}`, lines: [{ item: it._id, qty: '6' }] }); const G = (await O.get('/api/bills/todo')).list.filter((g) => g.name === 'Plain Test'); assert.deepEqual(G.map((g) => [g.kind, g.period, g.deliveries, g.totalPaise]), [['cash', PM, 2, 12000]]);
  const b = await O.post('/api/bills', { hotel: h._id, to: monthEnd(PM) }); assert.equal(b.kind, 'cash'); assert.equal(b.totalPaise, 12000); assert.equal(b.from, `${PM}-01`); assert.ok(b.dueDate > b.date); const back = (await O.call('PATCH', `/api/hotels/${h._id}`, { type: 'monthly' })).data; assert.equal(back.noGst, false);
});
