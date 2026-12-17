// Archive formats without libraries: ZIP (store + deflate, read and write), TAR (ustar) and GZip,
// using the platform's CompressionStream.
const te = new TextEncoder(), td = new TextDecoder();
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function pipe(u8, stream) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer()); }
export const deflateRaw = (u8) => pipe(u8, new CompressionStream('deflate-raw'));
export const inflateRaw = (u8) => pipe(u8, new DecompressionStream('deflate-raw'));
export const gzip = (u8) => pipe(u8, new CompressionStream('gzip'));
export const gunzip = (u8) => pipe(u8, new DecompressionStream('gzip'));
const u8of = async (x) => x instanceof Uint8Array ? x : x instanceof Blob ? new Uint8Array(await x.arrayBuffer()) : typeof x === 'string' ? te.encode(x) : new Uint8Array(x);

// ---------- ZIP ----------
export function zipList(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not a ZIP archive, or it is damaged');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The ZIP directory is damaged');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const time = dv.getUint16(p + 12, true), date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nameBytes = u8.subarray(p + 46, p + 46 + nl);
    const name = flags & 0x800 ? td.decode(nameBytes) : decodeCp866(nameBytes);
    out.push({ name, dir: name.endsWith('/'), method, crc, csize, size, local, encrypted: !!(flags & 1),
      mtime: new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime() });
    p += 46 + nl + xl + cl;
  }
  return out;
}
// Old ZIP tools store names in the DOS code page; for Russian that is CP866.
function decodeCp866(b) {
  let s = '';
  for (const c of b) s += c < 128 ? String.fromCharCode(c) : c < 176 ? String.fromCharCode(0x410 + c - 128) : c >= 224 && c < 240 ? String.fromCharCode(0x440 + c - 224) : c === 240 ? 'Ё' : c === 241 ? 'ё' : '?';
  return s;
}
export async function zipExtract(buf, entry) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (entry.encrypted) throw new Error(`${entry.name}: the archive is password-protected`);
  const p = entry.local;
  const start = p + 30 + dv.getUint16(p + 26, true) + dv.getUint16(p + 28, true);
  const data = u8.subarray(start, start + entry.csize);
  let out;
  if (entry.method === 0) out = data.slice();
  else if (entry.method === 8) out = await inflateRaw(data);
  else throw new Error(`${entry.name}: unsupported compression method (${entry.method})`);
  if (crc32(out) !== entry.crc) throw new Error(`${entry.name}: checksum mismatch`);
  return out;
}
// files: [{ name, data (Uint8Array|Blob|string), mtime?, dir? }]
export async function zipCreate(files, { level = 'deflate', onProgress } = {}) {
  const parts = [], central = [];
  let offset = 0, i = 0;
  for (const f of files) {
    const name = te.encode(f.dir && !f.name.endsWith('/') ? f.name + '/' : f.name);
    const raw = f.dir ? new Uint8Array(0) : await u8of(f.data);
    const crc = crc32(raw);
    let data = raw, method = 0;
    if (level === 'deflate' && raw.length > 64) { const d = await deflateRaw(raw); if (d.length < raw.length) { data = d; method = 8; } }
    const d = new Date(f.mtime || Date.now());
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true);
    lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 0x031e, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x800, true);
    ch.setUint16(10, method, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, raw.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(38, f.dir ? 0x41ed0010 : 0x81a40000, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
    onProgress?.(++i / files.length);
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

// ---------- TAR ----------
export function tarList(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = [];
  let p = 0, longName = null;
  while (p + 512 <= u8.length) {
    const h = u8.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => td.decode(h.subarray(a, b)).replace(/\0.*$/s, '');
    let name = str(0, 100);
    const prefix = str(345, 500);
    if (prefix) name = prefix + '/' + name;
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const mtime = parseInt(str(136, 148).trim() || '0', 8) * 1000;
    const type = String.fromCharCode(h[156] || 48);
    const dataStart = p + 512;
    if (type === 'L') { longName = td.decode(u8.subarray(dataStart, dataStart + size)).replace(/\0.*$/s, ''); p = dataStart + Math.ceil(size / 512) * 512; continue; }
    if (longName) { name = longName; longName = null; }
    if (type === '0' || type === '\0' || type === '5') out.push({ name, dir: type === '5' || name.endsWith('/'), size, mtime, offset: dataStart });
    p = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}
export const tarExtract = (buf, e) => (buf instanceof Uint8Array ? buf : new Uint8Array(buf)).slice(e.offset, e.offset + e.size);
export async function tarCreate(files) {
  const parts = [];
  for (const f of files) {
    const data = f.dir ? new Uint8Array(0) : await u8of(f.data);
    let name = f.dir && !f.name.endsWith('/') ? f.name + '/' : f.name;
    const nb = te.encode(name);
    if (nb.length > 99) { // GNU long name
      const lh = header('././@LongLink', nb.length + 1, 0, 'L');
      parts.push(lh, pad512(new Uint8Array([...nb, 0])));
      name = name.slice(-99);
    }
    parts.push(header(name, data.length, f.mtime || Date.now(), f.dir ? '5' : '0'), pad512(data));
  }
  parts.push(new Uint8Array(1024));
  return new Blob(parts, { type: 'application/x-tar' });
}
function header(name, size, mtime, type) {
  const h = new Uint8Array(512);
  const put = (s, off, len) => h.set(te.encode(s).subarray(0, len), off);
  put(name, 0, 100); put(type === '5' ? '0000755\0' : '0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8);
  put(size.toString(8).padStart(11, '0') + '\0', 124, 12); put(Math.floor(mtime / 1000).toString(8).padStart(11, '0') + '\0', 136, 12);
  put('        ', 148, 8); h[156] = type.charCodeAt(0); put('ustar\0', 257, 6); put('00', 263, 2);
  let sum = 0; for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}
const pad512 = (u8) => { const n = Math.ceil(u8.length / 512) * 512; if (n === u8.length) return u8; const o = new Uint8Array(n); o.set(u8); return o; };

// Detect the format of an archive by name and magic bytes.
export function archiveType(name, u8) {
  if (u8[0] === 0x50 && u8[1] === 0x4b) return 'zip';
  if (u8[0] === 0x1f && u8[1] === 0x8b) return /\.(tgz|tar\.gz)$/i.test(name) ? 'tgz' : 'gz';
  if (u8.length > 262 && td.decode(u8.subarray(257, 262)) === 'ustar') return 'tar';
  return null;
}
// Uniform listing + extraction for zip, tar, tgz, gz.
export async function openArchive(name, blob) {
  let u8 = await u8of(blob);
  let type = archiveType(name, u8);
  if (!type) throw new Error('Unknown archive format (ZIP, TAR, TGZ and GZ are supported)');
  if (type === 'tgz') { u8 = await gunzip(u8); type = 'tar'; }
  if (type === 'gz') {
    const inner = name.replace(/\.gz$/i, '') || 'file';
    const data = await gunzip(u8);
    return { type: 'gz', entries: [{ name: inner, dir: false, size: data.length, csize: u8.length, mtime: Date.now() }], extract: async () => data };
  }
  if (type === 'zip') { const entries = zipList(u8); return { type, entries, extract: (e) => zipExtract(u8, e) }; }
  const entries = tarList(u8);
  return { type: 'tar', entries, extract: async (e) => tarExtract(u8, e) };
}
