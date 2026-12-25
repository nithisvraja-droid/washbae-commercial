// Excel files: the month sheet of a hotel (what used to be typed in by hand) and the month's accounts for the auditor.
import ExcelJS from 'exceljs';
import { addDays, showDay, categoryName, MODE_NAME, q2 } from './core.js';
const rs = (p) => (p || 0) / 100; const MONEY = '#,##0.00';
const col = (i) => { let s = ''; for (; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
function top(ws, title, sub) { ws.addRow([title]).font = { bold: true, size: 14 }; ws.addRow([sub]).font = { color: { argb: 'FF6F675C' } }; ws.addRow([]); }
const header = (row) => row.eachCell((c) => { c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F3E8' } }; c.border = { bottom: { style: 'thin', color: { argb: 'FFC6A15B' } } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
const safe = (s) => String(s).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);

/** Days down, items across, with live totals: change a count in Excel and the amounts follow. */
export function daySheet(wb, name, title, entries, from, to) {
  const ws = wb.addWorksheet(safe(name), { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] }); top(ws, title, `${showDay(from)} to ${showDay(to)}`);
  const cols = []; // one column per item and rate, as on the bill
  for (const e of entries) if (!e.noCharge) for (const l of e.lines) { const k = `${l.item}|${l.ratePaise}`; if (!cols.some((c) => c.k === k)) cols.push({ k, ...l }); }
  cols.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  header(ws.addRow(['Date', 'Challan', ...cols.map((c) => c.name)])); const first = ws.rowCount + 1;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const list = entries.filter((e) => e.date === d && !e.noCharge);
    ws.addRow([showDay(d), list.map((e) => e.no).join(', '), ...cols.map((c) => q2(list.reduce((t, e) => t + e.lines.filter((l) => `${l.item}|${l.ratePaise}` === c.k).reduce((n, l) => n + l.qty, 0), 0)) || null)]);
  }
  const last = ws.rowCount; const at = (i) => col(i + 3);
  const tot = ws.addRow(['Total', '', ...cols.map((c, i) => ({ formula: `SUM(${at(i)}${first}:${at(i)}${last})` }))]); tot.font = { bold: true };
  const rate = ws.addRow(['Rate', '', ...cols.map((c) => (c.ratePaise == null ? null : rs(c.ratePaise)))]); const am = ws.addRow(['Amount', '', ...cols.map((c, i) => ({ formula: `${at(i)}${tot.number}*${at(i)}${rate.number}` }))]);
  [rate, am].forEach((r) => { r.numFmt = MONEY; }); am.font = { bold: true };
  if (cols.length) { const g = ws.addRow(['Total before GST', '', { formula: `SUM(${at(0)}${am.number}:${at(cols.length - 1)}${am.number})` }]); g.font = { bold: true }; g.numFmt = MONEY; }
  ws.getColumn(1).width = 16; ws.getColumn(2).width = 18; cols.forEach((c, i) => { ws.getColumn(i + 3).width = 12; }); return ws;
}
function list(wb, name, title, sub, cols, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] }); top(ws, title, sub); header(ws.addRow(cols.map((c) => c[0])));
  const first = ws.rowCount + 1; rows.forEach((r) => ws.addRow(cols.map((c) => c[1](r) ?? '')));
  if (rows.length) ws.addRow(cols.map((c, i) => (i === 0 ? 'Total' : c[2] ? { formula: `SUM(${col(i + 1)}${first}:${col(i + 1)}${ws.rowCount})` } : ''))).font = { bold: true };
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c[3] || 14; if (c[2]) ws.getColumn(i + 1).numFmt = MONEY; });
}
export const book = () => { const wb = new ExcelJS.Workbook(); wb.creator = 'Washbae Commercial'; return wb; };
export async function monthBook({ label, bills, payments, credits, expenses, dues }) {
  const wb = book();
  list(wb, 'Bills', 'Bills', label, [['Date', (b) => showDay(b.date)], ['Bill no.', (b) => b.no, 0, 18], ['Type', (b) => (b.kind === 'gst' ? 'GST' : 'Cash')], ['Hotel', (b) => b.party.name, 0, 28], ['GSTIN', (b) => b.party.gstin, 0, 19], ['Taxable', (b) => rs(b.void?.at ? 0 : b.taxablePaise), 1], ['GST %', (b) => b.gstRate], ['CGST', (b) => rs(b.void?.at ? 0 : b.cgstPaise), 1], ['SGST', (b) => rs(b.void?.at ? 0 : b.sgstPaise), 1], ['IGST', (b) => rs(b.void?.at ? 0 : b.igstPaise), 1], ['Total', (b) => rs(b.void?.at ? 0 : b.totalPaise), 1], ['Status', (b) => (b.void?.at ? 'Cancelled' : 'Issued')]], bills);
  list(wb, 'Credit notes', 'Credit notes', label, [['Date', (c) => showDay(c.date)], ['No.', (c) => c.no, 0, 18], ['Hotel', (c) => c.hotelName, 0, 28], ['Against bill', (c) => c.billNo, 0, 18], ['Reason', (c) => c.reason, 0, 28], ['Taxable', (c) => rs(c.taxablePaise), 1], ['GST', (c) => rs(c.cgstPaise + c.sgstPaise + c.igstPaise), 1], ['Total', (c) => rs(c.totalPaise), 1]], credits);
  list(wb, 'Receipts', 'Money received', label, [['Date', (p) => showDay(p.date)], ['Receipt', (p) => p.no], ['Hotel', (p) => p.hotelName, 0, 28], ['Mode', (p) => MODE_NAME[p.mode]], ['Reference', (p) => p.ref, 0, 20], ['Amount', (p) => rs(p.amountPaise), 1], ['TDS', (p) => rs(p.tdsPaise), 1]], payments);
  list(wb, 'Expenses', 'Expenses', label, [['Date', (x) => showDay(x.date)], ['No.', (x) => x.no], ['Type', (x) => categoryName(x.category), 0, 20], ['Details', (x) => [x.workerName, x.detail, x.lines?.map((l) => l.name).join(', ')].filter(Boolean).join(', '), 0, 36], ['Supplier', (x) => x.supplierName, 0, 24], ['Bill no.', (x) => x.billNo], ['Taxable', (x) => rs(x.taxablePaise), 1], ['GST', (x) => rs(x.gstPaise), 1], ['Total', (x) => rs(x.totalPaise), 1], ['Paid', (x) => rs(x.payments.reduce((t, p) => t + p.amountPaise, 0)), 1]], expenses);
  list(wb, 'Dues', 'What hotels owe today', '', [['Hotel', (d) => d.hotel.name, 0, 30], ['Unpaid bills', (d) => d.bills.filter((b) => b.balancePaise > 0).length], ['To receive', (d) => rs(d.duePaise), 1], ['Late', (d) => rs(d.latePaise), 1], ['Advance', (d) => rs(d.advancePaise), 1]], dues);
  return wb;
}
