// Small UI toolkit: element builder, notifications, context menus, dialogs, long-press.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- notifications (top-right banners like macOS) ----
export function notify(title, body = '', { icon = '', timeout = 4500 } = {}) {
  let box = document.getElementById('notifications');
  const n = h('div', { class: 'notification', role: 'status' },
    icon ? h('div', { class: 'n-icon', html: icon }) : null,
    h('div', { class: 'n-text' }, h('b', {}, title), body ? h('span', {}, body) : null));
  n.addEventListener('click', () => close());
  box.append(n);
  requestAnimationFrame(() => n.classList.add('in'));
  const close = () => { n.classList.remove('in'); setTimeout(() => n.remove(), 300); };
  if (timeout) setTimeout(close, timeout);
  return { close, set: (t, b) => { n.querySelector('b').textContent = t; const s = n.querySelector('span'); if (s) s.textContent = b; } };
}

// ---- context menu ----
let openMenu = null;
export function closeMenus() { openMenu?.remove(); openMenu = null; }
export function contextMenu(x, y, items) {
  closeMenus();
  const m = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it === '-') { m.append(h('div', { class: 'sep' })); continue; }
    if (!it || it.hidden) continue;
    m.append(h('button', {
      class: 'item' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: it.disabled,
      onclick: (e) => { e.stopPropagation(); closeMenus(); it.action?.(); },
    }, h('span', {}, it.label), it.shortcut ? h('kbd', {}, it.shortcut) : null));
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
  openMenu = m;
  return m;
}
addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenus(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

// Right click on desktop, long-press (≈0.5s) on touch screens.
export function onContext(el, handler) {
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); handler(e.clientX, e.clientY, e); });
  let t = null, sx = 0, sy = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    sx = e.clientX; sy = e.clientY;
    clearTimeout(t);
    t = setTimeout(() => { t = null; navigator.vibrate?.(10); handler(sx, sy, e); el.dataset.longpressed = '1'; setTimeout(() => delete el.dataset.longpressed, 400); }, 520);
  });
  const cancel = (e) => { if (t && (e.type !== 'pointermove' || Math.hypot(e.clientX - sx, e.clientY - sy) > 10)) { clearTimeout(t); t = null; } };
  el.addEventListener('pointermove', cancel);
  el.addEventListener('pointerup', cancel);
  el.addEventListener('pointercancel', cancel);
}

// ---- dialogs (sheet style) ----
export function dialog({ title, message = '', input = null, buttons = [{ label: 'OK', value: true, primary: true }], icon = '' }) {
  return new Promise((resolve) => {
    const field = input ? h('input', { class: 'field', type: input.type || 'text', value: input.value || '', placeholder: input.placeholder || '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }) : null;
    const done = (v) => { overlay.classList.remove('in'); setTimeout(() => overlay.remove(), 200); resolve(v); };
    const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' },
      icon ? h('div', { class: 'd-icon', html: icon }) : null,
      h('h3', {}, title), message ? h('p', {}, message) : null, field,
      h('div', { class: 'd-buttons' }, buttons.map((b) => h('button', {
        class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
        onclick: () => done(field && b.value === true ? field.value : b.value),
      }, b.label))));
    const overlay = h('div', { class: 'overlay' }, box);
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const p = buttons.find((b) => b.primary) || buttons[0]; done(field && p.value === true ? field.value : p.value); }
      if (e.key === 'Escape') done(null);
    });
    document.body.append(overlay);
    requestAnimationFrame(() => { overlay.classList.add('in'); (field || box.querySelector('.btn.primary') || box.querySelector('.btn'))?.focus(); if (field) field.select(); });
  });
}
export const ask = (title, value = '', message = '') => dialog({ title, message, input: { value }, buttons: [{ label: 'Отмена', value: null }, { label: 'OK', value: true, primary: true }] });
export const confirmBox = (title, message = '', okLabel = 'OK', danger = false) => dialog({ title, message, buttons: [{ label: 'Отмена', value: false }, { label: okLabel, value: true, primary: !danger, danger }] });
export const alertBox = (title, message = '') => dialog({ title, message });

// Tiny event bus for settings and file changes.
const bus = new EventTarget();
export const on = (type, fn) => { const f = (e) => fn(e.detail); bus.addEventListener(type, f); return () => bus.removeEventListener(type, f); };
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

export function fmtDate(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
