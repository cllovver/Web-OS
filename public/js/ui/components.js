// Shared UI components: menus, dialogs, sheets, popovers, tooltips and settings-bound controls.
import { h, sym, svgSym, pt, rect, vw, vh, esc } from './dom.js';
import { sys } from '../core/sys.js';
import { pretty } from '../core/shortcuts.js';

// ---------- menus ----------
let openMenu = null;
export function closeMenus() { if (openMenu) { openMenu.close(); openMenu = null; } }
// items: [{label, action, shortcut, icon, checked, disabled, danger, items (submenu), divider, head, hidden}]
export function menu(items, at, opts = {}) {
  if (!opts.sub) closeMenus();
  const el = h('div', { class: 'menu', role: 'menu' });
  const rows = [];
  let sub = null;
  const close = () => { sub?.close(); el.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); opts.onClose?.(); };
  for (const it of items.filter((i) => i && !i.hidden)) {
    if (it.divider) { el.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.head) { el.append(h('div', { class: 'menu-head' }, it.head)); continue; }
    if (it.node) { el.append(it.node); continue; }
    const b = h('button', { class: ['menu-item', it.danger && 'danger'], role: 'menuitem', disabled: !!it.disabled },
      h('span', { class: 'chk', html: it.checked ? svgSym('check') : '' }),
      it.icon ? h('span', { class: 'mi-ico', html: it.icon.startsWith('<') ? it.icon : svgSym(it.icon) }) : null,
      h('span', { class: 'mi-label' }, it.label),
      it.shortcut ? h('span', { class: 'kbd' }, pretty(it.shortcut)) : null,
      it.items ? h('span', { class: 'sub', html: svgSym('chevron-right', 'sm') }) : null);
    const openSub = () => {
      sub?.close(); sub = null;
      if (!it.items) return;
      const r = rect(b);
      sub = menu(typeof it.items === 'function' ? it.items() : it.items, { x: r.right + 2, y: r.top - 5, alignX: r.left - 2 }, { sub: true, onPick: () => close() });
    };
    b.addEventListener('pointerenter', () => { rows.forEach((x) => x.classList.remove('act')); if (it.items) openSub(); else { sub?.close(); sub = null; } });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.items) return openSub();
      close(); if (!opts.sub) openMenu = null; opts.onPick?.();
      it.action?.(e);
    });
    rows.push(b); el.append(b);
  }
  document.body.append(el);
  // position inside the viewport
  const r = { w: el.offsetWidth, h: el.offsetHeight };
  let x = at.x, y = at.y;
  if (x + r.w > vw() - 4) x = at.alignX != null ? at.alignX - r.w : Math.max(4, vw() - r.w - 4);
  if (y + r.h > vh() - 4) y = Math.max(4, at.flipY != null ? at.flipY - r.h : vh() - r.h - 4);
  el.style.left = x + 'px'; el.style.top = y + 'px';
  if (opts.minWidth) el.style.minWidth = opts.minWidth + 'px';
  const outside = (e) => { if (!el.contains(e.target) && !(sub && sub.el.contains(e.target)) && !opts.anchor?.contains(e.target)) { close(); if (!opts.sub) openMenu = null; } };
  let idx = -1;
  const key = (e) => {
    if (opts.sub && sub) return;
    const live = rows.filter((x) => !x.disabled);
    if (e.key === 'Escape') { e.preventDefault(); close(); openMenu = null; }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + live.length) % live.length; live.forEach((x, i) => x.classList.toggle('act', i === idx)); }
    else if (e.key === 'Enter' && live[idx]) { e.preventDefault(); live[idx].click(); }
    else if (e.key === 'ArrowRight' && live[idx]) live[idx].dispatchEvent(new Event('pointerenter'));
    else if (e.key === 'ArrowLeft' && opts.sub) { close(); }
    else return;
    e.stopPropagation();
  };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); }, 0);
  if (!opts.sub) document.addEventListener('keydown', key, true);
  const api = { el, close };
  if (!opts.sub) openMenu = api;
  return api;
}
export const contextMenu = (e, items) => { e.preventDefault?.(); const p = pt(e); return menu(items, { x: p.x + 1, y: p.y + 1 }); };
// Attach a context menu that also opens on long-press (touch).
export function onContext(el, build) {
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); const items = build(e); if (items?.length) contextMenu(e, items); });
}

