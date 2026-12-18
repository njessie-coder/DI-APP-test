'use strict';
(() => {
const VERSION = '2.1.0';
const LOCK_MINUTES = 15;
const ITER = 310000;
const ROLE = { admin: 'Administrator', user: 'User', auditor: 'Auditor' };
const ST = { ok: 'OK', fault: 'Fault', na: 'N/A' };
const PRI = ['Low', 'Medium', 'High'];

// ---------------- small helpers ----------------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowT = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
const fmtTs = ms => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const clone = o => JSON.parse(JSON.stringify(o));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';

let toastT;
function toast(msg, isErr) {
  const t = $('#toast'); t.textContent = msg; t.className = isErr ? 'err' : ''; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, isErr ? 7000 : 4000);
}

// ---------------- section icons ----------------
const SVG = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const ICONS = {
  // control tower: antenna, glazed cab, tapered shaft
  tower: SVG('<path d="M12 1.6v2.2"/><path d="M10.4 3.8h3.2"/><path d="M6.4 5.6h11.2l-1.5 4.2H7.9z"/><path d="M10 5.6l-.5 4.2M14 5.6l.5 4.2"/><path d="M8.8 9.8l.9 11.4h4.6l.9-11.4"/><path d="M10.2 14.2h3.6"/><path d="M5.5 21.2h13"/>'),
  // firefighter: helmet with comb, front shield and wide brim; face and shoulders
  fire: SVG('<path d="M5.4 10.6C5.4 6.9 8.3 4.6 12 4.6s6.6 2.3 6.6 6"/><path d="M2.8 10.6h18.4c-.6 1.2-1.6 1.8-3 1.8H5.8c-1.4 0-2.4-.6-3-1.8z"/><path d="M9.5 2.6h5v3.8c0 1.5-1.1 2.5-2.5 3.1-1.4-.6-2.5-1.6-2.5-3.1z" fill="currentColor"/><path d="M8.4 12.4v.7a3.6 3.6 0 0 0 7.2 0v-.7"/><path d="M4.2 21.6c.6-2.8 2.6-4.3 4.8-4.7l3 1.7 3-1.7c2.2.4 4.2 1.9 4.8 4.7"/><path d="M5 19.7h3.4M15.6 19.7H19"/>'),
  // emergency radio: handheld set with antenna, screen, grille, alert mark and signal waves
  radio: SVG('<rect x="6.6" y="7.4" width="9" height="13.8" rx="1.8"/><path d="M9 7.4V2.4"/><rect x="8.6" y="9.6" width="5" height="3.4" rx=".6"/><path d="M8.9 15.6h4.4M8.9 17.8h4.4"/><path d="M18.4 9a3.6 3.6 0 0 1 0 4.6"/><path d="M20.4 7a6.6 6.6 0 0 1 0 8.6"/><path d="M3.4 9.4v3.4M3.4 15.2v.1"/>'),
  // anything an Administrator adds later
  list: SVG('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4"/><path d="M8.5 10h7M8.5 13.5h7M8.5 17h4.5"/>'),
};
function iconKey(s) {
  const t = `${s.id} ${s.code} ${s.name}`.toLowerCase();
  if (/\bats\b|air traffic|tower/.test(t)) return 'tower';
  if (/\brfs\b|fire|rescue/.test(t)) return 'fire';
  if (/\bbrm\b|board|eoc|radio|emergenc/.test(t)) return 'radio';
  return 'list';
}
const secIcon = s => `<span class="ico" title="${esc(s.name)}">${ICONS[iconKey(s)]}</span>`;

// ---------------- app state ----------------
const App = {
  user: null, key: null, pfx: '', online: navigator.onLine, session: false,
  checklist: null, dis: {}, outbox: {}, lastSync: 0, syncedAt: 0,
  view: 'today', cur: null, hf: { from: '', to: '', status: '', q: '' },
  audit: { rows: [], done: false, from: '', to: '', q: '', loading: false },
  users: null, limits: null, adminTab: 'users', ce: null,
};
const me = () => App.user;
const isAdmin = () => App.user?.role === 'admin';

// ---------------- IndexedDB (encrypted local store) ----------------
let idb;
const openDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('di-app', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('vaults', { keyPath: 'username' }); d.createObjectStore('recs'); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const idbDo = (store, mode, fn) => new Promise((res, rej) => {
  const t = idb.transaction(store, mode); const q = fn(t.objectStore(store));
  t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
});
const vaultGet = u => idbDo('vaults', 'readonly', s => s.get(u));
const vaultPut = v => idbDo('vaults', 'readwrite', s => s.put(v));
const recPut = (k, v) => idbDo('recs', 'readwrite', s => s.put(v, k));
const recGet = k => idbDo('recs', 'readonly', s => s.get(k));
const recDel = k => idbDo('recs', 'readwrite', s => s.delete(k));
const recKeys = p => idbDo('recs', 'readonly', s => s.getAllKeys(IDBKeyRange.bound(p, p + '￿')));

const te = new TextEncoder(), td = new TextDecoder();
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function enc(key, obj) { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj))) }; }
async function dec(key, box) { return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.ct))); }

async function createVault(username, pw, user) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(pw, salt, ITER);
  await vaultPut({ username, salt, iter: ITER, check: await enc(key, { u: username }), profile: await enc(key, user) });
  return key;
}
async function openVault(username, pw) {
  const v = await vaultGet(username); if (!v) return null;
  const key = await deriveKey(pw, v.salt, v.iter);
  try { const c = await dec(key, v.check); if (c.u !== username) throw 0; } catch { return false; }
  return { key, user: await dec(key, v.profile) };
}
async function wipeUser(username) {
  for (const k of await recKeys(username + '|')) await recDel(k);
  await idbDo('vaults', 'readwrite', s => s.delete(username));
}
const saveDILocal = async d => { if (App.key) await recPut(App.pfx + 'di|' + d.id, await enc(App.key, d)); };
const delDILocal = id => recDel(App.pfx + 'di|' + id);
async function saveMeta() { if (App.key) await recPut(App.pfx + 'meta', await enc(App.key, { checklist: App.checklist, outbox: App.outbox, lastSync: App.lastSync, syncedAt: App.syncedAt, token: App.token || null })); }
async function loadLocal() {
  App.dis = {}; App.outbox = {}; App.lastSync = 0; App.checklist = null; App.token = null;
  const m = await recGet(App.pfx + 'meta');
  if (m) { try { Object.assign(App, await dec(App.key, m)); } catch { /* unreadable */ } }
  for (const k of await recKeys(App.pfx + 'di|')) {
    try { const d = await dec(App.key, await recGet(k)); App.dis[d.id] = d; } catch { /* skip */ }
  }
}
async function rekey(newPw) {
  const all = [];
  for (const k of await recKeys(App.pfx)) { try { all.push([k, await dec(App.key, await recGet(k))]); } catch {} }
  const key = await createVault(App.user.username, newPw, App.user);
  for (const [k, v] of all) await recPut(k, await enc(key, v));
  App.key = key;
}

// ---------------- network (Google Apps Script server) ----------------
const API_URL = (window.DI_CONFIG && window.DI_CONFIG.apiUrl) || '';
const apiReady = () => /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(API_URL);
function deviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Other';
  const app = /Electron/.test(ua) ? 'DI Windows app' : matchMedia('(display-mode: standalone)').matches ? 'installed app' : /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return os + ' · ' + app;
}
// Passwords never leave the device: the server only ever sees this slow, salted hash.
async function prehash(pw, username) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: te.encode('di-checklist|' + String(username).trim().toLowerCase()), iterations: 100000, hash: 'SHA-256' }, base, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}
function passwordProblem(pw, username) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers.';
  if (username && pw.toLowerCase().includes(String(username).trim().toLowerCase())) return 'Password must not contain the username.';
  return null;
}
async function rpc(action, payload = {}) {
  if (!apiReady()) throw Object.assign(new Error('The app is not connected to a server yet: put the Apps Script web app address in config.js.'), { status: 0 });
  let r;
  try {
    // text/plain keeps this a "simple" request that Google's servers accept from other sites
    r = await fetch(API_URL, { method: 'POST', redirect: 'follow', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...payload, action, token: App.token || null, device: deviceName() }) });
  } catch { setOnline(false); throw Object.assign(new Error('No connection to the server.'), { status: 0 }); }
  let j;
  try { j = await r.json(); } catch { setOnline(false); throw Object.assign(new Error('Server not reachable.'), { status: 0 }); }
  setOnline(true);
  if (!j.ok) {
    if (j.status === 401 && App.user && action !== 'login') setSession(false);
    throw Object.assign(new Error(j.error || 'Server error'), { status: j.status, data: j });
  }
  if (j.data && j.data.token) { App.token = j.data.token; if (App.key) saveMeta(); }
  return j.data;
}
// Keeps the rest of the app unchanged: REST-style calls are translated to server actions.
async function api(method, url, body = {}) {
  const [path, qs] = url.split('?'); const q = new URLSearchParams(qs || ''); const seg = path.split('/').filter(Boolean).slice(1); // drop "api"
  const id = seg[1] ? decodeURIComponent(seg[1]) : undefined;
  const key = method + ' ' + seg[0] + (seg[1] && !/^(password|verify|export|restore)$/.test(seg[1]) ? '/:id' : seg[1] ? '/' + seg[1] : '');
  const p = { ...body };
  const uname = p.username || App.user?.username;
  if ('password' in p && p.password) p.password = await prehash(p.password, uname);
  if ('old' in p && p.old) p.old = await prehash(p.old, uname);
  switch (key) {
    case 'GET status': return rpc('status');
    case 'POST setup': return rpc('setup', p);
    case 'POST login': return rpc('login', p);
    case 'POST logout': return rpc('logout');
    case 'GET me': return rpc('me');
    case 'POST me/password': return rpc('password', p);
    case 'GET users': return rpc('users.list');
    case 'POST users': return rpc('users.create', p);
    case 'PATCH users/:id': return rpc('users.update', { ...p, id });
    case 'GET checklist': return rpc('checklist.get');
    case 'PUT checklist': return rpc('checklist.save', { version: body.version, checklist: { sections: body.sections } });
    case 'GET dis': return rpc('dis.list', { since: Number(q.get('since')) || 0 });
    case 'PUT dis/:id': return rpc('dis.save', { ...p, id });
    case 'DELETE dis/:id': return rpc('dis.delete', { ...p, id });
    case 'POST faults/restore': return rpc('faults.restore', p);
    case 'GET audit': return rpc('audit.list', Object.fromEntries(q));
    case 'GET audit/verify': return rpc('audit.verify');
    case 'POST audit/export': return rpc('audit.export', p);
  }
  throw new Error('Unknown call ' + key);
}
function setOnline(v) { App.online = v; paintSync(); paintLoginNet(); }
function setSession(v) {
  App.session = v;
  const b = $('#banner');
  b.hidden = v || !App.online || !App.user;
  $('#bannerTxt').textContent = 'Your sign-in has expired. Sign in again to send your changes to the server.';
  paintSync();
}
addEventListener('online', () => reconnect());
// After an offline unlock, pick the server session back up if the saved sign-in is still valid; then sync.
async function reconnect() {
  const s = await checkServer();
  if (s && App.user && !App.session && App.token) {
    try { const r = await api('GET', '/api/me'); if (r.user.username === App.user.username && !r.user.mustChange) { App.user = { ...App.user, ...r.user }; App.session = true; } } catch {}
  }
  paintSync(); if (App.user) sync();
}
addEventListener('offline', () => setOnline(false));
async function checkServer() {
  try { const s = await api('GET', '/api/status'); paintLoginNet(); return s; } catch { paintLoginNet(); return null; }
}

