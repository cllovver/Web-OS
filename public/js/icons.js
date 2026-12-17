// Hand-drawn SVG icons in a macOS "squircle" style. No image files needed.
import { kindOf, ext } from './filetypes.js';

let uid = 0;
const sq = (fill, inner, id = 'g' + uid++) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs>${fill(id)}</defs><rect x="5" y="5" width="90" height="90" rx="21" fill="url(#${id})"/><rect x="5" y="5" width="90" height="90" rx="21" fill="none" stroke="rgba(0,0,0,.12)" stroke-width="1"/>${inner}</svg>`;
const lg = (a, b, dir = 'y') => (id) => `<linearGradient id="${id}" x1="0" y1="0" x2="${dir === 'x' ? 1 : 0}" y2="${dir === 'y' ? 1 : 0}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

export const LOGO = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="nl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c5cff"/><stop offset=".55" stop-color="#3d8bff"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><rect x="5" y="5" width="90" height="90" rx="22" fill="url(#nl)"/><path d="M30 66a14 14 0 0 1 2-27.8A19 19 0 0 1 68.5 36 15 15 0 0 1 70 66z" fill="#fff" opacity=".95"/><circle cx="62" cy="30" r="6" fill="#fff" opacity=".55"/></svg>`;

// Small monochrome logo for the menu bar.
export const LOGO_MONO = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 18.5a4.5 4.5 0 0 1 .4-9A6 6 0 0 1 18.8 9 4.8 4.8 0 0 1 18 18.5z"/></svg>`;