// ---------- dialogs ----------
function trapKeys(box, onEsc, onEnter) {
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEsc(); }
    if (e.key === 'Enter' && onEnter && !(e.target.tagName === 'TEXTAREA') && !(e.target.tagName === 'BUTTON')) { e.preventDefault(); onEnter(); }
  });
}
// dialog({ title, message, icon, buttons: [{label, value, primary, danger}], body: Node, wide, validate })
export function dialog(o) {
  return new Promise((resolve) => {
    sys.shortcuts && (sys.shortcuts.paused = true);
    const back = h('div', { class: 'modal-back' });
    const btns = h('div', { class: ['a-btns', (o.buttons?.length === 2 && !o.wide) && 'row2'] });
    const box = h('div', { class: ['alert', o.wide && 'wide'], role: 'alertdialog', 'aria-label': o.title || '' },
      o.icon ? h('div', { class: 'a-icon', html: o.icon.startsWith('<') ? o.icon : `<div style="display:grid;place-items:center;width:100%;height:100%;color:var(--accent)">${svgSym(o.icon, 'xl')}</div>` }) : null,
      o.title ? h('h3', {}, o.title) : null,
      o.message ? h('div', { class: 'a-msg' }, o.message) : null,
      o.body ? h('div', { class: 'a-body' }, o.body) : null,
      btns);
    const done = async (v) => {
      if (v !== undefined && v !== false && v !== null && o.validate) {
        const bad = await o.validate(v);
        if (bad) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); if (typeof bad === 'string') { const m = box.querySelector('.a-err') || h('div', { class: 'a-err small', style: { color: 'var(--danger)', marginTop: '8px' } }); m.textContent = bad; (box.querySelector('.a-body') || box).append(m); } return; }
      }
      back.remove(); sys.shortcuts && (sys.shortcuts.paused = false); resolve(v);
    };
    const buttons = o.buttons || [{ label: 'OK', value: true, primary: true }];
    const ordered = o.wide || buttons.length === 2 ? buttons : [...buttons].reverse();
    for (const b of ordered) btns.append(h('button', { class: ['btn', b.primary && 'primary', b.danger && 'danger'], onclick: () => done(typeof b.value === 'function' ? b.value() : b.value) }, b.label));
    const cancel = buttons.find((b) => b.value === false || b.value === null || b.cancel);
    trapKeys(box, () => done(cancel ? (typeof cancel.value === 'function' ? cancel.value() : cancel.value) : null), () => { const p = buttons.find((b) => b.primary); if (p) done(typeof p.value === 'function' ? p.value() : p.value); });
    back.append(box);
    document.body.append(back);
    setTimeout(() => (box.querySelector('input, textarea, select') || box.querySelector('.btn.primary'))?.focus(), 30);
  });
}
export const alertBox = (title, message, icon) => dialog({ title, message, icon });
export const confirmBox = (title, message, { ok = 'OK', danger = false, icon } = {}) => dialog({ title, message, icon, buttons: [{ label: 'Отмена', value: false }, { label: ok, value: true, primary: !danger, danger }] });
export async function prompt(title, { value = '', placeholder = '', message, ok = 'OK', type = 'text', validate, select } = {}) {
  const input = h('input', { class: 'field', type, value, placeholder, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  setTimeout(() => { input.focus(); if (select) input.setSelectionRange(...select); else input.select(); }, 40);
  return dialog({ title, message, body: input, buttons: [{ label: 'Отмена', value: null }, { label: ok, value: () => input.value, primary: true }], validate: validate ? (v) => validate(v) : null });
}
// A form dialog: fields [{name, label, type, value, options, placeholder}] → object | null
export async function formDialog(title, fields, { ok = 'OK', message, validate, wide = true } = {}) {
  const inputs = {};
  const body = h('div', { class: 'col-flex', style: { gap: '10px' } }, fields.map((f) => {
    let el;
    if (f.type === 'select') el = h('select', { class: 'select', style: { width: '100%' } }, f.options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value) }, l)));
    else if (f.type === 'textarea') el = h('textarea', { class: 'field', rows: f.rows || 4, placeholder: f.placeholder || '' }, f.value || '');
    else if (f.type === 'checkbox') el = h('input', { type: 'checkbox', class: 'switch', checked: !!f.value });
    else el = h('input', { class: 'field', type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder || '', autocapitalize: 'off', autocomplete: f.autocomplete || 'off', spellcheck: 'false', min: f.min, max: f.max, step: f.step });
    inputs[f.name] = el;
    return h('label', { class: 'col-flex', style: { gap: '4px', flexDirection: f.type === 'checkbox' ? 'row' : 'column', alignItems: f.type === 'checkbox' ? 'center' : 'stretch', justifyContent: 'space-between' } }, h('span', { class: 'small muted' }, f.label), el, f.hint ? h('span', { class: 'xs faint' }, f.hint) : null);
  }));
  const read = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.type === 'checkbox' ? el.checked : el.value]));
  return dialog({ title, message, body, wide, buttons: [{ label: 'Отмена', value: null }, { label: ok, value: read, primary: true }], validate });
}
// Sheet attached to a window (macOS style)
export function sheet(win, build) {
  return new Promise((resolve) => {
    const back = h('div', { class: 'sheet-back' });
    const box = h('div', { class: 'sheet' });
    const done = (v) => { back.remove(); resolve(v); };
    box.append(...[].concat(build(done)));
    trapKeys(box, () => done(null));
    back.append(box);
    win.el.append(back);
    setTimeout(() => box.querySelector('input, select, textarea, .btn.primary')?.focus(), 50);
  });
}

