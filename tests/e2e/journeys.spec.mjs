import { test, expect } from '@playwright/test';
import http from 'node:http';
const uniq = () => `${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 90 + 10)}`;
const login = async (page, pin) => { await page.goto('/'); await page.locator('#pin').fill(pin); await page.getByRole('button', { name: 'Log in' }).click(); await expect(page.locator('#nav')).toBeVisible(); };
const owner = async (playwright, baseURL) => { const r = await playwright.request.newContext({ baseURL }); expect((await r.post('/api/login', { data: { pin: '4321' } })).ok()).toBeTruthy(); r.make = async (p, data, m = 'post') => { const x = await r[m](p, { data }); expect(x.ok(), await x.text()).toBeTruthy(); return x.json(); }; r.read = async (p) => { const x = await r.get(p); expect(x.ok(), await x.text()).toBeTruthy(); return x.json(); }; return r; };
const newPin = () => String(20000000 + Math.floor(Math.random() * 70000000));
async function hotelWith(o, type, rates) { const items = await o.read('/api/items'); const h = await o.make('/api/hotels', { name: `${type === 'daily' ? 'Lodge' : 'Hotel'} ${uniq()}`, type, phone: '9876543210' }); await o.make(`/api/hotels/${h._id}/rates`, { rates: Object.entries(rates).map(([n, rate]) => ({ item: items.find((i) => i.name === n)._id, rate: String(rate) })) }, 'put'); return h; }
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

