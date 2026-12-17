// Photos: a library of the pictures in your folders and a viewer for images and PDF — zoom (pinch, wheel,
// double-tap), pan, rotate, flip, crop, light adjustments saved as a new file, slideshow, info, set as wallpaper.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { thumbnail } from '../ui/icons.js';
import { confirmBox, contextMenu, sliderEl, limitNote } from '../ui/components.js';
import { saveFile } from '../ui/filedialog.js';
import { kindOf } from '../filetypes.js';
import { basename, dirname, ext, humanSize, stem } from '../core/util.js';
import { IS_MAC } from '../core/shortcuts.js';

const ADJ = { brightness: [0, 200, 100, 'Яркость'], contrast: [0, 200, 100, 'Контраст'], saturate: [0, 200, 100, 'Насыщенность'], grayscale: [0, 100, 0, 'Ч/б'], sepia: [0, 100, 0, 'Сепия'] };
const isImg = (n) => kindOf(n) === 'image';
const isPdf = (n) => ext(n) === 'pdf';

class Photos {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Фото', width: 900, height: 620, minWidth: 340, minHeight: 300, chrome: 'unified' });
    this.win.menus = () => this.menus();
    this.root = h('div', { class: 'ph', tabindex: -1 });
    this.win.body.append(this.root);
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.win.onClose.push(() => { clearInterval(this.show); this.revoke(); });
    this.offFs = sys.bus.on('fs', (e) => { if (!this.path && this.mode === 'library') this.libraryDebounced(); else if (e?.path === this.path && e.op === 'delete') this.library(); });
    this.win.onClose.push(this.offFs);
    if (ctx.args?.path) this.open(ctx.args.path); else this.library();
  }
  revoke() { if (this.url) URL.revokeObjectURL(this.url); this.url = null; }

  // ---------------------------------------------------------------- library
  libraryDebounced() { clearTimeout(this.lt); this.lt = setTimeout(() => this.library(), 400); }
  async library() {
    this.mode = 'library'; this.path = null; this.revoke(); clearInterval(this.show);
    this.win.setTitle('Фото');
    const home = sys.fs.home();
    const found = [];
    for (const d of ['Pictures', 'Desktop', 'Downloads', 'Documents']) {
      for (const e of await sys.fs.walk(`${home}/${d}`).catch(() => [])) if (e.type === 'file' && isImg(e.name)) found.push(e);
    }
    found.sort((a, b) => b.mtime - a.mtime);
    this.items = found;
    fill(this.win.toolbar, h('span', { class: 'grow' }), h('span', { class: 'small muted' }, found.length ? `${found.length} фото` : ''), h('span', { class: 'grow' }),
      h('button', { class: 'tb', 'aria-label': 'Импорт', 'data-tip': 'Добавить фото с устройства', html: svgSym('upload'), onclick: () => this.importFiles() }));
    if (!found.length) {
      fill(this.root, h('div', { class: 'empty' }, sym('images'), h('b', {}, 'Фото пока нет'), h('span', { class: 'small' }, 'Добавьте снимки с iPad или перетащите их в папку «Изображения».'), h('button', { class: 'btn primary', onclick: () => this.importFiles() }, 'Добавить фото…')));
      return;
    }
    const groups = new Map();
    for (const e of found) { const k = new Date(e.mtime).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    fill(this.root, h('div', { class: 'ph-lib' }, [...groups].map(([k, list]) => [h('h3', { class: 'ph-month' }, k), h('div', { class: 'ph-grid' }, list.map((e) => {
      const img = h('img', { alt: e.name, loading: 'lazy', decoding: 'async' });
      thumbnail(e, 220).then((u) => { if (u) img.src = u; });
      return h('button', { class: 'ph-cell', title: e.name, onclick: () => this.open(e.path), oncontextmenu: (ev) => contextMenu(ev, this.fileMenu(e.path)) }, img);
    }))])));
  }
  importFiles() {
    const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    input.onchange = async () => {
      const dir = sys.fs.home() + '/Pictures';
      let n = 0;
      for (const f of input.files) { try { await sys.fs.write(await sys.fs.freeName(dir, f.name), f); n++; } catch (e) { sys.shell?.toastError?.(e); } }
      input.remove();
      if (n) sys.shell?.toast?.(`Добавлено фото: ${n}`, { title: 'Импорт', icon: 'images' });
      this.library();
    };
    document.body.append(input); input.click();
  }

  // ---------------------------------------------------------------- viewer
  async open(path) {
    this.mode = 'view'; this.path = path; clearInterval(this.show);
    const name = basename(path);
    this.win.setTitle(name);
    this.siblings = (await sys.fs.list(dirname(path)).catch(() => [])).filter((e) => e.type === 'file' && (isImg(e.name) || isPdf(e.name))).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })).map((e) => e.path);
    this.t = { z: 1, x: 0, y: 0, rot: 0, fx: 1, fy: 1, fit: true };
    this.adj = Object.fromEntries(Object.entries(ADJ).map(([k, v]) => [k, v[2]]));
    this.revoke();
    let blob;
    try { blob = await sys.fs.read(path); } catch (e) { return fill(this.root, h('div', { class: 'empty' }, sym('file-x'), e.message)); }
    this.size = blob.size;
    this.url = URL.createObjectURL(ext(name) === 'svg' ? new Blob([blob], { type: 'image/svg+xml' }) : isPdf(name) ? new Blob([blob], { type: 'application/pdf' }) : blob);
    const tb = (icon, label, fn, cls) => h('button', { class: ['tb', cls], 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    const i = this.siblings.indexOf(path);
    const nav = h('div', { class: 'tb-group' }, tb('chevron-left', 'Предыдущее', () => this.step(-1)), tb('chevron-right', 'Следующее', () => this.step(1)));
    if (isPdf(name)) {
      fill(this.win.toolbar, tb('layout-grid', 'Все фото', () => this.library()), nav, h('span', { class: 'grow' }), h('span', { class: 'small muted' }, this.siblings.length > 1 ? `${i + 1} из ${this.siblings.length}` : ''), h('span', { class: 'grow' }),
        tb('external-link', 'Открыть в браузере устройства', () => open(this.url, '_blank', 'noopener')));
      fill(this.root, h('div', { class: 'ph-pdf' }, h('iframe', { src: this.url, title: name, class: 'ph-pdfframe' }),
        limitNote('Safari на iPad показывает в окне только первую страницу PDF. Чтобы листать весь документ, нажмите ↗ — он откроется во встроенном просмотрщике iPad.', 'PDF на iPad')));
      this.root.focus({ preventScroll: true });
      return;
    }
    this.img = h('img', { class: 'ph-img', src: this.url, alt: name, draggable: false });
    this.stage = h('div', { class: 'ph-stage' }, this.img);
    this.zoomLbl = h('button', { class: 'tb ph-zoom num', 'data-tip': 'Вписать / 100 %', onclick: () => this.toggleFit() });
    this.adjPanel = h('aside', { class: 'ph-adj', hidden: true });
    this.infoPanel = h('aside', { class: 'ph-info', hidden: true });
    fill(this.win.toolbar, tb('layout-grid', 'Все фото', () => this.library()), nav,
      h('span', { class: 'grow' }),
      tb('zoom-out', 'Уменьшить', () => this.zoomBy(1 / 1.25)), this.zoomLbl, tb('zoom-in', 'Увеличить', () => this.zoomBy(1.25)),
      h('span', { class: 'tb-sep' }),
      tb('rotate-ccw', 'Повернуть влево', () => this.rotate(-90)), tb('crop', 'Обрезать', () => this.crop()), tb('sliders-horizontal', 'Коррекция', () => this.toggle(this.adjPanel)),
      tb('info', 'Сведения', () => this.toggle(this.infoPanel)), tb('play', 'Слайд-шоу', () => this.slideshow()));
    fill(this.root, h('div', { class: 'ph-view' }, this.stage, this.adjPanel, this.infoPanel));
    await new Promise((r) => { if (this.img.complete) r(); else { this.img.onload = r; this.img.onerror = r; } });
    if (!this.img.naturalWidth) return fill(this.root, h('div', { class: 'empty' }, sym('file-x'), 'Не удалось открыть изображение: формат не поддерживается этим браузером'));
    this.gestures();
    this.apply();
    this.renderAdj(); this.renderInfo();
    this.root.focus({ preventScroll: true });
  }
  step(d) { if (this.siblings.length < 2) return; const i = this.siblings.indexOf(this.path); this.open(this.siblings[(i + d + this.siblings.length) % this.siblings.length]); }
  toggle(panel) { const show = panel.hidden; this.adjPanel.hidden = true; this.infoPanel.hidden = true; panel.hidden = !show; requestAnimationFrame(() => this.apply()); }
  fitScale() {
    const r = this.stage.getBoundingClientRect(), z = sys.theme?.zoom || 1;
    const side = this.t.rot % 180 !== 0;
    const w = side ? this.img.naturalHeight : this.img.naturalWidth, hh = side ? this.img.naturalWidth : this.img.naturalHeight;
    return Math.min(1, (r.width / z - 24) / w, (r.height / z - 24) / hh);
  }
  apply() {
    if (!this.img) return;
    const t = this.t;
    if (t.fit) { t.z = this.fitScale(); t.x = 0; t.y = 0; }
    this.img.style.width = this.img.naturalWidth + 'px';
    this.img.style.transform = `translate(-50%, -50%) translate(${t.x}px, ${t.y}px) rotate(${t.rot}deg) scale(${t.z * t.fx}, ${t.z * t.fy})`;
    this.img.style.filter = this.filterCss();
    this.zoomLbl.textContent = Math.round(t.z * 100) + ' %';
  }
  filterCss() { const a = this.adj; return `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) grayscale(${a.grayscale}%) sepia(${a.sepia}%)`; }
  zoomBy(k, cx = 0, cy = 0) {
    const t = this.t, nz = Math.max(0.05, Math.min(16, t.z * k));
    // keep the point under the cursor still
    t.x = cx - (cx - t.x) * (nz / t.z); t.y = cy - (cy - t.y) * (nz / t.z);
    t.z = nz; t.fit = false; this.apply();
  }
  toggleFit() { const t = this.t; if (t.fit || Math.abs(t.z - this.fitScale()) > .01) { t.fit = !t.fit; if (!t.fit) { t.z = 1; t.x = 0; t.y = 0; } } else { t.fit = false; t.z = 1; } this.apply(); }
  rotate(d) { this.t.rot = (this.t.rot + d + 360) % 360; this.apply(); this.dirty = true; this.renderInfo(); }
  flip(axis) { this.t[axis] *= -1; this.apply(); this.dirty = true; }
  gestures() {
    const st = this.stage, pts = new Map();
    let last = null;
    const center = (e) => { const r = st.getBoundingClientRect(), z = sys.theme?.zoom || 1; return [(e.clientX - r.left - r.width / 2) / z, (e.clientY - r.top - r.height / 2) / z]; };
    st.addEventListener('wheel', (e) => { e.preventDefault(); const [cx, cy] = center(e); if (e.ctrlKey || e.metaKey || !e.deltaX && Math.abs(e.deltaY) > 0 && !this.t.fit) this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), cx, cy); else { this.t.x -= e.deltaX; this.t.y -= e.deltaY; this.t.fit = false; this.apply(); } }, { passive: false });
    st.addEventListener('dblclick', (e) => { const [cx, cy] = center(e); if (this.t.fit) this.zoomBy(Math.max(2, 1 / this.t.z) * 1, cx, cy); else { this.t.fit = true; this.apply(); } });
    st.addEventListener('pointerdown', (e) => { if (e.target.closest('.ph-cropbar, .ph-crop')) return; st.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; });
    st.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      const z = sys.theme?.zoom || 1;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (last) { const r = st.getBoundingClientRect(); this.zoomBy(dist / last, ((a[0] + b[0]) / 2 - r.left - r.width / 2) / z, ((a[1] + b[1]) / 2 - r.top - r.height / 2) / z); }
        last = dist; return;
      }
      if (this.t.fit && e.pointerType !== 'mouse') { this.swipe = (this.swipe || 0) + (e.clientX - prev[0]); return; }
      if (this.t.fit) return;
      this.t.x += (e.clientX - prev[0]) / z; this.t.y += (e.clientY - prev[1]) / z; this.apply();
    });
    const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) last = null; if (!pts.size && Math.abs(this.swipe || 0) > 80) this.step(this.swipe < 0 ? 1 : -1); if (!pts.size) this.swipe = 0; };
    st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
    this.win.onResize.push(() => this.apply());
  }
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (e.target.closest('input')) return;
    if (this.mode !== 'view') return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); this.step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); }
    else if (e.key === 'Escape') { if (this.show) { clearInterval(this.show); this.show = null; this.root.classList.remove('slides'); } else this.library(); }
    else if (!this.img) return;
    else if (e.key === '+' || e.key === '=') this.zoomBy(1.25);
    else if (e.key === '-') this.zoomBy(0.8);
    else if (e.key === '0' && mod) { e.preventDefault(); this.t.fit = true; this.apply(); }
    else if (e.key === '1' && mod) { e.preventDefault(); this.t.fit = false; this.t.z = 1; this.apply(); }
    else if ((e.key === 'r' || e.key === 'к') && mod) { e.preventDefault(); this.rotate(e.shiftKey ? 90 : -90); }
    else if ((e.key === 's' || e.key === 'ы') && mod) { e.preventDefault(); this.save(e.shiftKey); }
    else if (e.key === 'Delete' || (e.key === 'Backspace' && mod)) this.remove(this.path);
  }

  // ---------------------------------------------------------------- panels
  renderAdj() {
    fill(this.adjPanel, h('div', { class: 'side-sec' }, 'Коррекция'), Object.entries(ADJ).map(([k, [min, max, , label]]) => h('div', { class: 'ph-sl' }, h('span', { class: 'small' }, label),
      sliderEl({ min, max, value: this.adj[k], onInput: (v) => { this.adj[k] = +v; this.dirty = true; this.apply(); } }))),
    h('div', { class: 'row-flex ph-flip' }, h('button', { class: 'btn sm', onclick: () => this.flip('fx') }, 'Отразить ↔'), h('button', { class: 'btn sm', onclick: () => this.flip('fy') }, 'Отразить ↕')),
    h('div', { class: 'row-flex', style: { gap: '6px', marginTop: '10px' } }, h('button', { class: 'btn sm', onclick: () => { for (const [k, v] of Object.entries(ADJ)) this.adj[k] = v[2]; this.t.fx = 1; this.t.fy = 1; this.t.rot = 0; this.dirty = false; this.renderAdj(); this.apply(); } }, 'Сбросить'),
      h('button', { class: 'btn sm primary', onclick: () => this.save(false) }, 'Сохранить копию')));
  }
  renderInfo() {
    const im = this.img; if (!im) return;
    const row = (k, v) => h('div', { class: 'tm-fact' }, h('span', { class: 'small muted' }, k), h('b', {}, v));
    sys.fs.stat(this.path).then((st) => fill(this.infoPanel, h('div', { class: 'side-sec' }, 'Сведения'),
      row('Имя', basename(this.path)), row('Папка', dirname(this.path)), row('Размер', `${im.naturalWidth} × ${im.naturalHeight} px, ${(im.naturalWidth * im.naturalHeight / 1e6).toFixed(1).replace('.', ',')} Мп`),
      row('Объём', humanSize(this.size)), row('Формат', ext(this.path).toUpperCase()), row('Изменён', new Date(st.mtime).toLocaleString('ru-RU')),
      h('div', { class: 'col-flex', style: { gap: '6px', marginTop: '12px' } },
        h('button', { class: 'btn sm', onclick: () => this.wallpaper() }, 'Сделать обоями'),
        h('button', { class: 'btn sm', onclick: () => sys.apps.open(dirname(this.path)) }, 'Показать в Finder')))).catch(() => {});
  }

  // ---------------------------------------------------------------- actions
  async render() {
    // draw the current image with rotation, flip, crop and adjustments into a canvas
    const im = this.img, t = this.t, c = this.cropRect;
    const sw = c ? c.w : im.naturalWidth, sh = c ? c.h : im.naturalHeight;
    const side = t.rot % 180 !== 0;
    const cv = document.createElement('canvas'); cv.width = side ? sh : sw; cv.height = side ? sw : sh;
    const g = cv.getContext('2d');
    g.filter = this.filterCss();
    g.translate(cv.width / 2, cv.height / 2); g.rotate(t.rot * Math.PI / 180); g.scale(t.fx, t.fy);
    g.drawImage(im, c ? c.x : 0, c ? c.y : 0, sw, sh, -sw / 2, -sh / 2, sw, sh);
    const type = ext(this.path) === 'png' ? 'image/png' : ext(this.path) === 'webp' ? 'image/webp' : 'image/jpeg';
    return new Promise((r) => cv.toBlob(r, type, 0.92));
  }
  async save(replace) {
    const blob = await this.render();
    if (!blob) return sys.shell?.toastError?.(new Error('Не удалось сохранить изображение'));
    const outExt = ['png', 'webp'].includes(ext(this.path)) ? ext(this.path) : 'jpg';
    let path = this.path;
    if (!replace || outExt !== ext(this.path)) path = await saveFile({ title: 'Сохранить изображение', name: `${stem(basename(this.path))} (изменено).${outExt}`, dir: dirname(this.path) });
    if (!path) return;
    try { await sys.fs.write(path, blob); this.dirty = false; this.cropRect = null; sys.shell?.toast?.(basename(path), { title: 'Сохранено', icon: 'image' }); this.open(path); } catch (e) { sys.shell?.toastError?.(e); }
  }
  crop() {
    if (!this.img) return;
    // choose a rectangle on the image (shown at fit size), then save the result as a copy
    this.t.fit = true; this.t.rot = 0; this.apply();
    const im = this.img, r0 = im.getBoundingClientRect(), sr = this.stage.getBoundingClientRect(), z = sys.theme?.zoom || 1;
    const box = { x: (r0.left - sr.left) / z, y: (r0.top - sr.top) / z, w: r0.width / z, h: r0.height / z };
    const sel = { ...box };
    const rect = h('div', { class: 'ph-crop' }, ['nw', 'ne', 'sw', 'se'].map((c) => h('i', { class: 'ph-ch ' + c, dataset: { c } })));
    const bar = h('div', { class: 'ph-cropbar' }, h('button', { class: 'btn sm', onclick: () => done(false) }, 'Отмена'), h('button', { class: 'btn sm primary', onclick: () => done(true) }, 'Обрезать'));
    const place = () => Object.assign(rect.style, { left: sel.x + 'px', top: sel.y + 'px', width: sel.w + 'px', height: sel.h + 'px' });
    this.stage.append(rect, bar); place();
    rect.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); rect.setPointerCapture(e.pointerId);
      const c = e.target.dataset.c, x0 = e.clientX, y0 = e.clientY, s0 = { ...sel };
      const mv = (ev) => {
        const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z;
        if (!c) { sel.x = Math.max(box.x, Math.min(box.x + box.w - s0.w, s0.x + dx)); sel.y = Math.max(box.y, Math.min(box.y + box.h - s0.h, s0.y + dy)); }
        else {
          if (c.includes('w')) { const nx = Math.max(box.x, Math.min(s0.x + s0.w - 20, s0.x + dx)); sel.w = s0.w + s0.x - nx; sel.x = nx; }
          if (c.includes('e')) sel.w = Math.max(20, Math.min(box.x + box.w - s0.x, s0.w + dx));
          if (c.includes('n')) { const ny = Math.max(box.y, Math.min(s0.y + s0.h - 20, s0.y + dy)); sel.h = s0.h + s0.y - ny; sel.y = ny; }
          if (c.includes('s')) sel.h = Math.max(20, Math.min(box.y + box.h - s0.y, s0.h + dy));
        }
        place();
      };
      const up = () => { rect.removeEventListener('pointermove', mv); rect.removeEventListener('pointerup', up); };
      rect.addEventListener('pointermove', mv); rect.addEventListener('pointerup', up);
    });
    const done = (ok) => {
      rect.remove(); bar.remove();
      if (!ok) return;
      const k = im.naturalWidth / box.w;
      this.cropRect = { x: Math.round((sel.x - box.x) * k), y: Math.round((sel.y - box.y) * k), w: Math.round(sel.w * k), h: Math.round(sel.h * k) };
      this.save(false);
    };
  }
  slideshow() {
    if (this.siblings.length < 2) return sys.shell?.toast?.('В этой папке одно изображение', { title: 'Слайд-шоу', icon: 'images' });
    this.root.classList.add('slides');
    this.win.state !== 'maximized' && this.win.toggleMaximize?.();
    clearInterval(this.show);
    this.show = setInterval(() => this.step(1), 4000);
    sys.shell?.toast?.('Esc — выход, ← → — листать', { title: 'Слайд-шоу', icon: 'play' });
  }
  async wallpaper() {
    await sys.settings.set('appearance.wallpaper', 'file:' + this.path);
    sys.shell?.toast?.(basename(this.path), { title: 'Обои изменены', icon: 'image' });
  }
  async remove(path) {
    if (!(await confirmBox(`Переместить «${basename(path)}» в Корзину?`, '', { ok: 'В Корзину', danger: true }))) return;
    try {
      const i = this.siblings?.indexOf(path) ?? -1;
      await sys.fs.trash(path);
      const next = this.siblings?.filter((p) => p !== path)[Math.max(0, i)];
      if (this.mode === 'view' && next) this.open(next); else this.library();
    } catch (e) { sys.shell?.toastError?.(e); }
  }
  fileMenu(path) {
    return [{ label: 'Открыть', action: () => this.open(path) }, { label: 'Показать в Finder', action: () => sys.apps.open(dirname(path)) },
      { label: 'Сделать обоями', action: () => { this.path = path; this.wallpaper(); } }, { divider: true }, { label: 'В Корзину', danger: true, action: () => this.remove(path) }];
  }
  menus() {
    const v = this.mode === 'view' && !!this.img;
    return [
      { label: 'Файл', items: [{ label: 'Добавить фото…', action: () => this.importFiles() }, { label: 'Сохранить', shortcut: 'Mod+S', disabled: !v, action: () => this.save(true) }, { label: 'Сохранить копию…', shortcut: 'Shift+Mod+S', disabled: !v, action: () => this.save(false) }, { divider: true }, { label: 'В Корзину', disabled: !this.path, action: () => this.remove(this.path) }] },
      { label: 'Вид', items: [{ label: 'Все фото', action: () => this.library() }, { divider: true }, { label: 'Увеличить', shortcut: '+', disabled: !v, action: () => this.zoomBy(1.25) }, { label: 'Уменьшить', shortcut: '-', disabled: !v, action: () => this.zoomBy(0.8) }, { label: 'Вписать', shortcut: 'Mod+0', disabled: !v, action: () => { this.t.fit = true; this.apply(); } }, { label: 'Реальный размер', shortcut: 'Mod+1', disabled: !v, action: () => { this.t.fit = false; this.t.z = 1; this.apply(); } }, { divider: true }, { label: 'Слайд-шоу', disabled: !v, action: () => this.slideshow() }] },
      { label: 'Изображение', items: [{ label: 'Повернуть влево', shortcut: 'Mod+R', disabled: !v, action: () => this.rotate(-90) }, { label: 'Повернуть вправо', shortcut: 'Shift+Mod+R', disabled: !v, action: () => this.rotate(90) }, { label: 'Отразить по горизонтали', disabled: !v, action: () => this.flip('fx') }, { label: 'Отразить по вертикали', disabled: !v, action: () => this.flip('fy') }, { divider: true }, { label: 'Обрезать…', disabled: !v, action: () => this.crop() }, { label: 'Коррекция', disabled: !v, action: () => this.toggle(this.adjPanel) }, { label: 'Сделать обоями', disabled: !v, action: () => this.wallpaper() }] },
    ];
  }
}

export default {
  window: {},
  async main(ctx) { ctx.photos = new Photos(ctx); },
};