// ---------- popovers & tooltips ----------
export function popover(anchor, content, { side = 'bottom', onClose } = {}) {
  closeMenus();
  const el = h('div', { class: 'popover' }, content);
  document.body.append(el);
  const r = rect(anchor);
  let x = r.left + r.width / 2 - el.offsetWidth / 2, y = side === 'top' ? r.top - el.offsetHeight - 8 : r.bottom + 8;
  x = Math.max(6, Math.min(vw() - el.offsetWidth - 6, x));
  y = Math.max(6, Math.min(vh() - el.offsetHeight - 6, y));
  el.style.left = x + 'px'; el.style.top = y + 'px';
  const close = () => { el.remove(); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', esc_, true); onClose?.(); };
  const out = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc_ = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', esc_, true); });
  return { el, close };
}
let tipEl = null, tipT = null;
export function initTooltips() {
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    clearTimeout(tipT); tipEl?.remove(); tipEl = null;
    if (!t || e.pointerType !== 'mouse') return;
    tipT = setTimeout(() => {
      tipEl = h('div', { class: 'tooltip' }, t.dataset.tip);
      document.body.append(tipEl);
      const r = rect(t);
      const top = r.bottom + 6 + tipEl.offsetHeight > vh() ? r.top - tipEl.offsetHeight - 6 : r.bottom + 6;
      tipEl.style.left = Math.max(4, Math.min(vw() - tipEl.offsetWidth - 4, r.left + r.width / 2 - tipEl.offsetWidth / 2)) + 'px';
      tipEl.style.top = top + 'px';
    }, 600);
  });
  document.addEventListener('pointerdown', () => { clearTimeout(tipT); tipEl?.remove(); tipEl = null; }, true);
}