// ---------------- sync ----------------
let syncing = false, fullPull = false;
const pickDI = d => ({ date: d.date, time: d.time, notes: d.notes, sig: d.sig, cl: d.cl, items: d.items });
async function sync() {
  if (syncing || !App.key || !App.session) return;
  syncing = true; paintSync();
  let changed = false;
  try {
    for (const [id, o] of Object.entries(App.outbox)) {
      const d = App.dis[id];
      if (!d) { delete App.outbox[id]; continue; }
      try {
        const out = await api('PUT', '/api/dis/' + encodeURIComponent(id), { di: pickDI(d), baseRev: d.rev || null, sign: !!o.sign });
        App.dis[id] = out; delete App.outbox[id]; await saveDILocal(out); changed = true;
      } catch (e) {
        if (e.status === 0 || e.status === 401 || e.status === 429) break;
        delete App.outbox[id];
        if (e.status === 409 && e.data?.server) {
          const copy = { ...clone(d), id: newId(), rev: 0, status: 'draft', _dirty: true, byUser: me().username, by: me().name, notes: '[Copy kept from this device — the original was changed elsewhere]\n' + (d.notes || '') };
          delete copy._localSigned;
          App.dis[copy.id] = copy; await saveDILocal(copy);
          App.dis[id] = e.data.server; await saveDILocal(e.data.server);
          toast('A DI was changed on another device. Your version was kept as a separate draft.', true);
        } else if (e.status === 410) {
          delete App.dis[id]; await delDILocal(id); toast(e.message, true);
        } else {
          if (d._localSigned) { d.status = 'draft'; delete d._localSigned; }
          d._dirty = true; await saveDILocal(d); fullPull = true;
          toast('Not saved to server: ' + e.message, true);
        }
        changed = true;
      }
    }
    if (App.session) {
      const r = await api('GET', '/api/dis?since=' + (fullPull ? 0 : App.lastSync));
      for (const d of r.dis) {
        if (d.deleted) { if (App.dis[d.id]) { delete App.dis[d.id]; await delDILocal(d.id); changed = true; } continue; }
        const local = App.dis[d.id];
        if (local && (local._dirty || App.outbox[d.id])) continue; // local edits win until saved; a real clash is caught on save
        App.dis[d.id] = d; await saveDILocal(d); changed = true;
      }
      fullPull = false;
      App.lastSync = r.now;
      const cl = await api('GET', '/api/checklist');
      if (!App.checklist || cl.version !== App.checklist.version) { App.checklist = cl; changed = true; }
      App.syncedAt = Date.now();
    }
    await saveMeta();
  } catch (e) { /* offline or expired: retried later */ }
  finally {
    syncing = false; paintSync();
    if (changed && App.view !== 'di' && App.view !== 'admin') render();
    if (changed && App.view === 'di') paintDIState();
  }
}
setInterval(() => { if (App.user) App.session ? sync() : reconnect(); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && App.user) reconnect(); });

function paintSync() {
  const n = Object.keys(App.outbox).length;
  let cls = '', t;
  if (!App.online) { cls = 'off'; t = n ? `Offline · ${n} waiting` : 'Offline · saved on device'; }
  else if (!App.session) { cls = 'warn'; t = n ? `${n} waiting · sign in` : 'Sign in to sync'; }
  else if (syncing) { cls = 'warn'; t = 'Syncing…'; }
  else if (n) { cls = 'warn'; t = `${n} waiting to sync`; }
  else t = 'Online · synced';
  if ($('#syncDot')) { $('#syncDot').className = 'dot ' + cls; $('#syncTxt').textContent = t; }
  $('#banner').hidden = App.session || !App.online || !App.user;
}
function paintLoginNet() {
  $('#lDot').className = 'dot' + (App.online ? '' : ' off');
  $('#lNet').textContent = App.online ? 'Connected to server' : 'Offline — you can sign in if you have used this device before';
}

// ---------------- login / lock ----------------
const lmsg = (t, err) => { const m = $('#lMsg'); m.textContent = t || ''; m.className = 'msg ' + (err ? 'err' : ''); };
function showLogin(mode = 'login') {
  $('#app').hidden = true; $('#login').hidden = false;
  $('#fLogin').hidden = mode !== 'login'; $('#fSetup').hidden = mode !== 'setup'; $('#fChange').hidden = mode !== 'change';
  $('#lTitle').textContent = { login: 'Sign in', setup: 'First-time setup', change: 'Choose a new password' }[mode];
  $('#lSub').textContent = { login: 'Section faults daily inspection', setup: 'Create the first Administrator account.', change: 'Your Administrator gave you a temporary password. Choose your own to continue.' }[mode];
  paintLoginNet();
  setTimeout(() => (mode === 'login' ? ($('#lUser').value ? $('#lPass') : $('#lUser')) : mode === 'setup' ? $('#sCode') : $('#cOld')).focus(), 50);
}
let unlockFails = 0;
$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault();
  const username = $('#lUser').value.trim().toLowerCase(), pw = $('#lPass').value;
  if (!username || !pw) return;
  const btn = $('#lGo'); btn.disabled = true; lmsg('Signing in…');
  try {
    let user = null, onlineOk = false;
    try { user = (await api('POST', '/api/login', { username, password: pw })).user; onlineOk = true; }
    catch (err) { if (err.status !== 0) { lmsg(err.message, true); return; } }
    if (onlineOk) {
      let v = await openVault(username, pw);
      let key;
      if (v === false) { await wipeUser(username); v = null; }
      key = v ? v.key : await createVault(username, pw, user);
      if (v) await vaultPut({ ...(await vaultGet(username)), profile: await enc(key, user) });
      await startSession(user, key, true);
      if (user.mustChange) { showLogin('change'); lmsg(''); return; }
    } else {
      if (unlockFails >= 5) { await new Promise(r => setTimeout(r, 3000 * (unlockFails - 4))); }
      const v = await openVault(username, pw);
      if (v === null) { lmsg('No connection, and this device has not been used by this account before. Connect to the network for your first sign-in.', true); return; }
      if (v === false) { unlockFails++; lmsg('Wrong username or password.', true); return; }
      unlockFails = 0;
      await startSession(v.user, v.key, false);
    }
    $('#lPass').value = ''; lmsg('');
    enterApp();
  } catch (err) { lmsg('Could not sign in: ' + err.message, true); }
  finally { btn.disabled = false; }
});
async function startSession(user, key, session) {
  const fresh = App.token;
  App.user = user; App.key = key; App.pfx = user.username + '|'; App.session = session;
  await loadLocal();
  if (session && fresh) App.token = fresh;
  await saveMeta();
  try { localStorage.setItem('di-last-user', user.username); } catch {}
}
function enterApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#whoName').textContent = App.user.name; $('#whoRole').textContent = ROLE[App.user.role];
  App.view = App.user.role === 'auditor' ? 'history' : 'today'; App.cur = null;
  paintSync(); render(); armLock();
  if (App.session) sync(); else reconnect();
}
$('#fSetup').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#sPass').value !== $('#sPass2').value) return lmsg('The two passwords do not match.', true);
  { const pp = passwordProblem($('#sPass').value, $('#sUser').value); if (pp) return lmsg(pp, true); }
  lmsg('Creating account…');
  try {
    const username = $('#sUser').value.trim().toLowerCase(), pw = $('#sPass').value;
    const { user } = await api('POST', '/api/setup', { setupCode: $('#sCode').value.trim(), name: $('#sName').value.trim(), username, password: pw });
    const key = await createVault(username, pw, user);
    await startSession(user, key, true); lmsg(''); enterApp();
    toast('Administrator account created. Add your team under Admin → Users.');
  } catch (err) { lmsg(err.message, true); }
});
$('#fChange').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#cNew').value !== $('#cNew2').value) return lmsg('The two new passwords do not match.', true);
  { const pp = passwordProblem($('#cNew').value, App.user.username); if (pp) return lmsg(pp, true); }
  try {
    const { user } = await api('POST', '/api/me/password', { old: $('#cOld').value, password: $('#cNew').value });
    App.user = user; await rekey($('#cNew').value);
    $('#cOld').value = $('#cNew').value = $('#cNew2').value = ''; lmsg(''); enterApp();
    toast('Password changed.');
  } catch (err) { lmsg(err.message, true); }
});
$('#lWipe').addEventListener('click', async () => {
  const u = $('#lUser').value.trim().toLowerCase();
  if (!u) return lmsg('Type the username whose saved data should be removed, then tap again.', true);
  if (!(await vaultGet(u))) return lmsg('Nothing saved on this device for that username.', true);
  if (!(await ask('Remove saved data?', `This deletes everything saved on this device for “${u}”, including changes that have not synced yet.`, 'Remove', true))) return;
  await wipeUser(u); lmsg('Removed.');
});

