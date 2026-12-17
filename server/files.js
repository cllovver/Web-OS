// Cloud file storage on the server's disk, with every write scanned by Nimbus Shield.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { scan } from '../public/js/scanner.js';
import { normPath, mimeOf } from '../public/js/filetypes.js';

const HEAD = 32 * 1024 * 1024;
const TAIL = 128 * 1024;
export const DEFAULT_DIRS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Apps', 'Trash'];

export class Storage {
  constructor(dataDir) {
    this.root = path.join(dataDir, 'files');
    this.qdir = path.join(dataDir, 'quarantine');
    this.tmp = path.join(dataDir, 'tmp');
    for (const d of [this.root, this.qdir, this.tmp]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const fresh = fs.readdirSync(this.root).length === 0;
    for (const d of DEFAULT_DIRS) fs.mkdirSync(path.join(this.root, d), { recursive: true });
    if (fresh) this.seed();
    const sigFile = path.join(dataDir, 'signatures.txt'); // optional extra "sha256 name" lines
    this.signatures = new Map();
    if (fs.existsSync(sigFile)) {
      for (const line of fs.readFileSync(sigFile, 'utf8').split('\n')) {
        const [h, ...n] = line.trim().split(/\s+/);
        if (/^[a-f0-9]{64}$/i.test(h || '')) this.signatures.set(h.toLowerCase(), n.join(' ') || 'Custom signature');
      }
    }
  }

  seed() {
    const seedDir = new URL('../public/seed/', import.meta.url);
    try {
      for (const f of fs.readdirSync(seedDir, { recursive: true, withFileTypes: true })) {
        if (!f.isFile() || f.name === 'index.json') continue;
        const rel = path.relative(seedDir.pathname, path.join(f.parentPath ?? f.path, f.name));
        fs.mkdirSync(path.dirname(path.join(this.root, rel)), { recursive: true });
        fs.copyFileSync(path.join(f.parentPath ?? f.path, f.name), path.join(this.root, rel));
      }
    } catch { /* no seed files */ }
  }

  // Map a virtual path to a real one that is guaranteed to stay inside the root.
  real(vpath) {
    const v = normPath(vpath);
    if (/[\0]/.test(v)) throw httpErr(400, 'Invalid name');
    const r = path.join(this.root, v);
    if (r !== this.root && !r.startsWith(this.root + path.sep)) throw httpErr(400, 'Path outside the storage');
    return r;
  }

  async assertNoSymlink(real) {
    // Refuse to follow symlinks anywhere inside the store.
    const rel = path.relative(this.root, real);
    let cur = this.root;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      cur = path.join(cur, part);
      try { if ((await fsp.lstat(cur)).isSymbolicLink()) throw httpErr(400, 'Links are not allowed'); } catch (e) { if (e.status) throw e; return; }
    }
  }

  entry(vdir, name, st) {
    return { name, path: normPath(vdir + '/' + name), type: st.isDirectory() ? 'dir' : 'file', size: st.isDirectory() ? null : st.size, mtime: st.mtimeMs, mime: st.isDirectory() ? null : mimeOf(name) };
  }

  async list(vpath) {
    const r = this.real(vpath);
    await this.assertNoSymlink(r);
    const names = await fsp.readdir(r).catch(() => { throw httpErr(404, 'Folder not found'); });
    const out = [];
    for (const n of names) {
      const st = await fsp.lstat(path.join(r, n)).catch(() => null);
      if (st && !st.isSymbolicLink()) out.push(this.entry(vpath, n, st));
    }
    return out;
  }

  async stat(vpath) {
    const r = this.real(vpath);
    await this.assertNoSymlink(r);
    const st = await fsp.lstat(r).catch(() => { throw httpErr(404, 'File not found'); });
    return this.entry(normPath(vpath + '/..'), path.basename(r) || '/', st);
  }

  async mkdir(vpath) {
    const r = this.real(vpath);
    await this.assertNoSymlink(r);
    await fsp.mkdir(r, { recursive: true });
    return this.stat(vpath);
  }

  async move(from, to) {
    const a = this.real(from), b = this.real(to);
    if (a === this.root) throw httpErr(400, "Can't move the root");
    if (b.startsWith(a + path.sep)) throw httpErr(400, "Can't move a folder into itself");
    await this.assertNoSymlink(a); await this.assertNoSymlink(b);
    if (fs.existsSync(b)) throw httpErr(409, 'This name already exists');
    await fsp.mkdir(path.dirname(b), { recursive: true });
    await fsp.rename(a, b);
    return this.stat(to);
  }

  async copy(from, to) {
    const a = this.real(from), b = this.real(to);
    await this.assertNoSymlink(a); await this.assertNoSymlink(b);
    if (fs.existsSync(b)) throw httpErr(409, 'This name already exists');
    await fsp.cp(a, b, { recursive: true, errorOnExist: true, force: false });
    return this.stat(to);
  }

  async remove(vpath) {
    const r = this.real(vpath);
    if (r === this.root || DEFAULT_DIRS.some((d) => r === path.join(this.root, d))) throw httpErr(400, "A system folder can't be deleted");
    await this.assertNoSymlink(r);
    await fsp.rm(r, { recursive: true, force: true });
  }