// ---------- form controls ----------
export function switchEl(checked, onchange, attrs = {}) {
  const el = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !!checked, ...attrs });
  el.addEventListener('change', () => onchange(el.checked, el));
  return el;
}
export function sliderEl({ min, max, step = 1, value, onInput, onChange, format, iconL, iconR, label }) {
  const s = h('input', { type: 'range', class: 'slider', min, max, step, value, 'aria-label': label || '' });
  const out = format ? h('output', {}, format(value)) : null;
  const paint = () => s.style.setProperty('--p', ((s.value - min) / (max - min) * 100) + '%');
  paint();
  s.addEventListener('input', () => { paint(); if (out) out.textContent = format(Number(s.value)); onInput?.(Number(s.value)); });
  s.addEventListener('change', () => onChange?.(Number(s.value)));
  const wrap = h('div', { class: 'slider-wrap' }, iconL ? sym(iconL) : null, s, iconR ? sym(iconR) : null, out);
  wrap.input = s; wrap.set = (v) => { s.value = v; paint(); if (out) out.textContent = format(Number(v)); };
  return wrap;
}
export function segEl(options, value, onchange) {
  const el = h('div', { class: 'seg', role: 'radiogroup' });
  const render = (v) => el.replaceChildren(...options.map(([val, label, icon]) => h('button', { class: String(val) === String(v) ? 'on' : '', role: 'radio', 'aria-checked': String(String(val) === String(v)), onclick: () => { render(val); onchange(val); } }, icon ? sym(icon, 'sm') : null, label)));
  render(value);
  el.set = render;
  return el;
}
export function selectEl(options, value, onchange, attrs = {}) {
  const el = h('select', { class: 'select', ...attrs }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
  el.addEventListener('change', () => onchange(el.value));
  return el;
}
export function searchField(placeholder, oninput, attrs = {}) {
  const input = h('input', { class: 'field', type: 'search', placeholder, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...attrs });
  input.addEventListener('input', () => oninput(input.value));
  const el = h('div', { class: 'search' }, sym('search'), input);
  el.input = input;
  return el;
}
// Settings-bound controls: change the setting, ask for an admin password when the key requires it.
export async function setSetting(key, value) {
  try { return await sys.settings.set(key, value); }
  catch (e) {
    if (e.needAdmin) return sys.users.withAdmin(() => sys.settings.set(key, value), 'Изменение системного параметра').catch(() => null);
    sys.shell?.toastError?.(e);
    throw e;
  }
}
export const bind = {
  switch: (key, attrs) => { const el = switchEl(sys.settings.get(key), (v) => setSetting(key, v).catch(() => { el.checked = sys.settings.get(key); }), attrs); return el; },
  slider: (key, o = {}) => { const s = sys.settings.def(key); return sliderEl({ min: s.min, max: s.max, step: s.step || 1, value: sys.settings.get(key), onInput: o.live ? (v) => setSetting(key, v) : null, onChange: (v) => setSetting(key, v), ...o }); },
  seg: (key, options) => segEl(options, sys.settings.get(key), (v) => setSetting(key, v)),
  select: (key, options, attrs) => selectEl(options, sys.settings.get(key), (v) => setSetting(key, sys.settings.def(key).type === 'int' ? Number(v) : v), attrs),
  text: (key, attrs = {}) => {
    const el = h('input', { class: 'field', value: sys.settings.get(key), spellcheck: 'false', autocapitalize: 'off', ...attrs });
    el.addEventListener('change', () => setSetting(key, el.value).then(() => el.classList.remove('invalid')).catch(() => el.classList.add('invalid')));
    return el;
  },
};
// Settings-style rows & groups
export function row(label, control, { desc, icon, color, onclick, stack, cls } = {}) {
  return h('div', { class: ['row', onclick && 'click', stack && 'stack', cls], onclick },
    icon ? h('div', { class: 'ico', style: { '--c': color }, html: svgSym(icon) }) : null,
    h('div', { class: 'lbl' }, h('span', {}, label), desc ? h('span', { class: 'desc' }, desc) : null),
    control != null ? h('div', { class: 'ctl' }, control) : null,
    onclick && !control ? sym('chevron-right', 'sm') : null);
}
export function group(title, rows, desc) {
  return h('section', {}, title ? h('div', { class: 'group-title' }, title) : null, h('div', { class: 'group' }, rows.filter(Boolean)), desc ? h('div', { class: 'group-desc' }, desc) : null);
}
export function limitNote(text, title = 'Ограничение браузера') { return h('div', { class: 'limit' }, sym('triangle-alert'), h('div', {}, h('b', {}, title + '. '), text)); }
export function tipNote(text) { return h('div', { class: 'tip' }, sym('info'), h('div', {}, text)); }
export function progressBar(frac) { const i = h('i', { style: { width: (frac * 100) + '%' } }); const el = h('div', { class: 'progress' }, i); el.set = (f) => { i.style.width = (f * 100) + '%'; }; return el; }
export function sortableTable(cols, rows, { onRow, onDbl, onContext: ctx, sort: s0, rowKey, selected } = {}) {
  let sort = s0 || { key: cols[0].key, desc: false };
  const tbody = h('tbody');
  const thead = h('thead');
  const table = h('table', { class: 'table' }, thead, tbody);
  const render = () => {
    thead.replaceChildren(h('tr', {}, cols.map((c) => h('th', { class: ['sortable', c.r && 'r'], style: { width: c.w }, onclick: () => { sort = { key: c.key, desc: sort.key === c.key ? !sort.desc : !!c.descFirst }; render(); } }, c.label, sort.key === c.key ? sym(sort.desc ? 'chevron-down' : 'chevron-up') : null))));
    const col = cols.find((c) => c.key === sort.key);
    const v = (r) => col?.sortValue ? col.sortValue(r) : r[sort.key];
    const sorted = [...rows].sort((a, b) => { const x = v(a), y = v(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'ru', { numeric: true }); return sort.desc ? -c : c; });
    tbody.replaceChildren(...sorted.map((r) => {
      const tr = h('tr', { class: selected?.(r) ? 'sel' : '' }, cols.map((c) => h('td', { class: c.r ? 'r' : '', title: typeof r[c.key] === 'string' ? r[c.key] : '' }, c.render ? c.render(r) : (r[c.key] ?? ''))));
      if (onRow) tr.addEventListener('click', (e) => onRow(r, e, tr));
      if (onDbl) tr.addEventListener('dblclick', () => onDbl(r));
      if (ctx) tr.addEventListener('contextmenu', (e) => { e.preventDefault(); onRow?.(r, e, tr); const items = ctx(r); if (items?.length) contextMenu(e, items); });
      return tr;
    }));
  };
  render();
  table.update = (newRows) => { rows = newRows; render(); };
  return table;
}
export { esc };
