// Washbae Commercial: shell, login and page switching. No build step.
import { $, $$, view, esc, api, post, act, store, ICON, today, toast, late, on401, newPage } from './lib.js';
import { state, isOwner, t, loadBoot, beSlow, queue, syncQueue, showSync, labourHome, entryForm, mine, entryPage, setLang } from './entry.js';
import * as O from './owner.js';
import * as M from './money.js';
import * as A from './admin.js';

const OWNER_MENU = ['#Every day', ['today', 'Today', 'both'], ['in', 'Inward', 'x'], ['out', 'Outward', 'x'], ['entries', 'Entries', 'both'], '#Sales', ['bills', 'Bills', 'both'], ['hotels', 'Hotels', 'both'], ['payments', 'Money received', 'x'], ['dues', 'Dues', 'x'],
  '#Costs', ['expenses', 'Expenses', 'x'], ['salary', 'Labour salary', 'x'], ['stock', 'Raw materials', 'x'], ['cashbook', 'Cash and bank', 'x'], '#Business', ['reports', 'Reports and GST', 'x'], ['items', 'Items and rates', 'x'], ['people', 'Labour logins', 'x'], ['settings', 'Settings', 'x'], ['activity', 'Activity log', 'x'], ['more', 'More', 'm']];
const PAGES = { today: O.dashboard, entries: O.entries, entry: entryPage, hotels: O.hotels, hotel: O.hotel, bills: O.bills, draft: O.draft, bill: O.bill, register: O.register, payments: M.payments, dues: M.dues, expenses: M.expenses, salary: M.salary, stock: M.stock, cashbook: M.cashbook, reports: M.reports, items: A.items, people: A.people, settings: A.settings, activity: A.activity, more: A.more, in: (id) => entryForm('in', id), out: (id, which) => entryForm('out', id, which) };
const PARENT = { entry: 'entries', hotel: 'hotels', register: 'hotels', draft: 'bills', bill: 'bills' };

function shell(page) {
  const on = Boolean(state.user), own = isOwner(); $('#top').classList.toggle('hidden', !on); $('#nav').classList.toggle('hidden', !on); document.body.classList.toggle('shell', on); document.body.classList.toggle('labour', on && !own); if (!on) return;
  const lang = $('#lang'); lang.classList.toggle('hidden', own); lang.textContent = state.lang === 'ta' ? 'English' : 'தமிழ்'; $('#logout').textContent = own ? 'Log out' : t('Log out'); $('#gsearch').classList.toggle('off', !own);
  const cur = PARENT[page] || page; const menu = own ? OWNER_MENU : [['home', t('Home'), 'both'], ['in', t('Inward'), 'both'], ['out', t('Outward'), 'both'], ['mine', t('My entries'), 'both']]; const phone = menu.filter((m) => Array.isArray(m) && m[2] !== 'x').map((m) => m[0]); const icon = { home: 'today', mine: 'entries' };
  $('#nav').innerHTML = `<a class="sbrand" href="#/"><img src="/brand/washbae-wordmark.png" alt="Washbae"></a><div class="sshop"><b>${esc(state.shop.shopName || 'Washbae Commercial')}</b><span>Commercial laundry</span></div>${menu.map((m) => { if (typeof m === 'string') return `<div class="sect">${m.slice(1)}</div>`; const [k, label, where] = m; const here = where === 'm' ? !phone.includes(cur) || cur === 'more' : cur === k; return `<a href="#/${k === 'home' ? '' : k}" class="${here ? 'on' : ''} ${where === 'both' ? '' : where}" ${here ? 'aria-current="page"' : ''}>${ICON[icon[k] || k] || ''}<span>${label}</span></a>`; }).join('')}<div class="sfoot"><span class="av">${esc(state.user.name.slice(0, 1).toUpperCase())}</span><span><b>${esc(state.user.name)}</b><small>${own ? 'Owner' : 'Labour'}</small></span></div>`;
  $('#today').textContent = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); showSync();
}
async function route() {
  newPage(); document.querySelectorAll('dialog').forEach((d) => d.close()); const [, page = '', arg, arg2] = location.hash.split('?')[0].split('/');
  if (!state.user) { shell(''); return login(); }
  const own = isOwner(); const name = own ? (PAGES[page] ? page : 'today') : ['in', 'out', 'mine', 'entry'].includes(page) ? page : 'home'; shell(name === 'home' ? 'home' : name); window.scrollTo(0, 0);
  view.innerHTML = '<p class="empty">Loading…</p>';
  try { await (own ? PAGES[name] : { home: labourHome, in: PAGES.in, out: PAGES.out, mine, entry: entryPage }[name])(arg, arg2); } catch (e) { view.innerHTML = `<div class="empty"><p>${esc(e.message)}</p><button class="btn" type="button" id="again">Try again</button></div>`; $('#again').onclick = route; }
}
export { route };
state.reload = route;
window.addEventListener('hashchange', route);

