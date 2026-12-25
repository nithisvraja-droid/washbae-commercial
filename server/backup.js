// Backups. A copy of everything is made each night and kept in the database for two weeks (and the first of each month for a year).
// That undoes a mistake. For a lost database, .github/workflows/nightly.yml keeps an encrypted copy on GitHub, once the owner adds the key.
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { ALL, Settings, Backup, BackupPart } from './models.js';
import { today, addDays, addMonths } from './core.js';
import { audit } from './audit.js';

const PART = 3 * 1024 * 1024, ROOM = 60 * 1024 * 1024, HOUR = 3600000, NIGHT = 2; // 2 in the morning, India
const KEEP_DAYS = 14, KEEP_MONTHS = 12;
const sha = (b) => createHash('sha256').update(b).digest('hex');
/** What must never leave the database: the login secret and the backup key. */
export const openSettings = ({ secret, backupKeyHash, ...s }) => s;

/** The whole backup file as text, piece by piece, so a big one never sits in memory twice. Extended JSON, so ids, dates and numbers come back exactly. */
export async function* backupText() {
  const { EJSON } = mongoose.mongo.BSON;
  yield `{"app":"washbae-commercial","madeAt":"${new Date().toISOString()}","settings":${EJSON.stringify(openSettings(await Settings.findById('shop').lean()))}`;
  for (const [name, Model] of Object.entries(ALL)) {
    yield `,"${name}":[`; let after = null;
    for (;;) {
      const page = await Model.find(after ? { _id: { $gt: after } } : {}).sort({ _id: 1 }).limit(500).select(name === 'users' ? '-pinKey' : '').lean(); if (!page.length) break;
      yield (after ? ',' : '') + page.map((d) => EJSON.stringify(d)).join(','); after = page.at(-1)._id;
    }
    yield ']';
  }
  yield ',"complete":true}';
}

/** The day whose copy should exist by now: a new one is due from 2 in the morning. Pure, so it is tested. */
export const dueDay = (now = new Date()) => today(new Date(now.getTime() - NIGHT * HOUR));
/** Which copies to delete. Newest first in, keeps two weeks, the first one of each month for a year, and stays inside the room it has. Pure. */
export function toDrop(list, day, room = ROOM) {
  const months = new Set(), keep = new Set(); const old = addDays(day, -KEEP_DAYS), older = addMonths(day.slice(0, 7), -KEEP_MONTHS);
  for (const b of [...list].sort((x, y) => x.day.localeCompare(y.day))) { const m = b.day.slice(0, 7); if (b.day > old) keep.add(b._id); if (!months.has(m) && m > older) { months.add(m); keep.add(b._id); } }
  let size = 0, n = 0; for (const b of [...list].sort((x, y) => y.day.localeCompare(x.day) || y.at - x.at)) { if (!keep.has(b._id)) continue; size += b.bytes * 4 / 3; n += 1; if (size > room && n > 3) keep.delete(b._id); }
  return list.filter((b) => !keep.has(b._id)).map((b) => b._id);
}

let busy = null;
/** Makes one copy, reads it back, and only then counts it. why: '' for the nightly one. */
export function makeCopy(why = '', by) {
  return (busy = (busy || Promise.resolve()).catch(() => {}).then(async () => {
    const day = dueDay(); const _id = why ? `${day} ${why} ${Date.now()}` : day; const have = await Backup.findById(_id).lean(); if (have?.ok) return have;
    await BackupPart.deleteMany({ backup: _id }); await Backup.deleteOne({ _id });
    const pieces = []; for await (const t of backupText()) pieces.push(t); const zip = gzipSync(pieces.join('')); pieces.length = 0;
    let n = 0; for (let i = 0; i < zip.length; i += PART) await BackupPart.create({ backup: _id, n: n++, data: zip.subarray(i, i + PART).toString('base64') });
    const back = await readCopy({ _id, parts: n, sha: sha(zip) }); const d = JSON.parse(back); if (!d.complete) throw new Error('The copy is not complete');
    const counts = Object.fromEntries(Object.keys(ALL).map((k) => [k, d[k].length]));
    const b = await Backup.create({ _id, day, why, at: new Date(), bytes: zip.length, parts: n, sha: sha(zip), counts, ok: true });
    const list = await Backup.find().lean(); for (const x of toDrop(list, day)) { await BackupPart.deleteMany({ backup: x }); await Backup.deleteOne({ _id: x }); }
    audit({ action: 'Backup made', kind: 'export', ref: _id.slice(0, 40), summary: `${counts.entries} entries, ${counts.bills} bills, ${counts.payments} receipts`, by: by || { name: 'Washbae', role: 'system' } });
    return b;
  }));
}
/** The text of a stored copy. Throws if a single byte is different from what was written. */
export async function readCopy(b) {
  const parts = await BackupPart.find({ backup: b._id }).sort({ n: 1 }).lean(); const zip = Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64')));
  if (parts.length !== b.parts || sha(zip) !== b.sha) throw new Error('This copy is damaged'); return gunzipSync(zip).toString('utf8');
}
export const copies = () => Backup.find().sort({ at: -1 }).lean();

let last = ''; export const lastCopyDay = () => last;
/** Looks every ten minutes. The free server sleeps at night, so a missed copy is made the next time it wakes. */
export function startBackups() {
  const look = async () => { try { const day = dueDay(); if (last !== day) { await makeCopy(); last = day; } } catch (e) { console.error('Backup:', e.message); } };
  setTimeout(look, 3000).unref(); setInterval(look, 600000).unref();
}
