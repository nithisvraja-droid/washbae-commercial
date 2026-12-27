// Printed papers: delivery challan, GST invoice and cash bill (with the day-wise delivery sheet), hotel statement. A4, made with pdfkit.
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rupees, showDay, inWords, upiLink, q2 } from './core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.join(HERE, 'fonts'); const LOGO = path.join(HERE, '../public/brand/washbae-wordmark.png');
const INK = '#1d1a16', SOFT = '#6f675c', LINE = '#ddd6ca', GOLD = '#87652a', TINT = '#f8f3e8';
const M = 40;
const n = (v) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const amt = (p) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATE = { '33': 'Tamil Nadu (33)', '32': 'Kerala (32)', '29': 'Karnataka (29)', '37': 'Andhra Pradesh (37)', '36': 'Telangana (36)', '34': 'Puducherry (34)', '27': 'Maharashtra (27)' };
function open(out, title) {
  const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: title, Producer: 'Washbae Commercial' } });
  doc.registerFont('r', path.join(FONTS, 'DejaVuSans.ttf')); doc.registerFont('b', path.join(FONTS, 'DejaVuSans-Bold.ttf'));
  doc.pipe(out); return doc;
}
const put = (doc, s, x, y, o = {}) => { doc.font(o.b ? 'b' : 'r').fontSize(o.size || 9).fillColor(o.color || INK).text(String(s ?? ''), x, y, { width: o.w, align: o.align, lineGap: o.gap ?? 1.5, ...(o.one ? { lineBreak: false, ellipsis: true, height: (o.size || 9) + 3 } : {}) }); return doc.y; };
const rule = (doc, y, x1 = M, x2 = doc.page.width - M, color = LINE, w = 0.7) => doc.moveTo(x1, y).lineTo(x2, y).lineWidth(w).strokeColor(color).stroke();
function head(doc, s, title, right) {
  const R = doc.page.width - M;
  try { doc.image(LOGO, M, 34, { height: 34 }); } catch { /* no logo file: the name below is enough */ }
  let y = put(doc, s.shopName, M, 76, { b: 1, size: 11, w: 280 });
  y = put(doc, [s.address, [s.phone && `Ph ${s.phone}`, s.email].filter(Boolean).join('  '), s.gstin && `GSTIN ${s.gstin}`].filter(Boolean).join('\n'), M, y + 2, { size: 8.5, color: SOFT, w: 280 });
  put(doc, title, R - 240, 36, { b: 1, size: 15, w: 240, align: 'right', color: GOLD });
  let ry = 60;
  for (const [k, v] of right) { put(doc, k, R - 240, ry, { size: 8.5, color: SOFT, w: 100 , align: 'right' }); put(doc, v, R - 134, ry, { size: 9, b: 1, w: 134, align: 'right' }); ry += 14.5; }
  y = Math.max(y, ry) + 10; rule(doc, y); return y + 12;
}
function party(doc, label, p, y, w = 270) {
  put(doc, label, M, y, { size: 8, color: SOFT });
  let e = put(doc, p.name, M, y + 12, { b: 1, size: 11, w });
  e = put(doc, [p.contact, p.address, p.phone && `Ph ${p.phone}`, p.gstin && `GSTIN ${p.gstin}`].filter(Boolean).join('\n'), M, e + 1, { size: 9, color: SOFT, w });
  return e;
}
/** Table with a repeated heading; cols [{ t, w, a, f }] where f(row) gives the text. */
function table(doc, cols, rows, y, { size = 9, bottom = 60, sum } = {}) {
  const W = cols.reduce((t, c) => t + c.w, 0);
  const cell = (s, x, yy, c, o = {}) => put(doc, s, x + 5, yy, { size, w: c.w - 10, align: c.a, ...o });
  // Long item names wrap in the heading: "Bed sheet single" and "Bed sheet double" must never look the same.
  const heading = () => {
    doc.font('b').fontSize(size - 0.8); const h = Math.max(...cols.map((c) => doc.heightOfString(c.t, { width: c.w - 10, lineGap: 1.5 }))) + 10;
    doc.rect(M, y, W, h).fill(TINT); let x = M; cols.forEach((c) => { cell(c.t, x, y + 6, c, { size: size - 0.8, color: SOFT, b: 1 }); x += c.w; }); y += h;
  };
  heading();
  const draw = (r, o) => {
    doc.font(o?.b ? 'b' : 'r').fontSize(size);
    const h = Math.max(...cols.map((c) => doc.heightOfString(String((o?.f ? o.f(c) : c.f(r)) ?? ''), { width: c.w - 10, lineGap: 1.5 }))) + 8;
    if (y + h > doc.page.height - bottom) { doc.addPage({ size: 'A4', margin: M, layout: doc.page.layout }); y = M; heading(); }
    let x = M; cols.forEach((c) => { cell(o?.f ? o.f(c) : c.f(r), x, y + 5, c, o); x += c.w; });
    y += h; rule(doc, y, M, M + W, o?.b ? INK : '#ece7df', o?.b ? 0.9 : 0.6);
  };
  rows.forEach((r) => draw(r)); if (sum) draw(null, { b: 1, f: sum });
  return y;
}
function finish(doc, note, stamp) {
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i); const { width, height } = doc.page; doc.page.margins.bottom = 0;
    if (stamp) doc.save().rotate(-28, { origin: [width / 2, height / 2] }).font('b').fontSize(72).fillColor(stamp === 'DRAFT' ? GOLD : '#a54c35').opacity(0.13).text(stamp, 0, height / 2 - 40, { width, align: 'center' }).opacity(1).restore();
    put(doc, note, M, height - 30, { size: 7.5, color: SOFT, w: width - 2 * M - 80 }); put(doc, `Page ${i - start + 1} of ${count}`, width - M - 80, height - 30, { size: 7.5, color: SOFT, w: 80, align: 'right' });
  }
  doc.end();
}

