// Dock: pinned and running apps, recent apps, folder stack, minimized windows and the Trash.
// Magnification, positions, auto-hide, drag to reorder or remove, drop files onto apps, badges.
import { sys } from '../core/sys.js';
import { h, pt, rect, isSecondary, onLongPress, svgSym } from '../ui/dom.js';
import { menu, popover, confirmBox } from '../ui/components.js';
import { appIcon, TRASH, folderIcon, fileIcon, thumbnail, hydrateIcons } from '../ui/icons.js';
import { kv } from '../core/kv.js';
import { join } from '../core/util.js';
import { emptyTrash } from './fileops.js';
import { swallowClick } from './dnd.js';

export class Dock {
  constructor(root) {
    this.root = root;
    this.el = h('nav', { id: 'dock', 'aria-label': 'Dock' });
    this.edge = h('div', { id: 'dock-edge' });
    root.append(this.edge, this.el);
    this.badges = {};
    this.trashCount = 0;
    const r = () => this.render();
    sys.bus.on('proc', (e) => { if (e.op === 'spawn' || e.op === 'exit') r(); });
    sys.bus.on('wm', (e) => { if (['minimize', 'restore', 'close', 'open', 'title'].includes(e.op)) r(); });
    sys.bus.on('apps', r);
    sys.bus.on('trash', (e) => { this.trashCount = e.count; r(); });
    sys.settings.on('dock.*', () => { this.applyPos(); r(); });
    this.el.addEventListener('pointermove', (e) => this.magnify(e));
    this.el.addEventListener('pointerleave', () => { this.unmagnify(); this.autoHide(); });
    this.edge.addEventListener('pointerenter', () => this.show());
    this.edge.addEventListener('pointerdown', () => this.show());
    this.el.addEventListener('pointerenter', () => this.show());
    this.applyPos();
  }
  applyPos() {
    const d = document.documentElement;
    const pos = sys.settings.get('dock.position');
    d.classList.remove('dock-bottom', 'dock-left', 'dock-right');
    d.classList.add('dock-' + pos);
    d.classList.toggle('dock-autohide', sys.settings.get('dock.autohide'));
  }
  show() { clearTimeout(this._hide); this.el.classList.add('show'); }
  autoHide() { clearTimeout(this._hide); this._hide = setTimeout(() => this.el.classList.remove('show'), 600); }
  async start() {
    this.trashCount = (await sys.fs.trashList().catch(() => [])).length;
    this.render();
  }
  items() {
    const pinned = sys.settings.get('dock.pinned').filter((id) => sys.apps.get(id) && !sys.apps.isHidden(id));
    const running = [...new Set(sys.proc.list().filter((p) => p.appId && p.kind === 'app').map((p) => p.appId))];
    const extra = running.filter((id) => !pinned.includes(id));
    const recent = sys.settings.get('dock.showRecents') ? (kv.peek('recentApps', []) || []).filter((id) => !pinned.includes(id) && !running.includes(id) && sys.apps.get(id) && !sys.apps.isHidden(id)).slice(0, 3) : [];
    return { pinned, extra, recent, running: new Set(running) };
  }
  render() {
    if (!sys.users.current) return;
    const { pinned, extra, recent, running } = this.items();
    const app = (id) => {
      const a = sys.apps.get(id);
      const el = h('button', { class: 'dock-item', dataset: { app: id, dropApp: id }, 'aria-label': a.name },
        h('span', { class: 'd-ico', html: appIcon(a.icon) }),
        h('span', { class: 'd-label' }, a.name),
        running.has(id) && sys.settings.get('dock.indicators') ? h('span', { class: 'd-dot' }) : null,
        this.badges[id] ? h('span', { class: 'd-badge' }, this.badges[id]) : null);
      el.addEventListener('pointerdown', (e) => this.press(e, el, id, pinned.includes(id)));
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.appMenu(el, id); });
      onLongPress(el, () => this.appMenu(el, id));
      return el;
    };
    const minimized = sys.settings.get('dock.minimizeToApp') ? [] : sys.wm.wins.filter((w) => w.minimized);
    const downloads = join(sys.fs.home(), 'Downloads');
    const stack = h('button', { class: 'dock-item', dataset: { dropDir: downloads, stack: '1' }, 'aria-label': 'Загрузки' }, h('span', { class: 'd-ico', html: folderIcon('Downloads') }), h('span', { class: 'd-label' }, 'Загрузки'));
    stack.addEventListener('click', () => this.openStack(stack, downloads));
    const trash = h('button', { class: 'dock-item', dataset: { drop: 'trash' }, 'aria-label': 'Корзина' }, h('span', { class: 'd-ico', html: TRASH(this.trashCount > 0) }), h('span', { class: 'd-label' }, 'Корзина'));
    trash.addEventListener('click', () => sys.apps.launch('finder', { path: join(sys.fs.home(), '.Trash') }));
    trash.addEventListener('contextmenu', (e) => { e.preventDefault(); this.trashMenu(trash); });
    onLongPress(trash, () => this.trashMenu(trash));
    const mins = minimized.map((w) => {
      const b = h('button', { class: 'dock-item', 'aria-label': w.title, dataset: { win: w.id } }, h('span', { class: 'd-ico min-win', html: appIcon(w.app?.icon || 'generic') }), h('span', { class: 'd-label' }, w.title));
      b.addEventListener('click', () => w.restore());
      return b;
    });
    const lp = h('button', { class: 'dock-item', 'aria-label': 'Все приложения', dataset: { launchpad: '1' } }, h('span', { class: 'd-ico', html: appIcon('launchpad') }), h('span', { class: 'd-label' }, 'Все приложения'));
    lp.addEventListener('click', () => sys.shell.launchpad());
    this.el.replaceChildren(lp, ...pinned.map(app), ...extra.map(app), ...(recent.length ? [h('div', { class: 'dock-sep' }), ...recent.map(app)] : []), h('div', { class: 'dock-sep' }), stack, ...mins, trash);
    hydrateIcons(this.el);
  }
  setBadge(id, n) { if (n) this.badges[id] = n; else delete this.badges[id]; this.render(); }
  bounce(id) {
    if (!sys.settings.get('dock.bounce')) return;
    const el = this.el.querySelector(`.dock-item[data-app="${id}"]`);
    if (!el) return;
    el.classList.remove('bounce'); void el.offsetWidth; el.classList.add('bounce');
    setTimeout(() => el.classList.remove('bounce'), 1300);
  }
  targetRect(win) {
    const el = this.el.querySelector(`.dock-item[data-win="${win.id}"]`) || this.el.querySelector(`.dock-item[data-app="${win.app?.id}"]`) || this.el.querySelector('[data-drop=trash]');
    return el ? rect(el) : null;
  }
  async activate(id) {
    const wins = sys.wm.windowsOf(id);
    if (!wins.length) {
      if (!sys.apps.running(id).length) this.bounce(id);
      return sys.apps.launch(id).catch((e) => sys.shell.toastError(e));
    }
    const active = sys.wm.active?.app?.id === id;
    const visible = wins.filter((w) => !w.minimized);
    if (active && visible.length && visible.every((w) => w.space === sys.wm.space)) { for (const w of visible) w.minimize(); return; }
    if (!visible.length) return wins[wins.length - 1].restore();
    visible.sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0].focus();
  }
  press(e, el, id, pinned) {
    if (isSecondary(e)) return;
    const p0 = pt(e), r0 = rect(el);
    let drag = null;
    const horiz = sys.settings.get('dock.position') === 'bottom';
    const move = (ev) => {
      const p = pt(ev);
      if (!drag && Math.hypot(p.x - p0.x, p.y - p0.y) < 8) return;
      if (!drag) {
        if (ev.pointerType !== 'mouse' && Date.now() - start < 250) return up(ev, true);
        drag = h('div', { class: 'dock-ghost', html: el.querySelector('.d-ico').innerHTML, style: { width: r0.width + 'px', height: r0.height + 'px' } });
        document.body.append(drag); el.classList.add('dragging'); this.unmagnify();
      }
      drag.style.left = p.x + 'px'; drag.style.top = p.y + 'px';
      const dr = rect(this.el);
      const out = horiz ? p.y < dr.top - 70 : sys.settings.get('dock.position') === 'left' ? p.x > dr.right + 70 : p.x < dr.left - 70;
      drag.style.opacity = out && pinned ? '.4' : '1';
      // reorder among pinned
      if (!out && pinned) {
        const items = [...this.el.querySelectorAll('.dock-item[data-app]')].filter((x) => sys.settings.get('dock.pinned').includes(x.dataset.app));
        const over = items.find((x) => { const r = rect(x); return horiz ? p.x >= r.left && p.x <= r.right : p.y >= r.top && p.y <= r.bottom; });
        if (over && over !== el) { const r = rect(over); const before = horiz ? p.x < r.left + r.width / 2 : p.y < r.top + r.height / 2; over.parentNode.insertBefore(el, before ? over : over.nextSibling); }
      }
      drag.out = out;
    };
    const start = Date.now();
    const up = async (ev, cancel) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      if (cancel) return;
      if (!drag) return; // a click: handled by the click event
      swallowClick();
      drag.remove(); el.classList.remove('dragging');
      const order = [...this.el.querySelectorAll('.dock-item[data-app]')].map((x) => x.dataset.app);
      let pins = sys.settings.get('dock.pinned');
      if (drag.out && pinned) pins = pins.filter((x) => x !== id);
      else if (pinned) pins = order.filter((x) => pins.includes(x));
      await sys.settings.set('dock.pinned', pins);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
    el.onclick = () => this.activate(id);
  }
  appMenu(el, id) {
    const a = sys.apps.get(id);
    const wins = sys.wm.windowsOf(id);
    const pins = sys.settings.get('dock.pinned'), startup = sys.settings.get('apps.startup');
    const running = sys.apps.running(id).length > 0;
    const r = rect(el);
    menu([
      ...wins.map((w) => ({ label: w.title || a.name, checked: sys.wm.active === w, icon: w.minimized ? 'minus' : null, action: () => w.minimized ? w.restore() : w.focus() })),
      wins.length ? { divider: true } : null,
      !a.singleInstance || !running ? { label: running ? 'Новое окно' : 'Открыть', action: () => sys.apps.launch(id).catch((e) => sys.shell.toastError(e)) } : null,
      { label: 'Параметры', items: [
        { label: 'Оставить в Dock', checked: pins.includes(id), action: () => sys.settings.set('dock.pinned', pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id]) },
        { label: 'Открывать при входе', checked: startup.includes(id), action: () => sys.settings.set('apps.startup', startup.includes(id) ? startup.filter((x) => x !== id) : [...startup, id]) },
        { label: 'Показать в Finder', action: () => sys.apps.launch('finder', { path: '/Applications', select: a.name + '.app' }) },
        { label: 'Сведения в App Store', action: () => sys.apps.launch('appstore', { app: id }) },
      ] },
      running ? { divider: true } : null,
      running && wins.length ? { label: 'Скрыть окна', action: () => wins.forEach((w) => w.minimize()) } : null,
      running ? { label: 'Завершить', action: () => sys.apps.quit(id) } : null,
      running ? { label: 'Завершить принудительно', danger: true, action: async () => { for (const p of sys.apps.running(id)) await sys.proc.kill(p.pid, 'KILL'); } } : null,
    ], this.menuPos(r), { anchor: el });
  }
  menuPos(r) {
    const pos = sys.settings.get('dock.position');
    if (pos === 'bottom') return { x: r.left, y: r.top - 8, flipY: r.top - 8 };
    if (pos === 'left') return { x: r.right + 8, y: r.top };
    return { x: r.left - 230, y: r.top };
  }
  trashMenu(el) {
    menu([
      { label: 'Открыть', action: () => sys.apps.launch('finder', { path: join(sys.fs.home(), '.Trash') }) },
      { label: 'Очистить Корзину', danger: true, disabled: !this.trashCount, action: () => emptyTrash().catch((e) => sys.shell.toastError(e)) },
    ], this.menuPos(rect(el)), { anchor: el });
  }
  async openStack(anchor, dir) {
    const items = (await sys.fs.list(dir).catch(() => [])).sort((a, b) => b.mtime - a.mtime).slice(0, 16);
    const grid = h('div', { class: 'stack-pop' }, items.length ? items.map((e) => {
      const img = h('span', { class: 'si-img', html: fileIcon(e) });
      thumbnail(e, 48).then((u) => u && img.replaceChildren(h('img', { src: u, alt: '' }))).catch(() => {});
      return h('button', { class: 'stack-item', title: e.name, onclick: () => { pop.close(); sys.apps.open(e.path).catch((x) => sys.shell.toastError(x)); } }, img, h('span', {}, e.name));
    }) : h('div', { class: 'muted', style: { gridColumn: '1/-1', padding: '20px', textAlign: 'center' } }, 'Папка пуста'));
    const pop = popover(anchor, h('div', {}, h('div', { class: 'row-flex', style: { marginBottom: '8px' } }, h('b', { class: 'grow' }, 'Загрузки'), h('button', { class: 'btn sm', onclick: () => { pop.close(); sys.apps.launch('finder', { path: dir }); } }, 'Открыть в Finder')), grid), { side: sys.settings.get('dock.position') === 'bottom' ? 'top' : 'bottom' });
  }
  magnify(e) {
    if (!sys.settings.get('dock.magnify') || e.pointerType !== 'mouse' || document.body.classList.contains('file-dragging')) return;
    const base = sys.settings.get('dock.size'), max = Math.max(base, sys.settings.get('dock.magnifySize'));
    const horiz = sys.settings.get('dock.position') === 'bottom';
    const p = pt(e);
    for (const it of this.el.querySelectorAll('.dock-item')) {
      const r = rect(it);
      const c = horiz ? r.left + r.width / 2 : r.top + r.height / 2;
      const d = Math.abs((horiz ? p.x : p.y) - c);
      const k = Math.max(0, 1 - d / (base * 2.6));
      const s = base + (max - base) * Math.cos((1 - k) * Math.PI / 2) ** 2 * (k > 0 ? 1 : 0);
      it.style.width = it.style.height = s + 'px';
    }
  }
  unmagnify() { for (const it of this.el.querySelectorAll('.dock-item')) it.style.width = it.style.height = ''; }
}
export { svgSym, confirmBox };