function lock(msg) {
  App.key = null; App.user = null; App.token = null; App.dis = {}; App.outbox = {}; App.cur = null; App.users = null; App.ce = null;
  $('#view').innerHTML = ''; $('#dlg').open && $('#dlg').close();
  showLogin('login'); if (msg) lmsg(msg);
}
let lockT;
function armLock() { clearTimeout(lockT); lockT = setTimeout(() => { if (App.user) { flushEdits(); lock('Locked after ' + LOCK_MINUTES + ' minutes without use. Sign in to continue.'); } }, LOCK_MINUTES * 60e3); }
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (App.user) armLock(); }, true);

// re-auth when the server session expired (e.g. after a long offline shift)
$('#bannerBtn').addEventListener('click', () => {
  dialog('Sign in again', `<form class="form" id="reauth"><p>Signed in as <b>${esc(me().name)}</b> (${esc(me().username)}).</p><label>Password<input type="password" id="raPw" autocomplete="current-password" required></label><div class="err" id="raMsg"></div><button class="btn" type="submit">Sign in and sync</button></form>`);
  $('#raPw').focus();
  $('#reauth').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', { username: me().username, password: $('#raPw').value }); setSession(true); closeDialog(); sync(); toast('Signed in. Syncing…'); }
    catch (err) { $('#raMsg').textContent = err.message; }
  });
});

// ---------------- dialogs ----------------
function dialog(title, html, wide) { $('#dlgT').textContent = title; $('#dlgB').innerHTML = html; $('#dlg').className = wide ? 'wide' : ''; if (!$('#dlg').open) $('#dlg').showModal(); }
function closeDialog() { if ($('#dlg').open) $('#dlg').close(); }
$('#dlgX').addEventListener('click', closeDialog);
function ask(title, text, ok = 'OK', danger) {
  return new Promise(res => {
    dialog(title, `<p>${esc(text)}</p><div class="acts"><button class="btn ${danger ? 'danger' : ''}" id="askOk" type="button">${esc(ok)}</button><button class="ghost" id="askNo" type="button">Cancel</button></div>`);
    const done = v => { $('#dlg').removeEventListener('close', onClose); closeDialog(); res(v); };
    const onClose = () => res(false);
    $('#dlg').addEventListener('close', onClose, { once: true });
    $('#askOk').onclick = () => done(true); $('#askNo').onclick = () => done(false);
  });
}

// ---------------- navigation ----------------
function tabsFor(role) {
  const t = [];
  if (role !== 'auditor') t.push(['today', 'Today’s DI']);
  t.push(['history', 'History'], ['faults', 'Faults']);
  if (role !== 'user') t.push(['audit', 'Audit trail']);
  if (role === 'admin') t.push(['admin', 'Admin']);
  t.push(['account', 'Account']);
  return t;
}
function render() {
  if (!App.user) return;
  const active = App.view === 'di' ? (App.cur && App.dis[App.cur] && isMine(App.dis[App.cur]) && App.dis[App.cur].status === 'draft' ? 'today' : 'history') : App.view;
  $('#tabs').innerHTML = tabsFor(App.user.role).map(([k, n]) => `<button type="button" data-tab="${k}" ${k === active ? 'aria-current="page"' : ''}>${n}</button>`).join('');
  $('#view').onclick = $('#view').oninput = null;
  const v = { today: viewToday, di: viewDI, history: viewHistory, faults: viewFaults, audit: viewAudit, admin: viewAdmin, account: viewAccount }[App.view] || viewToday;
  v();
}
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  flushEdits(); App.view = b.dataset.tab; App.cur = null; render(); scrollTo({ top: 0 });
});
$('#syncPill').addEventListener('click', () => { if (!App.session && App.online) $('#bannerBtn').click(); else { reconnect(); toast(App.online ? 'Syncing…' : 'Offline. Changes stay on this device and sync when you reconnect.'); } });

// ---------------- DI helpers ----------------
const items = d => d.cl.sections.flatMap(s => s.items.map(i => ({ ...i, sec: s })));
function counts(d) {
  let ok = 0, bad = 0, na = 0, pend = 0;
  for (const i of items(d)) { const s = d.items[i.id]?.s || ''; if (s === 'ok') ok++; else if (s === 'fault') bad++; else if (s === 'na') na++; else pend++; }
  return { ok, bad, na, pend, all: ok + bad + na + pend };
}
const isMine = d => d.byUser === me().username;
const canEdit = d => !!me() && me().role !== 'auditor' && !d.deleted && (isAdmin() || (isMine(d) && d.status !== 'signed'));
const sortedDIs = () => Object.values(App.dis).filter(d => !d.deleted).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || (b.updatedAt || 0) - (a.updatedAt || 0));
function newDI() {
  if (!App.checklist) { toast('The checklist has not been downloaded yet. Connect once to the server first.', true); return; }
  const d = { id: newId(), date: today(), time: nowT(), notes: '', sig: '', cl: { version: App.checklist.version, sections: clone(App.checklist.sections) }, items: {}, status: 'draft', rev: 0, by: me().name, byUser: me().username, _dirty: true };
  App.dis[d.id] = d; saveDILocal(d);
  App.cur = d.id; App.view = 'di'; render(); scrollTo({ top: 0 });
}
function openDI(id) { App.cur = id; App.view = 'di'; render(); scrollTo({ top: 0 }); }
function statusBadge(d) {
  if (d.status === 'signed') return `<span class="badge signed">Signed off</span>`;
  return `<span class="badge draft">Draft</span>`;
}
function syncNote(d) {
  if (App.outbox[d.id]) return 'Waiting to sync';
  if (d._dirty) return 'Changes saved on this device only';
  return d.updatedAt ? 'Saved to server ' + fmtTs(d.updatedAt) : '';
}

// ---------------- Today ----------------
function viewToday() {
  const mine = sortedDIs().filter(d => isMine(d) && d.status === 'draft');
  const last = sortedDIs().find(d => d.status === 'signed');
  $('#view').innerHTML = `
  <div class="grid2">
    <div class="card"><h2>Start a daily inspection</h2>
      <p class="mute">Date and start time are filled in for you. Everything is kept on this device as you go, and sent to the server when you save.</p>
      <div class="acts"><button class="btn" type="button" id="tNew">Start new DI</button></div>
    </div>
    <div class="card"><h2>Your drafts</h2>
      ${mine.length ? `<table><tbody>${mine.map(d => { const c = counts(d); return `<tr class="click" data-open="${esc(d.id)}"><td><b>${esc(fmtDate(d.date))}</b> ${esc(d.time)}<div class="detail">${esc(syncNote(d))}</div></td><td>${c.all - c.pend}/${c.all} checked${c.bad ? ` · <span class="err">${c.bad} fault${c.bad > 1 ? 's' : ''}</span>` : ''}</td></tr>`; }).join('')}</tbody></table>` : '<p class="mute">No drafts. Start a new DI to begin.</p>'}
    </div>
  </div>
  ${last ? `<div class="card"><h2>Last signed DI</h2><table><tbody><tr class="click" data-open="${esc(last.id)}"><td><b>${esc(fmtDate(last.date))}</b> ${esc(last.time)} · ${esc(last.by)}</td><td>${counts(last).bad ? `<span class="err">${counts(last).bad} open fault(s)</span>` : '<span class="okc">No faults</span>'}</td></tr></tbody></table></div>` : ''}`;
  $('#tNew').onclick = newDI;
  $('#view').querySelectorAll('[data-open]').forEach(r => r.addEventListener('click', () => openDI(r.dataset.open)));
}

// ---------------- DI editor / viewer ----------------
let saveLocalT;
function touch(d) { d._dirty = true; clearTimeout(saveLocalT); saveLocalT = setTimeout(() => saveDILocal(d), 300); }
function flushEdits() { const d = App.dis[App.cur]; if (d && d._dirty) { clearTimeout(saveLocalT); saveDILocal(d); } }
const iv = (d, k) => d.items[k] || (d.items[k] = { s: '', p: '', d: '', t: '', sub: {} });