  // Stream a request body to a temp file, scan it, then move it into place or into quarantine.
  async write(vpath, stream, maxBytes) {
    const dest = this.real(vpath);
    await this.assertNoSymlink(dest);
    const tmp = path.join(this.tmp, crypto.randomUUID());
    const hash = crypto.createHash('sha256');
    let size = 0;
    const counter = new Transform({
      transform(chunk, _e, cb) {
        size += chunk.length;
        if (size > maxBytes) return cb(httpErr(413, 'The file is too large'));
        hash.update(chunk); cb(null, chunk);
      },
    });
    try {
      await pipeline(stream, counter, fs.createWriteStream(tmp, { mode: 0o600 }));
      const result = await this.scanFile(tmp, path.basename(dest), hash.digest('hex'), size);
      if (result.verdict === 'malicious') {
        const q = await this.quarantine(tmp, vpath, result);
        return { quarantined: true, scan: result, id: q };
      }
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(tmp, dest);
      return { quarantined: false, scan: result, entry: await this.stat(vpath) };
    } finally {
      fsp.rm(tmp, { force: true }).catch(() => {});
    }
  }

  async sample(real, size) {
    const fh = await fsp.open(real, 'r');
    try {
      if (size <= HEAD + TAIL) {
        const b = Buffer.alloc(size); await fh.read(b, 0, size, 0); return new Uint8Array(b.buffer, b.byteOffset, size);
      }
      const b = Buffer.alloc(HEAD + TAIL);
      await fh.read(b, 0, HEAD, 0);
      await fh.read(b, HEAD, TAIL, size - TAIL);
      return new Uint8Array(b.buffer, b.byteOffset, b.length);
    } finally { await fh.close(); }
  }

  async hashFile(real) {
    const h = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(real), h);
    return h.digest('hex');
  }

  async scanFile(real, name, hash, size) {
    size ??= (await fsp.stat(real)).size;
    hash ??= await this.hashFile(real);
    return scan(await this.sample(real, size), name, { hash, size, extraSignatures: this.signatures });
  }

  async quarantine(real, vpath, result) {
    const id = crypto.randomUUID();
    await fsp.rename(real, path.join(this.qdir, id));
    await fsp.writeFile(path.join(this.qdir, id + '.json'), JSON.stringify({ id, path: normPath(vpath), name: path.basename(vpath), date: Date.now(), threats: result.threats, size: result.size }));
    return id;
  }

  async quarantineList() {
    const out = [];
    for (const f of await fsp.readdir(this.qdir)) {
      if (f.endsWith('.json')) out.push(JSON.parse(await fsp.readFile(path.join(this.qdir, f), 'utf8')));
    }
    return out.sort((a, b) => b.date - a.date);
  }

  qpath(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw httpErr(400, 'Invalid id');
    return path.join(this.qdir, id);
  }

  async restore(id) {
    const meta = JSON.parse(await fsp.readFile(this.qpath(id) + '.json', 'utf8'));
    let target = meta.path;
    if (fs.existsSync(this.real(target))) target = target.replace(/(\.[^./]+)?$/, ' (restored)$1');
    await fsp.mkdir(path.dirname(this.real(target)), { recursive: true });
    await fsp.rename(this.qpath(id), this.real(target));
    await fsp.rm(this.qpath(id) + '.json', { force: true });
    return target;
  }

  async purge(id) {
    await fsp.rm(this.qpath(id), { force: true });
    await fsp.rm(this.qpath(id) + '.json', { force: true });
  }

  // Full-disk scan. Malicious files go to quarantine; suspicious ones are reported.
  async scanAll(onProgress) {
    const report = { scanned: 0, malicious: [], suspicious: [] };
    const walk = async (vdir) => {
      for (const e of await this.list(vdir)) {
        if (e.type === 'dir') { await walk(e.path); continue; }
        const real = this.real(e.path);
        const r = await this.scanFile(real, e.name).catch(() => null);
        report.scanned++;
        onProgress?.(report.scanned, e.path);
        if (!r) continue;
        if (r.verdict === 'malicious') { await this.quarantine(real, e.path, r); report.malicious.push({ path: e.path, threats: r.threats }); }
        else if (r.verdict === 'suspicious') report.suspicious.push({ path: e.path, threats: r.threats });
      }
    };
    await walk('/');
    return report;
  }

  async search(q, limit = 50) {
    q = String(q || '').toLowerCase().trim();
    if (!q) return [];
    const out = [];
    const walk = async (vdir, depth) => {
      if (depth > 12 || out.length >= limit) return;
      for (const e of await this.list(vdir).catch(() => [])) {
        if (out.length >= limit) return;
        if (e.name.toLowerCase().includes(q)) out.push(e);
        if (e.type === 'dir' && e.path !== '/Trash') await walk(e.path, depth + 1);
      }
    };
    await walk('/', 0);
    return out;
  }

  async usage() {
    let bytes = 0, files = 0;
    const walk = async (r) => {
      for (const d of await fsp.readdir(r, { withFileTypes: true })) {
        const p = path.join(r, d.name);
        if (d.isDirectory()) await walk(p); else if (d.isFile()) { files++; bytes += (await fsp.stat(p)).size; }
      }
    };
    await walk(this.root);
    let free = null, total = null;
    try { const s = await fsp.statfs(this.root); free = s.bavail * s.bsize; total = s.blocks * s.bsize; } catch {}
    return { bytes, files, free, total };
  }
}

export function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
