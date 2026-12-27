import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { finYear, text, gstin } from './core.js';
const { Schema, model } = mongoose;
const Id = Schema.Types.ObjectId;
const who = { _id: false, id: Id, name: String };
const voided = { _id: false, at: Date, by: who, reason: String };
const stamps = { timestamps: true };

export const User = model('User', new Schema({
  name: { type: String, required: true }, role: { type: String, enum: ['owner', 'labour'], default: 'labour' },
  pinKey: { type: String, required: true, unique: true }, active: { type: Boolean, default: true }, builtIn: Boolean, seenAt: Date,
}, stamps));

export const Settings = model('Settings', new Schema({
  _id: String, secret: String,
  shopName: { type: String, default: 'Washbae Commercial' }, address: { type: String, default: '' }, phone: { type: String, default: '' }, email: { type: String, default: '' },
  gstin: { type: String, default: '' }, gstRate: { type: Number, default: 18 }, sac: { type: String, default: '9997' },
  upiId: { type: String, default: '' }, bank: { type: String, default: '' }, terms: { type: String, default: '' }, creditDays: { type: Number, default: 15 },
  books: { startDate: { type: String, default: '' }, openingCashPaise: { type: Number, default: 0 }, openingBankPaise: { type: Number, default: 0 } },
  fixed: [{ _id: false, category: String, name: String, amountPaise: Number, dueDay: Number }], // rent, EB...: reminded every month
  wentLiveAt: Date, lastBackupAt: Date, backupKeyHash: String, keptOutsideAt: Date, setupsDone: [String],
}, stamps));

// What is washed. No starting prices: a made-up rate on a real bill is worse than a question.
export const Item = model('Item', new Schema({
  name: { type: String, required: true, unique: true }, nameTa: { type: String, default: '' }, unit: { type: String, enum: ['pc', 'kg'], default: 'pc' }, group: String, varies: { type: Boolean, default: false }, sameAs: { type: Id, default: null }, // varies: pieces are counted, the amount is typed on the bill
  // sameAs: counted on its own line of the challan (Pillow cover, colour) but billed together with that item, at its rate
  // group: the owner's own types: Bedroom, Restaurant...
  ratePaise: { type: Number, default: null }, sort: { type: Number, default: 0 }, active: { type: Boolean, default: true },
}, stamps));

const hotelSchema = new Schema({
  name: { type: String, required: true, unique: true }, type: { type: String, enum: ['monthly', 'daily'], required: true }, // monthly: challans + GST bill; daily: cash bill, no GST
  noGst: { type: Boolean, default: false }, // monthly, but billed without GST
  contact: { type: String, default: '' }, phone: { type: String, default: '' }, address: { type: String, default: '' }, gstin: { type: String, default: '' },
  rates: [{ _id: false, item: { type: Id, ref: 'Item' }, paise: Number }], // this hotel's own list; an item not here uses the common rate
  creditDays: Number, openingPaise: { type: Number, default: 0 }, notes: { type: String, default: '' }, active: { type: Boolean, default: true },
}, stamps);
export const Hotel = model('Hotel', hotelSchema);

