// App icons (one consistent squircle style), folder and document icons, image thumbnails.
import { SYMBOLS } from './symbols.js';
import { ext, kindOf } from '../filetypes.js';
import { sys } from '../core/sys.js';

let n = 0;
const SQ = 'M50 3C14 3 3 14 3 50s11 47 47 47 47-11 47-47S86 3 50 3z';
function squircle(a, b, glyph, { fg = '#fff', sw = 1.7, scale = 2.2, extra = '' } = {}) {
  const id = 'ai' + n++;
  const off = 50 - 12 * scale;
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><path d="${SQ}" fill="url(#${id})"/><path d="${SQ}" fill="url(#${id}h)"/>${extra}<g transform="translate(${off} ${off}) scale(${scale})" fill="none" stroke="${fg}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[glyph] || ''}</g><path d="${SQ}" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="1"/></svg>`;
}
const SPEC = {
  finder: ['#5ac8fa', '#0a63d8', 'folder-open'], settings: ['#a1a1aa', '#52525b', 'settings'], terminal: ['#3f3f46', '#111113', 'square-terminal', { fg: '#4ade80' }],
  browser: ['#38bdf8', '#2563eb', 'globe'], textedit: ['#ffffff', '#d4d4d8', 'type', { fg: '#3f3f46' }], notes: ['#fef08a', '#f5b40b', 'notebook-pen', { fg: '#713f12' }],
  calculator: ['#fb923c', '#e2540c', 'calculator'], clock: ['#3f3f46', '#09090b', 'alarm-clock', { fg: '#fbbf24' }], photos: ['#f472b6', '#8b5cf6', 'image'],
  player: ['#fb7185', '#d61f45', 'play', { sw: 1.9 }], archiver: ['#c2884d', '#7c4a1d', 'archive'], screenshot: ['#94a3b8', '#475569', 'scan'],
  taskmgr: ['#4ade80', '#15803d', 'activity'], monitor: ['#22d3ee', '#0369a1', 'chart-area'], sysinfo: ['#64748b', '#1e293b', 'cpu'],
  appstore: ['#60a5fa', '#1d4ed8', 'shopping-bag'], shield: ['#34d399', '#047857', 'shield-check'], runner: ['#a78bfa', '#6d28d9', 'rocket'],
  controlcenter: ['#9ca3af', '#4b5563', 'sliders-horizontal'], help: ['#93c5fd', '#2563eb', 'circle-help'], generic: ['#e5e7eb', '#9ca3af', 'app-window', { fg: '#374151' }],
  launchpad: ['#e5e7eb', '#a1a1aa', 'layout-grid', { fg: '#3f3f46' }],
};
const cache = new Map();
export function appIcon(id) {
  if (id === 'calendar') return calendarIcon();
  if (typeof id === 'string' && id.startsWith('/')) return `<img src="" data-icon-path="${id}" alt="" draggable="false">`;
  if (!cache.has(id)) { const s = SPEC[id] || SPEC.generic; cache.set(id, squircle(s[0], s[1], s[2], s[3])); }
  return cache.get(id);
}
function calendarIcon() {
  const d = new Date();
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' }).replace('.', '').toUpperCase();
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="${SQ}" fill="#fff"/><path d="${SQ}" fill="none" stroke="#000" stroke-opacity=".12"/><text x="50" y="30" text-anchor="middle" font-family="-apple-system,Inter,Segoe UI,sans-serif" font-size="15" font-weight="600" fill="#ef4444">${wd}</text><text x="50" y="76" text-anchor="middle" font-family="-apple-system,Inter,Segoe UI,sans-serif" font-size="46" font-weight="300" fill="#1d1d1f">${d.getDate()}</text></svg>`;
}
// Icons for installed apps live in the VFS; resolve them lazily.
export async function hydrateIcons(root) {
  for (const img of root.querySelectorAll('img[data-icon-path]:not([data-ok])')) {
    img.dataset.ok = '1';
    try { img.src = await sys.fs.url(img.dataset.iconPath); } catch { img.replaceWith(document.createRange().createContextualFragment(appIcon('generic'))); }
  }
}

export const TRASH = (full) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="tr${full ? 1 : 0}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f4f5" stop-opacity=".92"/><stop offset="1" stop-color="#a1a1aa" stop-opacity=".92"/></linearGradient></defs>${full ? '<path d="M28 22c6-9 14-3 20-10 6 6 16 1 24 9l-3 9H30z" fill="#fff" stroke="#a1a1aa"/>' : ''}<path d="M22 24h56l-6 66a6 6 0 0 1-6 5H34a6 6 0 0 1-6-5z" fill="url(#tr${full ? 1 : 0})" stroke="#71717a" stroke-opacity=".6"/><ellipse cx="50" cy="24" rx="29" ry="5" fill="#d4d4d8" stroke="#71717a" stroke-opacity=".5"/><g stroke="#71717a" stroke-opacity=".55" stroke-width="2.2" stroke-linecap="round"><path d="M38 38l2 46M50 38v46M62 38l-2 46"/></g></svg>`;

const FOLDER_GLYPH = { Notes: 'sticky-note', Desktop: 'monitor', Documents: 'file-text', Downloads: 'download', Pictures: 'image', Music: 'music', Movies: 'film', Apps: 'rocket', Public: 'users', Applications: 'layout-grid', Users: 'users', System: 'cog', tmp: 'clock', home: 'home', Library: 'book-open' };
export function folderIcon(name, { color } = {}) {
  const g = FOLDER_GLYPH[name];
  const id = 'fd' + n++;
  const [a, b] = color ? [color, color] : ['#8fd3ff', '#3d9df5'];
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><path d="M10 24a6 6 0 0 1 6-6h22l7 7h39a6 6 0 0 1 6 6v6H10z" fill="${b}" opacity=".85"/><rect x="8" y="30" width="84" height="56" rx="7" fill="url(#${id})"/><rect x="8" y="30" width="84" height="56" rx="7" fill="none" stroke="#000" stroke-opacity=".08"/><path d="M8 37h84" stroke="#fff" stroke-opacity=".35"/>${g ? `<g transform="translate(37 45) scale(1.1)" fill="none" stroke="#1f5fa8" stroke-opacity=".55" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[g] || ''}</g>` : ''}</svg>`;
}
const DOC_COLORS = { image: '#8b5cf6', video: '#ec4899', audio: '#f43f5e', pdf: '#ef4444', code: '#0ea5e9', text: '#64748b', web: '#f97316', dos: '#6d28d9', archive: '#a16207', font: '#0f766e', other: '#94a3b8' };
const DOC_GLYPH = { image: 'image', video: 'film', audio: 'music', pdf: 'file-text', code: 'braces', text: 'align-justify', web: 'globe', dos: 'rocket', archive: 'archive', font: 'type', other: 'file' };
export function fileIcon(entry) {
  if (entry.type === 'dir') return folderIcon(entry.name, { color: entry.tags?.length ? null : null });
  if (entry.app) return appIcon(sys.apps?.get(entry.app)?.icon || 'generic');
  const k = kindOf(entry.name), e = ext(entry.name).toUpperCase().slice(0, 4);
  const c = DOC_COLORS[k] || DOC_COLORS.other;
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M22 6h40l20 20v62a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6V12a6 6 0 0 1 6-6z" fill="#fff" stroke="#000" stroke-opacity=".16"/><path d="M62 6v14a6 6 0 0 0 6 6h14" fill="#f1f1f4" stroke="#000" stroke-opacity=".16"/><g transform="translate(35 30) scale(1.25)" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[DOC_GLYPH[k] || 'file']}</g>${e ? `<rect x="16" y="66" width="66" height="18" rx="3" fill="${c}"/><text x="49" y="79.5" text-anchor="middle" font-family="-apple-system,Inter,Segoe UI,sans-serif" font-size="12" font-weight="700" fill="#fff">${e}</text>` : ''}</svg>`;
}
// Real thumbnails for images (cached object URLs).
const thumbs = new Map();
export async function thumbnail(entry, size = 160) {
  if (entry.type !== 'file' || kindOf(entry.name) !== 'image' || entry.size > 25e6) return null;
  const key = entry.path + ':' + entry.mtime;
  if (thumbs.has(key)) return thumbs.get(key);
  const p = (async () => {
    const blob = await sys.fs.read(entry.path);
    if (ext(entry.name) === 'svg') return URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
    const bmp = await createImageBitmap(blob).catch(() => null);
    if (!bmp) return null;
    const k = Math.min(1, size * 2 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    return new Promise((res) => c.toBlob((b) => res(b ? URL.createObjectURL(b) : null), 'image/webp', 0.8));
  })();
  thumbs.set(key, p);
  return p;
}
export const LOGO = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="nlg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#818cf8"/><stop offset=".55" stop-color="#6366f1"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><path d="${SQ}" fill="url(#nlg)"/><path d="M30 68a14 14 0 0 1 1.4-27.9A19 19 0 0 1 67.6 38 15 15 0 0 1 70 68z" fill="#fff"/><path d="M38 60l8-14 6 9 4-5 6 10z" fill="#6366f1" opacity=".55"/></svg>`;
export const LOGO_MONO = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 18.5a4.5 4.5 0 0 1 .4-9A6 6 0 0 1 18.8 9 4.8 4.8 0 0 1 18 18.5z"/></svg>`;
