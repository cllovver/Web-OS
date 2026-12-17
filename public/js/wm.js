// Window manager, Dock and menu bar.
import { h, contextMenu, onContext, emit } from './ui.js';
import { APP_ICONS, LOGO_MONO } from './icons.js';

const apps = new Map();         // id -> app definition
const windows = new Set();
let z = 10, cascade = 0, active = null;
let desktopEl, dockEl, menubarAppEl, menubarMenusEl;

export const registerApp = (app) => apps.set(app.id, app);
export const getApp = (id) => apps.get(id);
export const allApps = () => [...apps.values()];
export const getWindows = () => [...windows];
const compact = () => innerWidth < 760;

export function initWM({ desktop, dock, menubarApp, menubarMenus }) {
  desktopEl = desktop; dockEl = dock; menubarAppEl = menubarApp; menubarMenusEl = menubarMenus;
  renderDock();
  addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || !active) return;
    if (e.key === 'w' && !e.shiftKey) { e.preventDefault(); active.close(); }
    if (e.key === 'm') { e.preventDefault(); active.minimize(); }
  });
  addEventListener('resize', () => { for (const w of windows) w.fit(); });
}

// Area windows may occupy: below the menu bar, above the dock.
function workArea() {
  const top = 30, bottom = (dockEl?.offsetHeight || 70) + 10;
  return { x: 0, y: top, w: innerWidth, h: innerHeight - top - bottom };
}

export async function launch(id, args = {}) {
  const app = apps.get(id);
  if (!app) return null;
  if (app.single) {
    const existing = [...windows].find((w) => w.appId === id);
    if (existing) { existing.restore(); existing.focus(); app.onArgs?.(existing, args); return existing; }
  }
  const win = createWindow(app, args);
  try { await app.launch(win, args); } catch (e) { console.error(e); win.body.append(h('div', { class: 'empty' }, 'Ошибка: ' + e.message)); }
  return win;
}

