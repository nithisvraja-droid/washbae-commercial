// Small helpers shared by every screen.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const view = $('#view');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const rupees = (p) => ((p || 0) < 0 ? '−₹' : '₹') + (Math.abs(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const short = (p) => { const n = Math.abs(p) / 100; const s = p < 0 ? '−' : ''; return n >= 1e7 ? `${s}₹${+(n / 1e7).toFixed(2)}Cr` : n >= 1e5 ? `${s}₹${+(n / 1e5).toFixed(2)}L` : n >= 1000 ? `${s}₹${+(n / 1000).toFixed(1)}k` : `${s}₹${Math.round(n)}`; };
export const num = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const amountIn = (p) => (p == null ? '' : (p / 100).toFixed(2).replace(/\.00$/, ''));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const day = (d, year) => (d ? `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}${year || d.slice(0, 4) !== today().slice(0, 4) ? ` ${d.slice(0, 4)}` : ''}` : '');
export const monthName = (m) => `${FULL[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const addMonths = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
export const monthEnd = (m) => addDays(`${addMonths(m, 1)}-01`, -1);
export const time = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
export const wide = () => window.innerWidth >= 1100;

// A page's late answer must not draw over the page the person has already moved to.
let seq = 0; export const newPage = () => { seq += 1; };
const never = () => new Promise(() => {});
export const on401 = { fn() {} };
// A reply that is not JSON is not from this app: the hosting company's "loading" page while the server wakes, or a Wi-Fi login page.
// It must never count as saved. wait: give up after so many milliseconds, and treat it like no internet. stay: finish even if the page changes.
export async function api(path, { method = 'GET', body, wait, stay } = {}) {
  const at = seq; const left = () => method === 'GET' && !stay && at !== seq; const cut = wait ? new AbortController() : null; const clock = cut && setTimeout(() => cut.abort(), wait); try { let res;
  try { res = await fetch(path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: cut?.signal }); } catch { if (left()) return never(); throw Object.assign(new Error('No internet connection. Check the mobile data or Wi-Fi.'), { offline: true }); }
  const ours = (res.headers.get('content-type') || '').includes('json'); const data = ours ? await res.json().catch(() => null) : null; if (left()) return never();
  if (!data) throw Object.assign(new Error('The server is waking up. Try again in a minute.'), { status: res.status, offline: true });
  if (res.status === 401 && path !== '/api/login') { on401.fn(); throw new Error('Please log in again'); }
  if (!res.ok) throw Object.assign(new Error(data.error || (res.status >= 502 ? 'The server is waking up. Try again in a minute.' : 'Something went wrong')), { status: res.status, offline: res.status >= 502, short: data.short, changed: data.changed });
  return data;
  } finally { clearTimeout(clock); }
}
export const late = (ms) => new Promise((ok) => { setTimeout(() => ok('late'), ms); });
export const post = (p, body = {}, more) => api(p, { method: 'POST', body, ...more }); export const patch = (p, body) => api(p, { method: 'PATCH', body }); export const put = (p, body) => api(p, { method: 'PUT', body });
let timer; export function toast(msg, bad = false) { $('.toast')?.remove(); const t = Object.assign(document.createElement('div'), { className: `toast${bad ? ' err' : ''}`, textContent: msg }); t.setAttribute('role', 'status'); document.body.append(t); if (t.showPopover) { t.popover = 'manual'; t.showPopover(); } /* above an open panel, and stays when the panel closes */ clearTimeout(timer); timer = setTimeout(() => t.remove(), bad ? 5000 : 2800); }
// One action at a time, so a double tap saves once. The lock belongs to the page it was set on: work left behind by
// moving to another page may never finish, and must not block the buttons there.
let lock = null; export async function act(fn) { if (lock?.seq === seq) return; const mine = { seq }; lock = mine; try { await fn(); } catch (e) { toast(e.message, true); } finally { if (lock === mine) lock = null; } }
export const click = (sel, fn, el = document) => $$(sel, el).forEach((b) => { b.onclick = (e) => act(() => fn(b, e)); });

export const seg = (id, options, on, label = '') => `<div class="seg" id="${id}" role="group"${label ? ` aria-label="${label}"` : ''}>${options.map(([v, t]) => `<button type="button" data-v="${v}" class="${v === on ? 'on' : ''}" aria-pressed="${v === on}">${t}</button>`).join('')}</div>`;
export function bindSeg(id, fn, el = document) { const s = $(`#${id}`, el); if (s) s.onclick = (e) => { const v = e.target.closest('button')?.dataset.v; if (v === undefined) return; $$('button', s).forEach((b) => { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); }); fn(v); }; }
export const field = (label, html, hint = '') => `<label class="field"><span class="flab">${label}</span>${html}${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
export const input = (name, value = '', attrs = '') => `<input name="${name}" type="text" value="${esc(value)}" ${attrs}>`;
export const cash = (name, value = '', attrs = '') => `<input name="${name}" type="text" inputmode="decimal" autocomplete="off" placeholder="₹" value="${esc(value)}" ${attrs}>`;
export const date = (name, value = today(), attrs = '') => `<input name="${name}" type="date" value="${value}" max="${today()}" ${attrs}>`;
export const select = (name, options, on = '', attrs = '') => `<select name="${name}" ${attrs}>${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(on) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
export const MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']];
export const values = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));

