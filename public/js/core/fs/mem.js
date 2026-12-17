// In-memory file system (mounted at /tmp): fast, wiped on reload, like a real tmpfs.
import { normPath, dirname, basename } from '../util.js';
import { err } from '../errors.js';

export class MemBackend {
  constructor() { this.nodes = new Map([['/', { type: 'dir', mtime: Date.now(), ctime: Date.now() }]]); }
  out(p, n) { return { name: basename(p), type: n.type, size: n.type === 'file' ? n.blob.size : null, mtime: n.mtime, ctime: n.ctime }; }
  get(p) { const n = this.nodes.get(normPath(p)); if (!n) throw err('ENOENT', p); return n; }
  async stat(p) { return this.out(normPath(p), this.get(p)); }
  async list(p) {
    p = normPath(p);
    if (this.get(p).type !== 'dir') throw err('ENOTDIR', p);
    return [...this.nodes].filter(([k]) => k !== '/' && dirname(k) === p).map(([k, n]) => this.out(k, n));
  }
  async all(p = '/') { p = normPath(p); return [...this.nodes].filter(([k]) => k !== p && (p === '/' || k.startsWith(p + '/'))).map(([k, n]) => ({ path: k, ...this.out(k, n) })); }
  async read(p) { const n = this.get(p); if (n.type === 'dir') throw err('EISDIR', p); return n.blob; }
  parentOk(p) { if (this.get(dirname(p)).type !== 'dir') throw err('ENOTDIR', dirname(p)); }
  async write(p, blob) {
    p = normPath(p); this.parentOk(p);
    const cur = this.nodes.get(p);
    if (cur?.type === 'dir') throw err('EISDIR', p);
    this.nodes.set(p, { type: 'file', blob, mtime: Date.now(), ctime: cur?.ctime ?? Date.now() });
    return this.stat(p);
  }
  async mkdir(p) { p = normPath(p); if (this.nodes.has(p)) throw err('EEXIST', p); this.parentOk(p); this.nodes.set(p, { type: 'dir', mtime: Date.now(), ctime: Date.now() }); return this.stat(p); }
  async remove(p) { p = normPath(p); this.get(p); for (const k of [...this.nodes.keys()]) if (k === p || k.startsWith(p + '/')) this.nodes.delete(k); }
  async move(from, to) { await this.copy(from, to, true); await this.remove(from); return this.stat(to); }
  async copy(from, to, keepTimes) {
    from = normPath(from); to = normPath(to); this.get(from);
    if (this.nodes.has(to)) throw err('EEXIST', to);
    this.parentOk(to);
    for (const [k, n] of [...this.nodes]) if (k === from || k.startsWith(from + '/')) this.nodes.set(to + k.slice(from.length), { ...n, ctime: keepTimes ? n.ctime : Date.now() });
    return this.stat(to);
  }
  async touch(p, mtime = Date.now()) { this.get(p).mtime = mtime; }
  async usage() { const all = await this.all(); return { used: all.reduce((s, n) => s + (n.size || 0), 0), files: all.filter((n) => n.type === 'file').length }; }
}
