// Root file system backend in IndexedDB. Directory listings use an index on the parent path, and file contents
// live in a separate store, so listing a folder never loads file data.
import { normPath, dirname, basename } from '../util.js';
import { err } from '../errors.js';

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('aborted')); });
const range = (p) => IDBKeyRange.bound(p === '/' ? '/' : p + '/', (p === '/' ? '/' : p + '/') + '\uffff');

export class IdbBackend {
  constructor(name = 'nimbus-fs') {
    this.name = name;
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const n = r.result.createObjectStore('nodes', { keyPath: 'path' });
        n.createIndex('parent', 'parent');
        r.result.createObjectStore('data');
        r.result.createObjectStore('quarantine', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async tx(stores, mode = 'readonly') { return (await this.db).transaction(stores, mode); }
  async node(p) { return req((await this.tx('nodes')).objectStore('nodes').get(normPath(p))); }
  out(n) { return { name: basename(n.path), type: n.type, size: n.type === 'file' ? n.size : null, mtime: n.mtime, ctime: n.ctime ?? n.mtime }; }
  async init() {
    if (await this.node('/')) return false;
    const t = await this.tx('nodes', 'readwrite');
    t.objectStore('nodes').put({ path: '/', parent: '', type: 'dir', mtime: Date.now(), ctime: Date.now() });
    await done(t);
    return true;
  }
  async stat(p) {
    const n = await this.node(p);
    if (!n) throw err('ENOENT', p);
    return this.out(n);
  }
  async list(p) {
    p = normPath(p);
    const n = await this.node(p);
    if (!n) throw err('ENOENT', p);
    if (n.type !== 'dir') throw err('ENOTDIR', p);
    return (await req((await this.tx('nodes')).objectStore('nodes').index('parent').getAll(p))).map((x) => this.out(x));
  }
  // Every node below p (no file data): used for search, du and recursive operations.
  async all(p = '/') { return (await req((await this.tx('nodes')).objectStore('nodes').getAll(range(normPath(p))))).map((n) => ({ path: n.path, ...this.out(n) })); }
  async read(p) {
    const n = await this.node(p);
    if (!n) throw err('ENOENT', p);
    if (n.type === 'dir') throw err('EISDIR', p);
    const b = await req((await this.tx('data')).objectStore('data').get(n.path));
    return b || new Blob([]);
  }
  async parentOk(p) {
    const par = await this.node(dirname(p));
    if (!par) throw err('ENOENT', dirname(p));
    if (par.type !== 'dir') throw err('ENOTDIR', dirname(p));
  }
  async write(p, blob) {
    p = normPath(p);
    await this.parentOk(p);
    const cur = await this.node(p);
    if (cur?.type === 'dir') throw err('EISDIR', p);
    const now = Date.now();
    const t = await this.tx(['nodes', 'data'], 'readwrite');
    t.objectStore('nodes').put({ path: p, parent: dirname(p), type: 'file', size: blob.size, mtime: now, ctime: cur?.ctime ?? now });
    t.objectStore('data').put(blob, p);
    await done(t);
    return this.stat(p);
  }
  async mkdir(p) {
    p = normPath(p);
    if (await this.node(p)) throw err('EEXIST', p);
    await this.parentOk(p);
    const t = await this.tx('nodes', 'readwrite');
    t.objectStore('nodes').put({ path: p, parent: dirname(p), type: 'dir', mtime: Date.now(), ctime: Date.now() });
    await done(t);
    return this.stat(p);
  }
  async remove(p) {
    p = normPath(p);
    if (p === '/') throw err('EPERM', '/');
    if (!(await this.node(p))) throw err('ENOENT', p);
    const t = await this.tx(['nodes', 'data'], 'readwrite');
    const nodes = t.objectStore('nodes'), data = t.objectStore('data');
    nodes.delete(p); data.delete(p);
    nodes.delete(range(p)); data.delete(range(p));
    await done(t);
  }
  async move(from, to) {
    from = normPath(from); to = normPath(to);
    const src = await this.node(from);
    if (!src) throw err('ENOENT', from);
    if (await this.node(to)) throw err('EEXIST', to);
    await this.parentOk(to);
    const kids = await req((await this.tx('nodes')).objectStore('nodes').getAll(range(from)));
    const t = await this.tx(['nodes', 'data'], 'readwrite');
    const nodes = t.objectStore('nodes'), data = t.objectStore('data');
    for (const n of [src, ...kids]) {
      const np = to + n.path.slice(from.length);
      nodes.delete(n.path);
      nodes.put({ ...n, path: np, parent: dirname(np), mtime: n === src ? Date.now() : n.mtime });
      if (n.type === 'file') {
        const r = data.get(n.path);
        r.onsuccess = () => { data.delete(n.path); data.put(r.result ?? new Blob([]), np); };
      }
    }
    await done(t);
    return this.stat(to);
  }
  async copy(from, to) {
    from = normPath(from); to = normPath(to);
    const src = await this.node(from);
    if (!src) throw err('ENOENT', from);
    if (await this.node(to)) throw err('EEXIST', to);
    await this.parentOk(to);
    const kids = await req((await this.tx('nodes')).objectStore('nodes').getAll(range(from)));
    const t = await this.tx(['nodes', 'data'], 'readwrite');
    const nodes = t.objectStore('nodes'), data = t.objectStore('data');
    const now = Date.now();
    for (const n of [src, ...kids]) {
      const np = to + n.path.slice(from.length);
      nodes.put({ ...n, path: np, parent: dirname(np), ctime: now, mtime: n === src ? now : n.mtime });
      if (n.type === 'file') { const r = data.get(n.path); r.onsuccess = () => data.put(r.result ?? new Blob([]), np); }
    }
    await done(t);
    return this.stat(to);
  }
  async touch(p, mtime = Date.now()) {
    const n = await this.node(p);
    if (!n) throw err('ENOENT', p);
    const t = await this.tx('nodes', 'readwrite');
    t.objectStore('nodes').put({ ...n, mtime });
    await done(t);
  }
  async usage() {
    const all = await this.all('/');
    const est = await navigator.storage?.estimate?.().catch(() => null);
    return { used: all.reduce((s, n) => s + (n.size || 0), 0), files: all.filter((n) => n.type === 'file').length, dirs: all.filter((n) => n.type === 'dir').length, quota: est?.quota ?? null, browserUsed: est?.usage ?? null };
  }
  // quarantine
  async qput(rec) { const t = await this.tx('quarantine', 'readwrite'); t.objectStore('quarantine').put(rec); await done(t); }
  async qlist() { return (await req((await this.tx('quarantine')).objectStore('quarantine').getAll())).map(({ blob, ...m }) => m).sort((a, b) => b.date - a.date); }
  async qget(id) { return req((await this.tx('quarantine')).objectStore('quarantine').get(id)); }
  async qdel(id) { const t = await this.tx('quarantine', 'readwrite'); t.objectStore('quarantine').delete(id); await done(t); }
  async wipe() {
    (await this.db).close();
    await new Promise((res) => { const r = indexedDB.deleteDatabase(this.name); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  }
}
