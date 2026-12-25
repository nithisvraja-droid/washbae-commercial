// Makes the app installable and lets entries be made when the internet drops.
// Network first: staff always get the newest version. The stored copy is used offline, and when the server is asleep and
// has not answered in 3 seconds. The host's own "loading" page is never stored or shown in place of the app.
// Live data (API, bill pages, tags) is never stored here; entries made offline wait inside the app.
const CACHE = 'washbae-commercial-v3';
const SHELL = ['/', '/fonts.css', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];

const ours = (r) => r.ok && !r.redirected && r.headers.get('x-app') === 'washbae-commercial';
let slowTill = 0;

// Store the page and the exact versions of the scripts, styles and fonts it uses.
async function precache() {
  const c = await caches.open(CACHE);
  const first = await fetch('/', { cache: 'no-store' }); if (!ours(first)) throw new Error('not our page');
  const add = (l) => c.addAll(l.map((u) => new Request(u, { cache: 'reload' }))); await add(SHELL);
  const html = await first.text();
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"#]+)"/g)].map((m) => m[1]).filter((u) => /\.(js|css)(\?|$)/.test(u));
  await add([...assets, '/lib.js', '/tamil.js', '/entry.js', '/owner.js', '/money.js', '/admin.js']);
  const css = await (await fetch('/fonts.css')).text();
  const fonts = [...css.matchAll(/url\(["']?(\/[^"')]+\.woff2)/g)].map((m) => m[1]).filter((u) => /inter-latin-|inter-latin-ext|noto-sans-tamil/.test(u));
  await add([...new Set(fonts)]).catch(() => {});
}
self.addEventListener('install', (e) => {
  e.waitUntil(precache().catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|b|c)\/|^\/app\.apk$/.test(u.pathname)) return;
  const nav = e.request.mode === 'navigate';
  const net = fetch(e.request).then((r) => { if (ours(r)) { slowTill = 0; const copy = r.clone(); return caches.open(CACHE).then((c) => c.put(e.request, copy)).then(() => r, () => r); } return r; });
  e.waitUntil(net.catch(() => {}));
  e.respondWith((async () => {
    const c = await caches.open(CACHE); const kept = (await c.match(e.request)) || (nav && u.pathname === '/' ? await c.match('/') : undefined);
    if (!kept) return net.catch(() => (nav ? c.match('/').then((m) => m || Response.error()) : Response.error()));
    const wait = new Promise((ok) => { setTimeout(() => ok(null), Date.now() < slowTill ? 0 : 3000); });
    const r = await Promise.race([net.catch(() => null), wait]); if (r && (ours(r) || (r.status < 500 && !nav && r.status !== 200))) return r;
    slowTill = Date.now() + 60000; return kept;
  })());
});
