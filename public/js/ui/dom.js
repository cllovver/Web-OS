// DOM helpers shared by the shell and apps.
import { SYMBOLS } from './symbols.js';
import { sys } from '../core/sys.js';

export function h(tag, attrs, ...children) {
  const el = typeof tag === 'string' ? document.createElement(tag) : tag;
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) if (sv != null) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv); }
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else if (k in el && !k.includes('-') && typeof v !== 'string' && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
function append(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : String(c));
  }
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const svgSym = (name, cls = '') => `<svg class="sym ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SYMBOLS[name] || SYMBOLS['circle']}</svg>`;
export function sym(name, cls = '') { const t = document.createElement('template'); t.innerHTML = svgSym(name, cls); return t.content.firstChild; }
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
// Pointer coordinates in layout pixels (accounts for the display scale zoom).
export const zoom = () => sys.theme?.zoom || 1;
export const pt = (e) => ({ x: e.clientX / zoom(), y: e.clientY / zoom() });
export function rect(el) { const r = el.getBoundingClientRect(), z = zoom(); return { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z }; }
export const vw = () => innerWidth / zoom();
export const vh = () => innerHeight / zoom();
export function clear(el) { el.replaceChildren(); return el; }
export function onLongPress(el, fn) {
  let t = null, start = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = { x: e.clientX, y: e.clientY };
    t = setTimeout(() => {
      t = null; el.dataset.longpress = '1'; fn(e); setTimeout(() => delete el.dataset.longpress, 400);
      // The finger is still down: the click its release makes would land on whatever fn put under it (a menu item).
      addEventListener('pointerup', () => {
        const eat = (x) => { x.stopPropagation(); x.preventDefault(); };
        addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', eat, true), 300);
      }, { capture: true, once: true });
    }, sys.settings?.get('input.longPress') || 520);
  });
  const cancel = (e) => { if (t && (!start || e.type !== 'pointermove' || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10)) { clearTimeout(t); t = null; } };
  el.addEventListener('pointermove', cancel); el.addEventListener('pointerup', cancel); el.addEventListener('pointercancel', cancel);
}
// Is this pointer event a "secondary click" (respecting the left-handed setting)?
export const isSecondary = (e) => (sys.settings?.get('input.leftHanded') ? e.button === 0 && e.pointerType === 'mouse' : e.button === 2);
export function fmtDate(t, opts = {}) {
  if (!t) return '—';
  const s = sys.settings;
  const tz = s?.get('time.zone'); const timeZone = tz && tz !== 'auto' ? tz : undefined;
  const d = new Date(t);
  const fmt = s?.get('time.dateFormat') || 'medium';
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: !s?.get('time.hour24'), timeZone });
  if (opts.timeOnly) return time;
  if (opts.relative) {
    const sec = (Date.now() - d) / 1000;
    if (sec < 60) return 'сейчас';
    if (sec < 3600) return `${Math.floor(sec / 60)} мин назад`;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (d >= today) return time;
    if (d >= today - 86400e3) return 'вчера, ' + time;
  }
  if (fmt === 'iso') return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: opts.date ? undefined : 'short', timeZone }).format(d);
  const date = d.toLocaleDateString('ru-RU', fmt === 'short' ? { day: '2-digit', month: '2-digit', year: 'numeric', timeZone } : { day: 'numeric', month: 'short', year: 'numeric', timeZone });
  return opts.date ? date : `${date}, ${time}`;
}
// replaceChildren that skips null/false/undefined (like h()) and flattens arrays.
export function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false)); return el; }