// Which of the two phone apps this is: 'staff', 'owner', or '' in a browser. The app opens /?app=..., and the tab remembers it.
const APP = (() => { try { const q = new URLSearchParams(location.search).get('app'); if (['staff', 'owner'].includes(q)) sessionStorage.setItem('wc-app', q); return sessionStorage.getItem('wc-app') || ''; } catch { return ''; } })();
const fits = (u) => !u || !APP || (APP === 'owner') === (u.role === 'owner');
const FACE = { staff: ['Washbae Staff', 'Pickup and delivery', ['Pick the hotel, count the pieces, save', 'Works without internet and sends by itself', 'English or Tamil']], owner: ['Washbae Owner', 'Your business, on your phone', ['Every entry by every person, as it happens', 'GST bills, cash bills, dues and collections', 'Materials, salary, rent, EB and profit']] };
function login() {

  view.innerHTML = `<div class="loginwrap"><section class="loginbrand"><img src="/brand/washbae-logo-light.png" alt="Washbae" class="lbl"><div><p class="lt">${APP ? FACE[APP][1] : 'Commercial laundry'}</p><ul>${(APP ? FACE[APP][2] : ['Hotel pickups and deliveries, counted item by item', 'Delivery challans that become one GST bill at month end', 'Daily cash bills, ledger, dues and collections', 'Materials, salary, rent, EB and profit']).map((x) => `<li>${x}</li>`).join('')}</ul></div><small>${esc(state.shop.shopName || 'Washbae Commercial')}</small></section>
    <div class="login"><img class="loginlogo" src="/brand/washbae-logo.png" alt="Washbae"><h1>${APP ? FACE[APP][0] : 'Sign in'}</h1><p class="kicker">${APP ? 'Enter your PIN' : 'Commercial laundry. Enter your PIN'} <span lang="ta">(உங்கள் PIN)</span></p><form class="card" id="f"><div class="field"><label for="pin">PIN</label><input id="pin" class="pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="12" required></div><p id="err" class="serr" role="alert"></p><button class="btn primary block">Log in</button></form>${APP === 'staff' ? `<div class="seg langseg"><button type="button" data-l="en" class="${state.lang === 'ta' ? '' : 'on'}">English</button><button type="button" data-l="ta" lang="ta" class="${state.lang === 'ta' ? 'on' : ''}">தமிழ்</button></div>` : ''}</div></div>`;
  $$('[data-l]').forEach((b) => (b.onclick = () => { setLang(b.dataset.l); $$('[data-l]').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#pin').focus(); $('#f').onsubmit = (e) => { e.preventDefault(); act(async () => { $('#err').textContent = ''; try { await post('/api/login', { pin: $('#pin').value, app: APP || undefined }); } catch (x) { $('#err').textContent = x.message; $('#pin').select(); return; } await session(); if (location.hash.length > 2 && isOwner()) await route(); else if (location.hash === '#/' || !location.hash) await route(); else location.hash = '#/'; syncQueue(); }); };
}
async function session() {
  const kept = store.get('wc-session', null); const take = (s) => { state.user = fits(s.user) ? s.user : null; state.shop = s.shop || {}; if (s.user) store.set('wc-session', { user: s.user, shop: s.shop }); else store.del('wc-session'); };
  const ask = api('/api/session', { stay: true, wait: 90000 }); ask.catch(() => {});
  try {
    const s = kept ? await Promise.race([ask, late(4000)]) : await ask; if (s !== 'late') take(s); else {
      // The server is asleep or the signal is weak: open with what this phone knows, and check the login when it answers.
      take(kept); beSlow(); ask.then((n) => { if (!n.user || n.user.id !== kept.user.id || !fits(n.user)) { take(n); route(); } else syncQueue(); }).catch(() => {});
    }
  } catch (e) { if (!e.offline || !kept) { if (e.offline) toast(e.message, true); return; } take(kept); beSlow(); }
  if (state.user) await loadBoot().catch(() => {});
}
on401.fn = () => { state.user = null; store.del('wc-session'); if (!$('#pin')) route(); };
$('#logout').onclick = () => act(async () => { const n = queue().length; if (n && !confirm(`${n} entries on this phone are not sent yet. They stay here and are sent after the next login. Log out?`)) return; await post('/api/logout'); state.user = null; store.del('wc-session'); if (location.hash === '#/' || !location.hash) route(); else location.hash = '#/'; });
$('#lang').onclick = () => { setLang(state.lang === 'ta' ? 'en' : 'ta'); route(); };
$('#themebtn').onclick = () => window.wbTheme?.toggle();
$('#gsearch').onsubmit = (e) => { e.preventDefault(); act(async () => { const q = $('#gq').value.trim(); if (!q) return; $('#gq').blur(); await O.search(q); }); };
document.addEventListener('keydown', (e) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && isOwner() && !$('dialog[open]')) { e.preventDefault(); $('#gq').focus(); } });
let shownWide = innerWidth >= 1100; addEventListener('resize', () => { if (shownWide !== innerWidth >= 1100) { shownWide = !shownWide; if (state.user && !/^#\/(in|out)/.test(location.hash) && !$('dialog[open]')) route(); } });
addEventListener('online', () => syncQueue()); setInterval(() => syncQueue(), 30000); let shownDay = today(); setInterval(() => { if (today() !== shownDay) { shownDay = today(); if (state.user && !/^#\/(in|out)/.test(location.hash)) route(); } }, 60000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
await session(); await route(); syncQueue();