/** Delivery challan. Pieces only: the hotel's staff who sign it do not see rates. */
export function challanPdf(e, hotel, s, out) {
  const isIn = e.kind === 'in'; const doc = open(out, `${e.no} ${e.hotelName}`);
  let y = head(doc, s, isIn ? 'Pickup slip' : e.hotelType === 'daily' ? 'Delivery slip' : 'Delivery challan', [['No.', e.no], ['Date', showDay(e.date)], ...(e.vehicle ? [['Vehicle', e.vehicle]] : [])]);
  y = party(doc, isIn ? 'Collected from' : 'Delivered to', { ...hotel, name: hotel.name || e.hotelName }, y) + 16;
  const dmg = e.lines.some((l) => l.damaged);
  const cols = [{ t: '#', w: 30, f: (l) => e.lines.indexOf(l) + 1 }, { t: 'Item', w: dmg ? 285 : 355, f: (l) => l.name }, ...(dmg ? [{ t: 'Damaged', w: 70, a: 'right', f: (l) => l.damaged || '' }] : []), { t: 'Unit', w: 50, a: 'right', f: (l) => l.unit }, { t: 'Quantity', w: 80, a: 'right', f: (l) => n(l.qty) }];
  const pc = e.lines.reduce((t, l) => t + (l.unit === 'pc' ? l.qty : 0), 0), kg = q2(e.lines.reduce((t, l) => t + (l.unit === 'kg' ? l.qty : 0), 0));
  y = table(doc, cols, e.lines, y, { bottom: 170, sum: (c) => (c.t === 'Item' ? 'Total' : c.t === 'Quantity' ? [pc && `${n(pc)} pc`, kg && `${n(kg)} kg`].filter(Boolean).join('\n') : '') });
  if (e.note) y = put(doc, `Note: ${e.note}`, M, y + 12, { size: 9, w: 515 });
  if (e.noCharge) y = put(doc, 'No charge for this delivery (rewash).', M, y + 8, { size: 9, w: 515 });
  y = Math.max(y + 30, doc.page.height - 160); const R = doc.page.width - M;
  if (e.sign) try { doc.image(Buffer.from(e.sign.split(',')[1], 'base64'), M, y - 6, { fit: [170, 52] }); } catch { /* unreadable signature: leave the line blank to sign by hand */ }
  rule(doc, y + 50, M, M + 190, INK); rule(doc, y + 50, R - 190, R, INK);
  put(doc, `${isIn ? 'Given by' : 'Received by'}${e.person ? `: ${e.person}` : ' (hotel)'}`, M, y + 55, { size: 8.5, color: SOFT }); put(doc, `For ${s.shopName}${e.by?.name ? `: ${e.by.name}` : ''}`, R - 190, y + 55, { size: 8.5, color: SOFT, w: 190, align: 'right' });
  finish(doc, isIn ? 'Pieces are counted again at the laundry.' : 'Please check the count when you receive it.', e.void?.at ? 'CANCELLED' : '');
}

