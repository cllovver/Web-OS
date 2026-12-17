// App Store: browse the catalog (store/catalog.json), install, update and remove apps, reinstall built-in
// apps that were removed, and install your own app from a folder (developer mode). args.app opens its page.
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { searchField, confirmBox, limitNote } from '../ui/components.js';
import { chooseFolder } from '../ui/filedialog.js';
import { appIcon } from '../ui/icons.js';
import { PERMS } from '../core/perms.js';
import { cmpVer } from '../core/apps.js';

const CATS = { productivity: 'Продуктивность', utilities: 'Утилиты', media: 'Фото, видео и музыка', games: 'Игры', developer: 'Для разработчиков', internet: 'Интернет', system: 'Система' };

class Store {
  constructor(ctx) {
    this.ctx = ctx; this.view = 'discover'; this.q = ''; this.busy = new Set();
    this.win = ctx.openWindow({ title: 'App Store', width: 920, height: 640, minWidth: 340, minHeight: 400, chrome: 'unified' });
    this.seg = h('div', { class: 'seg sm' }, [['discover', 'Обзор'], ['updates', 'Обновления'], ['installed', 'Установленные']].map(([v, l]) => h('button', { dataset: { v }, onclick: () => this.show(v) }, l)));
    this.back = h('button', { class: 'tb', 'aria-label': 'Назад', hidden: true, onclick: () => this.show(this.view) }, sym('chevron-left'));
    const search = searchField('Поиск приложений', (v) => { this.q = v.trim().toLowerCase(); this.show('discover'); });
    search.classList.add('as-search');
    this.win.toolbar.append(this.back, h('span', { class: 'grow' }), this.seg, h('span', { class: 'grow' }), search);
    this.body = h('div', { class: 'as' });
    this.win.body.append(this.body);
    const off = sys.bus.on('apps', () => this.page ? this.openPage(this.page) : this.show(this.view));
    this.win.onClose.push(off);
    this.load().then(() => (ctx.args?.app ? this.openPage(ctx.args.app) : this.show('discover')));
  }
  async load() {
    try { this.catalog = await sys.apps.catalog(); this.offline = null; } catch (e) { this.catalog = []; this.offline = e.message; }
    // Built-in apps that can be removed are offered here too, so a removed one can be reinstalled.
    const builtin = sys.apps.all({ hidden: true }).filter((a) => a.builtin && a.removable).map((a) => ({ ...a, developer: 'Nimbus', builtinEntry: true }));
    this.entries = [...this.catalog.filter((c) => !builtin.some((b) => b.id === c.id)), ...builtin];
  }
  state(e) {
    if (e.builtinEntry) return sys.apps.isHidden(e.id) ? 'get' : 'open';
    const inst = sys.apps.installed?.[e.id];
    if (!inst) return 'get';
    return cmpVer(e.version, inst.manifest.version) > 0 ? 'update' : 'open';
  }
  icon(e, cls = 'as-ico') { return e.builtinEntry || sys.apps.get(e.id) && !e.files ? h('span', { class: cls, html: appIcon(e.icon || e.id) }) : h('span', { class: cls }, h('img', { src: `store/apps/${e.id}/${e.icon || 'icon.svg'}`, alt: '', draggable: 'false' })); }
  action(e, big) {
    const st = this.busy.has(e.id) ? 'busy' : this.state(e);
    const label = { get: 'Получить', open: 'Открыть', update: 'Обновить', busy: 'Установка…' }[st];
    return h('button', { class: ['btn', 'sm', 'as-get', big && 'big', st !== 'open' && 'primary'], disabled: st === 'busy', onclick: (ev) => { ev.stopPropagation(); st === 'open' ? sys.apps.launch(e.id) : this.install(e); } }, label);
  }
  async install(e) {
    if (e.permissions?.length && !e.builtinEntry && this.state(e) === 'get') {
      const ok = await confirmBox(`Установить «${e.name}»?`, `Приложение сможет попросить доступ: ${e.permissions.map((p) => PERMS[p]?.name.toLowerCase() || p).join(', ')}. Разрешение спрашивается при первом использовании, его можно отозвать в Настройках.`, { ok: 'Установить' });
      if (!ok) return;
    }
    this.busy.add(e.id); this.rerender();
    try { await sys.apps.installFromStore(e); sys.shell.toast(`«${e.name}» установлено`, { title: 'App Store', icon: 'download' }); }
    catch (x) { sys.shell.toastError(x); }
    finally { this.busy.delete(e.id); this.rerender(); }
  }
  async remove(e) {
    if (!(await confirmBox(`Удалить «${e.name}»?`, e.builtinEntry ? 'Приложение можно вернуть отсюда же в любой момент.' : 'Данные приложения тоже будут удалены.', { ok: 'Удалить', danger: true }))) return;
    try { await sys.apps.uninstall(e.id); } catch (x) { sys.shell.toastError(x); }
  }
  rerender() { this.page ? this.openPage(this.page) : this.show(this.view); }
  show(v) {
    this.view = v; this.page = null; this.back.hidden = true;
    for (const b of this.seg.children) b.classList.toggle('on', b.dataset.v === v);
    this.win.setTitle('App Store');
    return this[v]();
  }
  card(e) {
    return h('button', { class: 'as-card', onclick: () => this.openPage(e.id) }, this.icon(e),
      h('span', { class: 'as-meta' }, h('b', { class: 'ellipsis' }, e.name), h('span', { class: 'small muted as-desc' }, e.desc || '')), this.action(e));
  }
  discover() {
    const q = this.q;
    const list = q ? this.entries.filter((e) => (e.name + ' ' + (e.desc || '') + ' ' + (CATS[e.category] || '') + ' ' + e.id).toLowerCase().includes(q)) : this.entries;
    if (q) return fill(this.body, h('h2', { class: 'as-h' }, `Результаты: «${q}»`), list.length ? h('div', { class: 'as-grid' }, list.map((e) => this.card(e))) : h('div', { class: 'empty' }, sym('search'), 'Ничего не найдено'));
    const featured = this.entries.filter((e) => e.featured);
    const cats = Object.keys(CATS).map((c) => [c, this.entries.filter((e) => e.category === c)]).filter(([, l]) => l.length);
    fill(this.body,
      this.offline ? limitNote(`Каталог сейчас недоступен (${this.offline}). Встроенные приложения можно вернуть и без сети.`, 'Нет связи с App Store') : null,
      featured.length ? h('div', { class: 'as-hero' }, featured.map((e) => h('button', { class: 'as-feat', onclick: () => this.openPage(e.id) }, this.icon(e, 'as-ico lg'), h('span', { class: 'as-meta' }, h('span', { class: 'xs muted' }, 'РЕКОМЕНДУЕМ'), h('b', {}, e.name), h('span', { class: 'small muted as-desc' }, e.desc)), this.action(e)))) : null,
      cats.map(([c, l]) => [h('h2', { class: 'as-h' }, CATS[c]), h('div', { class: 'as-grid' }, l.map((e) => this.card(e)))]));
  }
  async updates() {
    const ups = this.entries.filter((e) => this.state(e) === 'update');
    fill(this.body, h('div', { class: 'as-row' }, h('h2', { class: 'as-h grow' }, 'Обновления'), ups.length > 1 ? h('button', { class: 'btn sm primary', onclick: async () => { for (const e of ups) await this.install(e); } }, 'Обновить всё') : null),
      ups.length ? h('div', { class: 'as-grid' }, ups.map((e) => this.card(e))) : h('div', { class: 'empty' }, sym('circle-check'), 'Все приложения обновлены', h('button', { class: 'btn sm', onclick: () => this.load().then(() => this.show('updates')) }, 'Проверить снова')),
      h('p', { class: 'small muted' }, 'Сама система обновляется в Настройках → Обновления.'));
  }
  installed() {
    const apps = sys.apps.all().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const row = (a) => h('div', { class: 'tm-li' }, h('span', { class: 'as-ico sm', html: appIcon(a.icon) }),
      h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', {}, a.name), h('div', { class: 'xs muted ellipsis' }, `${a.builtin ? 'Nimbus' : a.developer} · ${a.version || ''}${a.source === 'local' ? ' · из папки' : ''}`)),
      h('button', { class: 'btn sm', onclick: () => sys.apps.launch(a.id) }, 'Открыть'),
      a.removable ? h('button', { class: 'btn sm danger', onclick: () => this.remove({ ...a, builtinEntry: a.builtin }) }, 'Удалить') : h('span', { class: 'xs muted as-sys' }, 'Системное'));
    fill(this.body, h('div', { class: 'as-row' }, h('h2', { class: 'as-h grow' }, `Установлено: ${apps.length}`), h('button', { class: 'btn sm', onclick: () => this.fromFolder() }, sym('folder-open'), 'Из папки…')),
      h('div', { class: 'tm-list' }, apps.map(row)));
  }
  async fromFolder() {
    const dir = await chooseFolder({ title: 'Папка приложения (с manifest.json)' });
    if (!dir) return;
    try { const a = await sys.apps.installFromFolder(dir); sys.shell.toast(`«${a.name}» установлено`, { title: 'App Store', icon: 'download' }); }
    catch (x) { sys.shell.toastError(x); }
  }
  openPage(id) {
    const e = this.entries.find((x) => x.id === id) || (sys.apps.get(id) && { ...sys.apps.get(id), builtinEntry: sys.apps.get(id).builtin });
    if (!e) return this.show('discover');
    this.page = id; this.back.hidden = false;
    for (const b of this.seg.children) b.classList.remove('on');
    this.win.setTitle(e.name);
    const inst = sys.apps.get(id);
    const removable = inst && !sys.apps.isHidden(id) && inst.removable;
    const perms = e.permissions || [];
    const info = [['Разработчик', e.developer || '—'], ['Версия', e.version || '—'], ['Категория', CATS[e.category] || '—'], ['Открывает файлы', (e.handles || []).length ? e.handles.map((x) => '.' + x).join(', ') : '—']];
    fill(this.body, h('div', { class: 'as-page' },
      h('div', { class: 'as-phead' }, this.icon(e, 'as-ico xl'), h('div', { class: 'as-meta' }, h('h1', {}, e.name), h('span', { class: 'muted' }, e.desc || ''),
        h('div', { class: 'as-row' }, this.action(e, true), removable ? h('button', { class: 'btn sm danger', onclick: () => this.remove(e) }, 'Удалить') : null))),
      h('p', { class: 'as-about' }, e.about || e.desc || ''),
      h('h3', {}, 'Конфиденциальность'),
      perms.length ? h('div', { class: 'tm-list' }, perms.map((p) => h('div', { class: 'tm-li' }, h('span', { class: 'as-perm', style: { background: PERMS[p]?.color } }, sym(PERMS[p]?.icon || 'shield')), h('div', { class: 'grow' }, h('b', {}, PERMS[p]?.name || p), h('div', { class: 'small muted' }, PERMS[p]?.desc || '')),
        inst && !inst.builtin ? h('span', { class: 'xs muted' }, { granted: 'разрешено', denied: 'запрещено', ask: 'спросит' }[sys.perms.status(id, p)]) : null)))
        : h('p', { class: 'small muted' }, e.builtinEntry ? 'Встроенное приложение Nimbus.' : 'Приложению не нужны разрешения: оно работает в изолированной песочнице и видит только свои данные и файлы, которые вы откроете в нём сами.'),
      h('h3', {}, 'Информация'),
      h('div', { class: 'si-table' }, info.map(([k, v]) => h('div', { class: 'si-row' }, h('span', { class: 'si-k' }, k), h('span', { class: 'si-v' }, v))))));
    this.body.scrollTop = 0;
  }
}

export default { window: {}, async main(ctx) { ctx.store = new Store(ctx); }, onArgs(ctx, a) { if (a?.app) ctx.store?.load().then(() => ctx.store.openPage(a.app)); } };