function viewDI() {
  const d = App.dis[App.cur];
  if (!d) { App.view = 'history'; return render(); }
  const ed = canEdit(d);
  const dis = ed ? '' : 'disabled';
  $('#view').innerHTML = `
  <div class="dhead">
    <div><h2>DI ${esc(fmtDate(d.date))} · ${esc(d.time)}</h2>
      <div class="mute" id="diState"></div></div>
    <div class="dmeta">
      <label>Date<input type="date" id="dDate" value="${esc(d.date)}" ${dis}></label>
      <label>Start time<input type="time" id="dTime" value="${esc(d.time)}" ${dis}></label>
    </div>
  </div>
  <div class="board"><div><b id="cAll"></b><span>Items</span></div><div><b class="o" id="cOk"></b><span>OK</span></div><div><b class="f" id="cBad"></b><span>Faults</span></div><div><b class="p" id="cPend"></b><span>Still to check</span></div></div>
  <div class="bar"><i id="bOk" style="background:#3fc178"></i><i id="bBad" style="background:#ff6b5c"></i><i id="bNa" style="background:#77776f"></i></div>
  <div class="secnav">${d.cl.sections.map(s => `<a href="#sec-${esc(s.id)}" data-jump="${esc(s.id)}">${secIcon(s)}${esc(s.code)} <span id="nv-${esc(s.id)}"></span></a>`).join('')}<a href="#signoff" data-jump="signoff">Sign off</a></div>
  ${d.cl.sections.map(s => `<section class="sec" id="sec-${esc(s.id)}">
    <div class="sh"><h2>${secIcon(s)}<span class="code">${esc(s.code)}</span>${esc(s.name)}</h2><div class="r"><span class="prog" id="pg-${esc(s.id)}"></span>${ed ? `<button class="ghost sm" type="button" data-all="${esc(s.id)}">Mark rest OK</button>` : ''}</div></div>
    ${s.items.map(i => `<div class="row" id="r-${esc(i.id)}">
      <div class="nm">${esc(i.n)}<small id="t-${esc(i.id)}"></small></div>
      <div class="seg" role="group" aria-label="Status of ${esc(i.n)}">${Object.keys(ST).map(v => `<button type="button" data-k="${esc(i.id)}" data-v="${v}" aria-pressed="false" ${dis}>${ST[v]}</button>`).join('')}</div>
      <div class="det">${i.sub ? `<div class="chips">${i.sub.map(c => `<button type="button" class="chip" data-k="${esc(i.id)}" data-c="${esc(c)}" aria-pressed="false" ${dis}>${esc(c)}</button>`).join('')}</div>` : ''}
        <div class="dl"><input data-k="${esc(i.id)}" data-f="d" id="d-${esc(i.id)}" aria-label="Description for ${esc(i.n)}" placeholder="${esc(i.ph || 'Description / remarks')}" maxlength="500" ${dis}><select data-k="${esc(i.id)}" data-f="p" id="p-${esc(i.id)}" aria-label="Priority for ${esc(i.n)}" hidden ${dis}><option value="">Priority</option>${PRI.map(p => `<option>${p}</option>`).join('')}</select></div></div>
    </div>`).join('')}
  </section>`).join('')}
  <div class="grid2" id="signoff">
    <div class="card"><h2>Notes and remarks</h2>
      <textarea id="dNotes" aria-label="Notes and remarks" maxlength="5000" placeholder="Anything the next shift should know" ${dis}></textarea>
      <h3 style="font-size:20px;margin:16px 0 8px">Open faults in this DI</h3><ul class="flist" id="fList"></ul>
    </div>
    <div class="card"><h2>Sign off</h2>
      <p>DI carried out by <b>${esc(d.by)}</b>${d.signedAt ? `<br><span class="mute">Signed off ${esc(fmtTs(d.signedAt))}${d.signedBy && d.signedBy !== d.by ? ' by ' + esc(d.signedBy) : ''}</span>` : ''}</p>
      ${ed && d.status !== 'signed' ? `<div style="font-weight:600;font-size:15px">Signature</div><div class="sig"><canvas id="sig" aria-label="Signature pad: draw with finger or mouse"></canvas><span id="sigHint">Sign here</span></div><div class="acts"><button class="ghost sm" type="button" id="sigClr">Clear signature</button></div>`
        : d.sig ? `<img class="sigimg" alt="Signature" src="${esc(d.sig)}">` : '<p class="mute">Not signed.</p>'}
      <div class="acts" id="diActs"></div>
    </div>
  </div>`;
  const acts = [];
  if (ed && d.status !== 'signed') acts.push(`<button class="btn" type="button" id="aSign">Sign off &amp; submit</button>`, `<button class="ghost" type="button" id="aSave">Save draft</button>`, `<button class="ghost" type="button" id="aCarry">Copy open faults from last DI</button>`);
  if (ed && d.status === 'signed') acts.push(`<button class="btn" type="button" id="aSave">Save correction</button>`);
  acts.push(`<button class="ghost" type="button" id="aCsv">Export CSV</button>`, `<button class="ghost" type="button" id="aPdf">Print / PDF</button>`);
  if (isAdmin() && d.rev) acts.push(`<button class="ghost" type="button" id="aDel" style="color:var(--bad)">Delete…</button>`);
  if (ed && !d.rev && d.status !== 'signed') acts.push(`<button class="ghost" type="button" id="aDiscard" style="color:var(--bad)">Discard draft</button>`);
  $('#diActs').innerHTML = acts.join('');

  items(d).forEach(i => paintRow(d, i));
  $('#dNotes').value = d.notes || '';
  paintTotals(d); paintDIState();
  wireDI(d, ed);
}
function paintDIState() {
  const d = App.dis[App.cur]; const el = $('#diState'); if (!d || !el) return;
  el.innerHTML = `${statusBadge(d)} <span>${esc(syncNote(d))}</span>${canEdit(d) ? '' : ' · <span>View only</span>'}`;
}
function paintRow(d, i) {
  const v = d.items[i.id] || { sub: {} };
  document.querySelectorAll(`.seg button[data-k="${CSS.escape(i.id)}"]`).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v.s));
  document.querySelectorAll(`.chip[data-k="${CSS.escape(i.id)}"]`).forEach(b => b.setAttribute('aria-pressed', !!(v.sub && v.sub[b.dataset.c])));
  $('#r-' + CSS.escape(i.id)).classList.toggle('fault', v.s === 'fault' && !v.rd);
  const p = $('#p-' + CSS.escape(i.id)); p.hidden = v.s !== 'fault'; p.value = v.p || ''; p.classList.toggle('hi', v.p === 'High');
  const de = $('#d-' + CSS.escape(i.id)); if (document.activeElement !== de) de.value = v.d || '';
  $('#t-' + CSS.escape(i.id)).innerHTML = (v.t ? 'Checked ' + esc(v.t) : '') + (v.rd ? `<span class="rest">Restored ${esc(fmtDate(v.rd))} · ${esc(v.rtech)}${v.rnote ? ' — ' + esc(v.rnote) : ''}</span>` : '');
}
function paintTotals(d) {
  const c = counts(d);
  $('#cAll').textContent = c.all; $('#cOk').textContent = c.ok; $('#cBad').textContent = c.bad; $('#cPend').textContent = c.pend;
  $('#bOk').style.width = c.ok / c.all * 100 + '%'; $('#bBad').style.width = c.bad / c.all * 100 + '%'; $('#bNa').style.width = c.na / c.all * 100 + '%';
  for (const s of d.cl.sections) {
    const n = s.items.filter(i => d.items[i.id]?.s).length, f = s.items.filter(i => d.items[i.id]?.s === 'fault').length;
    $('#nv-' + CSS.escape(s.id)).textContent = `${n}/${s.items.length}`;
    const pg = $('#pg-' + CSS.escape(s.id)); pg.className = 'prog' + (n === s.items.length ? ' done' : '');
    pg.textContent = n === s.items.length ? `${s.code} complete${f ? ' · ' + f + ' fault' + (f > 1 ? 's' : '') : ''}` : `${n} of ${s.items.length} checked`;
  }
  const fl = items(d).filter(i => d.items[i.id]?.s === 'fault');
  $('#fList').innerHTML = fl.length ? fl.map(i => { const v = d.items[i.id]; return `<li>${secIcon(i.sec)}<b>${esc(i.sec.code)}</b><span>${esc(i.n)}${v.d ? ' — ' + esc(v.d) : ''}</span>${v.p ? `<span class="badge ${v.p === 'High' ? 'bad' : 'mute'}">${esc(v.p)}</span>` : ''}${v.rd ? '<span class="badge signed">Restored</span>' : ''}</li>`; }).join('') : '<li class="mute">No faults recorded.</li>';
}
function wireDI(d, ed) {
  const V = $('#view');
  V.querySelectorAll('[data-jump]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); document.getElementById(a.dataset.jump === 'signoff' ? 'signoff' : 'sec-' + a.dataset.jump)?.scrollIntoView({ behavior: 'smooth' }); }));
  $('#aCsv').onclick = () => exportDICsv([d], `DI_${d.date}_${d.time.replace(':', '')}`);
  $('#aPdf').onclick = () => printDIs([d]);
  if ($('#aDel')) $('#aDel').onclick = () => deleteDI(d);
  if (!ed) return;
  const byK = k => items(d).find(i => i.id === k);
  V.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.all) {
      d.cl.sections.find(s => s.id === b.dataset.all).items.forEach(i => { const v = iv(d, i.id); if (!v.s) { v.s = 'ok'; v.t = nowT(); (i.sub || []).forEach(c => v.sub[c] = true); paintRow(d, { ...i }); } });
      touch(d); paintTotals(d); paintDIState(); return;
    }
    const i = byK(b.dataset.k); if (!i) return; const v = iv(d, i.id);
    if (b.dataset.v) {
      v.s = v.s === b.dataset.v ? '' : b.dataset.v; v.t = v.s ? nowT() : '';
      if (v.s === 'ok' && i.sub) i.sub.forEach(c => v.sub[c] = true);
      if (v.s === 'fault' && !v.p) v.p = 'Medium';
      paintRow(d, i); paintTotals(d); touch(d); paintDIState();
      if (v.s === 'fault') $('#d-' + CSS.escape(i.id)).focus();
    } else if (b.dataset.c) { v.sub[b.dataset.c] = !v.sub[b.dataset.c]; if (!v.sub[b.dataset.c]) delete v.sub[b.dataset.c]; paintRow(d, i); touch(d); paintDIState(); }
  };
  V.oninput = e => {
    const el = e.target;
    if (el.dataset.k) { const v = iv(d, el.dataset.k); if (el.dataset.f === 'p') { v.p = el.value; el.classList.toggle('hi', v.p === 'High'); } else v.d = el.value; paintTotals(d); }
    else if (el.id === 'dNotes') d.notes = el.value;
    else if (el.id === 'dDate') d.date = el.value;
    else if (el.id === 'dTime') d.time = el.value;
    else return;
    touch(d); paintDIState();
  };
  if ($('#sig')) wireSig(d);
  if ($('#aSave')) $('#aSave').onclick = () => submitDI(d, false);
  if ($('#aSign')) $('#aSign').onclick = () => submitDI(d, true);
  if ($('#aCarry')) $('#aCarry').onclick = () => carryFaults(d);
  if ($('#aDiscard')) $('#aDiscard').onclick = async () => {
    if (!(await ask('Discard this draft?', 'It has never been sent to the server, so it will be gone for good.', 'Discard', true))) return;
    delete App.dis[d.id]; delete App.outbox[d.id]; await delDILocal(d.id); await saveMeta(); App.view = 'today'; App.cur = null; render();
  };
}
function wireSig(d) {
  const cv = $('#sig'), cx = cv.getContext('2d'), hint = $('#sigHint'); let drawing = false, last = null;
  const drawStored = () => {
    const r = cv.getBoundingClientRect(); cx.clearRect(0, 0, r.width, r.height); hint.hidden = !!d.sig;
    if (d.sig) { const im = new Image(); im.onload = () => { cx.clearRect(0, 0, r.width, r.height); cx.drawImage(im, 0, 0, r.width, r.height); }; im.src = d.sig; }
  };
  const size = () => { if (!cv.isConnected) return ro.disconnect(); const r = cv.getBoundingClientRect(), dp = devicePixelRatio || 1; cv.width = Math.max(1, r.width * dp); cv.height = Math.max(1, r.height * dp); cx.setTransform(dp, 0, 0, dp, 0, 0); drawStored(); };
  const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => { drawing = true; last = pt(e); cv.setPointerCapture(e.pointerId); hint.hidden = true; });
  cv.addEventListener('pointermove', e => { if (!drawing) return; const p = pt(e); cx.strokeStyle = '#111'; cx.lineWidth = 2.2; cx.lineCap = 'round'; cx.beginPath(); cx.moveTo(...last); cx.lineTo(...p); cx.stroke(); last = p; });
  const end = () => { if (!drawing) return; drawing = false; const t = document.createElement('canvas'); t.width = 480; t.height = Math.round(480 * cv.height / cv.width) || 140; t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height); d.sig = t.toDataURL('image/png'); touch(d); paintDIState(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  $('#sigClr').onclick = () => { d.sig = ''; drawStored(); touch(d); paintDIState(); };
  const ro = new ResizeObserver(size); ro.observe(cv);
}
async function submitDI(d, sign) {
  if (!d.date || !d.time) return toast('Fill in the date and start time.', true);
  if (sign) {
    const c = counts(d);
    if (!d.sig) { toast('Draw your signature before signing off.', true); $('#sig')?.scrollIntoView({ block: 'center' }); return; }
    const noPrio = items(d).filter(i => d.items[i.id]?.s === 'fault' && !d.items[i.id]?.d);
    if (c.pend && !(await ask('Items not checked', `${c.pend} item(s) have no status yet. Sign off anyway? After signing, only an Administrator can change this DI.`, 'Sign off anyway'))) return;
    if (!c.pend && !(await ask('Sign off this DI?', `${c.ok} OK, ${c.bad} fault(s), ${c.na} N/A. After signing, only an Administrator can change it.`, 'Sign off'))) return;
    if (noPrio.length) toast(`Tip: ${noPrio.length} fault(s) have no description.`);
    d.status = 'signed'; d._localSigned = true;
  }
  d._dirty = false;
  App.outbox[d.id] = { sign: sign || (App.outbox[d.id]?.sign ?? false) };
  await saveDILocal(d); await saveMeta();
  paintSync();
  if (App.online && App.session) { await sync(); }
  const now = App.dis[d.id];
  if (now && !App.outbox[d.id] && !now._dirty) toast(sign ? 'Signed off and saved to the server.' : 'Saved to the server.');
  else if (now) toast(App.online && !App.session ? 'Saved on this device. Sign in again to send it.' : 'Saved on this device. It will sync when you are back online.');
  if (App.dis[App.cur]) viewDI();
}
function carryFaults(d) {
  const prev = sortedDIs().find(x => x.id !== d.id && x.status === 'signed');
  if (!prev) return toast('No signed DI to copy from yet.', true);
  let n = 0;
  for (const i of items(d)) {
    const pv = prev.items[i.id];
    if (pv?.s === 'fault' && !pv.rd && !d.items[i.id]?.s) { const v = iv(d, i.id); v.s = 'fault'; v.p = pv.p || 'Medium'; v.d = pv.d || ''; v.t = ''; paintRow(d, i); n++; }
  }
  touch(d); paintTotals(d); paintDIState();
  toast(n ? `${n} open fault(s) copied from ${fmtDate(prev.date)}. Recheck each one.` : 'No open faults to copy.');
}
async function deleteDI(d) {
  if (!App.online || !App.session) return toast('Deleting needs a connection to the server.', true);
  dialog('Delete this DI?', `<form class="form" id="delF"><p>DI ${esc(fmtDate(d.date))} ${esc(d.time)} by ${esc(d.by)} will be removed for everyone. The audit trail keeps a record of the deletion and your reason.</p><label>Reason<input id="delR" required maxlength="300"></label><div class="err" id="delM"></div><div class="acts"><button class="btn danger" type="submit">Delete</button></div></form>`);
  $('#delF').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('DELETE', '/api/dis/' + encodeURIComponent(d.id), { reason: $('#delR').value }); delete App.dis[d.id]; await delDILocal(d.id); closeDialog(); App.view = 'history'; App.cur = null; render(); toast('Deleted.'); sync(); }
    catch (err) { $('#delM').textContent = err.message; }
  });
}

