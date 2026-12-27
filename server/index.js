import express from 'express';
import mongoose from 'mongoose';
const PORT = process.env.PORT || 3000;
const missing = [['MONGODB_URI', 'the database link from MongoDB Atlas (the same one the retail app uses is fine; this app keeps its records in a database of its own)'], ['OWNER_PIN', 'the PIN you want to log in with, at least 4 digits']].filter(([k]) => !String(process.env[k] || '').trim());
const version = String(process.env.RENDER_GIT_COMMIT || 'dev').slice(0, 7);
const server = express(); let copied = () => ''; let state = missing.length ? 'setup' : 'starting', appHandler = null, why = '';
server.set('trust proxy', 1);
server.get('/healthz', (req, res) => { const up = state === 'ready' && mongoose.connection.readyState === 1; res.status(state === 'starting' || (state === 'ready' && !up) ? 503 : 200).json({ ok: up, state, version, copied: copied() }); });
server.use((req, res, next) => (state === 'ready' ? appHandler(req, res, next) : next()));
// Until the two secrets are filled in on Render, the site says exactly what is missing instead of failing.
server.use(express.static(new URL('../public', import.meta.url).pathname, { index: false }));
server.use((req, res) => res.status(503).send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Washbae Commercial</title><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/app.css?v=1"><link rel="stylesheet" href="/commercial.css?v=1">${state === 'starting' ? '<meta http-equiv="refresh" content="5">' : ''}</head><body class="pub"><main><img class="publogo" src="/brand/washbae-wordmark.png" alt="Washbae"><section class="card">${state === 'setup' ? `<h1>One step left</h1><p>Open Render, choose this service, then Environment, and add:</p>${missing.map(([k, t]) => `<p><b>${k}</b><br><span class="muted">${t}</span></p>`).join('')}<p>Save. The app starts by itself in about a minute.</p>` : state === 'failed' ? `<h1>The database did not answer</h1><p>${why}</p>` : '<h1>Starting</h1><p>This takes a few seconds.</p>'}</section></main></body></html>`));
server.listen(PORT, () => console.log(`Washbae Commercial on port ${PORT}${missing.length ? `, waiting for ${missing.map((m) => m[0]).join(' and ')}` : ''}`));

if (!missing.length) (async function start(tries = 1) {
  try {
    if (!/^\d{4,12}$/.test(process.env.OWNER_PIN.trim())) { state = 'failed'; why = 'OWNER_PIN must be 4 to 12 digits. Change it in Render, Environment.'; return; }
    if (process.env.MONGODB_URI !== 'memory') await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.DB_NAME || 'washbae_commercial', serverSelectionTimeoutMS: 15000, maxPoolSize: 10 });
    const M = await import('./models.js'); await Promise.all(Object.values(M.ALL).map((m) => m.init())); await M.seed();
    const { app, startAuth } = await import('./app.js'); await startAuth(); await (await import('./service.js')).repair();
    try { const r = await (await import('./setup.js')).setupOnce(process.env.SETUP_ONCE); if (r) { (await import('./service.js')).resetShop(); console.log('Setup list loaded:', JSON.stringify(r)); } } catch (e) { console.error('Setup list not loaded:', e.message); }
    const backup = await import('./backup.js'); backup.startBackups(); copied = backup.lastCopyDay;
    appHandler = app; state = 'ready'; console.log('Ready');
  } catch (e) {
    console.error('Start:', e.message); why = 'Check MONGODB_URI in Render, Environment, and that MongoDB Atlas allows connections from anywhere (Network Access).';
    if (tries >= 3) state = 'failed'; setTimeout(() => start(tries + 1), Math.min(60000, 5000 * tries));
  }
})();
process.on('SIGTERM', () => { mongoose.disconnect().finally(() => process.exit(0)); });