export async function billPdf(b, entries, acc, out, { isDraft = false } = {}) {
  const s = b.shop, gst = b.kind === 'gst'; const doc = open(out, `${b.no || 'Draft'} ${b.party.name}`); const R = doc.page.width - M;
  let y = head(doc, s, gst ? 'Tax invoice' : 'Cash bill', [['No.', b.no || 'Not issued'], ['Date', showDay(b.date)], ...(gst ? [['Period', `${showDay(b.from).replace(/ \d{4}$/, '')} to ${showDay(b.to)}`], ['Due', showDay(b.dueDate)]] : b.from !== b.to ? [['Deliveries', `${showDay(b.from).replace(/ \d{4}$/, '')} to ${showDay(b.to)}`]] : [])]);
  y = party(doc, 'Bill to', b.party, y) + 16;
  const rows = [...b.lines.map((l) => ({ ...l })), ...b.extras.map((x) => ({ name: x.name, amountPaise: x.amountPaise }))];
  const cols = [{ t: '#', w: 26, f: (l) => rows.indexOf(l) + 1 }, { t: 'Description', w: gst ? 199 : 249, f: (l) => l.name }, ...(gst ? [{ t: 'SAC', w: 50, f: () => s.sac }] : []), { t: 'Quantity', w: 80, a: 'right', f: (l) => (l.qty ? `${n(l.qty)} ${l.unit}` : '') }, { t: 'Rate', w: 70, a: 'right', f: (l) => (l.qty && l.ratePaise != null ? amt(l.ratePaise) : '') }, { t: 'Amount', w: 90, a: 'right', f: (l) => amt(l.amountPaise) }];
  y = table(doc, cols, rows, y, { bottom: 90 }) + 12;
  if (y > doc.page.height - 300) { doc.addPage(); y = M; }
  const top = y;
  const sum = (k, v, o = {}) => { put(doc, k, R - 230, y, { size: 9, color: o.b ? INK : SOFT, w: 130, align: 'right', ...o }); put(doc, v, R - 95, y, { size: 9, w: 90, align: 'right', ...o }); y += (o.size || 9) + 7; };
  if (b.discountPaise) { sum('Total', amt(b.grossPaise)); sum('Discount', `− ${amt(b.discountPaise)}`); }
  if (gst) { sum('Taxable value', amt(b.taxablePaise)); if (b.igstPaise) sum(`IGST ${n(b.gstRate)}%`, amt(b.igstPaise)); else { sum(`CGST ${n(b.gstRate / 2)}%`, amt(b.cgstPaise)); sum(`SGST ${n(b.gstRate / 2)}%`, amt(b.sgstPaise)); } }
  if (b.roundOffPaise) sum('Round off', amt(b.roundOffPaise));
  rule(doc, y, R - 230, R, INK, 0.9); y += 7; sum('Bill total', rupees(b.totalPaise), { b: 1, size: 12, one: 1 });
  if (acc && acc.paidPaise > 0) { sum('Received', amt(acc.paidPaise)); sum('To pay', rupees(acc.balancePaise), { b: 1 }); }
  let ly = put(doc, 'Amount in words', M, top, { size: 8, color: SOFT }); ly = put(doc, inWords(b.totalPaise), M, ly + 1, { size: 9, w: 260 });
  if (gst) ly = put(doc, `Place of supply: ${STATE[(b.party.gstin || s.gstin || '').slice(0, 2)] || `State code ${(b.party.gstin || s.gstin || '33').slice(0, 2)}`}. Reverse charge: No.`, M, ly + 6, { size: 8, color: SOFT, w: 260 });
  if (b.note) ly = put(doc, `Note: ${b.note}`, M, ly + 6, { size: 9, w: 260 });
  const due = acc ? acc.balancePaise : b.totalPaise;
  if (s.bank) { ly = put(doc, 'Bank details', M, ly + 10, { size: 8, color: SOFT }); ly = put(doc, s.bank, M, ly + 1, { size: 9, w: 260 }); }
  if (s.upiId && due > 0 && !b.void?.at && !isDraft) {
    const png = await QRCode.toBuffer(upiLink(s.upiId, s.shopName, due, b.no), { margin: 0, width: 240 });
    doc.image(png, M, ly + 12, { width: 82 }); put(doc, `Scan to pay ${rupees(due)}\nUPI: ${s.upiId}`, M + 94, ly + 36, { size: 8.5, color: SOFT, w: 180 }); ly += 98;
  }
  y = Math.max(y, ly) + 16;
  if (s.terms && gst) y = put(doc, s.terms, M, y, { size: 8, color: SOFT, w: 300 });
  const sy = Math.max(y, Math.min(doc.page.height - 100, y + 24));
  put(doc, `For ${s.shopName}`, R - 200, sy - 14, { size: 9, w: 200, align: 'right' }); put(doc, 'Authorised signatory', R - 200, sy + 26, { size: 8.5, color: SOFT, w: 200, align: 'right' });
  if (entries?.length && (gst || entries.length > 1)) daySheet(doc, b, entries);
  finish(doc, gst ? 'This is a computer-generated tax invoice.' : 'This is a computer-generated cash bill.', b.void?.at ? 'CANCELLED' : isDraft ? 'DRAFT' : '');
}
/** What used to be the notebook: every delivery of the month, item by item, so the hotel can check the bill. */
function daySheet(doc, b, entries) {
  const items = []; entries.forEach((e) => e.lines.forEach((l) => { if (!items.some((i) => String(i.item) === String(l.item))) items.push(l); })); items.sort((a, c) => (a.sort ?? 0) - (c.sort ?? 0));
  const tall = items.length <= 6; // a whole month fits on one upright page
  for (let i = 0; i < items.length; i += 9) {
    const part = items.slice(i, i + 9);
    doc.addPage({ size: 'A4', margin: M, layout: tall ? 'portrait' : 'landscape' });
    put(doc, 'Day-wise deliveries', M, M, { b: 1, size: 13 }); put(doc, `${b.party.name}, ${showDay(b.from)} to ${showDay(b.to)}${b.no ? `, bill ${b.no}` : ''}${items.length > 9 ? ` (items ${i + 1} to ${i + part.length} of ${items.length})` : ''}`, M, M + 18, { size: 9, color: SOFT });
    const total = (it) => q2(entries.filter((e) => !e.noCharge).reduce((t, e) => t + (e.lines.find((l) => String(l.item) === String(it.item))?.qty || 0), 0));
    const w = Math.min(90, (doc.page.width - 2 * M - 148) / part.length);
    const cols = [{ t: 'Date', w: 78, f: (e) => showDay(e.date) }, { t: 'Challan', w: 70, f: (e) => e.no + (e.noCharge ? ' *' : '') }, ...part.map((it) => ({ t: it.name.replace(', ', ' '), w, a: 'right', it, f: (e) => { const q = e.lines.find((l) => String(l.item) === String(it.item))?.qty; return q ? n(q) : ''; } }))];
    const y = table(doc, cols, entries, M + 40, { size: 8.5, bottom: 60, sum: (c) => (c.it ? n(total(c.it)) : c.t === 'Date' ? 'Total' : '') });
    if (entries.some((e) => e.noCharge)) put(doc, '* No charge (rewash), not in the total.', M, y + 8, { size: 8, color: SOFT });
  }
}