/** A form in a panel over the page. save(values, dialog) may throw; the message is shown and nothing typed is lost. */
export function sheet(title, body, { save, label = 'Save', danger = false, ready } = {}) {
  const d = document.createElement('dialog'); d.className = 'sheet';
  d.innerHTML = `<form novalidate><header><h2>${title}</h2><button class="link" type="button" data-x aria-label="Close">Close</button></header><div class="sbody">${body}</div>${save ? `<p class="serr" role="alert"></p><footer><button class="btn primary block ${danger ? 'danger' : ''}">${label}</button></footer>` : ''}</form>`;
  document.body.append(d); d.showModal(); const close = () => d.close(); d.addEventListener('close', () => d.remove()); $('[data-x]', d).onclick = close; d.addEventListener('mousedown', (e) => { if (e.target === d && !save) close(); });
  $('form', d).onsubmit = async (e) => { e.preventDefault(); if (!save) return; const b = $('footer .btn', d); if (b.disabled) return; b.disabled = true; $('.serr', d).textContent = ''; try { if (await save(values(e.target), d) !== false) close(); } catch (x) { $('.serr', d).textContent = x.message; } finally { b.disabled = false; } };
  ready?.(d); return d;
}
export const reason = (title, text, label, fn) => sheet(title, `<p>${text}</p>${field('Reason', input('reason', '', 'required maxlength="120"'))}`, { label, danger: true, save: (v) => fn(v.reason) });

export const head = (title, sub = '', actions = '') => `<div class="phead"><div><h1>${title}</h1>${sub ? `<p class="kicker">${sub}</p>` : ''}</div>${actions ? `<div class="pact">${actions}</div>` : ''}</div>`;
export const pill = (cls, text) => `<span class="pill ${cls}">${text}</span>`;
export const kpi = (label, value, sub = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="kpi"><span class="klab">${label}</span><span class="kval">${value}</span><span class="ksub">${sub}</span></${href ? 'a' : 'div'}>`;
export const empty = (t, more = '') => `<div class="empty"><p>${t}</p>${more}</div>`;
/** Rows as a table on a computer and as cards on a phone. cols [{ t, r, f }], card(row) gives { a, b, c, d } (two lines, left and right). */
export function listing(rows, { cols, card, href, none = 'Nothing here yet', foot }) {
  if (!rows.length) return empty(none);
  if (wide()) return `<div class="card flush tblx"><table class="tbl data"><thead><tr>${cols.map((c) => `<th class="${c.r ? 'r' : ''}">${c.t}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr ${href?.(r) ? `data-go="${esc(href(r))}" tabindex="0"` : ''} data-i="${i}" class="${r.void?.at ? 'gone' : ''}">${cols.map((c) => `<td class="${c.r ? 'r' : ''}">${c.f(r) ?? ''}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((f, i) => `<td class="${cols[i]?.r ? 'r' : ''}">${f}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`;
  return `<div class="list">${rows.map((r, i) => { const c = card(r); const h = href?.(r); return `<${h ? `a href="${esc(h)}"` : 'div'} class="o ${r.void?.at ? 'void' : ''}" data-i="${i}"><div class="l1"><b>${c.a}</b><span>${c.b ?? ''}</span></div><div class="l2"><span>${c.c ?? ''}</span><span>${c.d ?? ''}</span></div></${h ? 'a' : 'div'}>`; }).join('')}</div>`;
}
export function monthNav(m, id = 'mn') { return `<div class="monthnav" id="${id}"><button class="btn sm" type="button" data-n="-1" aria-label="Previous month">‹</button><b>${monthName(m)}</b><button class="btn sm" type="button" data-n="1" aria-label="Next month" ${m >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>`; }
export const bindMonth = (m, fn, id = 'mn') => click(`#${id} [data-n]`, (b) => fn(addMonths(m, Number(b.dataset.n))));
document.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-go]'); if (tr && !e.target.closest('a,button,input,select')) location.hash = tr.dataset.go; });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('tr[data-go]')) location.hash = e.target.dataset.go; });

const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON = {
  today: SVG('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
  in: SVG('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>'), out: SVG('<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>'),
  entries: SVG('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'), hotels: SVG('<path d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M15 9h3a1 1 0 0 1 1 1v11M3 21h18"/><path d="M8.5 7h3M8.5 11h3M8.5 15h3"/>'),
  bills: SVG('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'), payments: SVG('<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7l12-4v4"/><circle cx="16.5" cy="13.5" r="1.2"/>'),
  dues: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'), expenses: SVG('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>'), salary: SVG('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.6 2.4 3 5.2"/>'),
  stock: SVG('<path d="M12 3 3 7.5l9 4.5 9-4.5z"/><path d="M3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>'), cashbook: SVG('<path d="M4 5h13a3 3 0 0 1 3 3v11H7a3 3 0 0 1-3-3z"/><path d="M4 5v11M15 12h5"/>'), reports: SVG('<path d="M4 20V11M10 20V4M16 20v-7M2 20h20"/>'), items: SVG('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>'),
  people: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M14 10h4M14 14h3"/>'), settings: SVG('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
  activity: SVG('<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M9 12l2 2 4-4"/>'), more: SVG('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
};
