// Cloud backend: the Nimbus server's storage, mounted as the owner's home folder in server mode.
import { normPath } from '../util.js';
import { err } from '../errors.js';
const H = { 'x-nimbus': '1' };
async function j(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw err(res.status === 404 ? 'ENOENT' : res.status === 409 ? 'EEXIST' : res.status === 401 ? 'EACCES' : 'EINVAL', body.error || res.statusText);
  return body;
}
const out = (e) => ({ name: e.name, type: e.type, size: e.size, mtime: e.mtime, ctime: e.mtime });

export class RemoteBackend {
  constructor(base = 'api/') { this.base = base; this.remote = true; }
  q(p) { return encodeURIComponent(normPath(p)); }
  async stat(p) { return out(await fetch(`${this.base}fs/stat?path=${this.q(p)}`).then(j)); }
  async list(p) { return (await fetch(`${this.base}fs/list?path=${this.q(p)}`).then(j)).map(out); }
  async read(p) {
    const r = await fetch(`${this.base}fs/raw?path=${this.q(p)}`);
    if (!r.ok) throw err(r.status === 404 ? 'ENOENT' : 'EACCES', p);
    return r.blob();
  }
  rawUrl(p) { return `${this.base}fs/raw?path=${this.q(p)}`; }
  write(p, blob, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `${this.base}fs/file?path=${this.q(p)}`);
      x.setRequestHeader('x-nimbus', '1');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        let b = {}; try { b = JSON.parse(x.responseText); } catch {}
        if (x.status === 200 || x.status === 409) {
          if (b.quarantined) return reject(err('EVIRUS', (b.scan?.threats || []).map((t) => t.name).join(', '), { scan: b.scan, quarantined: true }));
          resolve(b.entry ? out(b.entry) : null);
        } else reject(err(x.status === 413 ? 'ENOSPC' : 'EINVAL', b.error || 'upload failed'));
      };
      x.onerror = () => reject(err('ENETDOWN', 'no connection to the server'));
      x.send(blob);
    });
  }
  post(url, body) { return fetch(this.base + url, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(j); }
  async mkdir(p) { return out(await this.post('fs/mkdir', { path: normPath(p) })); }
  async move(from, to) { return out(await this.post('fs/move', { from: normPath(from), to: normPath(to) })); }
  async copy(from, to) { return out(await this.post('fs/copy', { from: normPath(from), to: normPath(to) })); }
  async remove(p) { await fetch(`${this.base}fs?path=${this.q(p)}`, { method: 'DELETE', headers: H }).then(j); }
  async usage() { const u = await fetch(`${this.base}fs/usage`).then(j); return { used: u.bytes, files: u.files, quota: u.total, free: u.free }; }
  async search(q) { return (await fetch(`${this.base}fs/search?q=${encodeURIComponent(q)}`).then(j)).map((e) => ({ path: e.path, ...out(e) })); }
}