export function ledgerPdf(h, l, s, from, to, out) {
  const doc = open(out, `Statement ${h.name}`);
  let y = head(doc, s, 'Statement of account', [['From', from ? showDay(from) : 'Start'], ['To', showDay(to)]]);
  y = party(doc, 'Account of', h, y) + 16;
  const cr = (p) => `${amt(Math.abs(p))}${p < 0 ? ' Cr' : ''}`; const rows = [{ detail: 'Opening balance', balance: l.opening }, ...l.rows];
  const cols = [{ t: 'Date', w: 70, f: (r) => showDay(r.date) }, { t: 'No.', w: 88, f: (r) => r.no || '' }, { t: 'Details', w: 142, f: (r) => r.detail }, { t: 'Billed', w: 70, a: 'right', f: (r) => (r.debit ? amt(r.debit) : '') }, { t: 'Received', w: 70, a: 'right', f: (r) => (r.credit ? amt(r.credit) : '') }, { t: 'Balance', w: 75, a: 'right', f: (r) => cr(r.balance) }];
  y = table(doc, cols, rows, y, { size: 8.5, sum: (c) => ({ Details: 'Total', Billed: amt(l.debit), Received: amt(l.credit), Balance: cr(l.closing) })[c.t] || '' });
  put(doc, l.closing > 0 ? `Balance to pay: ${rupees(l.closing)}` : l.closing < 0 ? `Advance with us: ${rupees(-l.closing)}` : 'Nothing to pay', M, y + 14, { b: 1, size: 12 });
  finish(doc, 'Please tell us within 7 days if anything here does not match your records.');
}