test('the owner sets up a hotel; labour enters pickup and delivery; the owner bills, sends and collects', async ({ page, browser, playwright, baseURL }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); const name = `Lodge ${uniq()}`, pin = newPin(); const o = await owner(playwright, baseURL);
  await login(page, '4321'); await page.goto('/#/hotels'); await page.getByRole('button', { name: 'Add a hotel' }).click(); const d = page.getByRole('dialog'); await d.locator('[name=name]').fill(name); await d.getByText('Daily cash bill').click(); await d.locator('[name=phone]').fill('98765 43210'); await d.getByRole('button', { name: 'Add and set rates' }).click();
  await page.getByLabel(/Bed sheet, single/).fill('15'); await page.getByLabel(/^Pillow cover/).fill('6.50'); await page.getByRole('button', { name: 'Save rates' }).click(); await expect(page.locator('.toast')).toContainText('Rates saved');
  await o.make('/api/users', { name: 'Kumar', pin });

  const ctx = await browser.newContext(); const lab = await ctx.newPage(); await login(lab, pin); await expect(lab.getByText('Hello, Kumar')).toBeVisible(); await expect(lab.locator('#nav')).not.toContainText('Bills');
  await lab.locator('.big', { hasText: 'Inward' }).click(); if (await lab.locator('#hq').isVisible()) await lab.locator('#hq').fill(name); await lab.locator('.picks .o', { hasText: name }).click(); const row = (n) => lab.locator('.cr', { hasText: n }); await row('Bed sheet, single').locator('[data-q]').fill('10'); await row('Pillow cover').locator('[data-q]').fill('20'); await expect(lab.locator('#tot')).toHaveText('30 pc'); await lab.locator('#save').click(); await expect(lab.locator('.done')).toContainText(/Saved: IN-\d{4}/); await expect(lab.locator('.done a.wa')).toHaveAttribute('href', /wa\.me\/919?876543210|wa\.me\/919876543210/);
  // The inward waits in Outward, already filled in. One item is held back, the rest goes, then the balance with one press.
  await lab.goto('/#/out'); const card = lab.locator('.wait', { hasText: name }); await expect(card).toContainText('30 pc'); await card.getByRole('link', { name: 'Send some' }).click(); await expect(row('Bed sheet, single').locator('[data-q]')).toHaveValue('10'); await expect(lab.locator('#tots')).toHaveText('Nothing stays behind');
  await row('Bed sheet, single').locator('[data-q]').fill('11'); await lab.locator('#save').click(); await expect(lab.locator('.toast')).toContainText('only 10 left from IN-'); await row('Bed sheet, single').locator('[data-q]').fill('4'); await expect(row('Bed sheet, single').locator('.bal')).toHaveText('6'); await expect(lab.locator('#tots')).toHaveText('6 pc stay with us');
  const sig = lab.locator('#sig'); await sig.scrollIntoViewIfNeeded(); const b = await sig.boundingBox(); await sig.dispatchEvent('pointerdown', { pointerId: 1, clientX: b.x + 20, clientY: b.y + 40 }).catch(() => {}); await lab.locator('[name=person]').fill('Ravi'); await lab.locator('#save').click(); await expect(lab.locator('.done')).toContainText(/Sent outward: DS-\d{4}/); await expect(lab.locator('.done')).not.toContainText('₹');
  await lab.goto('/#/out'); await expect(card).toContainText('Part sent'); await card.getByRole('button', { name: 'Send all' }).click(); await lab.getByRole('dialog').getByRole('button', { name: 'Sent outward' }).click(); await expect(lab.locator('.done')).toContainText(/Sent outward: DS-\d{4}/); await lab.goto('/#/out'); await expect(card).toHaveCount(0);
  await lab.goto('/#/bills'); await expect(lab.getByText('What do you want to enter?')).toBeVisible(); await ctx.close();

  await page.goto('/#/bills'); await page.locator('.job', { hasText: name }).click(); await expect(page.locator('.kv.big').first()).toContainText('₹280'); await expect(page.locator('#view')).not.toContainText('CGST'); await page.getByRole('button', { name: 'Make the bill' }).click(); await expect(page.locator('h1')).toHaveText(/^CB\/\d\d-\d\d\/\d{4}$/); await expect(page.locator('#send')).toHaveAttribute('href', /wa\.me/);
  await page.getByRole('button', { name: 'Mark as collected' }).click(); await expect(page.getByRole('dialog').locator('[name=amount]')).toHaveValue('280'); await page.getByRole('dialog').getByRole('button', { name: 'UPI' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await expect(page.getByRole('dialog')).toContainText(/RC-\d{4} saved/); await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await expect(page.locator('.phead .pill')).toHaveText('Collected');
  await page.locator('.phead a', { hasText: name }).click(); await expect(page.locator('#hb')).toContainText('RC-'); expect(errors).toEqual([]);
});

test('a pickup entered without internet waits on the phone and is sent once', async ({ page, context, playwright, baseURL }) => {
  const o = await owner(playwright, baseURL); const h = await hotelWith(o, 'monthly', { 'Bath towel': 9 }); const pin = newPin(); await o.make('/api/users', { name: 'Selvi', pin }); await login(page, pin);
  await page.goto(`/#/in/${h._id}`); await page.locator('[data-q]').first().fill('12'); await context.setOffline(true); await page.locator('#save').click(); await expect(page.locator('.done')).toContainText('Saved on this phone'); await expect(page.locator('#sync')).toContainText('1 entries');
  await context.setOffline(false); await expect(page.locator('#sync')).toBeHidden(); const list = await o.read(`/api/entries?hotel=${h._id}`); expect(list).toHaveLength(1); expect(list[0].pieces).toBe(12); expect(list[0].by.name).toBe('Selvi');
});

test('leaving a page while it loads does not freeze the buttons', async ({ page, playwright, baseURL }) => {
  const o = await owner(playwright, baseURL); const h = await hotelWith(o, 'monthly', { Napkin: 3 }); await login(page, '4321'); await page.goto('/#/people'); await expect(page.locator('h1')).toHaveText('Labour logins');
  // A slow answer to a button on one page, and the person moves on before it arrives.
  await page.route('**/api/settings', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {}); }); await page.goto('/#/settings'); await page.goto('/#/bills'); await page.goto(`/#/hotel/${h._id}/rates`); await page.getByLabel(/^Napkin/).fill('4'); await page.getByRole('button', { name: 'Save rates' }).click(); await expect(page.locator('.toast')).toContainText('Rates saved');
});

test('Tamil for labour, remembered on the phone', async ({ page, playwright, baseURL }) => {
  const o = await owner(playwright, baseURL); const pin = newPin(); await o.make('/api/users', { name: 'Mani', pin }); await login(page, pin); await page.locator('#lang').click(); await expect(page.locator('h1')).toContainText('வணக்கம்'); await page.reload(); await expect(page.locator('h1')).toContainText('வணக்கம்');
});