export const APP_ICONS = {
  finder: sq(lg('#6ec3ff', '#1a73e8', 'x'), `<path d="M50 5v90" stroke="#0b4fa8" stroke-width="2" opacity=".3"/><path d="M50 5h24a21 21 0 0 1 21 21v48a21 21 0 0 1-21 21H50z" fill="#eef5ff"/><path d="M53 8c-6 18-7 34-2 46h-7" fill="none" stroke="#123" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="33" cy="38" r="4" fill="#123"/><circle cx="70" cy="38" r="4" fill="#123"/><path d="M28 66c14 10 32 10 46 0" fill="none" stroke="#123" stroke-width="3.5" stroke-linecap="round"/>`),
  browser: sq(lg('#ffffff', '#e8ecf2'), `<circle cx="50" cy="50" r="33" fill="url(#bg)"/><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fc3ff"/><stop offset="1" stop-color="#1565e0"/></linearGradient></defs><g stroke="#fff" stroke-width="1.2" opacity=".85">${Array.from({ length: 24 }, (_, i) => { const a = (i * 15 * Math.PI) / 180; const r1 = i % 2 ? 29 : 26; return `<line x1="${50 + Math.cos(a) * r1}" y1="${50 + Math.sin(a) * r1}" x2="${50 + Math.cos(a) * 31}" y2="${50 + Math.sin(a) * 31}"/>`; }).join('')}</g><path d="M50 50 L70 30 L56 56z" fill="#ff3b30"/><path d="M50 50 L30 70 L44 44z" fill="#fff"/>`),
  terminal: sq(lg('#3a3d45', '#16171b'), `<rect x="14" y="16" width="72" height="68" rx="6" fill="#0d0e10" stroke="#555" stroke-width="1"/><path d="M24 36l10 8-10 8" fill="none" stroke="#e6e6e6" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M40 54h16" stroke="#e6e6e6" stroke-width="4" stroke-linecap="round"/>`),
  textedit: sq(lg('#fdfdfd', '#e9e9ee'), `<rect x="24" y="16" width="52" height="68" rx="4" fill="#fff" stroke="#c9c9d1"/>${[30, 38, 46, 54, 62].map((y, i) => `<rect x="32" y="${y}" width="${i === 4 ? 22 : 36}" height="3" rx="1.5" fill="#b7b9c3"/>`).join('')}<path d="M64 74l14-30 6 3-14 30-7 3z" fill="#ffb020" stroke="#9a6400" stroke-width="1"/>`),
  preview: sq(lg('#ffffff', '#e6eaf0'), `<rect x="18" y="24" width="64" height="52" rx="5" fill="#cfe9ff" stroke="#9cb7d3"/><circle cx="36" cy="40" r="6" fill="#ffd23f"/><path d="M18 70l20-18 14 12 10-8 20 16v4a5 5 0 0 1-5 5H23a5 5 0 0 1-5-5z" fill="#34c759"/>`),
  player: sq(lg('#2b2b33', '#0b0b0f'), `<circle cx="50" cy="50" r="28" fill="none" stroke="#5ac8fa" stroke-width="5"/><path d="M44 37v26l21-13z" fill="#fff"/>`),
  settings: sq(lg('#a5abb5', '#6b717c'), `<g transform="translate(50 50)"><g fill="#d9dce1">${Array.from({ length: 12 }, (_, i) => `<rect x="-4.5" y="-35" width="9" height="14" rx="2" transform="rotate(${i * 30})"/>`).join('')}</g><circle r="24" fill="#d9dce1"/><circle r="17" fill="#8a9099"/><circle r="9" fill="#d9dce1"/></g>`),
  shield: sq(lg('#34d399', '#059669'), `<path d="M50 18l26 9v18c0 18-11 31-26 37-15-6-26-19-26-37V27z" fill="#fff" opacity=".95"/><path d="M39 49l8 8 15-16" fill="none" stroke="#059669" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`),
  runner: sq(lg('#a78bfa', '#6d28d9'), `<rect x="26" y="26" width="48" height="48" rx="8" fill="none" stroke="#fff" stroke-width="5"/>${[36, 50, 64].map((p) => `<path d="M${p} 16v10M${p} 74v10M16 ${p}h10M74 ${p}h10" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`).join('')}<path d="M45 40v20l15-10z" fill="#fff"/>`),
  notes: sq(lg('#fff3a6', '#ffd94a'), `<path d="M5 27V26A21 21 0 0 1 26 5h48a21 21 0 0 1 21 21v1z" fill="#f5c400" opacity=".9"/>${[42, 54, 66, 78].map((y) => `<path d="M18 ${y}h64" stroke="#d6b400" stroke-width="2"/>`).join('')}`),
  trash: `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f5f7"/><stop offset="1" stop-color="#c7cad1"/></linearGradient></defs><path d="M22 22h56l-5 68a6 6 0 0 1-6 5H33a6 6 0 0 1-6-5z" fill="url(#tg)" stroke="#9aa0a8" stroke-width="1.5"/>${[36, 50, 64].map((x) => `<path d="M${x} 32l${(x - 50) * 0.06} 54" stroke="#9aa0a8" stroke-width="2.5" stroke-linecap="round"/>`).join('')}<rect x="17" y="14" width="66" height="9" rx="4" fill="#dfe2e7" stroke="#9aa0a8" stroke-width="1.5"/></svg>`,
  trashFull: null,
};
APP_ICONS.trashFull = APP_ICONS.trash.replace('<rect x="17"', '<path d="M30 20c4-10 12-6 16-12 6 6 14 2 20 10 4-4 8 0 10 4" fill="#fff" stroke="#9aa0a8" stroke-width="1.5"/><rect x="17"');

const FOLDER = (glyph = '') => `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="fb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4ff"/><stop offset="1" stop-color="#3b9cf5"/></linearGradient></defs><path d="M8 24a6 6 0 0 1 6-6h22l8 7h42a6 6 0 0 1 6 6v6H8z" fill="#5aaef7"/><rect x="8" y="30" width="84" height="56" rx="6" fill="url(#fb)"/>${glyph ? `<g transform="translate(50 58)" fill="none" stroke="#1d6fc9" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".75">${glyph}</g>` : ''}</svg>`;
const FOLDER_GLYPHS = {
  Desktop: '<rect x="-14" y="-11" width="28" height="18" rx="2"/><path d="M-6 13h12"/>',
  Documents: '<path d="M-9-13h12l6 6v20h-18z"/><path d="M3-13v6h6"/>',
  Downloads: '<path d="M0-13v20M-8 0l8 8 8-8M-12 13h24"/>',
  Pictures: '<rect x="-14" y="-10" width="28" height="22" rx="3"/><path d="M-10 8l7-7 5 5 4-3 8 6"/>',
  Music: '<path d="M-4 9V-12l14-3v19"/><circle cx="-8" cy="9" r="4"/><circle cx="6" cy="6" r="4"/>',
  Movies: '<rect x="-14" y="-10" width="28" height="22" rx="3"/><path d="M-3-4v10l8-5z"/>',
  Apps: '<path d="M-12-2l12-10 12 10-12 10z"/><path d="M-6 6l6 6 6-6"/>',
};