// One trip in or out. 'in' = taken from the hotel, 'out' = given back (its number is the delivery challan), 'adjust' = the owner's correction of the linen count.
const entrySchema = new Schema({
  kind: { type: String, enum: ['in', 'out', 'adjust'], required: true }, no: { type: String, required: true, unique: true },
  hotel: { type: Id, required: true }, hotelName: String, hotelType: String, date: { type: String, required: true },
  lines: [{ _id: false, item: Id, name: String, unit: String, sort: Number, qty: Number, damaged: Number, remark: String, soiled: Number, as: Id, asName: String, ratePaise: { type: Number, default: null } }],
  // An outward answers one inward: src. soiled = what was still to be given back before this trip; rest = items of it that stayed behind.
  src: { type: Id, default: null }, srcNo: String, rest: [{ _id: false, item: Id, name: String, unit: String, sort: Number, soiled: Number }],
  note: { type: String, default: '' }, vehicle: { type: String, default: '' }, person: { type: String, default: '' }, sign: String, // who at the hotel gave or received, and their signature
  noCharge: Boolean, bill: { type: Id, default: null }, token: { type: String, required: true, unique: true, default: () => randomBytes(16).toString('base64url') },
  by: who, clientId: { type: String }, ask: { _id: false, text: String, by: who, at: Date }, edits: [{ _id: false, at: Date, by: who, was: Schema.Types.Mixed }], void: voided, sentAt: Date,
}, stamps);
entrySchema.index({ clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
entrySchema.index({ hotel: 1, date: -1 }); entrySchema.index({ date: -1 }); entrySchema.index({ bill: 1, kind: 1 }); entrySchema.index({ src: 1 });
export const Entry = model('Entry', entrySchema);

const billSchema = new Schema({
  no: { type: String, required: true, unique: true }, kind: { type: String, enum: ['gst', 'cash'], required: true }, date: { type: String, required: true }, dueDate: String, from: String, to: String,
  hotel: { type: Id, required: true }, party: Schema.Types.Mixed, shop: Schema.Types.Mixed, // both as they were on the day, so an old bill never changes
  lines: [{ _id: false, item: Id, name: String, unit: String, qty: Number, ratePaise: Number, amountPaise: Number }], extras: [{ _id: false, name: String, amountPaise: Number }],
  grossPaise: Number, discountPaise: Number, taxablePaise: Number, gstRate: Number, cgstPaise: Number, sgstPaise: Number, igstPaise: Number, roundOffPaise: Number, totalPaise: Number,
  entries: [Id], note: { type: String, default: '' }, token: { type: String, required: true, unique: true, default: () => randomBytes(16).toString('base64url') }, sentAt: Date, by: who, void: voided,
}, stamps);
billSchema.index({ hotel: 1, date: -1 }); billSchema.index({ date: -1 });
export const Bill = model('Bill', billSchema);

const paymentSchema = new Schema({
  no: { type: String, required: true, unique: true }, hotel: { type: Id, required: true }, hotelName: String, bill: Id, billNo: String, date: { type: String, required: true },
  amountPaise: { type: Number, required: true }, tdsPaise: { type: Number, default: 0 }, mode: String, ref: { type: String, default: '' }, note: { type: String, default: '' }, by: who, clientId: String, void: voided,
}, stamps);
paymentSchema.index({ clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
paymentSchema.index({ hotel: 1, date: -1 }); paymentSchema.index({ date: -1 });
export const Payment = model('Payment', paymentSchema);

export const Credit = model('Credit', new Schema({
  no: { type: String, required: true, unique: true }, hotel: { type: Id, required: true, index: true }, hotelName: String, bill: Id, billNo: String, billDate: String, date: String, reason: String,
  taxablePaise: Number, gstRate: Number, cgstPaise: Number, sgstPaise: Number, igstPaise: Number, totalPaise: Number, by: who, void: voided,
}, stamps));

export const Supplier = model('Supplier', new Schema({ name: { type: String, required: true, unique: true }, phone: { type: String, default: '' }, gstin: { type: String, default: '' }, active: { type: Boolean, default: true } }, stamps));
export const Worker = model('Worker', new Schema({
  name: { type: String, required: true }, phone: { type: String, default: '' }, work: { type: String, default: '' }, wage: { type: String, enum: ['monthly', 'daily'], default: 'monthly' }, ratePaise: Number, joined: String, active: { type: Boolean, default: true },
}, stamps));
export const Attendance = model('Attendance', new Schema({ _id: String, marks: { type: Map, of: String } }, stamps)); // _id = day; worker id -> P, H or A

const expenseSchema = new Schema({
  no: { type: String, required: true, unique: true }, date: { type: String, required: true }, category: { type: String, required: true }, detail: { type: String, default: '' },
  supplier: Id, supplierName: String, billNo: { type: String, default: '' }, worker: Id, workerName: String, forMonth: String, payKind: { type: String, enum: ['salary', 'advance', undefined] },
  lines: [{ _id: false, material: Id, name: String, unit: String, qty: Number, amountPaise: Number }],
  taxablePaise: Number, gstPaise: { type: Number, default: 0 }, totalPaise: Number, payments: [{ date: String, amountPaise: Number, mode: String, ref: String, by: who, at: Date }], by: who, void: voided,
}, stamps);
expenseSchema.index({ date: -1 }); expenseSchema.index({ worker: 1, forMonth: 1 });
export const Expense = model('Expense', expenseSchema);
export const Material = model('Material', new Schema({ name: { type: String, required: true, unique: true }, unit: { type: String, default: 'kg' }, openingQty: { type: Number, default: 0 }, lowAt: { type: Number, default: 0 }, active: { type: Boolean, default: true } }, stamps));
export const MaterialUse = model('MaterialUse', new Schema({ material: { type: Id, index: true }, qty: Number, date: String, note: String, by: who, void: voided }, stamps));
export const CashEntry = model('CashEntry', new Schema({ no: { type: String, unique: true }, date: { type: String, index: true }, type: { type: String, enum: ['deposit', 'withdraw', 'in', 'out'] }, account: String, amountPaise: Number, note: String, by: who, void: voided }, stamps));

export const AuditLog = model('AuditLog', new Schema({ seq: { type: Number, unique: true }, at: Date, action: String, kind: { type: String, index: true }, by: { _id: false, id: String, name: String, role: String }, ip: String, ref: String, summary: String, ok: Boolean, before: Schema.Types.Mixed, after: Schema.Types.Mixed, prevHash: String, hash: String }, { minimize: false }));
export const ErrorLog = model('ErrorLog', new Schema({ message: String, where: String, at: { type: Date, default: Date.now, expires: 30 * 86400 } }));

export const Counter = model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }));
async function next(id) { return (await Counter.findOneAndUpdate({ _id: id }, { $inc: { seq: 1 } }, { upsert: true, new: true })).seq; }
const pad = (n, w = 4) => String(n).padStart(w, '0');
export const entryNo = async (kind, type) => { const p = kind === 'in' ? 'IN' : kind === 'adjust' ? 'AD' : type === 'daily' ? 'DS' : 'DC'; return `${p}-${pad(await next(p))}`; };
/** GST needs one unbroken series per financial year, at most 16 characters: WC/26-27/0001. */
export const billNo = async (kind, date) => { const s = `${kind === 'gst' ? 'WC' : 'CB'}/${finYear(date)}`; return `${s}/${pad(await next(s))}`; };
export const creditNo = async (date) => { const s = `CN/${finYear(date)}`; return `${s}/${pad(await next(s))}`; };
export const paymentNo = async () => `RC-${pad(await next('RC'))}`;
export const expenseNo = async () => `EX-${pad(await next('EX'))}`;
export const cashNo = async () => `CE-${pad(await next('CE'))}`;

export const STARTING_ITEMS = [['Bed sheet, single', 'பெட்ஷீட் (சிங்கிள்)'], ['Bed sheet, double', 'பெட்ஷீட் (டபுள்)'], ['Pillow cover', 'தலையணை உறை'], ['Duvet cover', 'டூவெட் கவர்'], ['Blanket', 'போர்வை'], ['Bath towel', 'குளியல் டவல்'], ['Hand towel', 'கை டவல்'], ['Face towel', 'முக டவல்'], ['Bath mat', 'பாத் மேட்'], ['Table cloth', 'மேஜை விரிப்பு'], ['Napkin', 'நாப்கின்'], ['Curtain', 'திரை'], ['Staff shirt', 'ஊழியர் சட்டை'], ['Staff pant', 'ஊழியர் பேண்ட்'], ['Apron', 'ஏப்ரன்'], ['Mixed linen (by weight)', 'கலவை துணி (எடை)', 'kg']];
const STARTING_GROUPS = [['Bedroom', 5], ['Bathroom', 4], ['Restaurant and hall', 3], ['Staff uniform', 3], ['By weight', 1]].flatMap(([g, n]) => Array(n).fill(g)); const groupOf = new Map(STARTING_ITEMS.map(([n], i) => [n, STARTING_GROUPS[i]]));
export const STARTING_MATERIALS = [['Detergent', 'kg'], ['Bleach', 'litre'], ['Softener', 'litre'], ['Starch', 'kg'], ['Packing cover', 'pc']];
export async function seed() {
  if (!(await Settings.findById('shop'))) await Settings.create({ _id: 'shop', secret: randomBytes(32).toString('hex') });
  // Business details given on Render (SHOP_ADDRESS, SHOP_PHONE, SHOP_GSTIN) fill the fields that are still empty. What the owner typed is never touched.
  const shop = await Settings.findById('shop').lean(); const given = { address: text(process.env.SHOP_ADDRESS || '', 250, 'address'), phone: String(process.env.SHOP_PHONE || '').replace(/[^\d+ ]/g, ''), gstin: process.env.SHOP_GSTIN ? gstin(process.env.SHOP_GSTIN) : '' };
  const fill = Object.fromEntries(Object.entries(given).filter(([k, v]) => v && !shop[k])); if (Object.keys(fill).length) await Settings.updateOne({ _id: 'shop' }, { $set: fill });
  if (!(await Item.countDocuments())) for (const [i, [name, nameTa, unit = 'pc']] of STARTING_ITEMS.entries()) await Item.create({ name, nameTa, unit, group: groupOf.get(name), sort: i + 1 });
  for (const i of await Item.find({ group: { $exists: false } }).lean()) await Item.updateOne({ _id: i._id }, { $set: { group: groupOf.get(i.name) || '' } }); // items made before types existed
  if (!(await Material.countDocuments())) for (const [name, unit] of STARTING_MATERIALS) await Material.create({ name, unit });
}
// Nightly copies. Not in ALL: a backup must not contain the backups.
export const Backup = model('Backup', new Schema({ _id: String, day: String, why: { type: String, default: '' }, at: Date, bytes: Number, parts: Number, sha: String, counts: Schema.Types.Mixed, ok: Boolean }));
export const BackupPart = model('BackupPart', new Schema({ backup: { type: String, index: true }, n: Number, data: String }));
export const ALL = { users: User, items: Item, hotels: Hotel, entries: Entry, bills: Bill, payments: Payment, credits: Credit, suppliers: Supplier, workers: Worker, attendance: Attendance, expenses: Expense, materials: Material, materialuses: MaterialUse, cashentries: CashEntry, auditlogs: AuditLog, counters: Counter };
