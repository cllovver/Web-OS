// Menu bar: system menu, the active app's menus, status items, clock.
import { sys } from '../core/sys.js';
import { h, sym, svgSym, rect } from '../ui/dom.js';
import { menu, closeMenus, popover, sliderEl, setSetting } from '../ui/components.js';
import { LOGO_MONO, appIcon } from '../ui/icons.js';
import { join } from '../core/util.js';
import { kv } from '../core/kv.js';

export class MenuBar {
  constructor(root) {
    this.el = h('header', { id: 'menubar' });
    root.append(this.el);
    this.left = h('div', { class: 'row-flex', style: { gap: '0' } });
    this.menus = h('nav', { id: 'mb-menus' });
    this.right = h('div', { class: 'mb-right' });
    this.el.append(this.left, this.menus, this.right);
    this.open = null;
    sys.bus.on('wm', (e) => { if (e.op === 'focus' || e.op === 'close' || e.op === 'title') this.renderMenus(); });
    for (const t of ['net', 'battery', 'volume', 'dnd', 'elevation', 'notify', 'setting', 'wakelock', 'power']) sys.bus.on(t, () => this.renderStatus());
    setInterval(() => this.tick(), 1000);
    sys.settings.on('appearance.menubarAutohide', (v) => document.documentElement.classList.toggle('mb-autohide', v), true);
    document.addEventListener('pointermove', (e) => {
      if (!document.documentElement.classList.contains('mb-autohide') && !document.documentElement.classList.contains('has-fullscreen')) return;
      this.el.classList.toggle('peek', e.clientY < 6 || (this.el.classList.contains('peek') && e.clientY < 40) || !!document.querySelector('.menu'));
    }, { passive: true });
  }
  start() { this.renderMenus(); this.renderStatus(); }
  item(label, items, { bold, html, aria } = {}) {
    const b = h('button', { class: ['mb-item', bold && 'app'], 'aria-label': aria || label, html: html || undefined }, html ? null : label);
    const show = () => {
      const list = typeof items === 'function' ? items() : items;
      if (!list?.length) return;
      this.el.querySelectorAll('.mb-item.open').forEach((x) => x.classList.remove('open'));
      b.classList.add('open');
      const r = rect(b);
      this.open = menu(list, { x: r.left, y: r.bottom + 2 }, { anchor: b, onClose: () => { b.classList.remove('open'); if (this.open?.b === b) this.open = null; } });
      this.open.b = b;
    };
    b.addEventListener('click', () => { if (this.open?.b === b) { closeMenus(); this.open = null; } else show(); });
    b.addEventListener('pointerenter', () => { if (this.open && this.open.b !== b && this.open.b?.isConnected) show(); });
    return b;
  }
  systemMenu() {
    const u = sys.users.current;
    return [
      { label: 'Об этой системе', icon: 'info', action: () => sys.apps.launch('sysinfo') },
      { divider: true },
      { label: 'Настройки…', icon: 'settings', shortcut: 'Mod+,', action: () => sys.apps.launch('settings') },
      { label: 'App Store…', icon: 'shopping-bag', action: () => sys.apps.launch('appstore'), items: null },
      { divider: true },
      { label: 'Недавние объекты', items: () => this.recentMenu() },
      { divider: true },
      { label: 'Диспетчер задач…', icon: 'activity', shortcut: 'Ctrl+Shift+Escape', action: () => sys.apps.launch('taskmgr') },
      { label: 'Завершить принудительно…', action: () => sys.apps.launch('taskmgr', { tab: 'apps' }) },
      { divider: true },
      { label: 'Режим сна', icon: 'moon', action: () => sys.power.sleep() },
      { label: 'Перезагрузить…', icon: 'refresh-cw', action: () => sys.shell.restart() },
      { divider: true },
      { label: 'Заблокировать экран', icon: 'lock', shortcut: 'Ctrl+Alt+L', action: () => sys.shell.lock() },
      { label: `Завершить сеанс «${u?.fullName || ''}»…`, icon: 'log-out', action: () => sys.shell.logout() },
    ];
  }
  async recentMenuAsync() { return []; }
  recentMenu() {
    const apps = (kv.peek('recentApps', []) || []).map((id) => sys.apps.get(id)).filter(Boolean).slice(0, 6);
    const files = (kv.peek('recent.' + sys.users.current?.name, []) || []).slice(0, 8);
    return [
      { head: 'Приложения' }, ...apps.map((a) => ({ label: a.name, icon: appIcon(a.icon), action: () => sys.apps.launch(a.id) })),
      { divider: true }, { head: 'Документы' }, ...(files.length ? files.map((p) => ({ label: p.split('/').pop(), icon: 'file', action: () => sys.apps.open(p).catch((e) => sys.shell.toastError(e)) })) : [{ label: 'Нет недавних документов', disabled: true }]),
    ];
  }
  defaultMenus() {
    const home = sys.fs.home();
    const go = (p) => () => sys.apps.launch('finder', { path: p });
    return [
      { label: 'Файл', items: [
        { label: 'Новое окно Finder', shortcut: 'Mod+N', action: () => sys.apps.launch('finder') },
        { label: 'Новая папка на рабочем столе', action: () => sys.shell.desktop.deskMenu({ clientX: innerWidth / 2, clientY: innerHeight / 2 })[0].action() },
        { label: 'Найти…', shortcut: 'Mod+Space', action: () => sys.shell.spotlight() },
      ] },
      { label: 'Правка', items: [
        { label: 'Отменить', shortcut: 'Mod+Z', action: () => sys.fs.undo().catch((e) => sys.shell.toastError(e)) },
        { divider: true },
        { label: 'Вставить', shortcut: 'Mod+V', disabled: !sys.clipboard.files, action: () => sys.clipboard.pasteFiles(join(home, 'Desktop')) },
        { label: 'История буфера обмена', shortcut: 'Mod+Shift+V', action: () => sys.shell.clipboardHistory() },
      ] },
      { label: 'Вид', items: [
        { label: 'Показывать значки на рабочем столе', checked: sys.settings.get('appearance.desktopIcons'), action: () => sys.settings.set('appearance.desktopIcons', !sys.settings.get('appearance.desktopIcons')) },
        { label: 'Упорядочить по имени', action: () => sys.shell.desktop.arrange('name') },
        { label: 'Упорядочить по типу', action: () => sys.shell.desktop.arrange('kind') },
      ] },
      { label: 'Переход', items: [
        { label: 'Домой', icon: 'home', action: go(home) }, { label: 'Рабочий стол', icon: 'monitor', action: go(join(home, 'Desktop')) },
        { label: 'Документы', icon: 'file-text', action: go(join(home, 'Documents')) }, { label: 'Загрузки', icon: 'download', action: go(join(home, 'Downloads')) },
        { label: 'Приложения', icon: 'layout-grid', action: go('/Applications') }, { label: 'Компьютер', icon: 'hard-drive', action: go('/') },
        { divider: true }, { label: 'Корзина', icon: 'trash-2', action: go(join(home, '.Trash')) },
      ] },
    ];
  }
  windowMenu() {
    const w = sys.wm.active;
    return { label: 'Окно', items: [
      { label: 'Свернуть', shortcut: 'Mod+M', disabled: !w, action: () => w?.minimize() },
      { label: 'Развернуть', disabled: !w || !w.resizable, action: () => w?.toggleMaximize() },
      { label: 'Полный экран', shortcut: 'Ctrl+Mod+F', disabled: !w || !w.resizable, action: () => w?.setFullscreen() },
      { divider: true },
      { label: 'Окно влево', shortcut: 'Ctrl+Alt+ArrowLeft', disabled: !w, action: () => sys.wm.keySnap('left') },
      { label: 'Окно вправо', shortcut: 'Ctrl+Alt+ArrowRight', disabled: !w, action: () => sys.wm.keySnap('right') },
      { label: 'По центру', disabled: !w, action: () => w?.center() },
      { label: 'Переместить на рабочий стол', disabled: !w || sys.wm.spaces.length < 2, items: () => sys.wm.spaces.map((_, i) => ({ label: `Рабочий стол ${i + 1}`, checked: w?.space === i, action: () => sys.wm.moveToSpace(w, i) })) },
      { divider: true },
      { label: 'Mission Control', shortcut: 'F3', action: () => sys.wm.mission() },
      { label: 'Новый рабочий стол', action: () => sys.wm.addSpace(true) },
      { label: 'Показать рабочий стол', shortcut: 'Ctrl+Alt+D', action: () => sys.wm.showDesktop() },
      { divider: true },
      ...sys.wm.wins.map((x) => ({ label: x.title, checked: x === w, action: () => x.focus() })),
    ] };
  }
  helpMenu(app) {
    return { label: 'Справка', items: [
      { label: 'Справка Nimbus', shortcut: 'F1', action: () => sys.apps.launch('help', app ? { topic: app.id } : {}) },
      { label: 'Сочетания клавиш', action: () => sys.apps.launch('help', { topic: 'shortcuts' }) },
      { label: 'Команды Терминала', action: () => sys.apps.launch('help', { topic: 'terminal' }) },
    ] };
  }
  renderMenus() {
    if (!sys.users.current) return;
    const w = sys.wm.active;
    const app = w?.app;
    this.left.replaceChildren(
      this.item('Nimbus', () => this.systemMenu(), { html: `<span class="mb-logo">${LOGO_MONO}</span>`, aria: 'Меню Nimbus' }),
      this.item(app?.name || 'Finder', () => [
        { label: `О программе «${app?.name || 'Finder'}»`, action: () => sys.apps.launch('appstore', { app: app?.id || 'finder' }) },
        { divider: true },
        app?.id === 'finder' || !app ? { label: 'Очистить Корзину…', action: () => import('./fileops.js').then((m) => m.emptyTrash()) } : null,
        { label: 'Скрыть окна', disabled: !app, action: () => sys.wm.windowsOf(app.id).forEach((x) => x.minimize()) },
        { label: 'Скрыть остальные', action: () => sys.wm.wins.filter((x) => x.app?.id !== app?.id).forEach((x) => x.minimize()) },
        { divider: true },
        { label: `Завершить «${app?.name || 'Finder'}»`, shortcut: 'Mod+Q', disabled: !app, action: () => sys.apps.quit(app.id) },
      ], { bold: true }));
    let list = [];
    try { list = w?.menus ? w.menus() || [] : this.defaultMenus(); } catch (e) { console.error(e); }
    // an app's own "Справка" menu is merged into the system one instead of appearing twice
    const help = this.helpMenu(app), own = list.find((m) => m?.label === 'Справка');
    if (own) help.items = [...(typeof own.items === 'function' ? own.items() : own.items), { divider: true }, ...help.items];
    list = [...list.filter((m) => m && m !== own), this.windowMenu(), help];
    this.menus.replaceChildren(...list.map((m) => this.item(m.label, () => (typeof m.items === 'function' ? m.items() : m.items))));
  }
  renderStatus() {
    if (!sys.users.current) return;
    const s = sys.settings;
    const net = sys.net.state();
    const items = [];
    if (sys.users.isElevated()) items.push(h('button', { class: 'mb-item mb-elev', 'data-tip': 'Права администратора активны', html: svgSym('shield-alert'), onclick: () => menu([{ label: 'Права администратора активны', disabled: true }, { label: 'Отказаться от прав', action: () => sys.users.dropElevation() }], this.at(this.right)) }));
    if (sys.notify.dndActive()) items.push(h('button', { class: 'mb-item', 'data-tip': 'Не беспокоить', html: svgSym('moon'), onclick: () => sys.shell.controlCenter() }));
    if (sys.power.wake) items.push(h('button', { class: 'mb-item', 'data-tip': 'Экран не гаснет', html: svgSym('coffee'), onclick: () => s.set('power.keepAwake', false) }));
    const b = sys.power.batteryInfo();
    if (b) items.push(h('button', { class: 'mb-item', 'data-tip': `Аккумулятор: ${Math.round(b.level * 100)} %${b.charging ? ', заряжается' : ''}`, onclick: () => sys.apps.launch('settings', { pane: 'power' }) }, h('span', { class: 'small num' }, Math.round(b.level * 100) + '%'), sym(b.charging ? 'battery-charging' : b.level < 0.2 ? 'battery-low' : b.level > 0.8 ? 'battery-full' : 'battery-medium')));
    const netBtn = h('button', { class: 'mb-item', 'aria-label': 'Сеть', html: svgSym(net.airplane ? 'plug-zap' : net.online ? 'wifi' : 'wifi-off') });
    netBtn.addEventListener('click', () => this.netPopover(netBtn));
    const vol = h('button', { class: 'mb-item', 'aria-label': 'Звук', html: svgSym(s.get('sound.muted') || !s.get('sound.volume') ? 'volume-x' : s.get('sound.volume') < 40 ? 'volume-1' : 'volume-2') });
    vol.addEventListener('click', () => this.volPopover(vol));
    const cc = h('button', { class: 'mb-item', 'aria-label': 'Пункт управления', html: svgSym('sliders-horizontal'), onclick: () => sys.shell.controlCenter() });
    const sp = h('button', { class: 'mb-item', 'aria-label': 'Spotlight', html: svgSym('search'), onclick: () => sys.shell.spotlight() });
    const u = sys.users.current;
    const user = h('button', { class: 'mb-item', 'aria-label': 'Пользователь' }, avatarEl(u, 'sm'));
    user.addEventListener('click', () => menu([
      { head: `${u.fullName} (${u.name})` },
      { label: 'Сменить пользователя…', icon: 'users', action: () => sys.shell.lock('switch') },
      { label: 'Заблокировать экран', icon: 'lock', action: () => sys.shell.lock() },
      { label: 'Учётная запись…', icon: 'user', action: () => sys.apps.launch('settings', { pane: 'accounts' }) },
      { divider: true },
      { label: 'Завершить сеанс', icon: 'log-out', action: () => sys.shell.logout() },
    ], this.at(user)));
    this.clock = h('button', { class: 'mb-item mb-clock', 'aria-label': 'Дата и время, уведомления', onclick: () => sys.shell.notificationCenter() });
    const unread = sys.notify.unread();
    this.right.replaceChildren(...items, netBtn, vol, cc, sp, user, this.clock, unread ? h('span', { class: 'mb-badge', onclick: () => sys.shell.notificationCenter() }, unread > 99 ? '99+' : unread) : '');
    this.tick();
  }
  at(el) { const r = rect(el); return { x: r.left, y: r.bottom + 2 }; }
  tick() {
    if (!this.clock) return;
    const s = sys.settings, d = new Date();
    const tz = s.get('time.zone'); const timeZone = tz && tz !== 'auto' ? tz : undefined;
    let t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: s.get('time.seconds') ? '2-digit' : undefined, hour12: !s.get('time.hour24'), timeZone });
    const date = s.get('time.showDate') ? d.toLocaleDateString('ru-RU', { weekday: s.get('time.showWeekday') ? 'short' : undefined, day: 'numeric', month: 'short', timeZone }) : (s.get('time.showWeekday') ? d.toLocaleDateString('ru-RU', { weekday: 'short', timeZone }) : '');
    const text = (date ? date.replace(/\.$/, '') + '  ' : '') + t;
    if (this.clock.textContent !== text) this.clock.textContent = text;
  }
  netPopover(anchor) {
    const st = sys.net.state();
    const kv2 = (k, v) => h('div', { class: 'row-flex small' }, h('span', { class: 'muted grow' }, k), h('b', {}, v ?? '—'));
    const result = h('div', { class: 'small muted' });
    popover(anchor, h('div', { class: 'col-flex', style: { width: '270px', gap: '8px' } },
      h('div', { class: 'row-flex' }, h('b', { class: 'grow' }, 'Сеть'), h('span', { class: ['badge', st.online ? 'ok' : 'danger'] }, st.airplane ? 'Авиарежим' : st.online ? 'Подключено' : 'Нет сети')),
      kv2('Тип соединения', st.type || st.effectiveType?.toUpperCase() || 'неизвестен'), kv2('Скорость (оценка браузера)', st.downlink != null ? st.downlink + ' Мбит/с' : null), kv2('Задержка (оценка)', st.rtt != null ? st.rtt + ' мс' : null),
      h('label', { class: 'row-flex' }, h('span', { class: 'grow' }, 'Авиарежим Nimbus'), (() => { const sw = h('input', { type: 'checkbox', class: 'switch', checked: st.airplane }); sw.addEventListener('change', () => setSetting('net.offline', sw.checked).catch(() => { sw.checked = st.airplane; })); return sw; })()),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn sm', onclick: async (e) => { e.target.disabled = true; result.textContent = 'Измеряю…'; try { const r = await sys.net.speedTest(); result.textContent = `Задержка ${r.latency.toFixed(0)} мс · ${r.mbps.toFixed(1)} Мбит/с до ${r.server}`; } catch (x) { result.textContent = x.message; } e.target.disabled = false; } }, 'Проверить скорость'), h('button', { class: 'btn sm plain', onclick: () => sys.apps.launch('settings', { pane: 'network' }) }, 'Настройки сети…')),
      result));
  }
  volPopover(anchor) {
    const s = sys.settings;
    const sl = sliderEl({ min: 0, max: 100, value: s.get('sound.volume'), iconL: 'volume-1', iconR: 'volume-2', label: 'Громкость', onInput: (v) => { s.set('sound.volume', v); if (s.get('sound.muted')) s.set('sound.muted', false); sys.sound.apply(); }, onChange: () => { if (s.get('sound.feedback')) sys.sound.play('volume'); } });
    popover(anchor, h('div', { class: 'col-flex', style: { width: '260px' } }, h('b', {}, 'Звук'), sl,
      h('label', { class: 'row-flex' }, h('span', { class: 'grow' }, 'Без звука'), (() => { const sw = h('input', { type: 'checkbox', class: 'switch', checked: s.get('sound.muted') }); sw.addEventListener('change', () => { s.set('sound.muted', sw.checked).then(() => sys.sound.apply()); }); return sw; })()),
      h('button', { class: 'btn sm plain', onclick: () => sys.apps.launch('settings', { pane: 'sound' }) }, 'Настройки звука…')));
  }
}
export function avatarEl(u, size = '') {
  const a = u?.avatar || {};
  const el = h('span', { class: ['avatar', size], style: { '--c': a.color || '#6366f1' } }, a.emoji || (u?.fullName || u?.name || '?').trim()[0]?.toUpperCase());
  if (a.image) sys.fs.url(a.image).then((url) => { el.style.backgroundImage = `url("${url}")`; el.textContent = ''; }).catch(() => {});
  return el;
}