function createWindow(app, args) {
  const area = workArea();
  const w = Math.min(app.width || 760, area.w - 20), ht = Math.min(app.height || 500, area.h - 10);
  cascade = (cascade + 1) % 8;
  const x = Math.max(10, (area.w - w) / 2 + (cascade - 4) * 24), y = Math.max(area.y + 6, area.y + (area.h - ht) / 3 + (cascade - 4) * 20);

  const el = h('section', { class: 'window opening', role: 'dialog', 'aria-label': app.name, dataset: { app: app.id } });
  const title = h('div', { class: 'w-title' }, args.title || app.name);
  const toolbar = h('div', { class: 'w-toolbar' });
  const lights = h('div', { class: 'lights' },
    h('button', { class: 'light close', 'aria-label': 'Закрыть', onclick: (e) => { e.stopPropagation(); win.close(); } }),
    h('button', { class: 'light min', 'aria-label': 'Свернуть', onclick: (e) => { e.stopPropagation(); win.minimize(); } }),
    h('button', { class: 'light max', 'aria-label': 'Развернуть', onclick: (e) => { e.stopPropagation(); win.toggleMax(); } }));
  const bar = h('header', { class: 'w-bar' }, lights, title, toolbar);
  const body = h('div', { class: 'w-body' });
  el.append(bar, body);
  for (const d of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']) el.append(h('div', { class: 'rz rz-' + d, dataset: { dir: d } }));
  Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: ht + 'px' });

  const win = {
    el, body, toolbar, appId: app.id, app, minimized: false, maximized: false, onClose: [], menus: null,
    setTitle(t) { title.textContent = t; if (active === win) menubarAppEl.textContent = app.name; },
    focus() {
      if (active && active !== win) active.el.classList.remove('active');
      active = win; el.classList.add('active'); el.style.zIndex = ++z;
      menubarAppEl.textContent = app.name;
      renderMenus(win);
      renderDock();
    },
    close() {
      if (win.beforeClose && win.beforeClose() === false) return;
      el.classList.add('closing');
      for (const f of win.onClose) try { f(); } catch {}
      windows.delete(win);
      setTimeout(() => el.remove(), 160);
      if (active === win) { active = null; const next = [...windows].filter((x) => !x.minimized).pop(); if (next) next.focus(); else { menubarAppEl.textContent = 'Finder'; renderMenus(null); } }
      renderDock();
    },
    minimize() {
      const icon = dockEl.querySelector(`[data-app="${app.id}"]`);
      const r = el.getBoundingClientRect(), d = icon?.getBoundingClientRect();
      if (d) el.style.transformOrigin = `${d.left + d.width / 2 - r.left}px ${d.top - r.top}px`;
      el.classList.add('minimizing');
      win.minimized = true;
      setTimeout(() => { el.hidden = true; el.classList.remove('minimizing'); }, 260);
      if (active === win) { active = null; el.classList.remove('active'); const next = [...windows].filter((x) => !x.minimized).pop(); next?.focus(); }
      renderDock();
    },
    restore() { if (!win.minimized) return; win.minimized = false; el.hidden = false; el.classList.add('opening'); setTimeout(() => el.classList.remove('opening'), 220); win.focus(); },
    toggleMax() {
      if (!win.maximized) {
        win.prev = { left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height };
        const a = workArea();
        Object.assign(el.style, { left: '0px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' });
      } else Object.assign(el.style, win.prev);
      win.maximized = !win.maximized;
      el.classList.toggle('maximized', win.maximized);
      el.classList.add('animating'); setTimeout(() => el.classList.remove('animating'), 260);
      win.onResize?.();
    },
    // Keep the window reachable after the screen rotates or resizes (iPad).
    fit() {
      const a = workArea();
      if (win.maximized || compact()) { Object.assign(el.style, { left: '0px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' }); win.onResize?.(); return; }
      const r = el.getBoundingClientRect();
      el.style.width = Math.min(r.width, a.w) + 'px';
      el.style.height = Math.min(r.height, a.h) + 'px';
      el.style.left = Math.max(0, Math.min(r.left, a.w - 80)) + 'px';
      el.style.top = Math.max(a.y, Math.min(r.top, a.y + a.h - 40)) + 'px';
    },
  };

  el.addEventListener('pointerdown', () => { if (active !== win) win.focus(); }, true);
  bar.addEventListener('dblclick', (e) => { if (!e.target.closest('button,input')) win.toggleMax(); });
  dragBehaviour(win, bar);
  resizeBehaviour(win);

  desktopEl.append(el);
  windows.add(win);
  if (compact()) { win.maximized = true; el.classList.add('maximized'); win.fit(); }
  setTimeout(() => el.classList.remove('opening'), 220);
  win.focus();
  return win;
}

function dragBehaviour(win, bar) {
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button,input,select,.w-toolbar > *') || e.button > 0) return;
    const el = win.el, start = { x: e.clientX, y: e.clientY, l: el.offsetLeft, t: el.offsetTop };
    let moved = false;
    bar.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved && win.maximized) { // pull a maximized window off the top, like macOS
        win.maximized = false; el.classList.remove('maximized');
        const pw = parseFloat(win.prev?.width) || 700;
        Object.assign(el.style, { width: pw + 'px', height: win.prev?.height || '480px' });
        start.l = ev.clientX - pw / 2;
      }
      moved = true;
      const a = workArea();
      el.style.left = Math.max(-el.offsetWidth + 80, Math.min(innerWidth - 80, start.l + dx)) + 'px';
      el.style.top = Math.max(a.y, Math.min(innerHeight - 60, start.t + dy)) + 'px';
    };
    const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up); if (moved) win.onResize?.(); };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
}

function resizeBehaviour(win) {
  const el = win.el;
  el.querySelectorAll('.rz').forEach((handle) => handle.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const dir = handle.dataset.dir;
    const s = { x: e.clientX, y: e.clientY, l: el.offsetLeft, t: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    const minW = win.app.minWidth || 320, minH = win.app.minHeight || 200, top = workArea().y;
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = ev.clientX - s.x, dy = ev.clientY - s.y;
      if (dir.includes('e')) el.style.width = Math.max(minW, s.w + dx) + 'px';
      if (dir.includes('s')) el.style.height = Math.max(minH, s.h + dy) + 'px';
      if (dir.includes('w')) { const nw = Math.max(minW, s.w - dx); el.style.width = nw + 'px'; el.style.left = s.l + s.w - nw + 'px'; }
      if (dir.includes('n')) { const nh = Math.max(minH, s.h - dy); const nt = Math.max(top, s.t + s.h - nh); el.style.top = nt + 'px'; el.style.height = s.t + s.h - nt + 'px'; }
      win.onResize?.();
    };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); win.maximized = false; el.classList.remove('maximized'); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }));
}

