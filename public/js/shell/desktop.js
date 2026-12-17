// Desktop: icons for ~/Desktop with saved positions, grid snapping, multi-select, rubber band, rename,
// drag and drop, keyboard control and context menus.
import { sys } from '../core/sys.js';
import { h, pt, rect, isSecondary, onLongPress } from '../ui/dom.js';
import { contextMenu, menu } from '../ui/components.js';
import { fileIcon, thumbnail, hydrateIcons } from '../ui/icons.js';
import { kv } from '../core/kv.js';
import { join, basename } from '../core/util.js';
import { DISPLAY } from '../core/vfs.js';
import { fileMenu, newFolder, newFile, TEMPLATES, tagColor, getInfo, renameDialog, trashItems } from './fileops.js';
import { dragFiles, acceptExternal, importFiles, pickFiles } from './dnd.js';

export class Desktop {
  constructor(root) {
    this.root = root;
    this.layer = h('div', { id: 'desk-icons', dataset: { dropDir: '' }, tabindex: -1 });
    root.append(this.layer);
    this.sel = new Set();
    this.items = [];
    this.pos = {};
    this.lastClick = { t: 0, name: null };
    this.bind();
    sys.settings.on('appearance.*', (v, k) => { if (/icon|desktopIcons|Labels|iconGrid/.test(k)) this.render(); });
  }
  get dir() { return join(sys.fs.home(), 'Desktop'); }
  async start() {
    this.layer.dataset.dropDir = this.dir;
    this.pos = await kv.get('desktop.pos.' + sys.users.current.name, {});
    this.off?.();
    this.off = sys.fs.watch(this.dir, () => this.load());
    await this.load();
  }
  stop() { this.off?.(); this.layer.replaceChildren(); this.items = []; }
  async load() {
    try { this.items = await sys.fs.list(this.dir, { hidden: sys.settings.get('finder.hidden') }); } catch { this.items = []; }
    this.render();
  }
  cell() { const s = sys.settings.get('appearance.iconSize'); const right = sys.settings.get('appearance.iconLabels') === 'right'; return { w: s + (right ? 160 : 40), h: s + (right ? 14 : 46) }; }
  savePos() { clearTimeout(this._ps); this._ps = setTimeout(() => kv.set('desktop.pos.' + sys.users.current.name, this.pos), 300); }
  freeSlot(taken) {
    const c = this.cell(), H = this.layer.clientHeight || innerHeight - 100, W = this.layer.clientWidth || innerWidth;
    const rows = Math.max(1, Math.floor((H - 70) / c.h));
    for (let i = 0; i < 400; i++) {
      const col = Math.floor(i / rows), row = i % rows;
      const x = W - 16 - c.w * (col + 1), y = 6 + row * c.h;
      if (!taken.some((t) => Math.abs(t.x - x) < c.w / 2 && Math.abs(t.y - y) < c.h / 2)) return { x, y };
    }
    return { x: 20, y: 20 };
  }
  snap(p) {
    if (!sys.settings.get('appearance.iconGrid')) return p;
    const c = this.cell(), W = this.layer.clientWidth;
    const col = Math.round((W - 16 - c.w - p.x) / c.w), row = Math.round((p.y - 6) / c.h);
    return { x: W - 16 - c.w * (Math.max(0, col) + 1), y: 6 + Math.max(0, row) * c.h };
  }
  render() {
    document.documentElement.classList.toggle('labels-right', sys.settings.get('appearance.iconLabels') === 'right');
    if (!sys.settings.get('appearance.desktopIcons')) { this.layer.replaceChildren(); return; }
    const taken = [];
    const cut = sys.clipboard.files?.op === 'cut' ? new Set(sys.clipboard.files.paths) : new Set();
    const els = this.items.sort((a, b) => a.name.localeCompare(b.name, 'ru')).map((e) => {
      let p = this.pos[e.name];
      if (!p || p.x > this.layer.clientWidth - 40 || p.y > this.layer.clientHeight - 40) { p = this.freeSlot(taken); this.pos[e.name] = p; }
      taken.push(p);
      const img = h('div', { class: 'di-img', html: fileIcon(e) });
      thumbnail(e, sys.settings.get('appearance.iconSize')).then((u) => { if (u) img.replaceChildren(h('img', { class: 'thumb', src: u, alt: '' })); }).catch(() => {});
      const name = h('div', { class: 'di-name' }, sys.settings.get('finder.extensions') || e.type === 'dir' ? e.name : e.name.replace(/\.[^.]+$/, ''),
        e.tags?.length ? h('span', { class: 'tag-dots' }, e.tags.map((t) => h('i', { style: { '--c': tagColor(t) } }))) : null);
      const el = h('div', { class: ['dicon', this.sel.has(e.name) && 'sel', cut.has(e.path) && 'cut'], dataset: { name: e.name, ...(e.type === 'dir' ? { dropDir: e.path } : {}) }, style: { left: p.x + 'px', top: p.y + 'px' }, title: e.name }, img, name);
      el.entry = e;
      return el;
    });
    this.layer.replaceChildren(...els);
    hydrateIcons(this.layer);
    this.savePos();
  }
  select(names, add = false) {
    if (!add) this.sel.clear();
    for (const n of names) this.sel.add(n);
    for (const el of this.layer.children) el.classList.toggle('sel', this.sel.has(el.dataset.name));
  }
  selected() { return this.items.filter((e) => this.sel.has(e.name)); }
  bind() {
    const L = this.layer;
    L.addEventListener('pointerdown', (e) => {
      if (isSecondary(e)) return;
      sys.wm.blurAll();
      const icon = e.target.closest('.dicon');
      if (!icon) { if (!e.shiftKey && !e.metaKey && !e.ctrlKey) this.select([]); this.rubber(e); return; }
      const name = icon.dataset.name;
      if (e.shiftKey || e.metaKey || e.ctrlKey) { this.sel.has(name) ? this.sel.delete(name) : this.sel.add(name); this.select([...this.sel]); return; }
      const now = Date.now();
      const dbl = this.lastClick.name === name && now - this.lastClick.t < sys.settings.get('input.doubleClick');
      this.lastClick = { t: now, name };
      if (dbl) { this.lastClick = { t: 0, name: null }; this.openSel(); return; }
      if (!this.sel.has(name)) this.select([name]);
      this.dragIcons(e, icon);
    });
    L.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (L.dataset.longpress) return;
      const icon = e.target.closest('.dicon');
      if (icon) { if (!this.sel.has(icon.dataset.name)) this.select([icon.dataset.name]); contextMenu(e, fileMenu(this.selected(), { onRename: (en) => this.inlineRename(en), onChange: () => this.load() })); }
      else contextMenu(e, this.deskMenu(e));
    });
    onLongPress(L, (e) => {
      const icon = e.target.closest('.dicon');
      if (icon) { this.select([icon.dataset.name]); contextMenu(e, fileMenu(this.selected(), { onRename: (en) => this.inlineRename(en) })); }
      else contextMenu(e, this.deskMenu(e));
    });
    acceptExternal(L, () => this.dir);
    // keyboard when the desktop has focus (no window focused)
    addEventListener('keydown', (e) => {
      if (sys.wm?.active || sys.shell?.locked || document.activeElement?.closest?.('input, textarea, [contenteditable], .menu, .panel, .alert')) return;
      const mod = e.metaKey || e.ctrlKey;
      const sel = this.selected();
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.select(this.items.map((x) => x.name)); }
      else if (mod && e.key.toLowerCase() === 'c' && sel.length) sys.clipboard.setFiles(sel.map((x) => x.path), 'copy');
      else if (mod && e.key.toLowerCase() === 'x' && sel.length) { sys.clipboard.setFiles(sel.map((x) => x.path), 'cut'); this.render(); }
      else if (mod && e.key.toLowerCase() === 'v') sys.clipboard.pasteFiles(this.dir).catch((x) => sys.shell.toastError(x));
      else if (mod && e.key.toLowerCase() === 'z') sys.fs.undo().catch((x) => sys.shell.toastError(x));
      else if (mod && e.key.toLowerCase() === 'i' && sel.length) { e.preventDefault(); sel.slice(0, 5).forEach((x) => getInfo(x.path)); }
      else if ((mod && e.key === 'Backspace') || e.key === 'Delete') { if (sel.length) trashItems(sel.map((x) => x.path)).catch((x) => sys.shell.toastError(x)); }
      else if (e.key === 'Enter' && sel.length === 1) { e.preventDefault(); this.inlineRename(sel[0]); }
      else if ((mod && e.key.toLowerCase() === 'o') || (mod && e.key === 'ArrowDown')) { e.preventDefault(); this.openSel(); }
      else if (e.key.startsWith('Arrow') && this.items.length) { e.preventDefault(); this.arrow(e.key); }
      else return;
    });
  }
  arrow(key) {
    const els = [...this.layer.children];
    const cur = els.find((x) => this.sel.has(x.dataset.name)) || els[0];
    const r0 = cur.getBoundingClientRect();
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    let best = null, bd = Infinity;
    for (const el of els) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect(), dx = r.left - r0.left, dy = r.top - r0.top;
      if (Math.sign(dx) !== dir[0] && dir[0]) continue;
      if (Math.sign(dy) !== dir[1] && dir[1]) continue;
      const d = Math.abs(dx) * (dir[0] ? 1 : 3) + Math.abs(dy) * (dir[1] ? 1 : 3);
      if (d < bd) { bd = d; best = el; }
    }
    if (best) this.select([best.dataset.name]);
  }
  openSel() { for (const e of this.selected()) sys.apps.open(e.path).catch((x) => sys.shell.toastError(x)); }
  dragIcons(e, icon) {
    const sel = this.selected();
    const els = [...this.layer.children].filter((x) => this.sel.has(x.dataset.name));
    const p0 = pt(e), starts = els.map((el) => ({ el, x: parseFloat(el.style.left), y: parseFloat(el.style.top) }));
    let moved = false;
    dragFiles(e, sel, {
      onMove: (ev) => {
        moved = true;
        const p = pt(ev);
        for (const s of starts) { s.el.classList.add('dragging'); s.el.style.left = s.x + p.x - p0.x + 'px'; s.el.style.top = s.y + p.y - p0.y + 'px'; }
      },
      onDrop: async (ev, target) => {
        for (const s of starts) s.el.classList.remove('dragging');
        // dropped on the desktop itself (or nothing): reposition
        if (!target || target === this.layer || target.dataset.dropDir === this.dir) {
          const lr = rect(this.layer);
          for (const s of starts) {
            const p = this.snap({ x: parseFloat(s.el.style.left), y: parseFloat(s.el.style.top) });
            p.x = Math.max(0, Math.min(lr.width - 60, p.x)); p.y = Math.max(0, Math.min(lr.height - 60, p.y));
            this.pos[s.el.dataset.name] = p; s.el.style.left = p.x + 'px'; s.el.style.top = p.y + 'px';
          }
          this.savePos();
          return true;
        }
        for (const s of starts) { s.el.style.left = s.x + 'px'; s.el.style.top = s.y + 'px'; }
        return false;
      },
    });
    void moved;
  }
  rubber(e) {
    const L = this.layer, lr = rect(L), p0 = pt(e);
    let box = null;
    const base = new Set(this.sel);
    const move = (ev) => {
      const p = pt(ev);
      if (!box && Math.hypot(p.x - p0.x, p.y - p0.y) < 4) return;
      box ||= h('div', { id: 'rubber' });
      if (!box.isConnected) L.append(box);
      const x = Math.min(p.x, p0.x) - lr.left, y = Math.min(p.y, p0.y) - lr.top, w = Math.abs(p.x - p0.x), hh = Math.abs(p.y - p0.y);
      Object.assign(box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
      const hit = [...L.querySelectorAll('.dicon')].filter((el) => { const r = rect(el); return r.left - lr.left < x + w && r.right - lr.left > x && r.top - lr.top < y + hh && r.bottom - lr.top > y; }).map((el) => el.dataset.name);
      this.select([...base, ...hit]);
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); box?.remove(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  inlineRename(entry) {
    const el = [...this.layer.children].find((x) => x.dataset.name === entry.name);
    if (!el || entry.readonly) return renameDialog(entry.path);
    const nameEl = el.querySelector('.di-name');
    const input = h('input', { class: 'rename-box', value: entry.name, spellcheck: 'false', autocapitalize: 'off' });
    nameEl.replaceWith(input);
    input.focus();
    const dot = entry.name.lastIndexOf('.');
    input.setSelectionRange(0, entry.type === 'file' && dot > 0 ? dot : entry.name.length);
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const v = input.value.trim();
      if (save && v && v !== entry.name) {
        try { const p = this.pos[entry.name]; await sys.fs.rename(entry.path, v); this.pos[v] = p; delete this.pos[entry.name]; this.sel = new Set([v]); }
        catch (x) { sys.shell.toastError(x); }
      }
      this.load();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
  }
  async arrange(by) {
    const c = this.cell();
    const sorted = [...this.items].sort((a, b) => by === 'kind' ? (a.kindName || '').localeCompare(b.kindName || '') || a.name.localeCompare(b.name) : by === 'date' ? b.mtime - a.mtime : by === 'size' ? (b.size || 0) - (a.size || 0) : a.name.localeCompare(b.name, 'ru'));
    this.pos = {};
    const taken = [];
    for (const e of sorted) { const p = this.freeSlot(taken); taken.push(p); this.pos[e.name] = p; }
    void c;
    this.render();
  }
  deskMenu(e) {
    const p = pt(e), lr = rect(this.layer);
    const placeAt = (path) => { this.pos[basename(path)] = this.snap({ x: p.x - lr.left - 30, y: p.y - lr.top - 20 }); this.savePos(); };
    return [
      { label: 'Новая папка', icon: 'folder-plus', action: async () => { const path = await newFolder(this.dir); placeAt(path); await this.load(); this.inlineRename(this.items.find((x) => x.path === path)); } },
      { label: 'Новый документ', icon: 'file-plus', items: Object.entries(TEMPLATES).map(([k, [name]]) => ({ label: `${name} (.${k})`, action: async () => { const path = await newFile(this.dir, k); placeAt(path); await this.load(); this.inlineRename(this.items.find((x) => x.path === path)); } })) },
      { label: 'Вставить', icon: 'clipboard-paste', shortcut: 'Mod+V', disabled: !sys.clipboard.files, action: () => sys.clipboard.pasteFiles(this.dir).catch((x) => sys.shell.toastError(x)) },
      { label: 'Загрузить файлы с устройства…', icon: 'upload', action: async () => importFiles(await pickFiles(), this.dir) },
      { divider: true },
      { label: 'Упорядочить', icon: 'layout-grid', items: [['name', 'По имени'], ['kind', 'По типу'], ['date', 'По дате изменения'], ['size', 'По размеру']].map(([k, l]) => ({ label: l, action: () => this.arrange(k) })) },
      { label: 'Привязка к сетке', checked: sys.settings.get('appearance.iconGrid'), action: () => sys.settings.set('appearance.iconGrid', !sys.settings.get('appearance.iconGrid')) },
      { label: 'Размер значков', items: [[48, 'Маленькие'], [64, 'Средние'], [80, 'Крупные'], [100, 'Очень крупные']].map(([v, l]) => ({ label: l, checked: sys.settings.get('appearance.iconSize') === v, action: () => sys.settings.set('appearance.iconSize', v) })) },
      { label: 'Показывать значки', checked: sys.settings.get('appearance.desktopIcons'), action: () => sys.settings.set('appearance.desktopIcons', !sys.settings.get('appearance.desktopIcons')) },
      { divider: true },
      { label: 'Открыть в Терминале', icon: 'square-terminal', action: () => sys.apps.launch('terminal', { cwd: this.dir }) },
      { label: 'Открыть в Finder', icon: 'folder-open', action: () => sys.apps.launch('finder', { path: this.dir }) },
      { label: 'Сменить обои…', icon: 'image', action: () => sys.apps.launch('settings', { pane: 'wallpaper' }) },
      { label: 'Персонализация…', icon: 'palette', action: () => sys.apps.launch('settings', { pane: 'appearance' }) },
    ];
  }
}
export { DISPLAY };