test('month end: challans become one GST bill, with a PDF the hotel can open', async ({ page, playwright, baseURL }) => {
  const o = await owner(playwright, baseURL); await o.make('/api/settings', { gstin: '33AAPFU0939F1Z2', address: 'Thindal, Erode', upiId: 'washbae@okaxis' }, 'patch'); const h = await hotelWith(o, 'monthly', { 'Bed sheet, double': 16 }); const it = (await o.read('/api/items')).find((i) => i.name === 'Bed sheet, double')._id;
  for (const kind of ['in', 'out', 'in', 'out']) await o.make('/api/entries', { kind, hotel: h._id, date: today(), lines: [{ item: it, qty: 50 }] });
  await login(page, '4321'); await page.goto(`/#/draft/${h._id}/${today()}`); await expect(page.locator('#view')).toContainText('CGST 9%'); await expect(page.locator('.kv.big').first()).toContainText('₹1,888'); await page.getByRole('button', { name: 'Give a discount' }).click(); await page.getByRole('dialog').locator('[name=discount]').fill('100'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.kv.big').first()).toContainText('₹1,770'); await page.getByRole('button', { name: 'Make the bill' }).click(); await expect(page.locator('h1')).toHaveText(/^WC\/\d\d-\d\d\/\d{4}$/);
  const href = decodeURIComponent(await page.locator('#send').getAttribute('href')); const link = href.match(/http\S+\/b\/\S+/)[0]; const anon = await playwright.request.newContext(); const pub = await anon.get(link); expect(await pub.text()).toContain('To pay: ₹1,770'); const pdf = await anon.get(`${link}/pdf`); expect(pdf.headers()['content-type']).toContain('pdf');
});

test('every owner screen opens cleanly and fits the phone', async ({ page, playwright, baseURL }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); const o = await owner(playwright, baseURL); await o.make('/api/expenses', { category: 'eb', amount: '3200', mode: 'upi' }); await o.make('/api/workers', { name: `Worker ${uniq()}`, wage: 'daily', rate: '600' }); await login(page, '4321');
  for (const p of ['today', 'entries', 'bills', 'hotels', 'payments', 'dues', 'expenses', 'salary', 'stock', 'cashbook', 'reports/profit', 'reports/gst', 'reports/linen', 'reports/files', 'items', 'people', 'settings', 'activity', 'more', 'in', 'out']) { await page.goto(`/#/${p}`); await expect(page.locator('#view h1')).toBeVisible(); await expect(page.locator('#view')).not.toContainText('undefined'); await expect(page.locator('#view')).not.toContainText('NaN'); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), p).toBeLessThanOrEqual(1); }
  await page.goto('/#/expenses'); await page.getByRole('button', { name: 'Rent', exact: true }).click(); await page.getByRole('dialog').locator('[name=amount]').fill('18000'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.toast')).toContainText('Expense saved'); await expect(page.locator('#xl')).toContainText('₹18,000');
  await page.goto('/#/salary'); await page.locator('.attrow .seg button', { hasText: 'Half' }).first().click(); await expect(page.locator('#wl')).toContainText('₹300'); expect(errors).toEqual([]);
});

test('backup: a copy is made and checked, and the outside key is shown once', async ({ page }) => {
  await login(page, '4321'); await page.goto('/#/settings'); const card = page.locator('#bkp'); await card.getByRole('button', { name: 'Copy now' }).click(); await expect(page.locator('.toast')).toContainText('Copy made and checked'); await expect(card).toContainText('Last copy');
  await card.getByRole('button', { name: /Set up|New key/ }).click(); await page.getByRole('dialog').locator('[name=pin]').fill('4321'); await page.getByRole('button', { name: 'Make the key' }).click(); await expect(page.locator('#thekey')).toHaveText(/^[\w-]{43}$/); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await expect(card).toContainText('The key is made'); await expect(card.getByRole('button', { name: 'New key' })).toBeVisible();
});

