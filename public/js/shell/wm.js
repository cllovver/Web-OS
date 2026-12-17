// Window Manager: windows, focus and stacking, move/resize, minimize/maximize/fullscreen, snapping with
// Snap Layouts and Snap Assist, virtual desktops (spaces), Mission Control and the window switcher.
import { sys } from '../core/sys.js';
import { h, sym, svgSym, pt, rect, vw, vh, isSecondary, onLongPress } from '../ui/dom.js';
import { menu, popover, closeMenus } from '../ui/components.js';
import { appIcon, hydrateIcons } from '../ui/icons.js';
import { clamp, uid } from '../core/util.js';
import { kv } from '../core/kv.js';

const MENUBAR = () => (sys.settings.get('appearance.menubarAutohide') ? 0 : document.getElementById('menubar')?.offsetHeight || 28);
const LAYOUTS = [
  { name: 'Половины', zones: [[0, 0, .5, 1], [.5, 0, .5, 1]] },
  { name: 'Две трети', zones: [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
  { name: 'Трети', zones: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
  { name: 'Четверти', zones: [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]] },
  { name: 'Главное + две', zones: [[0, 0, .5, 1], [.5, 0, .5, .5], [.5, .5, .5, .5]] },
  { name: 'Центр', zones: [[0, 0, .25, 1], [.25, 0, .5, 1], [.75, 0, .25, 1]] },
];
const ZONES = { left: [0, 0, .5, 1], right: [.5, 0, .5, 1], top: [0, 0, 1, 1], tl: [0, 0, .5, .5], tr: [.5, 0, .5, .5], bl: [0, .5, .5, .5], br: [.5, .5, .5, .5] };

class Win {
  constructor(wm, o) {
    this.wm = wm; this.id = uid().slice(0, 8);
    this.app = o.app; this.proc = o.proc; this.title = o.title || o.app?.name || '';
    this.minW = o.minWidth || 320; this.minH = o.minHeight || 200;
    this.state = 'normal'; this.minimized = false; this.space = wm.space;
    this.onClose = []; this.onResize = []; this.onFocus = []; this.onBeforeClose = null;
    this.menus = o.menus || null;
    this.resizable = o.resizable !== false;
    this.chrome = o.chrome || 'title';
    const area = wm.area();
    const w = Math.min(o.width || 720, area.w - 20), hh = Math.min(o.height || 480, area.h - 20);
    const n = wm.wins.filter((x) => x.app?.id === this.app?.id).length + wm.wins.length;
    this.x = o.x ?? Math.max(area.x, Math.min(area.x + area.w - w, Math.round(area.x + (area.w - w) / 2 + ((n % 6) - 2) * 26)));
    this.y = o.y ?? Math.max(area.y, Math.min(area.y + area.h - hh, Math.round(area.y + Math.max(8, (area.h - hh) / 2.6) + ((n % 6) - 2) * 22)));
    this.w = w; this.h = hh;
    this.build(o);
    this.apply();
  }
  build(o) {
    this.titleEl = h('div', { class: 'win-title' }, this.title);
    this.toolbar = h('div', { class: 'win-toolbar' });
    const tl = (cls, label, fn, icon) => h('button', { class: `tl ${cls}`, 'aria-label': label, tabindex: -1, onclick: (e) => { e.stopPropagation(); fn(e); }, html: svgSym(icon) });
    this.lights = h('div', { class: 'traffic' },
      tl('close', 'Закрыть', () => this.close(), 'x'),
      tl('min', 'Свернуть', () => this.minimize(), 'minus'),
      tl('max', 'Развернуть', (e) => (e.altKey ? this.toggleMaximize() : this.state === 'fullscreen' ? this.setFullscreen(false) : this.toggleMaximize()), 'maximize-2'));
    this.titlebar = h('div', { class: 'win-titlebar' }, this.lights, this.titleEl, this.toolbar);
    this.body = h('div', { class: 'win-body' });
    this.el = h('div', { class: ['win', `chrome-${this.chrome}`, o.cls], dataset: { app: this.app?.id || '', win: this.id }, role: 'dialog', 'aria-label': this.title, tabindex: -1 }, this.titlebar, this.body);
    if (this.resizable) for (const d of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) this.el.append(h('div', { class: `rz ${d}`, dataset: { dir: d } }));
    else this.lights.querySelector('.max').disabled = true;
    // Snap Layouts on hover / long-press / right-click of the green button
    const max = this.lights.querySelector('.max');
    let hov = null;
    max.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && sys.settings.get('wm.snapLayouts') && this.resizable) hov = setTimeout(() => this.wm.showLayouts(this, max), 550); });
    max.addEventListener('pointerleave', () => clearTimeout(hov));
    max.addEventListener('contextmenu', (e) => { e.preventDefault(); this.wm.showLayouts(this, max); });
    onLongPress(max, () => this.wm.showLayouts(this, max));
    this.el.addEventListener('pointerdown', () => this.focus(), true);
    this.titlebar.addEventListener('dblclick', (e) => { if (e.target.closest('button, input, .tb, .win-toolbar > *')) return; this.titleDouble(); });
    this.el.addEventListener('dblclick', (e) => { if (e.target.closest('.drag-region') && !e.target.closest('button, input, select, .tb')) this.titleDouble(); });
    // Measure the time this window's event handlers take (Task Manager CPU).
    const t0s = new WeakMap();
    for (const t of ['pointerdown', 'pointerup', 'click', 'keydown', 'input', 'wheel']) {
      this.el.addEventListener(t, (e) => t0s.set(e, performance.now()), { capture: true, passive: true });
      this.el.addEventListener(t, (e) => { const t0 = t0s.get(e); if (t0 != null) this.proc?.account(performance.now() - t0); }, { passive: true });
    }
  }
  titleDouble() { const a = sys.settings.get('wm.doubleClickTitle'); if (a === 'zoom') this.toggleMaximize(); else if (a === 'minimize') this.minimize(); }
  apply() {
    const s = this.el.style;
    s.left = this.x + 'px'; s.top = this.y + 'px'; s.width = this.w + 'px'; s.height = this.h + 'px';
  }
  setTitle(t) { this.title = t; this.titleEl.textContent = t; this.el.setAttribute('aria-label', t); this.wm.bus.emit('wm', { op: 'title', win: this }); }
  setDirty(d) { this.dirty = !!d; this.el.classList.toggle('dirty', this.dirty); }
  focus() {
    if (this.wm.active === this && this.el.classList.contains('focused')) return;
    if (this.space !== this.wm.space && sys.settings.get('wm.switchSpaceOnActivate')) this.wm.switchSpace(this.space);
    if (this.minimized) return this.restore();
    this.wm.raise(this);
  }
  async close(force = false) {
    if (!force && this.onBeforeClose) { const ok = await this.onBeforeClose(); if (ok === false) return false; }
    this.el.classList.add('closing');
    setTimeout(() => this.destroy(), sys.settings.get('a11y.reduceMotion') === 'on' ? 0 : 150);
    return true;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const f of this.onClose) { try { f(); } catch (e) { console.error(e); } }
    this.el.remove();
    this.wm.remove(this);
    this.proc?.windows.delete(this);
    if (this.proc && !this.proc.windows.size && !this.proc.keepAlive && this.proc.state !== 'zombie') this.proc.exit();
  }
  geometry() { return { x: this.x, y: this.y, w: this.w, h: this.h }; }
  setGeometry(g, animate = true) {
    if (animate) { this.el.classList.add('animating'); clearTimeout(this._at); this._at = setTimeout(() => this.el.classList.remove('animating'), 280); }
    Object.assign(this, g); this.apply(); this.resized();
  }
  resized() { for (const f of this.onResize) { try { f(); } catch {} } }
  saveRestore() { if (this.state === 'normal') this.restoreRect = this.geometry(); }
  toggleMaximize() { this.state === 'maximized' || this.state === 'snapped' ? this.unsnap() : this.snap('top'); }
  snap(zone, frac) {
    if (!this.resizable) return;
    this.saveRestore();
    const a = this.wm.area();
    const [fx, fy, fw, fh] = frac || ZONES[zone];
    const gap = zone === 'top' ? 0 : 0;
    this.state = zone === 'top' ? 'maximized' : 'snapped';
    this.snapZone = frac || zone;
    this.el.classList.toggle('maximized', this.state === 'maximized');
    this.el.classList.toggle('snapped', this.state === 'snapped');
    this.setGeometry({ x: Math.round(a.x + a.w * fx + gap), y: Math.round(a.y + a.h * fy + gap), w: Math.round(a.w * fw - gap * 2), h: Math.round(a.h * fh - gap * 2) });
    this.wm.bus.emit('wm', { op: 'snap', win: this });
  }
  unsnap(at) {
    if (this.state === 'normal') return;
    if (this.state === 'fullscreen') this.wm.setFullscreenWin(null);
    this.state = 'normal'; this.snapZone = null;
    this.el.classList.remove('maximized', 'snapped', 'fullscreen');
    const r = this.restoreRect || { w: 720, h: 480, x: 80, y: 60 };
    if (at) this.setGeometry({ ...r, x: Math.round(at.x - r.w * at.fx), y: Math.max(MENUBAR(), at.y - 14) }, false);
    else this.setGeometry(r);
  }
  setFullscreen(on = this.state !== 'fullscreen') {
    if (on) { this.saveRestore(); this.state = 'fullscreen'; this.el.classList.add('fullscreen'); this.wm.setFullscreenWin(this); this.setGeometry({ x: 0, y: 0, w: vw(), h: vh() }); }
    else this.unsnap();
  }
  minimize() {
    if (this.minimized) return;
    this.minimized = true;
    const target = this.wm.dockTarget?.(this);
    const r = rect(this.el);
    const effect = sys.settings.get('dock.minimizeEffect');
    if (target && document.documentElement.dataset.motion !== 'reduced') {
      const sx = target.width / r.width, sy = target.height / r.height;
      this.el.style.transformOrigin = '0 0';
      this.el.animate([
        { transform: 'none', opacity: 1, ...(effect === 'genie' ? { clipPath: 'inset(0 0 0 0 round 12px)' } : {}) },
        { transform: `translate(${target.left - r.left}px, ${target.top - r.top}px) scale(${sx}, ${sy})`, opacity: .2, ...(effect === 'genie' ? { clipPath: 'inset(0 20% 0 20% round 40px)' } : {}) },
      ], { duration: effect === 'genie' ? 420 : 280, easing: 'cubic-bezier(.4,0,.6,1)' }).onfinish = () => { this.el.style.transformOrigin = ''; };
      setTimeout(() => this.el.classList.add('minimized'), effect === 'genie' ? 400 : 260);
    } else this.el.classList.add('minimized');
    this.wm.focusNext(this);
    this.wm.bus.emit('wm', { op: 'minimize', win: this });
  }
  restore() {
    if (!this.minimized) return this.focus();
    this.minimized = false;
    this.el.classList.remove('minimized');
    const target = this.wm.dockTarget?.(this);
    if (target && document.documentElement.dataset.motion !== 'reduced') {
      const r = rect(this.el);
      this.el.style.transformOrigin = '0 0';
      this.el.animate([{ transform: `translate(${target.left - r.left}px, ${target.top - r.top}px) scale(${target.width / r.width}, ${target.height / r.height})`, opacity: .2 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = () => { this.el.style.transformOrigin = ''; };
    }
    if (this.space !== this.wm.space) this.wm.switchSpace(this.space);
    this.wm.raise(this);
    this.wm.bus.emit('wm', { op: 'restore', win: this });
  }
  center() { const a = this.wm.area(); this.unsnap(); this.setGeometry({ x: Math.round(a.x + (a.w - this.w) / 2), y: Math.round(a.y + (a.h - this.h) / 2) }); }
}

export class WM {
  constructor(bus, layer) {
    this.bus = bus; this.layer = layer;
    this.wins = []; this.z = 10; this.active = null;
    this.spaces = [{ id: uid().slice(0, 6) }]; this.space = 0;
    this.fsWin = null;
    this.bindDrag();
    sys.shortcuts.handle('window.close', () => { if (!this.active) return false; this.active.close(); });
    sys.shortcuts.handle('window.minimize', () => { if (!this.active) return false; this.active.minimize(); });
    sys.shortcuts.handle('window.zoom', () => this.active?.toggleMaximize());
    sys.shortcuts.handle('window.fullscreen', () => this.active?.setFullscreen());
    sys.shortcuts.handle('snap.left', () => this.keySnap('left'));
    sys.shortcuts.handle('snap.right', () => this.keySnap('right'));
    sys.shortcuts.handle('snap.up', () => this.active?.snap('top'));
    sys.shortcuts.handle('snap.down', () => { const a = this.active; if (!a) return; a.state !== 'normal' ? a.unsnap() : a.minimize(); });
    sys.shortcuts.handle('snap.center', () => this.active?.center());
    sys.shortcuts.handle('app.quit', () => { if (!this.active?.app) return false; sys.apps.quit(this.active.app.id); });
    sys.shortcuts.handle('window.cycle', () => this.cycleApp());
    sys.shortcuts.handle('desktop.prev', () => this.switchSpace(this.space - 1));
    sys.shortcuts.handle('desktop.next', () => this.switchSpace(this.space + 1));
    sys.shortcuts.handle('desktop.new', () => this.addSpace(true));
    sys.shortcuts.handle('desktop.show', () => this.showDesktop());
    sys.shortcuts.handle('mission', () => this.mission());
    this.initSwitcher();
    addEventListener('resize', () => this.reflow());
    bus.on('resize', () => setTimeout(() => this.reflow(), 50));
    sys.settings.on('dock.*', () => setTimeout(() => this.reflow(), 50));
    sys.settings.on('appearance.menubarAutohide', () => setTimeout(() => this.reflow(), 50));
  }
  area() {
    const top = this.fsWin ? 0 : MENUBAR();
    const dock = document.getElementById('dock');
    const pos = sys.settings.get('dock.position');
    const dockSz = !dock || sys.settings.get('dock.autohide') || this.fsWin ? 0 : (pos === 'bottom' ? dock.offsetHeight + 10 : dock.offsetWidth + 10);
    const W = vw(), H = vh();
    return { x: pos === 'left' ? dockSz : 0, y: top, w: W - (pos !== 'bottom' ? dockSz : 0), h: H - top - (pos === 'bottom' ? dockSz : 0) };
  }
  create(o) {
    const w = new Win(this, o);
    this.wins.push(w);
    o.proc?.windows.add(w);
    this.layer.append(w.el);
    w.el.classList.add('opening');
    setTimeout(() => w.el.classList.remove('opening'), 260);
    this.raise(w);
    this.bus.emit('wm', { op: 'open', win: w });
    if (o.maximized) w.snap('top');
    return w;
  }
  remove(w) {
    this.wins = this.wins.filter((x) => x !== w);
    if (this.fsWin === w) this.setFullscreenWin(null);
    if (this.active === w) { this.active = null; this.focusNext(w); }
    this.bus.emit('wm', { op: 'close', win: w });
  }
  raise(w) {
    this.z += 1; w.el.style.zIndex = this.z;
    for (const x of this.wins) x.el.classList.toggle('focused', x === w);
    const changed = this.active !== w;
    this.active = w;
    if (!w.el.contains(document.activeElement)) w.el.focus({ preventScroll: true });
    if (changed) { for (const f of w.onFocus) try { f(); } catch {} this.bus.emit('wm', { op: 'focus', win: w }); }
  }
  focusNext(except) {
    const cand = this.wins.filter((x) => x !== except && !x.minimized && x.space === this.space).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
    if (cand) this.raise(cand);
    else { this.active = null; for (const x of this.wins) x.el.classList.remove('focused'); this.bus.emit('wm', { op: 'focus', win: null }); }
  }
  blurAll() { this.active = null; for (const x of this.wins) x.el.classList.remove('focused'); this.bus.emit('wm', { op: 'focus', win: null }); }
  windowsOf(appId) { return this.wins.filter((w) => w.app?.id === appId); }
  visible() { return this.wins.filter((w) => !w.minimized && w.space === this.space); }
  reflow() {
    for (const w of this.wins) {
      if (w.state === 'maximized' || w.state === 'snapped') { const z = w.snapZone; w.state = 'normal'; w.snap(typeof z === 'string' ? z : null, typeof z === 'string' ? null : z); }
      else if (w.state === 'fullscreen') w.setGeometry({ x: 0, y: 0, w: vw(), h: vh() }, false);
      else { const a = this.area(); w.setGeometry({ x: clamp(w.x, a.x - w.w + 80, a.x + a.w - 80), y: clamp(w.y, a.y, a.y + a.h - 40), w: Math.min(w.w, a.w), h: Math.min(w.h, a.h) }, false); }
    }
  }
  setFullscreenWin(w) { this.fsWin = w; document.documentElement.classList.toggle('has-fullscreen', !!w); }
  keySnap(side) {
    const w = this.active; if (!w) return false;
    if (w.state === 'snapped' && w.snapZone === (side === 'left' ? 'right' : 'left')) return w.unsnap();
    w.snap(side);
    this.snapAssist(w, side);
  }

  // ---------- dragging & resizing ----------
  bindDrag() {
    this.layer.addEventListener('pointerdown', (e) => {
      if (isSecondary(e) || e.button > 0) return;
      const winEl = e.target.closest('.win');
      if (!winEl) return;
      const w = this.wins.find((x) => x.el === winEl);
      if (!w) return;
      const rz = e.target.closest('.rz');
      if (rz) return this.resizeStart(w, rz.dataset.dir, e);
      const bar = e.target.closest('.win-titlebar, .drag-region');
      if (!bar || e.target.closest('button, input, select, textarea, a, .tb, .no-drag, [contenteditable]')) return;
      this.moveStart(w, e);
    });
  }
  moveStart(w, e) {
    if (w.state === 'fullscreen') return;
    const p0 = pt(e), start = { x: w.x, y: w.y };
    const threshold = sys.settings.get('input.dragThreshold');
    let moved = false, zone = null;
    const preview = document.getElementById('snap-preview');
    const target = e.target;
    target.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      const p = pt(ev);
      if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) < threshold) return;
      if (!moved) {
        moved = true; w.el.classList.add('dragging'); document.body.classList.add('wm-dragging');
        if (w.state !== 'normal') { const r = rect(w.el); w.unsnap({ x: p.x, y: p.y, fx: (p0.x - r.left) / r.width }); start.x = w.x; start.y = w.y; p0.x = p.x; p0.y = p.y; }
      }
      const a = this.area();
      w.x = Math.round(start.x + p.x - p0.x);
      w.y = Math.round(clamp(start.y + p.y - p0.y, a.y, vh() - 40));
      w.apply();
      zone = sys.settings.get('wm.snap') && w.resizable ? this.zoneAt(p) : null;
      if (zone) { const z = ZONES[zone]; preview.hidden = false; Object.assign(preview.style, { left: a.x + a.w * z[0] + 'px', top: a.y + a.h * z[1] + 'px', width: a.w * z[2] + 'px', height: a.h * z[3] + 'px' }); preview.classList.add('on'); }
      else { preview.classList.remove('on'); }
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      w.el.classList.remove('dragging'); document.body.classList.remove('wm-dragging');
      preview.classList.remove('on'); setTimeout(() => { if (!preview.classList.contains('on')) preview.hidden = true; }, 200);
      if (moved && zone) { w.snap(zone); if (zone === 'left' || zone === 'right') this.snapAssist(w, zone); }
      else if (moved) { w.saveRestore(); this.dropOnSpace(w); }
      this.bus.emit('wm', { op: 'move', win: w });
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  zoneAt(p) {
    const W = vw(), m = 6, c = 60, top = MENUBAR();
    if (p.y <= top + m) return p.x < c ? 'tl' : p.x > W - c ? 'tr' : 'top';
    if (p.x <= m) return p.y < top + c ? 'tl' : p.y > vh() - c ? 'bl' : 'left';
    if (p.x >= W - m) return p.y < top + c ? 'tr' : p.y > vh() - c ? 'br' : 'right';
    return null;
  }
  resizeStart(w, dir, e) {
    e.preventDefault();
    const p0 = pt(e), g = w.geometry();
    if (w.state !== 'normal') { w.state = 'normal'; w.el.classList.remove('maximized', 'snapped'); }
    const move = (ev) => {
      const p = pt(ev), dx = p.x - p0.x, dy = p.y - p0.y;
      let { x, y, w: ww, h: hh } = g;
      if (dir.includes('e')) ww = Math.max(w.minW, g.w + dx);
      if (dir.includes('s')) hh = Math.max(w.minH, g.h + dy);
      if (dir.includes('w')) { ww = Math.max(w.minW, g.w - dx); x = g.x + g.w - ww; }
      if (dir.includes('n')) { hh = Math.max(w.minH, g.h - dy); y = Math.max(MENUBAR(), g.y + g.h - hh); hh = g.y + g.h - y; }
      Object.assign(w, { x, y, w: ww, h: hh }); w.apply(); w.resized();
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('wm-resizing'); w.saveRestore(); this.bus.emit('wm', { op: 'resize', win: w }); };
    document.body.classList.add('wm-resizing');
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }

  // ---------- Snap Layouts & Assist ----------
  showLayouts(w, anchor) {
    const grid = h('div', { class: 'snap-layouts' }, LAYOUTS.map((L) => h('div', { class: 'sl', title: L.name }, L.zones.map((z) => h('button', { class: 'slz', style: { left: z[0] * 100 + '%', top: z[1] * 100 + '%', width: z[2] * 100 + '%', height: z[3] * 100 + '%' }, 'aria-label': L.name, onclick: () => { pop.close(); w.snap(null, z); this.snapAssistFrac(w, L, z); } })))));
    const extra = h('div', { class: 'row-flex', style: { marginTop: '10px', gap: '6px' } },
      h('button', { class: 'btn sm', onclick: () => { pop.close(); w.setFullscreen(true); } }, sym('maximize', 'sm'), 'Полный экран'),
      h('button', { class: 'btn sm', onclick: () => { pop.close(); w.center(); } }, 'По центру'),
      this.spaces.length > 1 ? h('button', { class: 'btn sm', onclick: () => { pop.close(); this.moveToSpace(w, (w.space + 1) % this.spaces.length); } }, 'На другой стол') : null);
    const pop = popover(anchor, h('div', {}, h('div', { class: 'small muted', style: { marginBottom: '8px' } }, 'Макеты окон'), grid, extra));
  }
  snapAssistFrac(w, L, z) {
    const rest = L.zones.filter((x) => x !== z);
    if (rest.length) this.assist(w, rest);
  }
  snapAssist(w, side) { this.assist(w, [side === 'left' ? ZONES.right : ZONES.left]); }
  assist(w, zones) {
    const others = this.visible().filter((x) => x !== w && x.resizable);
    if (!others.length) return;
    document.getElementById('snap-assist')?.remove();
    const a = this.area();
    const z = zones[0];
    const box = h('div', { id: 'snap-assist', style: { left: a.x + a.w * z[0] + 6 + 'px', top: a.y + a.h * z[1] + 6 + 'px', width: a.w * z[2] - 12 + 'px', height: a.h * z[3] - 12 + 'px' } },
      h('div', { class: 'sa-title' }, 'Выберите окно для этой части экрана'),
      h('div', { class: 'sa-list' }, others.map((o) => h('button', { class: 'sa-item', onclick: () => { box.remove(); o.focus(); o.snap(null, z); if (zones.length > 1) this.assist(o, zones.slice(1)); } }, h('span', { class: 'sa-icon', html: appIcon(o.app?.icon || 'generic') }), h('span', { class: 'ellipsis' }, o.title)))));
    document.getElementById('os').append(box);
    hydrateIcons(box);
    const off = (e) => { if (!box.contains(e.target)) { box.remove(); removeEventListener('pointerdown', off, true); } };
    setTimeout(() => addEventListener('pointerdown', off, true), 0);
    const esc = (e) => { if (e.key === 'Escape') { box.remove(); removeEventListener('keydown', esc, true); } };
    addEventListener('keydown', esc, true);
  }

  // ---------- virtual desktops ----------
  addSpace(go = false) {
    if (this.spaces.length >= 16) return;
    this.spaces.push({ id: uid().slice(0, 6) });
    this.bus.emit('spaces');
    if (go) this.switchSpace(this.spaces.length - 1);
    this.saveSpaces();
  }
  removeSpace(i) {
    if (this.spaces.length <= 1) return;
    for (const w of this.wins) { if (w.space === i) w.space = Math.max(0, i - 1); else if (w.space > i) w.space--; }
    this.spaces.splice(i, 1);
    if (this.space >= this.spaces.length || this.space > i) this.space = Math.max(0, this.space - (this.space >= i ? 1 : 0));
    this.applySpace(); this.bus.emit('spaces'); this.saveSpaces();
  }
  switchSpace(i) {
    if (i < 0 || i >= this.spaces.length || i === this.space) return;
    const dir = i > this.space ? 1 : -1;
    this.space = i;
    this.layer.animate?.([{ transform: `translateX(${dir * 6}%)`, opacity: .4 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    this.applySpace();
    this.focusNext(null);
    this.bus.emit('spaces');
    this.toastSpace();
  }
  applySpace() { for (const w of this.wins) w.el.classList.toggle('other-space', w.space !== this.space); }
  moveToSpace(w, i) { w.space = i; this.applySpace(); if (i !== this.space) this.focusNext(w); this.bus.emit('spaces'); }
  toastSpace() {
    const el = document.getElementById('space-hud');
    if (!el) return;
    el.replaceChildren(...this.spaces.map((_, i) => h('i', { class: i === this.space ? 'on' : '' })));
    el.classList.add('on'); clearTimeout(this._sh); this._sh = setTimeout(() => el.classList.remove('on'), 900);
  }
  dropOnSpace() {}
  saveSpaces() { kv.set('spaces.' + (sys.users.current?.name || ''), this.spaces.length); }
  showDesktop() {
    const vis = this.visible();
    if (vis.length) { this._shown = vis; for (const w of vis) w.minimize(); }
    else if (this._shown) { for (const w of this._shown) w.restore(); this._shown = null; }
  }
  cycleApp() {
    const a = this.active; if (!a) return;
    const same = this.wins.filter((w) => w.app?.id === a.app?.id && !w.minimized);
    if (same.length < 2) return;
    const i = same.indexOf(a);
    same[(i + 1) % same.length].focus();
  }

  // ---------- Mission Control ----------
  mission() {
    if (this.missionOn) return this.exitMission();
    closeMenus();
    this.missionOn = true;
    const ov = document.getElementById('mission');
    ov.hidden = false;
    document.body.classList.add('mission');
    const bar = h('div', { class: 'mc-spaces' });
    const renderBar = () => bar.replaceChildren(...this.spaces.map((s, i) => {
      const thumb = h('div', { class: ['mc-space', i === this.space && 'on'], dataset: { i } },
        h('div', { class: 'mc-thumb wallpaper' }, this.wins.filter((w) => w.space === i && !w.minimized).map((w) => h('i', { style: { left: w.x / vw() * 100 + '%', top: w.y / vh() * 100 + '%', width: w.w / vw() * 100 + '%', height: w.h / vh() * 100 + '%' } }))),
        h('span', {}, `Стол ${i + 1}`),
        this.spaces.length > 1 ? h('button', { class: 'mc-x', 'aria-label': 'Удалить рабочий стол', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); this.removeSpace(i); this.exitMission(); this.mission(); } }) : null);
      thumb.addEventListener('click', () => { this.switchSpace(i); this.exitMission(); this.mission(); });
      return thumb;
    }), h('button', { class: 'mc-add', 'aria-label': 'Новый рабочий стол', html: svgSym('plus', 'lg'), onclick: () => { this.addSpace(); this.exitMission(); this.mission(); } }));
    renderBar();
    ov.replaceChildren(bar);
    sys.theme.applyWallpaper();
    // lay out windows of this space in a grid using transforms on the real windows
    const ws = this.wins.filter((w) => w.space === this.space && !w.minimized);
    const top = 150, W = vw(), H = vh() - top - 40;
    const n = ws.length, cols = Math.ceil(Math.sqrt(n * W / H / 1.4)) || 1, rows = Math.ceil(n / cols) || 1;
    const cw = W / cols, ch = H / rows;
    ws.forEach((w, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      const k = Math.min((cw - 40) / w.w, (ch - 50) / w.h, 1);
      const tx = c * cw + (cw - w.w * k) / 2 - w.x, ty = top + r * ch + (ch - w.h * k) / 2 - w.y;
      w.el.style.transformOrigin = '0 0';
      w.el.classList.add('mc-win');
      w.el.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
      w.el.dataset.mcLabel = w.title;
      w._mcClick = (e) => { e.stopPropagation(); e.preventDefault(); this.exitMission(); w.focus(); };
      w.el.addEventListener('click', w._mcClick, true);
      // drag a window onto a desktop thumbnail to move it there
      w._mcDown = (e) => {
        const p0 = pt(e); let ghost = null;
        const mv = (ev) => { const p = pt(ev); if (!ghost && Math.hypot(p.x - p0.x, p.y - p0.y) > 8) { ghost = h('div', { class: 'mc-ghost' }, w.title); document.body.append(ghost); } if (ghost) { ghost.style.left = p.x + 'px'; ghost.style.top = p.y + 'px'; } };
        const upf = (ev) => {
          removeEventListener('pointermove', mv); removeEventListener('pointerup', upf);
          if (!ghost) return; ghost.remove();
          const t = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => x.classList?.contains('mc-space'));
          w.el.addEventListener('click', (x) => { x.stopPropagation(); x.preventDefault(); }, { capture: true, once: true });
          if (t) { this.moveToSpace(w, Number(t.dataset.i)); this.exitMission(); this.mission(); }
        };
        addEventListener('pointermove', mv); addEventListener('pointerup', upf);
      };
      w.el.addEventListener('pointerdown', w._mcDown, true);
    });
    if (!ws.length) ov.append(h('div', { class: 'mc-empty' }, 'На этом рабочем столе нет открытых окон'));
    ov.onclick = (e) => { if (e.target === ov) this.exitMission(); };
    this._mcEsc = (e) => { if (e.key === 'Escape') { e.preventDefault(); this.exitMission(); } };
    addEventListener('keydown', this._mcEsc, true);
    this.bus.emit('mission', true);
  }
  exitMission() {
    if (!this.missionOn) return;
    this.missionOn = false;
    document.body.classList.remove('mission');
    const ov = document.getElementById('mission');
    ov.hidden = true;
    for (const w of this.wins) {
      w.el.style.transform = ''; w.el.classList.remove('mc-win');
      if (w._mcClick) { w.el.removeEventListener('click', w._mcClick, true); w._mcClick = null; }
      if (w._mcDown) { w.el.removeEventListener('pointerdown', w._mcDown, true); w._mcDown = null; }
      setTimeout(() => { w.el.style.transformOrigin = ''; }, 300);
    }
    removeEventListener('keydown', this._mcEsc, true);
    this.bus.emit('mission', false);
  }

  // ---------- Alt+Tab switcher ----------
  initSwitcher() {
    let idx = 0, list = [], el = null;
    const render = () => {
      el ||= h('div', { id: 'switcher' });
      el.replaceChildren(...list.map((w, i) => h('div', { class: ['sw-item', i === idx && 'on'], onclick: () => { idx = i; done(); } }, h('div', { class: 'sw-icon', html: appIcon(w.app?.icon || 'generic') }), h('div', { class: 'sw-title ellipsis' }, w.title))));
      if (!el.isConnected) document.body.append(el);
      hydrateIcons(el);
    };
    const done = () => { const w = list[idx]; el?.remove(); el = null; list = []; removeEventListener('keyup', up, true); if (w) w.focus(); };
    const up = (e) => { if (e.key === 'Alt' || e.key === 'Meta' || e.key === 'Control') done(); };
    sys.shortcuts.handle('switcher', (e) => {
      if (!list.length) {
        list = [...this.wins].sort((a, b) => b.el.style.zIndex - a.el.style.zIndex);
        if (!list.length) return;
        idx = list.length > 1 ? 1 : 0;
        addEventListener('keyup', up, true);
      } else idx = (idx + (e.shiftKey ? -1 : 1) + list.length) % list.length;
      render();
    });
  }

  // ---------- session ----------
  snapshot() {
    return this.wins.filter((w) => w.app && !w.noSession).map((w) => ({ app: w.app.id, args: w.sessionArgs?.() ?? w.proc?.args ?? {}, g: w.restoreRect && w.state !== 'normal' ? w.restoreRect : w.geometry(), state: w.state, space: w.space, min: w.minimized }));
  }
}
