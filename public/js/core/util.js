// Small shared helpers: paths, sizes, dates, timing.
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const throttle = (fn, ms) => { let last = 0, t; return (...a) => { const now = Date.now(); clearTimeout(t); if (now - last >= ms) { last = now; fn(...a); } else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last)); }; };

// Virtual paths: always absolute, no '.', '..', or duplicate slashes.
export function normPath(p) {
  const out = [];
  for (const part of String(p ?? '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return '/' + out.join('/');
}
export const dirname = (p) => normPath(normPath(p) + '/..');
export const basename = (p) => normPath(p).split('/').pop();
export const join = (...a) => normPath(a.join('/'));
export const resolvePath = (cwd, p, home = '/') => {
  p = String(p ?? '');
  if (p === '~' || p.startsWith('~/')) return normPath(home + p.slice(1));
  return normPath(p.startsWith('/') ? p : cwd + '/' + p);
};
export const isInside = (p, dir) => p === dir || p.startsWith(dir === '/' ? '/' : dir + '/');
export const ext = (name) => { const m = /\.([^./]+)$/.exec(name || ''); return m && m.index > 0 ? m[1].toLowerCase() : ''; };
export const stem = (name) => { const e = ext(name); return e ? name.slice(0, -(e.length + 1)) : name; };
export const validName = (n) => !!n && n.length <= 255 && !/[/\0]/.test(n) && n !== '.' && n !== '..';

export function humanSize(n, digits) {
  if (n == null || isNaN(n)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(digits ?? (n < 10 ? 1 : 0)) : Math.round(n)) + ' ' + u[i];
}
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
}
export const countWord = (n, one, few, many) => `${n} ${plural(n, one, few, many)}`;
export function duration(ms) {
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${sec} s`;
  return `${sec} s`;
}
export const pad = (n, w = 2) => String(n).padStart(w, '0');
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Shell-style glob → RegExp
export function globRe(g, flags = '') {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '[') { const j = g.indexOf(']', i); if (j > i) { re += '[' + g.slice(i + 1, j).replace(/^!/, '^') + ']'; i = j; } else re += '\\['; }
    else re += escapeRe(c);
  }
  return new RegExp('^' + re + '$', flags);
}
export const hasGlob = (s) => /[*?[]/.test(s);
export async function sha(algo, data) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? await data.arrayBuffer() : data;
  return [...new Uint8Array(await crypto.subtle.digest(algo, buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
