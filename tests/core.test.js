import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../server/core.js';

test('days, months and the financial year', () => {
  assert.equal(C.today(new Date('2026-12-31T19:00:00Z')), '2027-01-01'); // already the next day in India
  assert.equal(C.monthEnd('2028-02'), '2028-02-29'); assert.equal(C.addMonths('2026-12', 1), '2027-01'); assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.finYear('2027-03-31'), '26-27'); assert.equal(C.finYear('2027-04-01'), '27-28');
  assert.throws(() => C.day('2026-02-30')); assert.ok(`WC/${C.finYear('2026-12-01')}/0001`.length <= 16);
});
test('money and counts are read strictly', () => {
  assert.equal(C.money('1,250.50'), 125050); assert.throws(() => C.money('0')); assert.throws(() => C.money('-5')); assert.throws(() => C.money('12.345')); assert.equal(C.optMoney(''), 0); assert.equal(C.optMoney('0'), 0);
  assert.equal(C.qty('12', 'pc', 'x'), 12); assert.throws(() => C.qty('1.5', 'pc', 'x')); assert.equal(C.qty('1.5', 'kg', 'x'), 1.5); assert.equal(C.qty('', 'pc', 'x'), 0);
});
test('GSTIN check digit', () => { assert.equal(C.gstin('27aapfu0939f1zv'), '27AAPFU0939F1ZV'); assert.throws(() => C.gstin('27AAPFU0939F1ZW'), /typing mistake/); assert.throws(() => C.gstin('123')); });
test('amount in words, the Indian way', () => {
  assert.equal(C.inWords(12345600), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only'); assert.equal(C.inWords(1050), 'Rupees Ten and Fifty Paise Only'); assert.equal(C.inWords(2500000000), 'Rupees Two Crore Fifty Lakh Only');
});
const line = (item, qty, ratePaise, sort = 1) => ({ item, name: item, unit: 'pc', qty, ratePaise, sort });
test('30 days of deliveries become one line per item and rate', () => {
  const { lines, missing } = C.billLines([{ lines: [line('sheet', 10, 1200), line('cover', 20, 500, 2)] }, { lines: [line('sheet', 15, 1200), line('sheet2', 3, null)] }, { lines: [line('sheet', 5, 1300)] }]);
  assert.deepEqual(lines.map((l) => [l.name, l.qty, l.ratePaise, l.amountPaise]), [['sheet', 25, 1200, 30000], ['sheet', 5, 1300, 6500], ['cover', 20, 500, 10000]]); assert.deepEqual(missing, ['sheet2']);
});
test('GST is added for GST bills only, split by state, rounded to a rupee', () => {
  const lines = [{ amountPaise: 1234567 }]; const g = C.billTotals({ lines, kind: 'gst', gstRate: 18 });
  assert.equal(g.cgstPaise, 111111); assert.equal(g.cgstPaise, g.sgstPaise); assert.equal(g.totalPaise % 100, 0); assert.equal(g.taxablePaise + g.cgstPaise + g.sgstPaise + g.roundOffPaise, g.totalPaise);
  const i = C.billTotals({ lines, kind: 'gst', gstRate: 18, interState: true }); assert.equal(i.cgstPaise, 0); assert.equal(i.igstPaise, 222222);
  const c = C.billTotals({ lines, kind: 'cash', gstRate: 18 }); assert.equal(c.cgstPaise + c.igstPaise, 0); assert.equal(c.totalPaise, 1234600);
  assert.throws(() => C.billTotals({ lines, kind: 'cash', discountPaise: 9999999 }));
});
test('money settles its own bill first, then the oldest dues', () => {
  const bills = [{ id: 'a', date: '2026-10-31', totalPaise: 1000 }, { id: 'b', date: '2026-11-30', totalPaise: 2000 }];
  let r = C.settle({ openingPaise: 500, bills, receipts: [{ bill: 'b', paise: 2000 }, { paise: 700 }] });
  assert.equal(r.bills.b.state, 'collected'); assert.equal(r.openingDuePaise, 0); assert.equal(r.bills.a.balancePaise, 800); assert.equal(r.bills.a.state, 'part'); assert.equal(r.duePaise, 800);
  r = C.settle({ bills, receipts: [{ bill: 'a', paise: 1500 }] }); assert.equal(r.bills.b.balancePaise, 1500); // the extra goes to the next bill
  r = C.settle({ openingPaise: -300, bills: [], receipts: [] }); assert.equal(r.advancePaise, 300); assert.equal(r.balancePaise, -300);
});
test('the ledger balance always matches what is owed', () => {
  const d = { openingPaise: 500, bills: [{ _id: 1, no: 'WC/1', kind: 'gst', date: '2026-11-30', from: '2026-11-01', to: '2026-11-30', totalPaise: 10000 }], payments: [{ _id: 2, no: 'RC-1', date: '2026-12-05', mode: 'bank', amountPaise: 9000, tdsPaise: 200 }], credits: [{ _id: 3, no: 'CN/1', billNo: 'WC/1', date: '2026-12-02', reason: 'short', totalPaise: 300 }] };
  const l = C.ledger(d); assert.deepEqual(l.rows.map((r) => [r.type, r.balance]), [['bill', 10500], ['credit', 10200], ['payment', 1200], ['tds', 1000]]); assert.equal(l.closing, 1000);
  assert.equal(C.settle({ openingPaise: 500, bills: [{ id: 1, date: '2026-11-30', totalPaise: 10000 }], receipts: [{ paise: 9200 }, { bill: 1, paise: 300 }] }).balancePaise, l.closing);
  const dec = C.ledger(d, '2026-12-03', '2026-12-31'); assert.equal(dec.opening, 10200); assert.equal(dec.closing, 1000); assert.equal(dec.rows.length, 2);
});
test('salary: monthly pay less absence, daily pay for days worked', () => {
  const marks = { '2026-11-01': 'A', '2026-11-02': 'H', '2026-11-03': 'P', '2026-10-31': 'A' };
  assert.equal(C.salary({ wage: 'monthly', ratePaise: 1500000 }, marks, '2026-11').earnedPaise, 1425000); assert.equal(C.salary({ wage: 'daily', ratePaise: 60000 }, marks, '2026-11').earnedPaise, 90000);
});
test('cash book carries balances forward and ignores what is before the books start', () => {
  const moves = [{ date: '2026-11-30', account: 'cash', paise: 999 }, { date: '2026-12-01', account: 'cash', paise: 500 }, { date: '2026-12-02', account: 'cash', paise: -200 }, { date: '2026-12-02', account: 'bank', paise: 200 }];
  const b = C.cashBook({ startDate: '2026-12-01', openingCash: 100, openingBank: 50, moves, from: '2026-12-02', to: '2026-12-02' }); assert.deepEqual(b.opening, { cash: 600, bank: 50 }); assert.deepEqual(b.closing, { cash: 400, bank: 250 }); assert.equal(b.cashOut, 200);
});
test('spreadsheet files cannot carry formulas typed by someone', () => { assert.match(C.csv([['=HYPERLINK("x")', '-5.00']]), /'=HYPERLINK/); assert.match(C.csv([['a', '-5.00']]), /,-5\.00/); });

test('nightly copies: due from 2 in the morning, two weeks and one a month are kept', async () => {
  const { dueDay, toDrop } = await import('../server/backup.js');
  assert.equal(dueDay(new Date('2026-12-25T20:29:00Z')), '2026-12-25'); assert.equal(dueDay(new Date('2026-12-25T20:31:00Z')), '2026-12-26');
  const list = []; for (let d = '2025-01-01'; d <= '2026-12-26'; d = C.addDays(d, 1)) list.push({ _id: d, day: d, at: new Date(d), bytes: 1000 });
  const drop = new Set(toDrop(list, '2026-12-26')); const left = list.filter((b) => !drop.has(b._id)).map((b) => b.day);
  assert.deepEqual(left.slice(-14), list.slice(-14).map((b) => b.day)); assert.ok(left.includes('2026-06-01')); assert.ok(!left.includes('2026-06-02')); assert.ok(!left.includes('2025-11-01')); assert.equal(left.length, 14 + 11 + 1);
  const big = toDrop(list.map((b) => ({ ...b, bytes: 20 * 1024 * 1024 })), '2026-12-26'); assert.equal(list.length - big.length, 3);
});
test("the shop's GSTIN and address given on Render are valid", () => { assert.equal(C.gstin('33AADCW7691M1ZO'), '33AADCW7691M1ZO'); });
test('items stay together by type, in the owner\'s order', () => { assert.deepEqual(C.arrange([{ name: 'C', sort: 3, group: 'X' }, { name: 'A', sort: 1, group: 'X' }, { name: 'B', sort: 2, group: 'Y' }, { name: 'D', sort: 4 }]).map((i) => i.name), ['A', 'C', 'B', 'D']); });