// Stands in front of the real server the way the free host does: awake, asleep behind its own "loading" page, or holding every
// request until the server is up. Held requests are delivered on waking, even those the phone has given up on.
async function host(target) {
  const held = []; const s = { mode: 'awake' }; const srv = http.createServer((q, r) => {
    if (s.mode === 'loading') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<title>Application loading</title><h1>APPLICATION LOADING</h1>'); }
    const parts = []; q.on('data', (d) => parts.push(d)); q.on('error', () => {}); q.on('end', () => {
      const pass = () => { const x = http.request(target + q.url, { method: q.method, headers: q.headers }, (a) => { if (!r.destroyed) r.writeHead(a.statusCode, a.headers); a.pipe(r); }); x.on('error', () => r.destroy()); x.end(Buffer.concat(parts)); };
      if (s.mode === 'holding') held.push(pass); else pass();
    }); return undefined;
  }); await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); }); s.url = `http://127.0.0.1:${srv.address().port}`; s.wake = () => { s.mode = 'awake'; held.splice(0).forEach((f) => f()); return held.length; }; s.close = () => { srv.closeAllConnections(); srv.close(); }; return s;
}
for (const asleep of ['loading', 'holding']) test(`the server is asleep (${asleep}): the app opens from the phone, keeps the entries, and sends each once`, async ({ page, playwright, baseURL }) => {
  test.setTimeout(150_000);
  const o = await owner(playwright, baseURL); const h = await hotelWith(o, 'monthly', { 'Bath towel': 9 }); const pin = newPin(); await o.make('/api/users', { name: 'Mani', pin }); const s = await host(baseURL);
  try {
    await page.goto(s.url); await page.locator('#pin').fill(pin); await page.getByRole('button', { name: 'Log in' }).click(); await expect(page.getByText('Hello, Mani')).toBeVisible();
    await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise((x) => setTimeout(x, 100)); }); await page.reload(); await expect(page.getByText('Hello, Mani')).toBeVisible();
    s.mode = asleep; const t0 = Date.now(); await page.goto(`${s.url}/?x=${asleep}`).catch(() => {}); await page.goto(s.url); await expect(page.getByText('Hello, Mani')).toBeVisible({ timeout: 20000 }); expect(Date.now() - t0).toBeLessThan(20000); await expect(page.getByText('APPLICATION LOADING')).toHaveCount(0);
    for (const [kind, n] of [['in', '12'], ['out', '5']]) { await page.goto(`${s.url}/#/${kind}/${h._id}`); await page.locator('[data-q]').first().fill(n); await page.locator('#save').click(); await expect(page.locator('.done')).toContainText('Saved on this phone', { timeout: 20000 }); }
    expect(await o.read(`/api/entries?hotel=${h._id}`)).toHaveLength(0); s.wake(); if (asleep === 'loading') await page.reload();
    const read = async () => (await o.read(`/api/entries?hotel=${h._id}`)).map((e) => `${e.kind} ${e.pieces}`).sort(); await expect.poll(read, { timeout: 45000 }).toEqual(['in 12', 'out 5']); await expect(page.locator('#sync')).toBeHidden(); await page.goto(`${s.url}/#/`); await page.reload(); await expect(page.locator('#mine .o')).toHaveCount(2); expect(await read()).toEqual(['in 12', 'out 5']);
  } finally { await page.close(); s.close(); }
});

test('the owner adds an item with a new type, renames the type, moves it and deletes it', async ({ page }) => {
  const nm = `Sofa ${uniq()}`, ty = `Lobby ${uniq()}`; const d = page.getByRole('dialog').last(); await login(page, '4321'); await page.goto('/#/items'); await page.getByRole('button', { name: 'Add an item', exact: true }).click(); await d.locator('[name=name]').fill(nm); await d.locator('[name=group]').fill(ty); await d.locator('[name=rate]').fill('25'); await d.getByRole('button', { name: 'Save' }).click();
  const card = page.locator('#il .card', { hasText: nm }); await expect(card).toContainText(ty); await card.getByRole('button', { name: 'Rename type' }).click(); await d.locator('[name=to]').fill(`${ty} two`); await d.getByRole('button', { name: 'Save' }).click(); await expect(card).toContainText(`${ty} two`);
  await page.getByRole('button', { name: 'Change order' }).click(); await card.getByRole('button', { name: 'Move this type up' }).click(); await page.getByRole('button', { name: 'Save this order' }).click(); await expect(page.locator('.toast')).toContainText('Order saved'); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await card.getByText(nm).click(); await page.locator('#del').click(); await d.getByRole('button', { name: 'Delete' }).click(); await expect(page.getByText(nm)).toHaveCount(0);
});

test('the staff app and the owner app each open only for their own people', async ({ page, playwright, baseURL }) => {
  const o = await owner(playwright, baseURL); const pin = newPin(); await o.make('/api/users', { name: 'Selvi', pin }); const enter = async (p) => { await page.locator('#pin').fill(p); await page.getByRole('button', { name: 'Log in' }).click(); };
  await page.goto('/?app=staff'); await expect(page.getByRole('heading', { name: 'Washbae Staff' })).toBeVisible(); await enter('4321'); await expect(page.locator('#err')).toContainText('staff app'); await page.locator('[data-l=ta]').click(); await enter(pin); await expect(page.locator('.big').first()).toContainText('பிக்கப்');
  await page.goto('/?app=owner'); await expect(page.getByRole('heading', { name: 'Washbae Owner' })).toBeVisible(); await enter(pin); await expect(page.locator('#err')).toContainText('owner app'); await enter('4321'); await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible(); await page.goto('/?app=owner#/dues'); await expect(page.getByRole('heading', { name: 'Dues' })).toBeVisible();
});
