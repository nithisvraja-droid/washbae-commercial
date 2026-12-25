// For development only: runs the real app on data kept in memory, so screens can be tried without a database.
// The automated tests on GitHub use a real MongoDB. Never used by the live app.
import mongoose from 'mongoose';
import { Query, Aggregator } from 'mingo';
import * as U from 'mingo/updater';
import * as M from '../server/models.js';
const { ObjectId } = mongoose.mongo;
// ids are compared as text by mingo, so they are turned into text inside filters and stored documents, and back again on the way out
const HEX = '\u0001oid:';
const enc = (v) => (v instanceof ObjectId || v?._bsontype === 'ObjectId' ? HEX + v.toHexString() : v instanceof Date || v instanceof RegExp || v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(enc) : v instanceof Map ? enc(Object.fromEntries(v)) : typeof v.toBSON === 'function' ? enc(v.toBSON()) : Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, enc(x)])));
const dec = (v) => (typeof v === 'string' && v.startsWith(HEX) ? new ObjectId(v.slice(5)) : v instanceof Date || v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(dec) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)])));
const key = (d) => (typeof d._id === 'object' ? JSON.stringify(d._id) : String(d._id));
function collection(schema) {
  const docs = [];
  const uniq = [['_id'], ...schema.indexes().filter(([, o]) => o.unique).map(([k]) => Object.keys(k))];
  const check = (d) => { for (const u of uniq) { if (u.some((k) => d[k] == null)) continue; if (docs.some((x) => x !== d && u.every((k) => (k === '_id' ? key(x) === key(d) : x[k] === d[k])))) throw Object.assign(new Error(`E11000 duplicate key ${u}`), { code: 11000, keyPattern: Object.fromEntries(u.map((k) => [k, 1])) }); } };
  const match = (f) => { const q = new Query(enc(f || {})); return docs.filter((d) => q.test(d)); };
  const cur = (list) => { let l = list; const c = { toArray: async () => l.map((d) => dec(structuredClone(d))), next: async () => (l.length ? dec(structuredClone(l.shift())) : null), close: async () => {}, async* [Symbol.asyncIterator]() { for (const d of l) yield dec(structuredClone(d)); } }; return c; };
  const find = (f, o = {}) => { let l = new Query(enc(f || {})).find(docs); if (o.sort) l = l.sort(o.sort instanceof Map ? Object.fromEntries(o.sort) : o.sort); if (o.skip) l = l.skip(o.skip); if (o.limit) l = l.limit(o.limit); l = l.all(); if (o.projection && Object.keys(o.projection).length) l = new Query({}).find(l, o.projection).all(); return cur([...l]); };
  const change = (d, u, inserting) => { const e = enc(u); const soi = e.$setOnInsert; delete e.$setOnInsert; if (inserting && soi) e.$set = { ...soi, ...e.$set }; const was = structuredClone(d); if (Object.keys(e).length) U.update(d, e); try { check(d); } catch (x) { Object.keys(d).forEach((k) => delete d[k]); Object.assign(d, was); throw x; } };
  const make = (f, u) => { const d = {}; for (const [k, v] of Object.entries(enc(f))) if (!k.startsWith('$') && (v === null || typeof v !== 'object')) d[k] = v; d._id ??= enc(new ObjectId()); docs.push(d); try { change(d, u, true); } catch (e) { docs.pop(); throw e; } return d; };
  return {
    find, aggregate: (p) => cur(new Aggregator(enc(p)).run(docs)), createIndex: async () => 'ok', createIndexes: async () => [], indexes: async () => [], dropIndex: async () => {},
    findOne: async (f, o = {}) => { const [d] = await find(f, { ...o, limit: 1 }).toArray(); return d || null; },
    insertOne: async (d) => { const e = enc(d); docs.push(e); try { check(e); } catch (x) { docs.pop(); throw x; } return { acknowledged: true, insertedId: d._id }; },
    insertMany: async (l) => { for (const d of l) { const e = enc(d); check(e); docs.push(e); } return { acknowledged: true, insertedCount: l.length }; },
    countDocuments: async (f) => match(f).length, distinct: async (k, f) => [...new Set(match(f).map((d) => d[k]))].map(dec),
    updateOne: async (f, u, o = {}) => { let [d] = match(f); if (!d && o.upsert) { d = make(f, u); return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: dec(d._id) }; } if (d) change(d, u); return { acknowledged: true, matchedCount: d ? 1 : 0, modifiedCount: d ? 1 : 0 }; },
    updateMany: async (f, u) => { const l = match(f); l.forEach((d) => change(d, u)); return { acknowledged: true, matchedCount: l.length, modifiedCount: l.length }; },
    findOneAndUpdate: async (f, u, o = {}) => { let [d] = match(f); const was = d && structuredClone(d); if (!d && o.upsert) d = make(f, u); else if (d) change(d, u); return d ? dec(structuredClone(o.returnDocument === 'after' || o.returnOriginal === false ? d : was || null)) : null; },
    deleteOne: async (f) => { const [d] = match(f); if (d) docs.splice(docs.indexOf(d), 1); return { acknowledged: true, deletedCount: d ? 1 : 0 }; },
    deleteMany: async (f) => { const l = match(f); l.forEach((d) => docs.splice(docs.indexOf(d), 1)); return { acknowledged: true, deletedCount: l.length }; },
  };
}
export function useMemory() {
  for (const m of Object.values(M)) if (m?.schema && m?.collection) Object.assign(m.collection, collection(m.schema));
  mongoose.connect = async () => mongoose; mongoose.connection.readyState !== 1 && Object.defineProperty(mongoose.connection, 'readyState', { get: () => 1 });
  for (const m of Object.values(M)) if (m?.schema && m?.collection) m.init = async () => m;
}
useMemory();
process.env.MONGODB_URI ||= 'memory';