const DOC = (label, color, inner = '') => `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M22 6h40l18 18v66a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" fill="#fff" stroke="#c8cbd2" stroke-width="1.5"/><path d="M62 6v14a4 4 0 0 0 4 4h14" fill="#eceef2" stroke="#c8cbd2" stroke-width="1.5"/>${inner}${label ? `<rect x="24" y="62" width="${Math.max(26, label.length * 8 + 10)}" height="18" rx="4" fill="${color}"/><text x="${29}" y="75.5" font-family="-apple-system,Helvetica,Arial" font-weight="700" font-size="12" fill="#fff">${label}</text>` : ''}</svg>`;
const lines = '<g fill="#c4c7cf">' + [26, 33, 40, 47].map((y) => `<rect x="28" y="${y}" width="36" height="3" rx="1.5"/>`).join('') + '</g>';

export function fileIcon(entry) {
  if (entry.type === 'dir') {
    if (entry.path === '/Trash') return APP_ICONS.trash;
    const top = entry.path.split('/')[1];
    return FOLDER(entry.path === '/' + top ? FOLDER_GLYPHS[top] : '');
  }
  const e = ext(entry.name);
  const k = kindOf(entry.name);
  if (k === 'image') return DOC('', '', '<rect x="26" y="22" width="46" height="34" rx="3" fill="#cfe9ff"/><circle cx="38" cy="32" r="4" fill="#ffd23f"/><path d="M26 52l14-12 10 8 8-6 14 12v2H26z" fill="#34c759"/>') ;
  if (k === 'video') return DOC('', '', '<rect x="26" y="24" width="46" height="34" rx="4" fill="#1c1c22"/><path d="M44 32v18l13-9z" fill="#fff"/>');
  if (k === 'audio') return DOC('', '', '<path d="M46 52V28l18-4v24" fill="none" stroke="#ff2d55" stroke-width="4"/><circle cx="41" cy="52" r="6" fill="#ff2d55"/><circle cx="59" cy="48" r="6" fill="#ff2d55"/>');
  if (k === 'pdf') return DOC('PDF', '#e5484d', lines);
  if (k === 'web') return DOC('HTML', '#f97316', lines);
  if (k === 'dos') return DOC(e.toUpperCase(), '#6d28d9', '<rect x="28" y="24" width="42" height="30" rx="3" fill="#0d0e10"/><path d="M33 33l6 5-6 5M42 45h8" stroke="#7CFC9A" stroke-width="2.5" fill="none" stroke-linecap="round"/>');
  if (k === 'archive') return DOC(e.toUpperCase(), '#8e8e93', '<path d="M49 18v40" stroke="#8e8e93" stroke-width="6" stroke-dasharray="4 4"/>');
  if (e === 'py') return DOC('PY', '#3776ab', lines);
  if (e === 'js' || e === 'mjs') return DOC('JS', '#d4a500', lines);
  if (k === 'text') return DOC(e && e.length <= 4 ? e.toUpperCase() : '', '#636366', lines);
  return DOC(e && e.length <= 4 ? e.toUpperCase() : '', '#8e8e93', '');
}

// Simple line icons used in toolbars and menus.
const L = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const UI = {
  back: L('<path d="M15 5l-7 7 7 7"/>'),
  fwd: L('<path d="M9 5l7 7-7 7"/>'),
  reload: L('<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>'),
  search: L('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  upload: L('<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>'),
  newFolder: L('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>'),
  grid: L('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'),
  list: L('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
  shield: L('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
  lock: L('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  play: L('<path d="M7 5v14l12-7z" fill="currentColor"/>'),
  save: L('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  trash: L('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  share: L('<path d="M12 15V3M7 8l5-5 5 5M5 12v8h14v-8"/>'),
  wifi: L('<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r=".8" fill="currentColor"/>'),
  sidebar: L('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>'),
  home: L('<path d="M4 11l8-7 8 7v9H4z"/>'),
};