// ---- menu bar menus of the active app ----
function renderMenus(win) {
  menubarMenusEl.replaceChildren();
  const menus = [
    ...(win?.menus?.() || []),
    { label: 'Окно', items: [
      { label: 'Свернуть', shortcut: '⌘M', action: () => win?.minimize(), disabled: !win },
      { label: 'Развернуть', action: () => win?.toggleMax(), disabled: !win },
      { label: 'Закрыть', shortcut: '⌘W', action: () => win?.close(), disabled: !win },
      '-',
      ...getWindows().map((w) => ({ label: (w.minimized ? '◦ ' : '') + w.el.querySelector('.w-title').textContent, action: () => { w.restore(); w.focus(); } })),
    ] },
  ];
  for (const m of menus) {
    const b = h('button', { class: 'mb-item' }, m.label);
    b.addEventListener('click', () => { const r = b.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, m.items); });
    menubarMenusEl.append(b);
  }
}
export const refreshMenus = () => renderMenus(active);

// ---- Dock ----
let pinned = ['finder', 'browser', 'terminal', 'textedit', 'runner', 'shield', 'settings'];
export function setPinned(list) { pinned = list; renderDock(); }
export function renderDock() {
  if (!dockEl) return;
  const running = new Set([...windows].map((w) => w.appId));
  const ids = [...pinned, ...[...running].filter((id) => !pinned.includes(id))];
  const items = ids.map((id) => {
    const app = apps.get(id);
    if (!app) return null;
    const btn = h('button', { class: 'dock-item' + (running.has(id) ? ' running' : ''), dataset: { app: id }, 'aria-label': app.name },
      h('span', { class: 'dock-icon', html: app.icon }), h('span', { class: 'dock-label' }, app.name));
    btn.addEventListener('click', () => {
      if (btn.dataset.longpressed) return;
      btn.classList.add('bounce'); setTimeout(() => btn.classList.remove('bounce'), 600);
      const ws = [...windows].filter((w) => w.appId === id);
      if (!ws.length) return launch(id);
      const min = ws.find((w) => w.minimized);
      if (min) return min.restore();
      if (active?.appId === id && ws.length === 1) return active.minimize();
      ws[ws.length - 1].focus();
    });
    onContext(btn, (x, y) => contextMenu(x, y - 8, [
      ...[...windows].filter((w) => w.appId === id).map((w) => ({ label: w.el.querySelector('.w-title').textContent, action: () => { w.restore(); w.focus(); } })),
      { label: 'Новое окно', action: () => launch(id), hidden: app.single },
      { label: 'Закрыть все окна', action: () => [...windows].filter((w) => w.appId === id).forEach((w) => w.close()), hidden: !running.has(id) },
    ]));
    return btn;
  });
  const trash = h('button', { class: 'dock-item', dataset: { app: 'trash' }, 'aria-label': 'Корзина' }, h('span', { class: 'dock-icon', html: APP_ICONS.trash }), h('span', { class: 'dock-label' }, 'Корзина'));
  trash.addEventListener('click', () => launch('finder', { path: '/Trash' }));
  emit('dock-trash', trash);
  dockEl.replaceChildren(h('div', { class: 'dock-inner' }, ...items, h('div', { class: 'dock-sep' }), trash));
}

// macOS-style magnification for mouse/trackpad users only.
export function dockMagnify(enabled) {
  if (!dockEl) return;
  dockEl.onpointermove = dockEl.onpointerleave = null;
  if (!enabled) return;
  dockEl.onpointermove = (e) => {
    if (e.pointerType !== 'mouse') return;
    for (const it of dockEl.querySelectorAll('.dock-item')) {
      const r = it.getBoundingClientRect();
      const d = Math.abs(e.clientX - (r.left + r.width / 2));
      it.style.setProperty('--mag', 1 + Math.max(0, 1 - d / 140) * 0.45);
    }
  };
  dockEl.onpointerleave = () => dockEl.querySelectorAll('.dock-item').forEach((it) => it.style.setProperty('--mag', 1));
}

export { LOGO_MONO };
