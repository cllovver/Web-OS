// Virtual File System: one tree built from mounted backends, with owners, permissions, tags, a per-user Trash
// with "Put Back", an undoable operation journal, change notifications, search and antivirus checks on write.
import { normPath, dirname, basename, join, isInside, ext, globRe } from './util.js';
import { kindOf, mimeOf, kindName } from '../filetypes.js';
import { err } from './errors.js';
import { kv } from './kv.js';
import { sys } from './sys.js';
import { scan } from '../scanner.js';

const SYSTEM_DIRS = ['/System', '/etc', '/Users', '/Applications', '/Library', '/var'];
export const HOME_DIRS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Apps', 'Public'];
export const DISPLAY = {
  Desktop: 'Рабочий стол', Documents: 'Документы', Downloads: 'Загрузки', Pictures: 'Изображения', Music: 'Музыка', Movies: 'Видео',
  Apps: 'Программы', Notes: 'Заметки', Public: 'Общие', '.Trash': 'Корзина', Applications: 'Приложения', Users: 'Пользователи', System: 'Система', tmp: 'Временные',
};
const toBlob = (data, name) => data instanceof Blob ? data : new Blob([data ?? ''], { type: mimeOf(name) });

export class VFS {
  constructor(bus) {
    this.bus = bus;
    this.mounts = [];
    this.meta = {};
    this.history = [];
    this.urls = new Map();
  }
  async init() { this.meta = await kv.get('fs.meta', {}); }
  mount(point, backend, opts = {}) {
    point = normPath(point);
    this.mounts = this.mounts.filter((m) => m.point !== point);
    this.mounts.push({ point, backend, ...opts });
    this.mounts.sort((a, b) => b.point.length - a.point.length);
  }
  unmount(point) { this.mounts = this.mounts.filter((m) => m.point !== normPath(point)); }
  resolve(p) {
    p = normPath(p);
    const m = this.mounts.find((x) => isInside(p, x.point));
    if (!m) throw err('ENOENT', p);
    return { m, b: m.backend, rel: m.point === '/' ? p : normPath(p.slice(m.point.length)) };
  }
  mountOf(p) { return this.resolve(p).m; }