// ---------------- History ----------------
function viewHistory() {
  const f = App.hf;
  const list = sortedDIs().filter(d => (!f.from || d.date >= f.from) && (!f.to || d.date <= f.to) && (!f.status || d.status === f.status) && (!f.q || (d.by || '').toLowerCase().includes(f.q.toLowerCase())));
  $('#view').innerHTML = `<div class="card"><h2>Inspection history</h2>
    <div class="filters">
      <label>From<input type="date" id="hFrom" value="${esc(f.from)}"></label>
      <label>To<input type="date" id="hTo" value="${esc(f.to)}"></label>
      <label>Status<select id="hSt"><option value="">All</option><option value="signed" ${f.status === 'signed' ? 'selected' : ''}>Signed off</option><option value="draft" ${f.status === 'draft' ? 'selected' : ''}>Draft</option></select></label>
      <label>Technician<input id="hQ" value="${esc(f.q)}" placeholder="Name"></label>
    </div>
    <div class="acts" style="margin:0 0 14px"><button class="ghost" type="button" id="hCsv">Export CSV (${list.length})</button><button class="ghost" type="button" id="hPdf">Print / PDF (${list.length})</button></div>
    ${list.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Time</th><th>By</th><th>Status</th><th>OK</th><th>Faults</th><th>Not checked</th></tr></thead><tbody>${list.map(d => { const c = counts(d); return `<tr class="click" data-open="${esc(d.id)}"><td><b>${esc(fmtDate(d.date))}</b></td><td>${esc(d.time)}</td><td>${esc(d.by)}</td><td>${statusBadge(d)}${App.outbox[d.id] || d._dirty ? ' <span class="badge mute">Not synced</span>' : ''}</td><td class="n">${c.ok}</td><td class="n ${c.bad ? 'f' : ''}">${c.bad}</td><td class="n">${c.pend}</td></tr>`; }).join('')}</tbody></table></div>` : `<p class="mute">${Object.keys(App.dis).length ? 'No inspections match these filters.' : App.session ? 'No inspections saved yet.' : 'Nothing on this device yet. Connect to download inspections.'}</p>`}
  </div>`;
  const upd = () => { App.hf = { from: $('#hFrom').value, to: $('#hTo').value, status: $('#hSt').value, q: $('#hQ').value }; viewHistory(); };
  ['hFrom', 'hTo', 'hSt'].forEach(id => $('#' + id).addEventListener('change', upd));
  $('#hQ').addEventListener('change', upd);
  $('#view').querySelectorAll('[data-open]').forEach(r => r.addEventListener('click', () => openDI(r.dataset.open)));
  const range = `${f.from || 'start'} to ${f.to || 'today'}`;
  $('#hCsv').onclick = () => list.length ? exportDICsv(list, `DI_history_${f.from || 'all'}_${f.to || today()}`, range) : toast('Nothing to export.', true);
  $('#hPdf').onclick = () => list.length ? printDIs(list, range) : toast('Nothing to print.', true);
}

// ---------------- Faults ----------------
function faultRegister() {
  const open = new Map(), restored = [];
  for (const d of sortedDIs().slice().reverse()) {
    for (const i of items(d)) {
      const v = d.items[i.id]; if (!v || v.s !== 'fault') continue;
      if (v.rd) { restored.push({ id: i.id, name: i.n, code: i.sec.code, sec: i.sec, rd: v.rd, rtech: v.rtech, rnote: v.rnote, rby: v.rby, rat: v.rat }); continue; }
      const f = open.get(i.id) || { id: i.id, name: i.n, code: i.sec.code, first: d.date, last: d.date, n: 0, d: '', p: '' };
      f.name = i.n; f.code = i.sec.code; f.sec = i.sec; f.last = d.date; f.n++; if (v.d) f.d = v.d; if (v.p) f.p = v.p;
      open.set(i.id, f);
    }
  }
  const seen = new Set();
  const rest = restored.filter(r => { const k = r.id + r.rd + r.rat; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => (b.rat || 0) - (a.rat || 0));
  return { open: [...open.values()].sort((a, b) => (PRI.indexOf(b.p) - PRI.indexOf(a.p)) || a.first.localeCompare(b.first)), restored: rest };
}
function viewFaults() {
  const { open, restored } = faultRegister();
  $('#view').innerHTML = `<div class="card"><h2>Open faults (${open.length})</h2>
    <p class="mute">Every fault reported in a DI stays here until an Administrator records it as restored.</p>
    ${open.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Section</th><th>Item</th><th>Priority</th><th>First reported</th><th>Latest</th><th>DIs</th><th>Description</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>${open.map(f => `<tr><td>${secIcon(f.sec)}<b>${esc(f.code)}</b></td><td>${esc(f.name)}</td><td>${f.p ? `<span class="badge ${f.p === 'High' ? 'bad' : 'mute'}">${esc(f.p)}</span>` : ''}</td><td>${esc(fmtDate(f.first))}</td><td>${esc(fmtDate(f.last))}</td><td>${f.n}</td><td>${esc(f.d)}</td>${isAdmin() ? `<td><button class="ghost sm" type="button" data-restore="${esc(f.id)}">Mark restored</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="okc">No open faults.</p>'}
    <div class="acts"><button class="ghost" type="button" id="fCsv">Export CSV</button><button class="ghost" type="button" id="fPdf">Print / PDF</button></div>
  </div>
  <div class="card"><h2>Restored</h2>
    ${restored.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Section</th><th>Item</th><th>Date restored</th><th>Technician</th><th>Note</th><th>Recorded by</th></tr></thead><tbody>${restored.slice(0, 100).map(r => `<tr><td>${secIcon(r.sec)}<b>${esc(r.code)}</b></td><td>${esc(r.name)}</td><td>${esc(fmtDate(r.rd))}</td><td>${esc(r.rtech)}</td><td>${esc(r.rnote)}</td><td>${esc(r.rby)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">Nothing restored yet.</p>'}
  </div>`;
  $('#view').querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', () => restoreFault(open.find(f => f.id === b.dataset.restore))));
  $('#fCsv').onclick = () => { downloadCsv([['Section', 'Item', 'Priority', 'First reported', 'Latest DI', 'DIs reporting it', 'Description'], ...open.map(f => [f.code, f.name, f.p, fmtDate(f.first), fmtDate(f.last), f.n, f.d]), [], ['Restored'], ['Section', 'Item', 'Date restored', 'Technician', 'Note', 'Recorded by'], ...restored.map(r => [r.code, r.name, fmtDate(r.rd), r.rtech, r.rnote, r.rby])], `Fault_register_${today()}`); logExport('fault register', 'csv', ''); };
  $('#fPdf').onclick = () => {
    printHtml(`<h1>Fault register</h1><div class="meta">Open faults: ${open.length} · printed ${esc(fmtTs(Date.now()))}</div>
      <table><thead><tr><th>Section</th><th>Item</th><th>Priority</th><th>First reported</th><th>Latest</th><th>DIs</th><th>Description</th></tr></thead><tbody>${open.map(f => `<tr><td>${esc(f.code)}</td><td>${esc(f.name)}</td><td class="${f.p === 'High' ? 'f' : ''}">${esc(f.p)}</td><td>${esc(fmtDate(f.first))}</td><td>${esc(fmtDate(f.last))}</td><td>${f.n}</td><td>${esc(f.d)}</td></tr>`).join('') || '<tr><td colspan="7">None</td></tr>'}</tbody></table>
      <h2>Restored</h2><table><thead><tr><th>Section</th><th>Item</th><th>Date restored</th><th>Technician</th><th>Note</th><th>Recorded by</th></tr></thead><tbody>${restored.map(r => `<tr><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td>${esc(fmtDate(r.rd))}</td><td>${esc(r.rtech)}</td><td>${esc(r.rnote)}</td><td>${esc(r.rby)}</td></tr>`).join('') || '<tr><td colspan="6">None</td></tr>'}</tbody></table>`, 'fault register');
  };
}
function restoreFault(f) {
  if (!App.online || !App.session) return toast('Recording a restore needs a connection to the server.', true);
  dialog('Fault restored', `<form class="form" id="rsF"><p><b>${esc(f.code)} ${esc(f.name)}</b>${f.d ? ' — ' + esc(f.d) : ''}</p>
    <label>Date restored<input type="date" id="rsD" value="${today()}" required></label>
    <label>Technician who restored it (techs sign)<input id="rsT" required maxlength="60"></label>
    <label>Note (optional)<input id="rsN" maxlength="300" placeholder="e.g. replaced PSU"></label>
    <div class="err" id="rsM"></div><div class="acts"><button class="btn" type="submit">Record as restored</button></div></form>`);
  $('#rsT').focus();
  $('#rsF').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('POST', '/api/faults/restore', { item: f.id, date: $('#rsD').value, tech: $('#rsT').value, note: $('#rsN').value }); closeDialog(); toast('Fault recorded as restored.'); await sync(); viewFaults(); }
    catch (err) { $('#rsM').textContent = err.message; }
  });
}

// ---------------- Audit trail ----------------
const ACTION = { setup: 'First setup', login: 'Signed in', logout: 'Signed out', login_failed: 'Failed sign-in', login_blocked: 'Sign-in blocked (locked)', account_locked: 'Account locked', password_changed: 'Changed password', user_created: 'User created', user_updated: 'User changed', checklist_updated: 'Checklist changed', di_created: 'DI created', di_updated: 'DI updated', di_signed: 'DI signed off', di_signed_edited: 'Signed DI corrected', di_deleted: 'DI deleted', fault_restored: 'Fault restored', audit_verified: 'Audit trail verified', exported: 'Exported' };
function detailText(r) {
  const d = r.detail; if (!d) return '';
  const parts = [];
  for (const [k, v] of Object.entries(d)) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (k === 'items' && Array.isArray(v)) parts.push('Items: ' + v.map(c => c.item + ' (' + Object.entries(c).filter(([x]) => x !== 'item').map(([x, y]) => `${x} ${Array.isArray(y) ? `“${y[0]}” → “${y[1]}”` : y}`).join(', ') + ')').join('; '));
    else if (k === 'changes' && typeof v === 'object') parts.push('Changes: ' + Object.entries(v).map(([x, y]) => `${x} ${Array.isArray(y) ? `${y[0]} → ${y[1]}` : y}`).join(', '));
    else if (Array.isArray(v)) parts.push(`${k}: ${v.join(', ')}`);
    else if (typeof v === 'object') parts.push(`${k}: ${JSON.stringify(v)}`);
    else parts.push(`${k}: ${v}`);
  }
  return parts.join(' · ');
}
async function loadAudit(more) {
  const A = App.audit; if (A.loading) return; A.loading = true;
  try {
    const before = more && A.rows.length ? A.rows[A.rows.length - 1].seq : '';
    const q = new URLSearchParams({ limit: 200 }); if (before) q.set('before', before);
    if (A.from) q.set('from', new Date(A.from + 'T00:00').getTime()); if (A.to) q.set('to', new Date(A.to + 'T23:59:59').getTime());
    const r = await api('GET', '/api/audit?' + q);
    A.rows = more ? A.rows.concat(r.rows) : r.rows; A.done = r.rows.length < 200; A.err = '';
  } catch (e) { A.err = e.message; }
  A.loading = false; if (App.view === 'audit') viewAudit(true);
}
function viewAudit(skipLoad) {
  const A = App.audit;
  if (!skipLoad) { A.rows = []; A.done = false; if (App.online && App.session) loadAudit(); }
  const q = A.q.toLowerCase();
  const rows = A.rows.filter(r => !q || [r.username, r.role, ACTION[r.action] || r.action, r.target, detailText(r), r.device].join(' ').toLowerCase().includes(q));
  $('#view').innerHTML = `<div class="card"><h2>Audit trail</h2>
    <p class="mute">Every sign-in, change, signature, restore, deletion and export is recorded here with who, when and from which device. Records can't be edited or removed, and each one is chained to the one before it, so tampering shows up in the integrity check.</p>
    ${!App.online || !App.session ? '<p class="err">The audit trail is read live from the server. Connect and sign in to see it.</p>' : ''}
    <div class="filters">
      <label>From<input type="date" id="aFrom" value="${esc(A.from)}"></label>
      <label>To<input type="date" id="aTo" value="${esc(A.to)}"></label>
      <label style="width:240px">Search<input id="aQ" value="${esc(A.q)}" placeholder="User, action, item…"></label>
    </div>
    <div class="acts" style="margin:0 0 14px"><button class="btn" type="button" id="aVerify">Check integrity</button><button class="ghost" type="button" id="aCsv">Export CSV</button><button class="ghost" type="button" id="aPdf">Print / PDF</button><span id="aVer"></span></div>
    ${A.err ? `<p class="err">${esc(A.err)}</p>` : ''}
    ${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>#</th><th>When</th><th>User</th><th>Action</th><th>Target</th><th>Details</th><th>Device</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.seq}</td><td>${esc(fmtTs(r.ts))}</td><td>${esc(r.username || '—')}${r.role ? ` <span class="mute">(${esc(ROLE[r.role] || r.role)})</span>` : ''}</td><td><b>${esc(ACTION[r.action] || r.action)}</b></td><td>${esc(r.target)}</td><td class="detail">${esc(detailText(r))}</td><td class="detail ip">${esc(r.device)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mute">${A.loading ? 'Loading…' : 'No records.'}</p>`}
    ${!A.done && A.rows.length ? '<div class="acts"><button class="ghost" type="button" id="aMore">Load older records</button></div>' : ''}
  </div>`;
  const reload = () => { A.from = $('#aFrom').value; A.to = $('#aTo').value; viewAudit(); };
  $('#aFrom').addEventListener('change', reload); $('#aTo').addEventListener('change', reload);
  $('#aQ').addEventListener('change', () => { A.q = $('#aQ').value; viewAudit(true); });
  if ($('#aMore')) $('#aMore').onclick = () => loadAudit(true);
  $('#aVerify').onclick = async () => {
    try { const v = await api('GET', '/api/audit/verify'); $('#aVer').innerHTML = v.ok ? `<span class="okc">✓ Intact — all ${v.rows} records check out.</span>` : `<span class="err">✗ Broken at record #${v.brokenAt}. The audit file has been altered outside the app.</span>`; }
    catch (e) { $('#aVer').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
  const fullRange = async () => {
    const q = new URLSearchParams({ limit: 5000 });
    if (A.from) q.set('from', new Date(A.from + 'T00:00').getTime()); if (A.to) q.set('to', new Date(A.to + 'T23:59:59').getTime());
    const r = await api('GET', '/api/audit?' + q);
    return r.rows.filter(r => !A.q || [r.username, r.role, ACTION[r.action] || r.action, r.target, detailText(r), r.device].join(' ').toLowerCase().includes(A.q.toLowerCase()));
  };
  const rangeTxt = `${A.from || 'start'} to ${A.to || 'now'}${A.q ? ' · search “' + A.q + '”' : ''}`;
  $('#aCsv').onclick = async () => {
    try { const all = await fullRange(); downloadCsv([['#', 'Date/time', 'User', 'Role', 'Action', 'Target', 'Details', 'Device', 'Record hash'], ...all.map(r => [r.seq, fmtTs(r.ts), r.username, ROLE[r.role] || r.role, ACTION[r.action] || r.action, r.target, detailText(r), r.device, r.hash])], `Audit_trail_${A.from || 'all'}_${A.to || today()}`); logExport('audit trail', 'csv', rangeTxt); }
    catch (e) { toast(e.message, true); }
  };
  $('#aPdf').onclick = async () => {
    try { const all = await fullRange(); printHtml(`<h1>Audit trail</h1><div class="meta">${esc(rangeTxt)} · ${all.length} records</div><table><thead><tr><th>#</th><th>When</th><th>User</th><th>Action</th><th>Target</th><th>Details</th><th>Device</th></tr></thead><tbody>${all.map(r => `<tr><td>${r.seq}</td><td>${esc(fmtTs(r.ts))}</td><td>${esc(r.username || '')}</td><td>${esc(ACTION[r.action] || r.action)}</td><td>${esc(r.target)}</td><td>${esc(detailText(r))}</td><td>${esc(r.device)}</td></tr>`).join('')}</tbody></table>`, 'audit trail', rangeTxt); }
    catch (e) { toast(e.message, true); }
  };
}

// ---------------- Admin ----------------
function viewAdmin() {
  $('#view').innerHTML = `<div class="subtabs"><button type="button" data-st="users" aria-pressed="${App.adminTab === 'users'}">Users</button><button type="button" data-st="checklist" aria-pressed="${App.adminTab === 'checklist'}">Checklist items</button></div><div id="adminBody"></div>`;
  $('#view').querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { App.adminTab = b.dataset.st; viewAdmin(); }));
  if (!App.online || !App.session) { $('#adminBody').innerHTML = '<div class="card"><p class="err">Admin tools need a live connection to the server. Connect and sign in.</p></div>'; return; }
  App.adminTab === 'users' ? adminUsers() : adminChecklist();
}
async function adminUsers() {
  const B = $('#adminBody'); B.innerHTML = '<div class="card"><p class="mute">Loading users…</p></div>';
  let r; try { r = await api('GET', '/api/users'); } catch (e) { B.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; return; }
  App.users = r.users;
  const active = role => r.users.filter(u => u.role === role && u.active).length;
  B.innerHTML = `<div class="card"><h2>Users</h2>
    <div class="caps">${Object.entries(r.limits).map(([k, n]) => `<div><b>${active(k)}/${n}</b> ${ROLE[k]}${n > 1 ? 's' : ''}</div>`).join('')}</div>
    <div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${r.users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.username)}</td><td>${esc(ROLE[u.role])}</td><td>${!u.active ? '<span class="badge mute">Disabled</span>' : u.locked ? '<span class="badge bad">Locked</span>' : u.mustChange ? '<span class="badge draft">Temporary password</span>' : '<span class="badge signed">Active</span>'}</td><td><button class="ghost sm" type="button" data-edit="${u.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>
    <div class="acts"><button class="btn" type="button" id="uAdd">Add user</button></div></div>`;
  $('#uAdd').onclick = () => userForm(null);
  B.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => userForm(r.users.find(u => u.id === +b.dataset.edit))));
}
function userForm(u) {
  const roleOpts = Object.keys(ROLE).map(k => `<option value="${k}" ${u?.role === k ? 'selected' : ''}>${ROLE[k]}</option>`).join('');
  dialog(u ? 'Edit ' + u.name : 'Add user', `<form class="form" id="uF">
    <label>Full name<input id="uName" value="${esc(u?.name || '')}" required maxlength="60"></label>
    ${u ? `<p class="mute">Username: <b>${esc(u.username)}</b></p>` : '<label>Username<input id="uUser" required autocapitalize="none" spellcheck="false" maxlength="40" placeholder="e.g. mkokaua"></label>'}
    <label>Role<select id="uRole">${roleOpts}</select></label>
    ${u ? `<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" id="uAct" style="width:24px;min-height:24px" ${u.active ? 'checked' : ''}> Account active</label>` : ''}
    <label>${u ? 'Reset password (leave blank to keep)' : 'Temporary password'}<input id="uPw" type="text" autocomplete="off" ${u ? '' : 'required'} placeholder="10+ characters, letters and numbers"></label>
    <p class="mute" style="margin:0">${u ? 'A reset password is temporary: they must choose their own at next sign-in.' : 'Give this to them in person. They must change it at first sign-in.'}</p>
    ${u?.locked ? '<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" id="uUnlock" style="width:24px;min-height:24px" checked> Unlock account now</label>' : ''}
    <div class="err" id="uM"></div><div class="acts"><button class="btn" type="submit">${u ? 'Save' : 'Create user'}</button></div></form>`);
  $('#uF').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const tp = $('#uPw').value; if (tp) { const pp = passwordProblem(tp, u ? u.username : $('#uUser').value); if (pp) throw new Error('Temporary password: ' + pp); }
      if (u) await api('PATCH', '/api/users/' + u.id, { username: u.username, name: $('#uName').value, role: $('#uRole').value, active: $('#uAct').checked, password: $('#uPw').value || undefined, unlock: $('#uUnlock')?.checked });
      else await api('POST', '/api/users', { name: $('#uName').value, username: $('#uUser').value, role: $('#uRole').value, password: $('#uPw').value });
      closeDialog(); toast(u ? 'User saved.' : 'User created.'); adminUsers();
    } catch (err) { $('#uM').textContent = err.message; }
  });
}
async function adminChecklist() {
  const B = $('#adminBody');
  if (!App.ce) { try { const c = await api('GET', '/api/checklist'); App.ce = { version: c.version, sections: clone(c.sections) }; } catch (e) { B.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; return; } }
  const C = App.ce;
  B.innerHTML = `<div class="card"><h2>Checklist items</h2>
    <p class="mute">Changes apply to new DIs. Saved DIs keep the list they were done with. Renaming an item keeps its fault history together.</p>
    ${C.sections.map((s, si) => `<div class="card" style="background:var(--bg)">
      <div class="ce-sec"><label>Code<input data-s="${si}" data-f="code" value="${esc(s.code)}" maxlength="8"></label><label>Section name<input data-s="${si}" data-f="name" value="${esc(s.name)}" maxlength="60"></label><div class="mv" style="display:flex;gap:4px"><button class="ghost sm" type="button" data-sup="${si}" aria-label="Move section up">↑</button><button class="ghost sm" type="button" data-sdel="${si}" aria-label="Remove section">✕</button></div></div>
      <div class="ce-item mute" style="font-size:13px;border:0"><span>Item</span><span>Hint shown in description</span><span>Sub-checks (comma separated)</span><span></span></div>
      ${s.items.map((it, ii) => `<div class="ce-item"><input data-s="${si}" data-i="${ii}" data-f="n" value="${esc(it.n)}" maxlength="60" aria-label="Item name"><input data-s="${si}" data-i="${ii}" data-f="ph" value="${esc(it.ph || '')}" maxlength="80" aria-label="Hint" placeholder="Hint"><input data-s="${si}" data-i="${ii}" data-f="sub" value="${esc((it.sub || []).join(', '))}" aria-label="Sub-checks" placeholder="e.g. A, B"><div class="mv"><button type="button" data-up="${si}:${ii}" aria-label="Move up">↑</button><button type="button" data-dn="${si}:${ii}" aria-label="Move down">↓</button><button type="button" data-del="${si}:${ii}" aria-label="Remove">✕</button></div></div>`).join('')}
      <div class="acts"><button class="ghost sm" type="button" data-add="${si}">Add item</button></div></div>`).join('')}
    <div class="acts"><button class="ghost" type="button" id="ceSec">Add section</button></div>
    <div class="acts"><button class="btn" type="button" id="ceSave">Save checklist</button><button class="ghost" type="button" id="ceReset">Discard changes</button><span class="err" id="ceM"></span></div></div>`;
  B.querySelectorAll('input[data-s]').forEach(el => el.addEventListener('input', () => {
    const s = C.sections[+el.dataset.s];
    if (el.dataset.i == null) s[el.dataset.f] = el.value;
    else { const it = s.items[+el.dataset.i]; if (el.dataset.f === 'sub') it.sub = el.value.split(',').map(x => x.trim()).filter(Boolean); else it[el.dataset.f] = el.value; }
  }));
  const pair = v => v.split(':').map(Number);
  B.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
    if (ds.add != null) { const s = C.sections[+ds.add]; s.items.push({ id: s.id + '-' + slug('item') + '-' + newId().slice(0, 6), n: 'New item' }); }
    else if (ds.up) { const [si, ii] = pair(ds.up); const a = C.sections[si].items; if (ii > 0) [a[ii - 1], a[ii]] = [a[ii], a[ii - 1]]; }
    else if (ds.dn) { const [si, ii] = pair(ds.dn); const a = C.sections[si].items; if (ii < a.length - 1) [a[ii + 1], a[ii]] = [a[ii], a[ii + 1]]; }
    else if (ds.del) { const [si, ii] = pair(ds.del); C.sections[si].items.splice(ii, 1); }
    else if (ds.sup != null) { const i = +ds.sup; if (i > 0) [C.sections[i - 1], C.sections[i]] = [C.sections[i], C.sections[i - 1]]; }
    else if (ds.sdel != null) { if (!(await ask('Remove section?', `Remove “${C.sections[+ds.sdel].name}” and its items from new DIs?`, 'Remove', true))) return; C.sections.splice(+ds.sdel, 1); }
    else if (b.id === 'ceSec') { const code = 'NEW'; C.sections.push({ id: slug('sec') + '-' + newId().slice(0, 6), code, name: 'New section', items: [{ id: 'item-' + newId().slice(0, 8), n: 'New item' }] }); }
    else if (b.id === 'ceReset') { App.ce = null; }
    else if (b.id === 'ceSave') {
      try { const r = await api('PUT', '/api/checklist', C); App.ce = { version: r.version, sections: clone(r.sections) }; App.checklist = { ...r }; await saveMeta(); toast('Checklist saved. New DIs will use it.'); }
      catch (err) { $('#ceM').textContent = err.message; return; }
    } else return;
    adminChecklist();
  };
}

// ---------------- Account ----------------
function viewAccount() {
  const u = me();
  $('#view').innerHTML = `<div class="grid2">
    <div class="card"><h2>${esc(u.name)}</h2><p>Username <b>${esc(u.username)}</b> · ${esc(ROLE[u.role])}</p>
      <p class="mute">This device keeps an encrypted copy of the inspections so the app works offline. It can only be opened with your password. The app locks itself after ${LOCK_MINUTES} minutes without use.</p>
      <p class="mute">Last sync: ${App.syncedAt ? esc(fmtTs(App.syncedAt)) : 'not yet'} · App version ${VERSION}</p>
      <div class="acts"><button class="btn" type="button" id="acOut">Sign out</button><button class="ghost" type="button" id="acSync">Sync now</button></div>
    </div>
    <div class="card"><h2>Change password</h2>
      <form class="form" id="pwF"><label>Current password<input type="password" id="pwO" autocomplete="current-password" required></label>
      <label>New password<input type="password" id="pwN" autocomplete="new-password" required></label>
      <label>Repeat new password<input type="password" id="pwN2" autocomplete="new-password" required></label>
      <p class="mute" style="margin:0">At least 10 characters with letters and numbers. Needs a connection.</p>
      <div class="err" id="pwM"></div><button class="btn" type="submit">Change password</button></form>
    </div></div>
    <div class="card"><h2>This device</h2><p class="mute">Removes your saved copy from this device and signs you out. Anything not yet synced is lost.</p><div class="acts"><button class="ghost" type="button" id="acWipe" style="color:var(--bad)">Remove my data from this device</button></div></div>`;
  $('#acOut').onclick = async () => {
    flushEdits();
    const n = Object.keys(App.outbox).length;
    if (n && !(await ask('Changes not synced', `${n} change(s) haven't reached the server yet. They stay safely on this device and will sync next time you sign in here.`, 'Sign out'))) return;
    try { if (App.online) await api('POST', '/api/logout'); } catch {}
    App.token = null; await saveMeta();
    lock('Signed out.');
  };
  $('#acSync').onclick = () => reconnect();
  $('#acWipe').onclick = async () => {
    if (!(await ask('Remove data from this device?', 'Everything saved for your account on this device will be deleted, including unsynced changes.', 'Remove', true))) return;
    const un = me().username; try { if (App.online) await api('POST', '/api/logout'); } catch {}
    await wipeUser(un); lock('Your data was removed from this device.');
  };
  $('#pwF').addEventListener('submit', async e => {
    e.preventDefault();
    if ($('#pwN').value !== $('#pwN2').value) return $('#pwM').textContent = 'The two new passwords do not match.';
    { const pp = passwordProblem($('#pwN').value, App.user.username); if (pp) return $('#pwM').textContent = pp; }
    try { const { user } = await api('POST', '/api/me/password', { old: $('#pwO').value, password: $('#pwN').value }); App.user = user; await rekey($('#pwN').value); toast('Password changed.'); viewAccount(); }
    catch (err) { $('#pwM').textContent = err.message; }
  });
}

