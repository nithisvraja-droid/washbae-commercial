// Puts a downloaded backup into a database. node scripts/restore.mjs backup.json [--check] [--replace]
// MONGODB_URI and DB_NAME say where. It refuses a database that already has entries unless --replace is given.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { ALL, Settings } from '../server/models.js';
const [file, ...flags] = process.argv.slice(2); const { EJSON } = mongoose.mongo.BSON;
const data = EJSON.parse(readFileSync(file, 'utf8')); if (data.app !== 'washbae-commercial' || !data.complete) throw new Error('This is not a complete Washbae Commercial backup');
for (const k of Object.keys(ALL)) console.log(`${k}: ${data[k].length}`);
if (!flags.includes('--check')) {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.DB_NAME || 'washbae_commercial' });
  await Promise.all([...Object.values(ALL), Settings].map((M) => M.init())); // indexes first: closing while they build would fail
  if (!flags.includes('--replace') && await ALL.entries.countDocuments()) throw new Error('This database already has entries. Use an empty one, or add --replace.');
  for (const [k, M] of Object.entries(ALL)) { await M.collection.deleteMany({}); const rows = k === 'users' ? data[k].map((u) => ({ ...u, active: u.builtIn ? u.active : false, pinKey: `reset-${u._id}` })) : data[k]; if (rows.length) await M.collection.insertMany(rows); }
  await Settings.collection.replaceOne({ _id: 'shop' }, { ...data.settings, _id: 'shop', secret: randomBytes(32).toString('hex') }, { upsert: true });
  console.log('Restored. PINs are never in a backup: the owner PIN comes from OWNER_PIN, and each labour login needs a new PIN and switching on.'); await mongoose.disconnect();
}