  // ---------- identity & permissions ----------
  user() { return sys.users?.current?.name || 'root'; }
  home(u = this.user()) { return u === 'root' ? '/' : `/Users/${u}`; }
  isRoot(opts) { return opts?.sys || this.user() === 'root' || sys.users?.isElevated?.(); }
  ownerOf(p) {
    p = normPath(p);
    if (this.meta[p]?.owner) return this.meta[p].owner;
    const m = /^\/Users\/([^/]+)/.exec(p);
    return m ? m[1] : 'root';
  }
  modeOf(p, type) {
    p = normPath(p);
    if (this.meta[p]?.mode != null) return this.meta[p].mode;
    if (p === '/tmp' || isInside(p, '/tmp')) return type === 'dir' ? 0o777 : 0o666;
    if (/^\/Users\/[^/]+$/.test(p)) return 0o700;
    if (/^\/Users\/[^/]+\/Public(\/|$)/.test(p)) return type === 'dir' ? 0o755 : 0o644;
    return type === 'dir' ? 0o755 : 0o644;
  }
  modeString(p, type) {
    const m = this.modeOf(p, type);
    return (type === 'dir' ? 'd' : '-') + [6, 3, 0].map((s) => ((m >> s) & 4 ? 'r' : '-') + ((m >> s) & 2 ? 'w' : '-') + ((m >> s) & 1 ? 'x' : '-')).join('');
  }
  // POSIX-like check on the path and every ancestor (execute/search permission on directories).
  check(p, want, opts) {
    p = normPath(p);
    const { m } = this.resolve(p);
    if (want === 'w' && m.readonly) throw err('EROFS', p);
    if (this.isRoot(opts)) return;
    const u = this.user();
    const bit = (path, type, w) => {
      const mode = this.modeOf(path, type), own = this.ownerOf(path) === u;
      const shift = own ? 6 : 0;
      return (mode >> shift) & ({ r: 4, w: 2, x: 1 })[w];
    };
    // ancestors must be searchable
    const parts = p.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const a = '/' + parts.slice(0, i).join('/');
      if (!bit(a, 'dir', 'x')) throw err('EACCES', a);
    }
    if (p === '/' && want === 'w') throw err('EACCES', p);
    if (want === 'w' && SYSTEM_DIRS.some((d) => d === p) ) throw err('EACCES', p);
    if (!bit(p, this._typeHint || 'file', want)) {
      // a missing node inherits from its parent for writes (creating a file)
      throw err('EACCES', p);
    }
  }
  checkParent(p, opts) { this._typeHint = 'dir'; try { this.check(dirname(p), 'w', opts); } finally { this._typeHint = null; } }
  canRead(p) { try { this._typeHint = 'dir'; this.check(p, 'r'); return true; } catch { return false; } finally { this._typeHint = null; } }

  // ---------- reading ----------
  async stat(p, opts) {
    p = normPath(p);
    const { b, rel, m } = this.resolve(p);
    const s = await b.stat(rel);
    return this.decorate(p, s, m);
  }
  decorate(path, s, m = this.mountOf(path)) {
    const e = { ...s, path, name: path === '/' ? '/' : basename(path) };
    e.kind = e.type === 'dir' ? 'dir' : kindOf(e.name);
    e.kindName = kindName(e);
    e.mime = e.type === 'dir' ? null : mimeOf(e.name);
    e.owner = this.ownerOf(path);
    e.mode = this.modeOf(path, e.type);
    e.tags = this.meta[path]?.tags || [];
    e.hidden = e.name.startsWith('.');
    e.readonly = !!m.readonly;
    e.mount = m.point;
    if (m.decorate) m.decorate(e);
    return e;
  }
  async exists(p) { try { await this.stat(p); return true; } catch { return false; } }
  async isDir(p) { try { return (await this.stat(p)).type === 'dir'; } catch { return false; } }
  async list(p, opts = {}) {
    p = normPath(p);
    this._typeHint = 'dir';
    try { this.check(p, 'r', opts); } finally { this._typeHint = null; }
    const { b, rel } = this.resolve(p);
    let items = (await b.list(rel)).map((s) => this.decorate(join(p, s.name), s));
    // mount points that live directly inside this folder
    for (const mt of this.mounts) if (mt.point !== '/' && dirname(mt.point) === p && !items.some((i) => i.path === mt.point)) {
      try { items.push(this.decorate(mt.point, await mt.backend.stat('/'), mt)); } catch {}
    }
    if (!opts.hidden) items = items.filter((i) => !i.hidden);
    return items;
  }
  async read(p, opts) {
    p = normPath(p);
    this.check(p, 'r', opts);
    const { b, rel } = this.resolve(p);
    return b.read(rel);
  }
  async readText(p, opts) { return (await this.read(p, opts)).text(); }
  async readJSON(p, fallback) { try { return JSON.parse(await this.readText(p)); } catch (e) { if (fallback !== undefined) return fallback; throw e; } }
  async url(p) {
    const { b, rel } = this.resolve(p);
    if (b.rawUrl) return b.rawUrl(rel);
    const blob = await this.read(p);
    const old = this.urls.get(p);
    if (old) URL.revokeObjectURL(old);
    const u = URL.createObjectURL(new Blob([blob], { type: mimeOf(p) }));
    this.urls.set(p, u);
    return u;
  }

  // ---------- writing ----------
  async write(p, data, opts = {}) {
    p = normPath(p);
    const { b, rel, m } = this.resolve(p);
    const exists = await b.stat(rel).then((s) => s, () => null);
    if (exists?.type === 'dir') throw err('EISDIR', p);
    if (exists) this.check(p, 'w', opts); else this.checkParent(p, opts);
    if (opts.noOverwrite && exists) throw err('EEXIST', p);
    if (opts.parents) await this.mkdirp(dirname(p), opts);
    const blob = toBlob(data, p);
    if (!opts.noScan && !b.remote && this.realtime()) await this.shield(p, blob);
    const s = await b.write(rel, blob, opts.onProgress);
    this.bus.emit('fs', { op: exists ? 'modify' : 'create', path: p });
    if (!exists && opts.journal !== false) this.record({ op: 'create', path: p });
    return this.decorate(p, s || await b.stat(rel), m);
  }
  writeText(p, text, opts) { return this.write(p, new Blob([text], { type: 'text/plain' }), opts); }
  writeJSON(p, obj, opts) { return this.write(p, new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), opts); }
  realtime() { return sys.settings?.get('security.shieldRealtime') !== false && (sys.proc?.services.get('shieldd')?.state ?? 'running') === 'running'; }
  async shield(p, blob) {
    const bytes = new Uint8Array(await blob.slice(0, 32 * 1048576).arrayBuffer());
    const r = await scan(bytes, basename(p), { size: blob.size });
    const strict = sys.settings?.get('security.shieldStrict');
    if (r.verdict === 'malicious' || (strict && r.verdict === 'suspicious')) {
      const id = crypto.randomUUID();
      const root = this.mounts.find((x) => x.point === '/').backend;
      await root.qput?.({ id, path: p, name: basename(p), date: Date.now(), threats: r.threats, size: blob.size, blob, user: this.user() });
      sys.log?.warn('shield', `Угроза в ${p}: ${r.threats.map((t) => t.name).join(', ')}`);
      this.bus.emit('shield', { type: 'blocked', path: p, threats: r.threats, id });
      throw err('EVIRUS', r.threats.map((t) => t.name).join(', '), { scan: r, quarantined: true });
    }
    if (r.verdict === 'suspicious') this.bus.emit('shield', { type: 'suspicious', path: p, threats: r.threats });
    return r;
  }
  async mkdir(p, opts = {}) {
    p = normPath(p);
    this.checkParent(p, opts);
    const { b, rel, m } = this.resolve(p);
    const s = await b.mkdir(rel);
    this.bus.emit('fs', { op: 'create', path: p });
    if (opts.journal !== false) this.record({ op: 'mkdir', path: p });
    return this.decorate(p, s, m);
  }
  async mkdirp(p, opts = {}) {
    p = normPath(p);
    if (p === '/') return;
    const st = await this.stat(p).catch(() => null);
    if (st) { if (st.type !== 'dir') throw err('ENOTDIR', p); return; }
    await this.mkdirp(dirname(p), opts);
    await this.mkdir(p, { ...opts, journal: false }).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  }
  async touch(p, opts = {}) {
    p = normPath(p);
    if (await this.exists(p)) {
      this.check(p, 'w', opts);
      const { b, rel } = this.resolve(p);
      if (b.touch) await b.touch(rel); else await b.write(rel, await b.read(rel));
      this.bus.emit('fs', { op: 'modify', path: p });
    } else await this.write(p, '', opts);
  }
  // Remove permanently (rm). Use trash() for the user-facing delete.
  async remove(p, opts = {}) {
    p = normPath(p);
    if (this.mounts.some((x) => x.point === p)) throw err('EBUSY', `${p} — точка монтирования`);
    if (this.isProtected(p) && !opts.sys) throw err('EPERM', `${p} — системная папка`);
    this.check(p, 'w', opts); this.checkParent(p, opts);
    const { b, rel } = this.resolve(p);
    await b.remove(rel);
    this.dropMeta(p);
    this.bus.emit('fs', { op: 'delete', path: p });
  }
  isProtected(p) {
    p = normPath(p);
    if (p === '/' || SYSTEM_DIRS.includes(p) || p === '/tmp') return true;
    const m = /^\/Users\/([^/]+)(?:\/([^/]+))?$/.exec(p);
    return !!m && (!m[2] || HOME_DIRS.includes(m[2]) || m[2] === '.Trash');
  }
  async copy(from, to, opts = {}) {
    from = normPath(from); to = normPath(to);
    if (isInside(to, from)) throw err('EINVAL', 'нельзя копировать папку в саму себя');
    this.check(from, 'r', opts);
    if (await this.exists(to)) { if (!opts.overwrite) throw err('EEXIST', to); await this.remove(to, opts); }
    this.checkParent(to, opts);
    const A = this.resolve(from), B = this.resolve(to);
    let s;
    if (A.m === B.m) s = await A.b.copy(A.rel, B.rel);
    else s = await this.crossCopy(from, to, opts);
    this.copyMeta(from, to);
    this.bus.emit('fs', { op: 'create', path: to });
    if (opts.journal !== false) this.record({ op: 'copy', from, to });
    return s ? this.decorate(to, s, B.m) : this.stat(to);
  }
  async crossCopy(from, to, opts) {
    const st = await this.stat(from);
    if (st.type === 'file') return this.write(to, await this.read(from, opts), { ...opts, journal: false });
    await this.mkdir(to, { ...opts, journal: false });
    for (const c of await this.list(from, { hidden: true, ...opts })) await this.crossCopy(c.path, join(to, c.name), opts);
    return null;
  }
  async move(from, to, opts = {}) {
    from = normPath(from); to = normPath(to);
    if (from === to) return this.stat(to);
    if (isInside(to, from)) throw err('EINVAL', 'нельзя переместить папку в саму себя');
    if (this.isProtected(from) && !opts.sys) throw err('EPERM', `${from} — системная папка`);
    this.check(from, 'w', opts); this.checkParent(from, opts); this.checkParent(to, opts);
    if (await this.exists(to)) { if (!opts.overwrite) throw err('EEXIST', to); await this.remove(to, opts); }
    const A = this.resolve(from), B = this.resolve(to);
    if (A.m === B.m) await A.b.move(A.rel, B.rel);
    else { await this.crossCopy(from, to, opts); await A.b.remove(A.rel); }
    this.moveMeta(from, to);
    this.bus.emit('fs', { op: 'move', path: from, to });
    if (opts.journal !== false) this.record({ op: dirname(from) === dirname(to) ? 'rename' : 'move', from, to });
    return this.stat(to);
  }
  rename(p, name, opts) {
    if (!name || /[/\0]/.test(name) || name === '.' || name === '..') throw err('EINVAL', `«${name}» — недопустимое имя`);
    return this.move(p, join(dirname(p), name), opts);
  }
  async freeName(dir, name) {
    let c = name, i = 1;
    const e = ext(name), base = e ? name.slice(0, -(e.length + 1)) : name;
    while (await this.exists(join(dir, c))) c = `${base} ${++i}${e ? '.' + e : ''}`;
    return join(dir, c);
  }

  // ---------- metadata ----------
  saveMeta() { clearTimeout(this._mt); this._mt = setTimeout(() => kv.set('fs.meta', this.meta), 300); }
  setMeta(p, patch) {
    p = normPath(p);
    const cur = { ...this.meta[p], ...patch };
    for (const k of Object.keys(cur)) if (cur[k] == null || (Array.isArray(cur[k]) && !cur[k].length)) delete cur[k];
    if (Object.keys(cur).length) this.meta[p] = cur; else delete this.meta[p];
    this.saveMeta();
    this.bus.emit('fs', { op: 'meta', path: p });
  }
  dropMeta(p) { for (const k of Object.keys(this.meta)) if (isInside(k, p)) delete this.meta[k]; this.saveMeta(); }
  moveMeta(a, b) { for (const k of Object.keys(this.meta)) if (isInside(k, a)) { this.meta[b + k.slice(a.length)] = this.meta[k]; delete this.meta[k]; } this.saveMeta(); }
  copyMeta(a, b) { for (const k of Object.keys(this.meta)) if (isInside(k, a)) this.meta[b + k.slice(a.length)] = structuredClone(this.meta[k]); this.saveMeta(); }
  async chmod(p, mode, opts) {
    p = normPath(p);
    const st = await this.stat(p);
    if (!this.isRoot(opts) && st.owner !== this.user()) throw err('EPERM', 'менять права может только владелец');
    this.setMeta(p, { mode: mode & 0o777 });
  }
  async chown(p, owner, opts) {
    if (!this.isRoot(opts)) throw err('EPERM', 'менять владельца может только администратор (sudo)');
    if (!sys.users.get(owner) && owner !== 'root') throw err('EINVAL', `нет пользователя ${owner}`);
    await this.stat(p);
    this.setMeta(p, { owner });
  }
  async setTags(p, tags) { await this.stat(p); this.check(p, 'r'); this.setMeta(p, { tags: [...new Set(tags)] }); }

  // ---------- Trash ----------
  trashDir(u = this.user()) { return join(this.home(u), '.Trash'); }
  async trashIndex() { return kv.get('trash.' + this.user(), {}); }
  async trash(p) {
    p = normPath(p);
    const dir = this.trashDir();
    if (isInside(p, dir)) return this.remove(p);
    await this.mkdirp(dir, { sys: true });
    const target = await this.freeName(dir, basename(p));
    await this.move(p, target, { journal: false });
    const idx = await this.trashIndex();
    idx[basename(target)] = { from: p, date: Date.now() };
    await kv.set('trash.' + this.user(), idx);
    this.record({ op: 'trash', from: p, to: target });
    this.bus.emit('trash', { count: Object.keys(idx).length });
    return target;
  }
  async trashList() {
    const idx = await this.trashIndex();
    const items = await this.list(this.trashDir(), { hidden: true }).catch(() => []);
    return items.map((i) => ({ ...i, from: idx[i.name]?.from || null, deleted: idx[i.name]?.date || i.mtime }));
  }
  async putBack(name) {
    const idx = await this.trashIndex();
    const info = idx[name];
    if (!info) throw err('ENOENT', 'неизвестно, откуда удалён объект');
    await this.mkdirp(dirname(info.from));
    const target = (await this.exists(info.from)) ? await this.freeName(dirname(info.from), basename(info.from)) : info.from;
    await this.move(join(this.trashDir(), name), target, { journal: false });
    delete idx[name];
    await kv.set('trash.' + this.user(), idx);
    this.bus.emit('trash', { count: Object.keys(idx).length });
    return target;
  }
  async emptyTrash(olderThanMs) {
    const items = await this.trashList();
    const idx = await this.trashIndex();
    let n = 0;
    for (const i of items) {
      if (olderThanMs && Date.now() - i.deleted < olderThanMs) continue;
      await this.remove(i.path).catch(() => {});
      delete idx[i.name]; n++;
    }
    await kv.set('trash.' + this.user(), idx);
    this.bus.emit('trash', { count: Object.keys(idx).length });
    return n;
  }

  // ---------- journal & undo ----------
  record(entry) {
    this.history.push({ ...entry, t: Date.now(), user: this.user() });
    if (this.history.length > 200) this.history.shift();
    this.bus.emit('fs-history', entry);
  }
  lastUndoable() { return [...this.history].reverse().find((h) => !h.undone && h.user === this.user() && ['move', 'rename', 'copy', 'trash', 'mkdir', 'create'].includes(h.op)); }
  async undo() {
    const h = this.lastUndoable();
    if (!h) return null;
    h.undone = true;
    if (h.op === 'move' || h.op === 'rename') await this.move(h.to, h.from, { journal: false });
    else if (h.op === 'copy') await this.trash(h.to).then(() => this.history.pop());
    else if (h.op === 'trash') { const idx = await this.trashIndex(); const name = basename(h.to); if (idx[name]) await this.putBack(name); }
    else if (h.op === 'mkdir' || h.op === 'create') await this.trash(h.path).then(() => this.history.pop());
    this.bus.emit('fs-history', { op: 'undo', of: h });
    return h;
  }

  // ---------- walking, size, search ----------
  async walk(p, opts = {}) {
    p = normPath(p);
    const { b, rel, m } = this.resolve(p);
    let out;
    if (b.all) out = (await b.all(rel)).map((n) => this.decorate(m.point === '/' ? n.path : normPath(m.point + n.path), n, m));
    else {
      out = [];
      const rec = async (d) => { for (const c of await this.list(d, { hidden: true }).catch(() => [])) { out.push(c); if (c.type === 'dir' && this.mountOf(c.path) === m) await rec(c.path); } };
      await rec(p);
    }
    // descend into mounts below p (e.g. walking "/" includes /tmp)
    if (opts.mounts !== false) for (const mt of this.mounts) if (mt !== m && isInside(mt.point, p) && mt.point !== p && !mt.virtual) {
      try { out.push(...await this.walk(mt.point, { mounts: false })); } catch {}
    }
    if (!opts.hidden) out = out.filter((e) => !e.path.slice(p.length).split('/').some((s) => s.startsWith('.')));
    return out.filter((e) => this.canRead(dirname(e.path)));
  }
  async du(p) {
    const st = await this.stat(p);
    if (st.type === 'file') return { bytes: st.size || 0, files: 1, dirs: 0 };
    const all = await this.walk(p, { hidden: true });
    return { bytes: all.reduce((s, e) => s + (e.size || 0), 0), files: all.filter((e) => e.type === 'file').length, dirs: all.filter((e) => e.type === 'dir').length };
  }
  // Search by name (substring or glob), kind, size, date and optionally file contents.
  async search(q, opts = {}) {
    const root = opts.root || this.home();
    const all = await this.walk(root, { hidden: opts.hidden });
    const ql = String(q || '').toLowerCase();
    const re = /[*?[]/.test(ql) ? globRe(ql, 'i') : null;
    const res = [];
    for (const e of all) {
      if (opts.kind && e.kind !== opts.kind && !(opts.kind === 'dir' && e.type === 'dir')) continue;
      if (opts.minSize != null && (e.size || 0) < opts.minSize) continue;
      if (opts.maxSize != null && (e.size || 0) > opts.maxSize) continue;
      if (opts.since && e.mtime < opts.since) continue;
      if (opts.tag && !e.tags.includes(opts.tag)) continue;
      const nameHit = !ql || (re ? re.test(e.name) : e.name.toLowerCase().includes(ql));
      let contentHit = false;
      if (!nameHit && opts.content && ql && e.type === 'file' && e.size < 2e6 && ['text', 'code', 'web'].includes(e.kind)) {
        contentHit = (await this.readText(e.path).catch(() => '')).toLowerCase().includes(ql);
      }
      if (nameHit || contentHit) res.push(contentHit ? { ...e, contentHit } : e);
      if (res.length >= (opts.limit || 500)) break;
    }
    return res;
  }
  async usage() {
    const out = [];
    for (const m of this.mounts) if (!m.virtual) out.push({ point: m.point, name: m.name || m.point, ...(await m.backend.usage?.().catch(() => ({})) || {}) });
    return out;
  }

  // ---------- quarantine ----------
  rootBackend() { return this.mounts.find((x) => x.point === '/').backend; }
  quarantine() { return this.rootBackend().qlist?.() ?? []; }
  async restoreQuarantined(id) {
    const q = await this.rootBackend().qget(id);
    if (!q) throw err('ENOENT', id);
    const target = (await this.exists(q.path)) ? await this.freeName(dirname(q.path), basename(q.path)) : q.path;
    await this.mkdirp(dirname(target));
    await this.write(target, q.blob, { noScan: true, sys: true });
    await this.rootBackend().qdel(id);
    sys.log?.notice('shield', `Восстановлено из карантина: ${target}`);
    return target;
  }
  purgeQuarantined(id) { return this.rootBackend().qdel(id); }
  // move an existing file into quarantine (Shield's manual scan)
  async quarantineFile(p, threats = []) {
    p = normPath(p);
    const blob = await this.read(p);
    const id = crypto.randomUUID();
    await this.rootBackend().qput?.({ id, path: p, name: basename(p), date: Date.now(), threats, size: blob.size, blob, user: this.user() });
    await this.remove(p, { sys: true });
    sys.log?.warn('shield', `В карантин: ${p}`);
    this.bus.emit('shield', { type: 'quarantined', path: p, threats, id });
    return id;
  }

  // ---------- recent items & watching ----------
  async addRecent(p) {
    if (sys.settings?.get('privacy.recentItems') === false) return;
    const key = 'recent.' + this.user();
    const list = (await kv.get(key, [])).filter((x) => x !== p);
    list.unshift(p);
    await kv.set(key, list.slice(0, 30));
    this.bus.emit('recent', p);
  }
  recent() { return kv.get('recent.' + this.user(), []); }
  watch(dir, fn) {
    dir = normPath(dir);
    return this.bus.on('fs', (e) => { if ([e.path, e.to].some((x) => x && (dirname(x) === dir || x === dir))) fn(e); });
  }
}