// ---------------- export ----------------
function downloadCsv(rows, name) {
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[^A-Za-z0-9_. -]/g, '_') + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function logExport(what, format, range) { if (App.online && App.session) api('POST', '/api/audit/export', { what, format, range }).catch(() => {}); }
function exportDICsv(list, name, range) {
  const rows = [['DI date', 'Start time', 'Carried out by', 'DI status', 'Signed off', 'Section', 'Item/Fault', 'Status', 'Time checked', 'Priority', 'Description', 'Checks', 'Date restored', 'Restored by (tech)', 'Restore note', 'Notes/Remarks']];
  for (const d of list) for (const i of items(d)) {
    const v = d.items[i.id] || {};
    rows.push([fmtDate(d.date), d.time, d.by, d.status === 'signed' ? 'Signed off' : 'Draft', fmtTs(d.signedAt), `${i.sec.name} (${i.sec.code})`, i.n, ST[v.s] || 'Not checked', v.t || '', v.s === 'fault' ? v.p || '' : '', v.d || '', i.sub ? i.sub.map(c => c + ': ' + (v.sub?.[c] ? 'yes' : 'no')).join('; ') : '', fmtDate(v.rd), v.rtech || '', v.rnote || '', d.notes || '']);
  }
  downloadCsv(rows, name); logExport(list.length === 1 ? `di:${list[0].id}` : 'DI history', 'csv', range || `${list.length} DI`);
}
function printHtml(html, what, range) {
  $('#print').innerHTML = html + `<div class="foot">Printed by ${esc(me().name)} (${esc(ROLE[me().role])}) · ${esc(fmtTs(Date.now()))} · DI Checklist</div>`;
  logExport(what, 'pdf', range || '');
  setTimeout(() => { try { window.print(); } catch { toast('Printing is not available on this device.', true); } }, 50);
}
function diPrintHtml(d) {
  const c = counts(d);
  return `<h1>Section faults checklist — DI ${esc(fmtDate(d.date))} ${esc(d.time)}</h1>
  <div class="meta">Carried out by <b>${esc(d.by)}</b> · ${d.status === 'signed' ? `Signed off ${esc(fmtTs(d.signedAt))}` : 'DRAFT — not signed off'} · ${c.ok} OK, ${c.bad} fault(s), ${c.na} N/A, ${c.pend} not checked</div>
  ${d.cl.sections.map(s => `<h2>${esc(s.code)} — ${esc(s.name)}</h2><table><thead><tr><th>Item/Fault</th><th>Status</th><th>Time</th><th>Priority</th><th>Description</th><th>Date restored</th></tr></thead><tbody>${s.items.map(i => { const v = d.items[i.id] || {}; return `<tr><td>${esc(i.n)}</td><td class="${v.s === 'fault' ? 'f' : ''}">${esc(ST[v.s] || '—')}</td><td>${esc(v.t)}</td><td>${v.s === 'fault' ? esc(v.p) : ''}</td><td>${esc(v.d)}${i.sub ? ' ' + i.sub.map(cc => `[${v.sub?.[cc] ? '✓' : ' '}] ${esc(cc)}`).join(' ') : ''}</td><td>${v.rd ? esc(fmtDate(v.rd)) + ' · ' + esc(v.rtech) : ''}</td></tr>`; }).join('')}</tbody></table>`).join('')}
  ${d.notes ? `<h2>Notes/Remarks</h2><p style="white-space:pre-wrap">${esc(d.notes)}</p>` : ''}
  <h2>Sign off</h2><p>DI carried out by: ${esc(d.by)}</p>${d.sig ? `<img alt="Signature" src="${esc(d.sig)}">` : '<p>Not signed.</p>'}`;
}
function printDIs(list, range) {
  if (list.length === 1) return printHtml(diPrintHtml(list[0]), `di:${list[0].id}`);
  printHtml(`<h1>DI history</h1><div class="meta">${esc(range || '')} · ${list.length} inspections</div>
    <table><thead><tr><th>Date</th><th>Time</th><th>By</th><th>Status</th><th>OK</th><th>Faults</th><th>Not checked</th><th>Faults reported</th></tr></thead><tbody>${list.map(d => { const c = counts(d); return `<tr><td>${esc(fmtDate(d.date))}</td><td>${esc(d.time)}</td><td>${esc(d.by)}</td><td>${d.status === 'signed' ? 'Signed' : 'Draft'}</td><td>${c.ok}</td><td class="${c.bad ? 'f' : ''}">${c.bad}</td><td>${c.pend}</td><td>${items(d).filter(i => d.items[i.id]?.s === 'fault').map(i => esc(i.sec.code + ' ' + i.n)).join(', ')}</td></tr>`; }).join('')}</tbody></table>`, 'DI history', range);
}
addEventListener('afterprint', () => { $('#print').innerHTML = ''; });

// On phones, stacked tables label each cell with its column name.
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(document.body, { childList: true, subtree: true });

// ---------------- boot ----------------
(async () => {
  if (!window.isSecureContext || !crypto.subtle) {
    $('#lMsg').textContent = 'This app must be opened over https to keep data secure.'; $('#lMsg').className = 'msg err';
    $('#fLogin').hidden = true; return;
  }
  try { idb = await openDB(); } catch { lmsg('This browser blocks local storage (private mode?). Offline use will not work.', true); }
  try { $('#lUser').value = localStorage.getItem('di-last-user') || ''; } catch {}
  $('#lSecs').innerHTML = [['tower', 'ATS'], ['radio', 'Board Room'], ['fire', 'RFS']].map(([k, n]) => `<div><span class="ico">${ICONS[k]}</span>${n}</div>`).join('');
  showLogin('login');
  if (!apiReady()) { lmsg('This copy of the app has no server address yet. The Administrator must put the Apps Script web app address in config.js.', true); return; }
  const s = await checkServer();
  if (s?.needsSetup) showLogin('setup');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded) return; reloaded = true; if (!App.user) location.reload(); else toast('App updated. It will use the new version next time you open it.'); });
  }
})();
})();
