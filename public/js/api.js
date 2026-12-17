// Backend adapter. "server" mode talks to the Nimbus server (cloud storage, remote browser).
// "local" mode (e.g. GitHub Pages demo) keeps everything in this device's IndexedDB.
import { normPath, dirname, basename, mimeOf, join } from './filetypes.js';
import { scan } from './scanner.js';

const H = { 'x-nimbus': '1' };
const DEFAULT_DIRS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Apps', 'Trash'];

async function j(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || res.statusText); e.status = res.status; e.body = body; throw e; }
  return body;
}

// ---------- server mode ----------
class RemoteFS {
  list(p) { return fetch('/api/fs/list?path=' + encodeURIComponent(p)).then(j); }
  stat(p) { return fetch('/api/fs/stat?path=' + encodeURIComponent(p)).then(j); }
  search(q) { return fetch('/api/fs/search?q=' + encodeURIComponent(q)).then(j); }
  usage() { return fetch('/api/fs/usage').then(j); }
  url(p) { return '/api/fs/raw?path=' + encodeURIComponent(p); }
  downloadUrl(p) { return this.url(p) + '&download=1'; }
  async read(p) { const r = await fetch(this.url(p)); if (!r.ok) throw new Error('Не удалось прочитать файл'); return r.blob(); }
  async readText(p) { return (await this.read(p)).text(); }
  write(p, data, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', '/api/fs/file?path=' + encodeURIComponent(p));
      x.setRequestHeader('x-nimbus', '1');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        let body = {};
        try { body = JSON.parse(x.responseText); } catch {}
        if (x.status === 200 || x.status === 409) resolve(body);
        else reject(Object.assign(new Error(body.error || 'Ошибка загрузки'), { status: x.status }));
      };
      x.onerror = () => reject(new Error('Нет связи с сервером'));
      x.send(data instanceof Blob ? data : new Blob([data]));
    });
  }
  post(url, body) { return fetch(url, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(j); }
  mkdir(p) { return this.post('/api/fs/mkdir', { path: p }); }
  move(from, to) { return this.post('/api/fs/move', { from, to }); }
  copy(from, to) { return this.post('/api/fs/copy', { from, to }); }
  remove(p) { return fetch('/api/fs?path=' + encodeURIComponent(p), { method: 'DELETE', headers: H }).then(j); }
  scanFile(p) { return this.post('/api/av/scan', { path: p }); }
  scanAll() { return this.post('/api/av/scan', {}); }
  quarantine() { return fetch('/api/av/quarantine').then(j); }
  restore(id) { return this.post('/api/av/restore', { id }); }
  purge(id) { return fetch('/api/av/quarantine?id=' + encodeURIComponent(id), { method: 'DELETE', headers: H }).then(j); }
}

