// Screenshot: captures the screen, a window or an area through the browser's screen capture (where it exists),
// with a delay timer; on iPad, where Safari has no screen capture, it imports the iPad's own screenshots.
// Either way the picture opens in a markup editor (pen, marker, arrow, box, text, crop) and is saved to
// ~/Pictures/Снимки экрана.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { limitNote, dialog } from '../ui/components.js';
import { IS_MAC } from '../core/shortcuts.js';

const CAN_CAPTURE = !!navigator.mediaDevices?.getDisplayMedia;
const DIR = () => sys.fs.home() + '/Pictures/Снимки экрана';
const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de', '#000000', '#ffffff'];
const TOOLS = [['pen', 'Перо', 'pencil'], ['marker', 'Маркер', 'highlighter'], ['arrow', 'Стрелка', 'move-up-right'], ['rect', 'Рамка', 'square'], ['text', 'Текст', 'type'], ['crop', 'Обрезка', 'crop']];
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} в ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`; };

async function grabFrame(win) {
  // Chrome can offer "this tab" first; the frame is cropped to the window or area afterwards.
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
  try {
    const v = h('video', { muted: true, playsinline: true }); v.srcObject = stream; await v.play();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    return c;
  } finally { stream.getTracks().forEach((t) => t.stop()); win?.el && (win.el.style.visibility = ''); }
}

class Screenshot {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Снимок экрана', width: 560, height: 420, minWidth: 340, minHeight: 300, chrome: 'unified' });
    this.delay = 0;
    this.start();
  }
  start() {
    this.win.setTitle('Снимок экрана');
    fill(this.win.toolbar, h('span', { class: 'grow' }));
    const opt = (icon, title, desc, fn) => h('button', { class: 'ss-opt', onclick: fn }, sym(icon), h('b', {}, title), h('span', { class: 'xs muted' }, desc));
    const delaySeg = h('div', { class: 'seg sm' }, [[0, 'Сразу'], [3, '3 с'], [5, '5 с'], [10, '10 с']].map(([v, l]) => h('button', { class: v === this.delay && 'on', onclick: (e) => { this.delay = v; for (const b of delaySeg.children) b.classList.toggle('on', b === e.currentTarget); } }, l)));
    fill(this.win.body, h('div', { class: 'ss-start' },
      CAN_CAPTURE ? h('div', { class: 'ss-opts' },
        opt('monitor', 'Весь экран', 'Nimbus целиком', () => this.capture('screen')),
        opt('app-window', 'Окно', 'Выберите окно щелчком', () => this.capture('window')),
        opt('scan', 'Область', 'Выделите прямоугольник', () => this.capture('area'))) : null,
      CAN_CAPTURE ? h('div', { class: 'row-flex ss-delay' }, h('span', { class: 'small muted' }, 'Задержка'), delaySeg) : null,
      CAN_CAPTURE ? h('p', { class: 'xs muted' }, 'Браузер спросит, что показать: выберите эту вкладку. Снимок сохраняется в «Изображения → Снимки экрана».')
        : limitNote('Safari на iPad не даёт сайтам снимать экран. Сделайте снимок кнопками iPad (верхняя кнопка + громкость вверх) или Apple Pencil (смахните из угла экрана), затем импортируйте его сюда — он откроется в редакторе разметки.', 'Снимок экрана на iPad'),
      h('div', { class: 'row-flex', style: { gap: '8px', justifyContent: 'center' } },
        h('button', { class: CAN_CAPTURE ? 'btn' : 'btn primary', onclick: () => this.importShot() }, 'Импортировать снимок…'),
        h('button', { class: 'btn', onclick: () => sys.apps.open(DIR()).catch(() => sys.fs.mkdirp(DIR()).then(() => sys.apps.open(DIR()))) }, 'Открыть папку'))));
  }
  importShot() {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
    input.onchange = async () => { const f = input.files[0]; input.remove(); if (!f) return; const bmp = await createImageBitmap(f).catch(() => null); if (!bmp) return sys.shell?.toastError?.(new Error('Не удалось открыть изображение')); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); this.edit(c); };
    document.body.append(input); input.click();
  }
  async capture(mode) {
    let rect = null;
    if (mode === 'window') rect = await this.pickWindow();
    if (mode === 'area') rect = await this.pickArea();
    if (mode !== 'screen' && !rect) return;
    this.win.el.style.visibility = 'hidden';
    if (this.delay) await this.countdown(this.delay);
    let full;
    try { full = await grabFrame(this.win); } catch (e) { this.win.el.style.visibility = ''; if (e.name !== 'NotAllowedError') sys.shell?.toastError?.(e); return; }
    this.win.el.style.visibility = '';
    sys.sound.play('shutter');
    // map page coordinates to the captured frame (the tab may be captured at a different scale)
    let canvas = full;
    if (rect) {
      const kx = full.width / innerWidth, ky = full.height / innerHeight;
      canvas = document.createElement('canvas'); canvas.width = Math.round(rect.width * kx); canvas.height = Math.round(rect.height * ky);
      canvas.getContext('2d').drawImage(full, rect.left * kx, rect.top * ky, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    }
    const path = await this.saveCanvas(canvas);
    if (path) sys.notify.post({ app: 'screenshot', title: 'Снимок экрана', body: path.split('/').pop(), icon: 'camera', transient: true, sound: false, onClick: () => sys.apps.open(path) });
    this.edit(canvas, path);
  }
  countdown(n) {
    return new Promise((res) => {
      const el = h('div', { class: 'ss-count' }, String(n)); document.body.append(el);
      const t = setInterval(() => { n--; if (n <= 0) { clearInterval(t); el.remove(); setTimeout(res, 120); } else el.textContent = String(n); }, 1000);
    });
  }
  pickWindow() {
    return new Promise((res) => {
      this.win.el.style.visibility = 'hidden';
      const cover = h('div', { class: 'ss-cover win-pick' }, h('div', { class: 'ss-hint' }, 'Щёлкните окно · Esc — отмена'));
      const hl = h('div', { class: 'ss-hl' }); cover.append(hl);
      const at = (e) => sys.wm.visible().filter((w) => w !== this.win).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex).find((w) => { const r = w.el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      cover.onpointermove = (e) => { const w = at(e); hl.hidden = !w; if (w) { const r = w.el.getBoundingClientRect(); Object.assign(hl.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); } };
      const end = (v) => { cover.remove(); removeEventListener('keydown', key, true); this.win.el.style.visibility = ''; res(v); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(null); } };
      cover.onclick = (e) => { const w = at(e); end(w ? w.el.getBoundingClientRect() : null); };
      addEventListener('keydown', key, true);
      document.body.append(cover);
    });
  }
  pickArea() {
    return new Promise((res) => {
      this.win.el.style.visibility = 'hidden';
      const box = h('div', { class: 'ss-box' });
      const cover = h('div', { class: 'ss-cover' }, h('div', { class: 'ss-hint' }, 'Выделите область · Esc — отмена'), box);
      let x0, y0, r = null;
      cover.onpointerdown = (e) => { x0 = e.clientX; y0 = e.clientY; cover.setPointerCapture(e.pointerId); };
      cover.onpointermove = (e) => { if (x0 == null) return; r = { left: Math.min(x0, e.clientX), top: Math.min(y0, e.clientY), width: Math.abs(e.clientX - x0), height: Math.abs(e.clientY - y0) }; Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', display: 'block' }); };
      const end = (v) => { cover.remove(); removeEventListener('keydown', key, true); this.win.el.style.visibility = ''; res(v); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(null); } };
      cover.onpointerup = () => end(r && r.width > 4 && r.height > 4 ? r : null);
      addEventListener('keydown', key, true);
      document.body.append(cover);
    });
  }
  async saveCanvas(canvas, path) {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    try { await sys.fs.mkdirp(DIR()); path = path || await sys.fs.freeName(DIR(), `Снимок экрана ${stamp()}.png`); await sys.fs.write(path, blob); return path; } catch (e) { sys.shell?.toastError?.(e); return null; }
  }

  // ---------------------------------------------------------------- markup editor
  edit(src, path) {
    this.path = path || null;
    this.win.setTitle(path ? path.split('/').pop() : 'Новый снимок');
    if (this.win.state === 'normal') { this.win.w = Math.min(innerWidth - 40, Math.max(760, this.win.w)); this.win.h = Math.min(innerHeight - 120, Math.max(560, this.win.h)); this.win.apply?.(); }
    const base = document.createElement('canvas'); base.width = src.width; base.height = src.height; base.getContext('2d').drawImage(src, 0, 0);
    this.base = base; this.shapes = []; this.redo = []; this.tool = 'pen'; this.color = COLORS[0]; this.crop = null;
    this.cv = h('canvas', { class: 'ss-canvas' }); this.cv.width = base.width; this.cv.height = base.height;
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.toolSeg = h('div', { class: 'tb-group' }, TOOLS.map(([v, l, icon]) => h('button', { class: ['tb', v === this.tool && 'on'], 'aria-label': l, 'data-tip': l, dataset: { v }, html: svgSym(icon), onclick: () => this.setTool(v) })));
    this.colorRow = h('div', { class: 'ss-colors' }, COLORS.map((c) => h('button', { class: ['ss-color', c === this.color && 'on'], style: { background: c }, 'aria-label': `Цвет ${c}`, onclick: (e) => { this.color = c; for (const b of this.colorRow.children) b.classList.toggle('on', b === e.currentTarget); } })));
    fill(this.win.toolbar, tb('chevron-left', 'Новый снимок', () => this.start()), this.toolSeg, this.colorRow, h('span', { class: 'grow' }),
      tb('undo-2', 'Отменить', () => this.undo()), tb('copy', 'Скопировать', () => this.copy()),
      h('button', { class: 'btn sm primary', onclick: () => this.save() }, 'Сохранить'));
    fill(this.win.body, h('div', { class: 'ss-edit' }, this.cv));
    this.draw();
    this.bindCanvas();
    this.win.menus = () => [{ label: 'Правка', items: [{ label: 'Отменить', shortcut: 'Mod+Z', action: () => this.undo() }, { label: 'Скопировать', action: () => this.copy() }, { label: 'Сохранить', shortcut: 'Mod+S', action: () => this.save() }] }];
    this.win.body.tabIndex = -1;
    this.win.body.onkeydown = (e) => { const mod = IS_MAC ? e.metaKey : e.ctrlKey; if (mod && e.key === 'z') { e.preventDefault(); this.undo(); } else if (mod && e.key === 's') { e.preventDefault(); this.save(); } };
  }
  setTool(v) { this.tool = v; for (const b of this.toolSeg.children) b.classList.toggle('on', b.dataset.v === v); }
  pos(e) { const r = this.cv.getBoundingClientRect(); return [(e.clientX - r.left) * this.cv.width / r.width, (e.clientY - r.top) * this.cv.height / r.height]; }
  bindCanvas() {
    const cv = this.cv;
    cv.onpointerdown = async (e) => {
      cv.setPointerCapture(e.pointerId);
      const [x, y] = this.pos(e), k = this.cv.width / cv.getBoundingClientRect().width;
      if (this.tool === 'text') {
        const t = await dialog({ title: 'Текст', body: h('input', { class: 'field', id: 'ss-text' }), buttons: [{ label: 'Отмена', value: null }, { label: 'Добавить', primary: true, value: () => document.getElementById('ss-text').value }] });
        if (t) { this.shapes.push({ t: 'text', x, y, text: t, color: this.color, size: 22 * k }); this.draw(); }
        return;
      }
      const s = { t: this.tool, color: this.color, w: (this.tool === 'marker' ? 18 : e.pointerType === 'pen' && e.pressure ? 2 + e.pressure * 5 : 4) * k, pts: [[x, y]] };
      this.cur = s;
      cv.onpointermove = (ev) => { (ev.getCoalescedEvents?.() || [ev]).forEach((c) => { const p = this.pos(c); if (s.t === 'pen' || s.t === 'marker') s.pts.push(p); else s.pts[1] = p; }); this.draw(); };
      cv.onpointerup = () => {
        cv.onpointermove = null; cv.onpointerup = null; this.cur = null;
        if (s.pts.length < 2) return this.draw();
        if (s.t === 'crop') { const [[a, b], [c, d]] = s.pts; if (Math.abs(c - a) > 8 && Math.abs(d - b) > 8) this.applyCrop(Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); return; }
        this.shapes.push(s); this.redo = []; this.draw();
      };
    };
  }
  applyCrop(x, y, w, hh) {
    const flat = this.flatten();
    const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(hh);
    c.getContext('2d').drawImage(flat, x, y, w, hh, 0, 0, c.width, c.height);
    this.undoBase = this.base; this.undoShapes = this.shapes;
    this.base = c; this.shapes = [{ t: 'cropmark' }]; this.cv.width = c.width; this.cv.height = c.height; this.setTool('pen'); this.draw();
  }
  undo() {
    const last = this.shapes.pop();
    if (last?.t === 'cropmark') { this.base = this.undoBase; this.shapes = this.undoShapes; this.cv.width = this.base.width; this.cv.height = this.base.height; }
    this.draw();
  }
  paint(g, s) {
    g.save(); g.strokeStyle = g.fillStyle = s.color; g.lineWidth = s.w; g.lineCap = g.lineJoin = 'round';
    if (s.t === 'marker') { g.globalAlpha = .35; g.globalCompositeOperation = 'multiply'; }
    if (s.t === 'pen' || s.t === 'marker') { g.beginPath(); s.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
    else if (s.t === 'rect' || s.t === 'crop') { const [[a, b], [c, d] = [a, b]] = s.pts; if (s.t === 'crop') { g.setLineDash([10, 8]); g.strokeStyle = '#fff'; g.lineWidth = 2; g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, this.cv.width, this.cv.height); g.clearRect(Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); g.drawImage(this.base, Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b), Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); } g.strokeRect(Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); }
    else if (s.t === 'arrow') { const [[a, b], [c, d] = [a, b]] = s.pts; const ang = Math.atan2(d - b, c - a), L = Math.max(14, s.w * 4); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); g.beginPath(); g.moveTo(c, d); g.lineTo(c - L * Math.cos(ang - .45), d - L * Math.sin(ang - .45)); g.lineTo(c - L * Math.cos(ang + .45), d - L * Math.sin(ang + .45)); g.closePath(); g.fill(); }
    else if (s.t === 'text') { g.font = `600 ${s.size}px -apple-system, Inter, sans-serif`; g.textBaseline = 'top'; g.lineWidth = s.size / 6; g.strokeStyle = s.color === '#ffffff' ? '#000' : '#fff'; g.strokeText(s.text, s.x, s.y); g.fillText(s.text, s.x, s.y); }
    g.restore();
  }
  draw() { const g = this.cv.getContext('2d'); g.clearRect(0, 0, this.cv.width, this.cv.height); g.drawImage(this.base, 0, 0); for (const s of this.shapes) if (s.t !== 'cropmark') this.paint(g, s); if (this.cur) this.paint(g, this.cur); }
  flatten() { const c = document.createElement('canvas'); c.width = this.cv.width; c.height = this.cv.height; const g = c.getContext('2d'); g.drawImage(this.base, 0, 0); for (const s of this.shapes) if (s.t !== 'cropmark') this.paint(g, s); return c; }
  async save() { const p = await this.saveCanvas(this.flatten(), this.path); if (p) { this.path = p; this.win.setTitle(p.split('/').pop()); sys.shell?.toast?.(p.split('/').pop(), { title: 'Снимок сохранён', icon: 'camera' }); } }
  async copy() {
    const blob = await new Promise((r) => this.flatten().toBlob(r, 'image/png'));
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); sys.shell?.toast?.('Изображение в буфере обмена', { title: 'Скопировано', icon: 'copy' }); } catch { sys.shell?.toastError?.(new Error('Браузер не разрешил скопировать картинку. Сохраните снимок и поделитесь файлом.')); }
  }
}

export default { window: {}, async main(ctx) { ctx.ss = new Screenshot(ctx); }, reopen(ctx) { ctx.ss = new Screenshot(ctx); } };