// ---------- local (IndexedDB) mode ----------
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('nimbus', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('files', { keyPath: 'path' });
      r.result.createObjectStore('quarantine', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

class LocalFS {
  constructor() { this.db = idb(); this.urls = new Map(); }
  async tx(store, mode = 'readonly') { return (await this.db).transaction(store, mode).objectStore(store); }
  async init() {
    const files = await this.tx('files');
    if (await req(files.get('/'))) return;
    const now = Date.now();
    const s = await this.tx('files', 'readwrite');
    s.put({ path: '/', type: 'dir', mtime: now });
    for (const d of DEFAULT_DIRS) s.put({ path: '/' + d, type: 'dir', mtime: now });
    await req(s.get('/'));
    try { // seed demo files shipped with the site
      const list = await fetch('seed/index.json').then((r) => r.json());
      for (const p of list) { const r = await fetch('seed' + encodeURI(p)); if (r.ok) await this.write(p, await r.blob()); }
    } catch {}
  }
  entry(rec) {
    return { name: basename(rec.path) || '/', path: rec.path, type: rec.type, size: rec.type === 'file' ? rec.size : null, mtime: rec.mtime, mime: rec.type === 'file' ? mimeOf(rec.path) : null };
  }
  async all() { return req((await this.tx('files')).getAll()); }
  async list(p) {
    p = normPath(p);
    const all = await this.all();
    if (!all.some((r) => r.path === p && r.type === 'dir')) throw new Error('Папка не найдена');
    return all.filter((r) => r.path !== '/' && dirname(r.path) === p).map((r) => this.entry(r));
  }
  async stat(p) {
    const r = await req((await this.tx('files')).get(normPath(p)));
    if (!r) throw Object.assign(new Error('Файл не найден'), { status: 404 });
    return this.entry(r);
  }
  async search(q) {
    q = q.toLowerCase();
    return (await this.all()).filter((r) => r.path !== '/' && !r.path.startsWith('/Trash/') && basename(r.path).toLowerCase().includes(q)).slice(0, 50).map((r) => this.entry(r));
  }
  async usage() {
    const all = await this.all();
    const est = await navigator.storage?.estimate?.().catch(() => null);
    return { bytes: all.reduce((s, r) => s + (r.size || 0), 0), files: all.filter((r) => r.type === 'file').length, free: est ? est.quota - est.usage : null, total: est?.quota ?? null };
  }
  async read(p) {
    const r = await req((await this.tx('files')).get(normPath(p)));
    if (!r || r.type !== 'file') throw new Error('Файл не найден');
    return r.blob;
  }
  async readText(p) { return (await this.read(p)).text(); }
  async url(p) {
    const b = await this.read(p);
    const u = URL.createObjectURL(new Blob([b], { type: mimeOf(p) }));
    setTimeout(() => URL.revokeObjectURL(u), 10 * 60e3);
    return u;
  }
  downloadUrl(p) { return this.url(p); }
  async ensureDir(p) {
    p = normPath(p);
    if (p === '/') return;
    await this.ensureDir(dirname(p));
    const s = await this.tx('files', 'readwrite');
    const cur = await req(s.get(p));
    if (cur && cur.type !== 'dir') throw new Error('Там уже есть файл');
    if (!cur) await req(s.put({ path: p, type: 'dir', mtime: Date.now() }));
  }
  async write(p, data, onProgress) {
    p = normPath(p);
    const blob = data instanceof Blob ? data : new Blob([data]);
    const bytes = new Uint8Array(await blob.slice(0, 32 * 1024 * 1024).arrayBuffer());
    const result = await scan(bytes, basename(p), { size: blob.size });
    onProgress?.(1);
    if (result.verdict === 'malicious') {
      const id = crypto.randomUUID();
      await req((await this.tx('quarantine', 'readwrite')).put({ id, path: p, name: basename(p), date: Date.now(), threats: result.threats, size: blob.size, blob }));
      return { quarantined: true, scan: result, id };
    }
    await this.ensureDir(dirname(p));
    await req((await this.tx('files', 'readwrite')).put({ path: p, type: 'file', size: blob.size, mtime: Date.now(), blob }));
    return { quarantined: false, scan: result, entry: await this.stat(p) };
  }
  async mkdir(p) { await this.ensureDir(p); return this.stat(p); }
  async move(from, to) {
    from = normPath(from); to = normPath(to);
    if (to.startsWith(from + '/')) throw new Error('Нельзя переместить папку в саму себя');
    if (await this.stat(to).then(() => true, () => false)) throw new Error('Такое имя уже есть');
    await this.ensureDir(dirname(to));
    const all = await this.all();
    const s = await this.tx('files', 'readwrite');
    for (const r of all) {
      if (r.path === from || r.path.startsWith(from + '/')) {
        s.delete(r.path);
        s.put({ ...r, path: to + r.path.slice(from.length), mtime: r.path === from ? Date.now() : r.mtime });
      }
    }
    await req(s.get('/'));
    return this.stat(to);
  }
  async copy(from, to) {
    from = normPath(from); to = normPath(to);
    if (await this.stat(to).then(() => true, () => false)) throw new Error('Такое имя уже есть');
    const all = await this.all();
    const s = await this.tx('files', 'readwrite');
    for (const r of all) if (r.path === from || r.path.startsWith(from + '/')) s.put({ ...r, path: to + r.path.slice(from.length) });
    await req(s.get('/'));
    return this.stat(to);
  }
  async remove(p) {
    p = normPath(p);
    if (p === '/' || DEFAULT_DIRS.includes(p.slice(1))) throw new Error('Системную папку удалить нельзя');
    const all = await this.all();
    const s = await this.tx('files', 'readwrite');
    for (const r of all) if (r.path === p || r.path.startsWith(p + '/')) s.delete(r.path);
    await req(s.get('/'));
    return { ok: true };
  }
  async scanFile(p) {
    const b = await this.read(p);
    return scan(new Uint8Array(await b.slice(0, 32 * 1024 * 1024).arrayBuffer()), basename(p), { size: b.size });
  }
  async scanAll() {
    const report = { scanned: 0, malicious: [], suspicious: [] };
    for (const r of await this.all()) {
      if (r.type !== 'file') continue;
      const res = await scan(new Uint8Array(await r.blob.slice(0, 32 * 1024 * 1024).arrayBuffer()), basename(r.path), { size: r.size });
      report.scanned++;
      if (res.verdict === 'malicious') {
        await req((await this.tx('quarantine', 'readwrite')).put({ id: crypto.randomUUID(), path: r.path, name: basename(r.path), date: Date.now(), threats: res.threats, size: r.size, blob: r.blob }));
        await req((await this.tx('files', 'readwrite')).delete(r.path));
        report.malicious.push({ path: r.path, threats: res.threats });
      } else if (res.verdict === 'suspicious') report.suspicious.push({ path: r.path, threats: res.threats });
    }
    return report;
  }
  async quarantine() { return (await req((await this.tx('quarantine')).getAll())).map(({ blob, ...m }) => m).sort((a, b) => b.date - a.date); }
  async restore(id) {
    const q = await req((await this.tx('quarantine')).get(id));
    let target = q.path;
    if (await this.stat(target).then(() => true, () => false)) target = target.replace(/(\.[^./]+)?$/, ' (восстановлен)$1');
    await this.ensureDir(dirname(target));
    await req((await this.tx('files', 'readwrite')).put({ path: target, type: 'file', size: q.size, mtime: Date.now(), blob: q.blob }));
    await req((await this.tx('quarantine', 'readwrite')).delete(id));
    return { path: target };
  }
  async purge(id) { await req((await this.tx('quarantine', 'readwrite')).delete(id)); return { ok: true }; }
}

// ---------- local-mode password (demo only: data never leaves this device) ----------
const LKEY = 'nimbus.auth';
async function pbkdf2(pw, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, k, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

class LocalAuth {
  get rec() { try { return JSON.parse(localStorage.getItem(LKEY)) || {}; } catch { return {}; } }
  set rec(v) { localStorage.setItem(LKEY, JSON.stringify(v)); }
  get configured() { return !!this.rec.hash; }
  lockedMs() { return Math.max(0, (this.rec.until || 0) - Date.now()); }
  async setPassword(pw) {
    if (pw.length < 8) throw new Error('Пароль должен быть не короче 8 символов');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    this.rec = { hash: await pbkdf2(pw, salt), salt: b64(salt), fails: 0 };
  }
  async login(pw) {
    const wait = this.lockedMs();
    if (wait) return { ok: false, lockedMs: wait };
    const r = this.rec;
    const ok = (await pbkdf2(pw, unb64(r.salt))) === r.hash;
    if (ok) { this.rec = { ...r, fails: 0, until: 0 }; sessionStorage.setItem('nimbus.session', '1'); return { ok: true }; }
    const fails = (r.fails || 0) + 1;
    const until = fails >= 5 ? Date.now() + Math.min(3600e3, 30e3 * 2 ** (fails - 5)) : 0;
    this.rec = { ...r, fails, until };
    return { ok: false, lockedMs: this.lockedMs(), attemptsLeft: Math.max(0, 5 - fails) };
  }
}

// ---------- public API ----------
export const api = {
  mode: 'local',
  fs: null,
  version: '1.0.0',
  async detect() {
    try {
      const r = await fetch('api/status', { cache: 'no-store' });
      const s = await r.json();
      if (s.mode === 'server') { this.mode = 'server'; this.fs = new RemoteFS(); this.status = s; this.version = s.version; return s; }
    } catch {}
    this.mode = 'local';
    this.local = new LocalAuth();
    this.fs = new LocalFS();
    this.status = { mode: 'local', authed: sessionStorage.getItem('nimbus.session') === '1' && this.local.configured, configured: this.local.configured, lockedMs: this.local.lockedMs() };
    return this.status;
  },
  async login(password) {
    if (this.mode === 'local') return this.local.login(password);
    const r = await fetch('api/login', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const b = await r.json().catch(() => ({}));
    return r.ok ? { ok: true } : { ok: false, ...b };
  },
  async setup(password) { if (this.mode === 'local') await this.local.setPassword(password); },
  async logout() {
    if (this.mode === 'local') sessionStorage.removeItem('nimbus.session');
    else await fetch('api/logout', { method: 'POST', headers: H });
  },
  async changePassword(current, next) {
    if (this.mode === 'local') {
      const r = await this.local.login(current);
      if (!r.ok) throw new Error('Текущий пароль неверный');
      return this.local.setPassword(next);
    }
    return this.fs.post('/api/password', { current, next });
  },
  async logoutAll() { if (this.mode === 'server') return this.fs.post('/api/logout-all', {}); },
  async securityLog() { return this.mode === 'server' ? fetch('/api/security/log').then(j) : []; },
  async loadSettings() {
    if (this.mode === 'server') return fetch('/api/settings').then(j).catch(() => ({}));
    try { return JSON.parse(localStorage.getItem('nimbus.settings')) || {}; } catch { return {}; }
  },
  async saveSettings(s) {
    if (this.mode === 'server') return fetch('/api/settings', { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(s) });
    localStorage.setItem('nimbus.settings', JSON.stringify(s));
  },
  async url(p) { return this.fs.url(p); },
};

// Pick a non-colliding name: "Файл.txt" -> "Файл 2.txt"
export async function freeName(dir, name) {
  let candidate = name, i = 1;
  while (await api.fs.stat(join(dir, candidate)).then(() => true, () => false)) candidate = name.replace(/(\.[^./]+)?$/, ` ${++i}$1`);
  return join(dir, candidate);
}
