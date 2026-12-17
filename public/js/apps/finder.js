// Finder: tabs, four views (icons, list, columns, gallery), sidebar with favorites, locations and tags,
// search with filters, preview pane, Quick Look, path bar, operation history with undo, Trash with Put Back.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, pt, rect, isSecondary, onLongPress, fmtDate, fill } from '../ui/dom.js';
import { menu, contextMenu, popover, prompt, confirmBox, dialog, searchField } from '../ui/components.js';
import { fileIcon, folderIcon, thumbnail, hydrateIcons, TRASH } from '../ui/icons.js';
import { join, dirname, basename, normPath, isInside, humanSize, countWord, debounce, ext } from '../core/util.js';
import { DISPLAY } from '../core/vfs.js';
import { kindOf, isTextual } from '../filetypes.js';
import { fileMenu, newFolder, newFile, TEMPLATES, TAGS, tagColor, getInfo, trashItems, emptyTrash, compress } from '../shell/fileops.js';
import { dragFiles, acceptExternal, importFiles, pickFiles, swallowClick } from '../shell/dnd.js';
import { quickLook } from '../shell/quicklook.js';

const VIEWS = [['icons', 'layout-grid', 'Значки'], ['list', 'list', 'Список'], ['columns', 'columns-3', 'Колонки'], ['gallery', 'image', 'Галерея']];
const KINDS = [['', 'Все'], ['dir', 'Папки'], ['text', 'Документы'], ['image', 'Изображения'], ['audio', 'Музыка'], ['video', 'Видео'], ['archive', 'Архивы'], ['code', 'Код'], ['pdf', 'PDF']];
const SORTS = [['name', 'Имя'], ['mtime', 'Дата изменения'], ['size', 'Размер'], ['kind', 'Тип']];

class Finder {
  constructor(ctx) {
    this.ctx = ctx;
    this.tabs = [];
    this.tab = null;
    this.items = [];
    this.lastClick = { t: 0, path: null };
    const s = sys.settings;
    this.showPreview = s.get('finder.preview');
    this.win = ctx.openWindow({ title: 'Finder', width: 940, height: 580, chrome: 'overlay', minWidth: 460, minHeight: 300 });
    this.win.finder = this;
    this.win.menus = () => this.menus();
    this.win.sessionArgs = () => ({ path: this.tab.path });
    this.build();
    const a = ctx.args || {};
    this.newTab(this.expand(a.path || s.get('finder.startPath')), a.select);
    const reload = debounce(() => this.load(), 120);
    ctx.proc.on(sys.bus.on('fs', (e) => { if (!this.tab.search && [e.path, e.to, e.from].some((x) => x && (dirname(x) === this.tab.path || x === this.tab.path || this.tab.view === 'columns' && isInside(this.tab.path, dirname(x))))) reload(); }));
    ctx.proc.on(sys.bus.on('trash', () => { this.renderSidebar(); if (this.isTrash()) reload(); }));
    ctx.proc.on(sys.bus.on('clipboard', () => this.renderItems()));
    ctx.proc.on(sys.bus.on('mount', () => this.renderSidebar()));
    ctx.proc.on(sys.settings.on('finder.*', () => { this.renderChrome(); this.load(); }));
  }
  expand(p) {
    const home = sys.fs.home();
    if (!p || p === '~') return home;
    if (p.startsWith('~/')) return normPath(home + p.slice(1));
    return p;
  }
  get view() { return this.tab.search ? (this.tab.view === 'columns' || this.tab.view === 'gallery' ? 'list' : this.tab.view) : this.tab.view; }
  isTrash(p = this.tab.path) { return p === sys.fs.trashDir(); }
  displayName(p) {
    if (p === 'recents:') return 'Недавние';
    if (p.startsWith('tag:')) return TAGS.find((t) => t[0] === p.slice(4))?.[2] || 'Метка';
    if (p === '/') return sys.fs.mountOf('/').name || 'Nimbus HD';
    if (p === sys.fs.home()) return sys.users.current?.name || basename(p);
    const m = sys.fs.mounts.find((x) => x.point === p);
    if (m?.name && m.point !== '/') return m.name;
    const b = basename(p);
    return dirname(p) === sys.fs.home() || p === '/Applications' || dirname(p) === '/' ? DISPLAY[b] || b : b;
  }

  // ---------------------------------------------------------------- layout
  build() {
    const w = this.win;
    this.sidebar = h('nav', { class: 'sidebar fd-side drag-region', 'aria-label': 'Боковая панель' });
    this.back = h('button', { class: 'tb', 'aria-label': 'Назад', 'data-tip': 'Назад', html: svgSym('chevron-left'), onclick: () => this.go(-1) });
    this.fwd = h('button', { class: 'tb', 'aria-label': 'Вперёд', 'data-tip': 'Вперёд', html: svgSym('chevron-right'), onclick: () => this.go(1) });
    this.titleEl = h('div', { class: 'at-title grow' });
    this.viewSeg = h('div', { class: 'tb-group fd-views' }, VIEWS.map(([v, icon, label]) => h('button', { class: 'tb', dataset: { v }, 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: () => this.setView(v) })));
    this.search = searchField('Поиск', debounce((q) => this.doSearch(q), 250));
    this.search.classList.add('fd-search');
    this.searchInput = this.search.querySelector('input');
    this.searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { this.searchInput.value = ''; this.doSearch(''); this.content.focus(); } });
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.toolbar = h('div', { class: 'app-toolbar drag-region' },
      h('div', { class: 'tb-group' }, this.back, this.fwd), this.titleEl,
      this.viewSeg,
      tb('arrow-down-wide-narrow', 'Сортировка', (e) => menu(this.sortMenu(), this.below(e.currentTarget))),
      tb('ellipsis', 'Действия', (e) => menu(this.actionMenu(), this.below(e.currentTarget))),
      tb('upload', 'Загрузить файлы с устройства', () => this.upload()),
      tb('history', 'История операций', (e) => this.historyPopover(e.currentTarget)),
      tb('panel-right', 'Панель просмотра', () => { this.showPreview = !this.showPreview; sys.settings.set('finder.preview', this.showPreview); }),
      this.search);
    this.tabsEl = h('div', { class: 'tabs fd-tabs' });
    this.filterBar = h('div', { class: 'fd-filter' });
    this.banner = h('div', { class: 'fd-banner' });
    this.content = h('div', { class: 'fd-content', tabindex: 0 });
    this.previewEl = h('aside', { class: 'fd-preview' });
    this.pathbar = h('div', { class: 'fd-pathbar' });
    this.status = h('div', { class: 'statusbar' });
    this.main = h('div', { class: 'main' }, this.toolbar, this.tabsEl, this.filterBar, this.banner, h('div', { class: 'fd-mid' }, this.content, this.previewEl), this.pathbar, this.status);
    w.body.append(h('div', { class: 'split' }, this.sidebar, this.main));
    this.bindContent();
    this.content.addEventListener('keydown', (e) => this.key(e));
    acceptExternal(this.content, () => (this.tab.search || this.tab.path.includes(':') ? null : this.tab.path));
    w.onResize.push(() => this.main.classList.toggle('narrow', w.w < 640));
    this.main.classList.toggle('narrow', w.w < 640);
    w.onFocus.push(() => setTimeout(() => { if (!w.el.contains(document.activeElement) || document.activeElement === w.el) this.content.focus({ preventScroll: true }); }, 0));
  }
  below(el) { const r = rect(el); return { x: r.left, y: r.bottom + 4 }; }

  renderSidebar() {
    const home = sys.fs.home();
    const fav = [['recents:', 'clock', 'Недавние'], ['/Applications', 'layout-grid', 'Приложения'], [join(home, 'Desktop'), 'monitor', 'Рабочий стол'], [join(home, 'Documents'), 'file-text', 'Документы'], [join(home, 'Downloads'), 'download', 'Загрузки'],
      [join(home, 'Pictures'), 'image', 'Изображения'], [join(home, 'Music'), 'music', 'Музыка'], [join(home, 'Movies'), 'film', 'Видео'], [home, 'home', sys.users.current?.name || 'Дом']];
    const extra = (sys.settings.get('finder.favorites') || []).filter(Boolean);
    const locs = sys.fs.mounts.filter((m) => !m.virtual && m.point !== '/tmp').map((m) => [m.point, m.remote ? 'cloud' : 'hard-drive', m.name || m.point]);
    locs.push(['/tmp', 'clock', 'Временные (tmp)']);
    const item = ([p, icon, label], opts = {}) => {
      const b = h('button', { class: ['side-item', this.tab?.path === p && 'on'], dataset: p.includes(':') ? {} : { dropDir: p }, onclick: () => this.navigate(p) }, opts.html ? h('span', { class: 'fd-ti', html: opts.html }) : sym(icon), h('span', { class: 'ellipsis' }, label), opts.count ? h('span', { class: 'count' }, opts.count) : null);
      if (opts.menu) b.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, opts.menu()); });
      return b;
    };
    const trash = sys.fs.trashDir();
    sys.fs.trashIndex().then((idx) => {
      const n = Object.keys(idx).length;
      fill(this.sidebar,
        h('div', { class: 'fd-side-pad' }),
        h('div', { class: 'side-sec' }, 'Избранное'), ...fav.map((f) => item(f)),
        ...extra.map((p) => item([p, 'folder', basename(p)], { menu: () => [{ label: 'Убрать из боковой панели', action: () => sys.settings.set('finder.favorites', extra.filter((x) => x !== p)) }] })),
        h('div', { class: 'side-sec' }, 'Места'), ...locs.map((l) => item(l)),
        item([trash, 'trash-2', 'Корзина'], { html: TRASH(n > 0), count: n || null, menu: () => [{ label: 'Очистить Корзину…', disabled: !n, action: () => emptyTrash() }] }),
        h('div', { class: 'side-sec' }, 'Метки'), ...TAGS.map(([t, c, name]) => item(['tag:' + t, null, name], { html: `<i class="fd-tag" style="--c:${c}"></i>` })));
      const tdrop = this.sidebar.querySelector(`[data-drop-dir="${CSS.escape(trash)}"]`);
      if (tdrop) { delete tdrop.dataset.dropDir; tdrop.dataset.drop = 'trash'; }
    });
  }
  renderChrome() {
    const t = this.tab;
    this.back.disabled = t.idx <= 0;
    this.fwd.disabled = t.idx >= t.history.length - 1;
    const name = t.search ? `Поиск: «${t.search.q}»` : this.displayName(t.path);
    this.titleEl.textContent = name;
    this.win.setTitle(name);
    for (const b of this.viewSeg.children) { b.classList.toggle('on', b.dataset.v === this.view); b.disabled = !!t.search && (b.dataset.v === 'columns' || b.dataset.v === 'gallery'); }
    // tabs
    this.tabsEl.hidden = this.tabs.length < 2;
    this.tabsEl.replaceChildren(...this.tabs.map((x) => h('div', { class: ['tab', x === t && 'on'], role: 'tab', onclick: () => this.switchTab(x), dataset: x.path.includes(':') ? {} : { dropDir: x.path } },
      h('span', { class: 'ellipsis' }, x.search ? 'Поиск' : this.displayName(x.path)),
      h('span', { class: 'x', role: 'button', 'aria-label': 'Закрыть вкладку', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); this.closeTab(x); } }))),
      h('button', { class: 'tab-add', 'aria-label': 'Новая вкладка', html: svgSym('plus'), onclick: () => this.newTab(t.path) }));
    // search filter bar
    this.filterBar.hidden = !t.search;
    if (t.search) {
      const s = t.search;
      fill(this.filterBar, 
        h('span', { class: 'small muted' }, 'Где:'),
        h('div', { class: 'seg sm' }, [['home', 'Вся папка пользователя'], ['here', `«${this.displayName(t.path)}»`], ['root', 'Весь диск']].map(([v, l]) => h('button', { class: s.scope === v && 'on', onclick: () => { s.scope = v; this.load(); this.renderChrome(); } }, l))),
        h('span', { class: 'small muted' }, 'Тип:'),
        h('select', { class: 'select sm', onchange: (e) => { s.kind = e.target.value; this.load(); } }, KINDS.map(([v, l]) => h('option', { value: v, selected: s.kind === v }, l))),
        h('label', { class: 'row-flex small' }, h('input', { type: 'checkbox', checked: s.content, onchange: (e) => { s.content = e.target.checked; this.load(); } }), 'искать в тексте файлов'));
    }
    // trash banner
    const trash = this.isTrash() && !t.search;
    this.banner.hidden = !trash;
    if (trash) fill(this.banner, h('b', { class: 'grow' }, 'Корзина'), h('span', { class: 'small muted' }, sys.settings.get('finder.trashDays') ? `Объекты удаляются через ${sys.settings.get('finder.trashDays')} дн.` : ''), h('button', { class: 'btn sm', onclick: () => emptyTrash() }, 'Очистить'));
    this.pathbar.hidden = !sys.settings.get('finder.pathbar');
    this.status.hidden = !sys.settings.get('finder.statusbar');
    this.renderPathbar();
    this.renderSidebar();
  }
  renderPathbar() {
    const p = this.tab.path;
    if (p.includes(':')) return this.pathbar.replaceChildren(h('span', { class: 'fd-crumb' }, this.displayName(p)));
    const parts = p === '/' ? [''] : p.split('/');
    const crumbs = parts.map((_, i) => parts.slice(0, i + 1).join('/') || '/');
    this.pathbar.replaceChildren(...crumbs.flatMap((c, i) => [i ? h('span', { class: 'fd-sep', html: svgSym('chevron-right', 'sm') }) : '',
      h('button', { class: 'fd-crumb', dataset: { dropDir: c }, onclick: () => this.navigate(c) }, h('span', { class: 'fd-ci', html: c === '/' ? svgSym('hard-drive', 'sm') : folderIcon(basename(c)) }), this.displayName(c))]));
  }

  // ---------------------------------------------------------------- tabs & navigation
  newTab(path, select) {
    const t = { path, history: [path], idx: 0, view: sys.settings.get('finder.view'), sel: new Set(), search: null, anchor: null };
    if (this.tab) t.view = this.tab.view;
    this.tabs.push(t);
    this.switchTab(t, select);
  }
  switchTab(t, select) { this.tab = t; if (this.searchInput) this.searchInput.value = t.search?.q || ''; this.renderChrome(); this.load(select); }
  closeTab(t) {
    if (this.tabs.length === 1) return this.win.close();
    const i = this.tabs.indexOf(t);
    this.tabs.splice(i, 1);
    if (this.tab === t) this.switchTab(this.tabs[Math.max(0, i - 1)]); else this.renderChrome();
  }
  navigate(p, { select, push = true } = {}) {
    const t = this.tab;
    p = p.includes(':') ? p : normPath(p);
    if (t.search) { t.search = null; this.searchInput.value = ''; }
    if (push && t.history[t.idx] !== p) { t.history = t.history.slice(0, t.idx + 1); t.history.push(p); t.idx = t.history.length - 1; }
    t.path = p; t.sel.clear(); t.anchor = null;
    this.renderChrome();
    return this.load(select);
  }
  go(d) { const t = this.tab; const i = t.idx + d; if (i < 0 || i >= t.history.length) return; t.idx = i; this.navigate(t.history[i], { push: false }); }
  up() { const p = this.tab.path; if (!p.includes(':') && p !== '/') this.navigate(dirname(p), { select: basename(p) }); }
  setView(v) { this.tab.view = v; sys.settings.set('finder.view', v); this.renderChrome(); this.load(); }
  doSearch(q) {
    const t = this.tab;
    q = q.trim();
    if (!q) { if (t.search) { t.search = null; this.renderChrome(); this.load(); } return; }
    t.search = { q, scope: t.search?.scope || 'home', kind: t.search?.kind || '', content: t.search?.content ?? false };
    this.renderChrome(); this.load();
  }

  // ---------------------------------------------------------------- loading
  async load(select) {
    const t = this.tab, my = (this._seq = (this._seq || 0) + 1);
    const s = sys.settings;
    let items;
    try {
      if (t.search) {
        const root = t.search.scope === 'root' ? '/' : t.search.scope === 'here' && !t.path.includes(':') ? t.path : sys.fs.home();
        items = await sys.fs.search(t.search.q, { root, kind: t.search.kind || undefined, content: t.search.content, hidden: s.get('finder.hidden'), limit: 1000 });
      } else if (t.path === 'recents:') {
        const list = await sys.fs.recent();
        items = (await Promise.all(list.map((p) => sys.fs.stat(p).catch(() => null)))).filter(Boolean);
      } else if (t.path.startsWith('tag:')) items = await sys.fs.search('', { tag: t.path.slice(4), root: '/', hidden: true });
      else if (this.isTrash()) items = await sys.fs.trashList();
      else items = await sys.fs.list(t.path, { hidden: s.get('finder.hidden') });
      this.error = null;
    } catch (e) { items = []; this.error = e; }
    if (my !== this._seq) return;
    if (this.renaming) { this.pendingLoad = true; return; }
    this.items = this.sort(items);
    if (select) { t.sel = new Set([].concat(select).map((n) => (n.includes('/') ? n : join(t.path, n)))); }
    else t.sel = new Set([...t.sel].filter((p) => this.items.some((e) => e.path === p)));
    if (t.view === 'columns' && !t.search) await this.loadColumns();
    this.renderItems();
    if (select) this.content.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }
  sort(items) {
    const s = sys.settings, key = s.get('finder.sort'), desc = s.get('finder.sortDesc') ? -1 : 1, ff = s.get('finder.foldersFirst');
    const cmp = { name: (a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }), size: (a, b) => (a.size || 0) - (b.size || 0), mtime: (a, b) => (a.mtime || 0) - (b.mtime || 0), kind: (a, b) => (a.kindName || '').localeCompare(b.kindName || '', 'ru') || a.name.localeCompare(b.name, 'ru') };
    return [...items].sort((a, b) => (ff && a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : desc * (cmp[key] || cmp.name)(a, b)));
  }
  async loadColumns() {
    const t = this.tab;
    if (t.path.includes(':')) { this.columns = null; return; }
    const home = sys.fs.home();
    const base = isInside(t.path, home) ? home : '/';
    const chain = [base];
    if (t.path !== base) { const rest = t.path.slice(base === '/' ? 1 : base.length + 1).split('/'); for (const seg of rest) chain.push(join(chain[chain.length - 1], seg)); }
    this.columns = await Promise.all(chain.map(async (p) => ({ path: p, items: this.sort(await sys.fs.list(p, { hidden: sys.settings.get('finder.hidden') }).catch(() => [])) })));
  }

  // ---------------------------------------------------------------- rendering
  selected() { return this.items.filter((e) => this.tab.sel.has(e.path)); }
  label(e) {
    if (e.type === 'dir') return (dirname(e.path) === sys.fs.home() || dirname(e.path) === '/') && DISPLAY[e.name] ? DISPLAY[e.name] : e.name;
    return sys.settings.get('finder.extensions') ? e.name : e.name.replace(/\.[^.]+$/, '') || e.name;
  }
  renderItems() {
    const t = this.tab, v = this.view;
    const cut = sys.clipboard.files?.op === 'cut' ? new Set(sys.clipboard.files.paths) : new Set();
    this.content.className = `fd-content v-${v}`;
    this.cut = cut;
    if (this.error) {
      this.content.replaceChildren(h('div', { class: 'empty' }, sym(this.error.code === 'EACCES' ? 'lock' : 'circle-alert'), h('b', {}, this.error.code === 'EACCES' ? 'Нет доступа к этой папке' : 'Не удалось открыть папку'), h('span', { class: 'small' }, this.error.message),
        this.error.code === 'EACCES' ? h('button', { class: 'btn sm', onclick: () => sys.users.withAdmin(() => this.load(), 'Просмотр защищённой папки').catch(() => {}) }, 'Открыть с правами администратора') : null));
    } else if (v === 'columns' && this.columns) this.renderColumns();
    else if (!this.items.length) this.content.replaceChildren(h('div', { class: 'empty' }, sym(t.search ? 'search' : this.isTrash() ? 'trash-2' : 'folder-open'), h('span', {}, t.search ? 'Ничего не найдено' : this.isTrash() ? 'Корзина пуста' : 'Папка пуста')));
    else if (v === 'list') this.renderList();
    else if (v === 'gallery') this.renderGallery();
    else this.renderIcons();
    hydrateIcons(this.content);
    this.renderPreview();
    this.renderStatus();
  }
  itemAttrs(e) { return { class: ['fd-item', this.tab.sel.has(e.path) && 'sel', this.cut.has(e.path) && 'cut'], dataset: { path: e.path, ...(e.type === 'dir' && !e.readonly ? { dropDir: e.path } : {}) }, title: e.name, draggable: 'false' }; }
  tagDots(e) { return e.tags?.length ? h('span', { class: 'tag-dots' }, e.tags.map((x) => h('i', { style: { '--c': tagColor(x) } }))) : null; }
  iconEl(e, size) {
    const el = h('div', { class: 'fd-ico', html: fileIcon(e) });
    if (kindOf(e.name) === 'image' && e.type === 'file') thumbnail(e, size).then((u) => { if (u && el.isConnected) el.replaceChildren(h('img', { class: 'thumb', src: u, alt: '', draggable: 'false' })); }).catch(() => {});
    return el;
  }
  renderIcons() {
    this.content.replaceChildren(h('div', { class: 'fd-grid' }, this.items.map((e) => { const el = h('div', this.itemAttrs(e), this.iconEl(e, 128), h('div', { class: 'fd-name' }, this.label(e), this.tagDots(e))); el.entry = e; return el; })));
  }
  renderList() {
    const s = sys.settings, key = s.get('finder.sort'), desc = s.get('finder.sortDesc');
    const trash = this.isTrash(), search = !!this.tab.search;
    const cols = [['name', 'Имя'], ...(search ? [['where', 'Папка']] : []), ...(trash ? [['from', 'Откуда']] : []), ['mtime', trash ? 'Удалён' : 'Изменён'], ['size', 'Размер'], ['kind', 'Тип']];
    const head = h('div', { class: 'fd-row fd-head' }, cols.map(([k, l]) => h('button', { class: ['fd-c', 'c-' + k, key === k && 'on'], onclick: () => { if (!SORTS.some((x) => x[0] === k)) return; if (key === k) s.set('finder.sortDesc', !desc); else s.set('finder.sort', k); } }, l, key === k ? sym(desc ? 'chevron-down' : 'chevron-up', 'sm') : null)));
    const home = sys.fs.home();
    const rows = this.items.map((e) => {
      const el = h('div', { ...this.itemAttrs(e), class: [...this.itemAttrs(e).class, 'fd-row'] },
        h('div', { class: 'fd-c c-name' }, this.iconEl(e, 40), h('span', { class: 'ellipsis' }, this.label(e)), this.tagDots(e)),
        search ? h('div', { class: 'fd-c c-where ellipsis muted' }, dirname(e.path).replace(home, '~')) : null,
        trash ? h('div', { class: 'fd-c c-from ellipsis muted' }, e.from ? dirname(e.from).replace(home, '~') : '—') : null,
        h('div', { class: 'fd-c c-mtime muted' }, fmtDate(trash ? e.deleted : e.mtime)),
        h('div', { class: 'fd-c c-size muted num' }, e.type === 'dir' ? '—' : humanSize(e.size)),
        h('div', { class: 'fd-c c-kind muted ellipsis' }, e.kindName));
      el.entry = e;
      return el;
    });
    this.content.replaceChildren(h('div', { class: ['fd-list', (search || trash) && 'wide'] }, head, ...rows));
  }
  renderColumns() {
    const t = this.tab;
    const cols = this.columns.map((c, i) => {
      const next = this.columns[i + 1]?.path;
      const col = h('div', { class: 'fd-col', dataset: { dropDir: c.path } }, c.items.map((e) => {
        const isCur = i === this.columns.length - 1;
        const el = h('div', { ...this.itemAttrs(e), class: [...this.itemAttrs(e).class, 'fd-ci-row', e.path === next && 'open', isCur && t.sel.has(e.path) && 'sel'] },
          h('span', { class: 'fd-ico sm', html: fileIcon(e) }), h('span', { class: 'ellipsis grow' }, this.label(e)), this.tagDots(e), e.type === 'dir' ? sym('chevron-right', 'sm') : null);
        el.entry = e; el.col = i;
        return el;
      }));
      if (!c.items.length) col.append(h('div', { class: 'xs faint', style: { padding: '10px' } }, 'Пусто'));
      return col;
    });
    const sel = this.selected();
    if (sel.length === 1 && sel[0].type === 'file') cols.push(h('div', { class: 'fd-col fd-colprev' }, this.previewCard(sel[0])));
    this.content.replaceChildren(h('div', { class: 'fd-cols' }, cols));
    requestAnimationFrame(() => { const c = this.content.querySelector('.fd-cols'); if (c) c.scrollLeft = c.scrollWidth; });
  }
  renderGallery() {
    const sel = this.selected()[0] || this.items[0];
    if (sel && !this.tab.sel.size) this.tab.sel.add(sel.path);
    const stage = h('div', { class: 'fd-stage' });
    if (sel) this.fillStage(stage, sel);
    const strip = h('div', { class: 'fd-strip' }, this.items.map((e) => { const el = h('div', this.itemAttrs(e), this.iconEl(e, 96)); el.entry = e; return el; }));
    this.content.replaceChildren(h('div', { class: 'fd-gallery' }, stage, sel ? h('div', { class: 'fd-stage-name' }, h('b', {}, sel.name), h('span', { class: 'xs muted' }, `${sel.kindName}${sel.type === 'file' ? ' · ' + humanSize(sel.size) : ''}`)) : null, strip));
    requestAnimationFrame(() => strip.querySelector('.sel')?.scrollIntoView({ inline: 'center', block: 'nearest' }));
  }
  async fillStage(stage, e) {
    const k = kindOf(e.name);
    stage.replaceChildren(h('div', { class: 'fd-stage-ico', html: fileIcon(e) }));
    if (e.type !== 'file') return;
    if (k === 'image') { const u = await thumbnail(e, 900).catch(() => null); if (u) stage.replaceChildren(h('img', { src: u, alt: e.name })); }
    else if (k === 'video') { const u = await sys.fs.url(e.path).catch(() => null); if (u) stage.replaceChildren(h('video', { src: u, controls: true, playsinline: true, preload: 'metadata' })); }
    else if (isTextual(e.name) && e.size < 2e5) { const txt = await sys.fs.readText(e.path).catch(() => ''); stage.replaceChildren(h('pre', { class: 'fd-stage-text' }, txt.slice(0, 4000))); }
  }
  previewCard(e) {
    const icon = h('div', { class: 'fd-pv-ico' });
    this.fillStage(icon, e);
    const kv = (k, v) => v ? h('div', { class: 'fd-pv-kv' }, h('span', { class: 'muted' }, k), h('span', {}, v)) : null;
    return h('div', { class: 'fd-pv' }, icon, h('b', { class: 'fd-pv-name' }, e.name), h('span', { class: 'xs muted' }, `${e.kindName}${e.type === 'file' ? ' · ' + humanSize(e.size) : ''}`),
      h('div', { class: 'fd-pv-info' }, kv('Создан', fmtDate(e.ctime)), kv('Изменён', fmtDate(e.mtime)), kv('Владелец', e.owner), e.from ? kv('Откуда', dirname(e.from)) : null,
        e.tags?.length ? kv('Метки', h('span', { class: 'tag-dots' }, e.tags.map((x) => h('i', { style: { '--c': tagColor(x) } })))) : null),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn sm', onclick: () => this.openEntries([e]) }, 'Открыть'), h('button', { class: 'btn sm plain', onclick: () => getInfo(e.path) }, 'Свойства…')));
  }
  renderPreview() {
    const on = this.showPreview && this.view !== 'columns' && this.view !== 'gallery';
    this.previewEl.hidden = !on;
    if (!on) return;
    const sel = this.selected();
    if (sel.length === 1) this.previewEl.replaceChildren(this.previewCard(sel[0]));
    else if (sel.length > 1) this.previewEl.replaceChildren(h('div', { class: 'fd-pv' }, h('div', { class: 'fd-pv-ico', html: fileIcon(sel[0]) }), h('b', {}, countWord(sel.length, 'объект', 'объекта', 'объектов')), h('span', { class: 'xs muted' }, humanSize(sel.reduce((s, e) => s + (e.size || 0), 0)))));
    else this.previewEl.replaceChildren(h('div', { class: 'fd-pv faint small' }, 'Выберите объект для просмотра'));
  }
  async renderStatus() {
    const n = this.items.length, s = this.tab.sel.size;
    const parts = [countWord(n, 'объект', 'объекта', 'объектов')];
    if (s) parts.push(`выбрано ${s}`);
    this.status.textContent = parts.join(', ');
    if (!this.tab.path.includes(':')) {
      const m = sys.fs.mountOf(this.tab.path);
      const u = await m.backend.usage?.().catch(() => null);
      if (u?.quota) this.status.textContent = parts.join(', ') + ` · свободно ${humanSize(Math.max(0, u.quota - u.used))}`;
      if (m.readonly) this.status.textContent += ' · только чтение';
    }
  }
  select(paths, { add = false } = {}) {
    const t = this.tab;
    if (!add) t.sel.clear();
    for (const p of paths) t.sel.add(p);
    for (const el of this.content.querySelectorAll('[data-path]')) el.classList.toggle('sel', t.sel.has(el.dataset.path) && (this.view !== 'columns' || el.col === this.columns?.length - 1 || !el.col && el.col !== 0));
    if (this.view === 'gallery' || this.view === 'columns') this.renderItems();
    else { this.renderPreview(); this.renderStatus(); }
  }

  // ---------------------------------------------------------------- interaction
  bindContent() {
    const C = this.content;
    C.addEventListener('pointerdown', (e) => {
      if (isSecondary(e)) return;
      const it = e.target.closest('[data-path]');
      if (!it || !it.entry) {
        if (e.target.closest('.fd-head, .fd-stage, .fd-pv, button, video')) return;
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey) this.select([]);
        if (e.pointerType === 'mouse' && (this.view === 'icons' || this.view === 'list')) this.rubber(e);
        return;
      }
      const en = it.entry, t = this.tab;
      if (this.view === 'columns' && it.col != null && it.col < this.columns.length - 1 || this.view === 'columns' && en.type === 'dir' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        // columns: clicking a folder opens it as the next column; clicking in an earlier column trims the chain
        if (en.type === 'dir') { this.navigate(en.path); return; }
        this.navigate(dirname(en.path), { select: en.name }); return;
      }
      if (e.metaKey || e.ctrlKey) { t.sel.has(en.path) ? t.sel.delete(en.path) : t.sel.add(en.path); t.anchor = en.path; this.select([...t.sel]); return; }
      if (e.shiftKey && t.anchor) {
        const a = this.items.findIndex((x) => x.path === t.anchor), b = this.items.findIndex((x) => x.path === en.path);
        this.select(this.items.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.path)); return;
      }
      const now = Date.now();
      const was = t.sel.has(en.path) && t.sel.size === 1;
      const dbl = this.lastClick.path === en.path && now - this.lastClick.t < sys.settings.get('input.doubleClick');
      this.lastClick = { t: now, path: en.path };
      if (dbl || (e.pointerType === 'touch' && was && now - (this.lastTouchSel || 0) > 350)) { this.lastClick = { t: 0, path: null }; this.openEntries(this.selected().length > 1 ? this.selected() : [en]); return; }
      if (!t.sel.has(en.path)) { t.anchor = en.path; this.select([en.path]); if (e.pointerType === 'touch') this.lastTouchSel = now; }
      if (e.pointerType !== 'touch' && !en.readonly) dragFiles(e, this.selected(), { onDrop: (ev, target) => (target && target.closest('.fd-content') === C && target.dataset.dropDir === this.tab.path) || null });
    });
    const ctx = (e) => {
      const it = e.target.closest('[data-path]');
      if (it?.entry) {
        if (!this.tab.sel.has(it.entry.path)) this.select([it.entry.path]);
        contextMenu(e, this.itemMenu());
      } else contextMenu(e, this.bgMenu());
    };
    C.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!C.dataset.longpress) ctx(e); });
    onLongPress(C, ctx);
  }
  rubber(e) {
    const C = this.content, box = rect(C), p0 = pt(e);
    const base = new Set(e.shiftKey || e.metaKey || e.ctrlKey ? this.tab.sel : []);
    let band = null;
    const els = [...C.querySelectorAll('[data-path]')].map((el) => ({ el, r: rect(el) }));
    const mv = (ev) => {
      const p = pt(ev);
      if (!band && Math.hypot(p.x - p0.x, p.y - p0.y) < 5) return;
      if (!band) { band = h('div', { class: 'fd-band' }); C.append(band); }
      const x = Math.min(p.x, p0.x), y = Math.min(p.y, p0.y), w = Math.abs(p.x - p0.x), hh = Math.abs(p.y - p0.y);
      Object.assign(band.style, { left: x - box.left + C.scrollLeft + 'px', top: y - box.top + C.scrollTop + 'px', width: w + 'px', height: hh + 'px' });
      const hit = new Set(base);
      for (const { el, r } of els) if (r.left < x + w && r.right > x && r.top < y + hh && r.bottom > y) hit.add(el.dataset.path);
      this.tab.sel = hit;
      for (const { el } of els) el.classList.toggle('sel', hit.has(el.dataset.path));
    };
    const upf = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', upf); if (band) { band.remove(); swallowClick(); this.renderPreview(); this.renderStatus(); } };
    addEventListener('pointermove', mv); addEventListener('pointerup', upf);
  }
  openEntries(list) {
    for (const e of list) {
      if (this.isTrash()) { getInfo(e.path); continue; }
      if (e.type === 'dir' && !e.app) { if (list.length === 1) this.navigate(e.path); else sys.apps.launch('finder', { path: e.path }); }
      else sys.apps.open(e.path).catch((x) => sys.shell.toastError(x));
    }
  }
  key(e) {
    if (e.target !== this.content) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key, sel = this.selected();
    const run = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (k === ' ' && sel.length) return run(() => { const i = this.items.indexOf(sel[0]); quickLook(this.items, Math.max(0, i), { onIndex: (j) => this.select([this.items[j].path]) }); });
    if (k === 'Enter' && sel.length) return run(() => this.openEntries(sel));
    if (k === 'F2' && sel.length === 1) return run(() => this.rename(sel[0]));
    if ((mod && k === 'Backspace') || k === 'Delete') return run(() => this.trash());
    if (mod && k === 'ArrowUp') return run(() => this.up());
    if (mod && k === 'ArrowDown' && sel.length) return run(() => this.openEntries(sel));
    if (mod && (k === '[' || k === 'ArrowLeft' && e.altKey)) return run(() => this.go(-1));
    if (mod && (k === ']' || k === 'ArrowRight' && e.altKey)) return run(() => this.go(1));
    if (mod && /^[1-4]$/.test(k)) return run(() => this.setView(VIEWS[k - 1][0]));
    if (mod && !e.shiftKey && !e.altKey) {
      const l = k.toLowerCase();
      const map = { a: () => this.select(this.items.map((x) => x.path)), c: () => this.copy(), x: () => this.cutSel(), v: () => this.paste(), d: () => this.duplicate(), i: () => sel.slice(0, 5).forEach((x) => getInfo(x.path)), z: () => this.undo(), f: () => this.searchInput.focus(), t: () => this.newTab(this.tab.path), o: () => this.openEntries(sel), n: () => sys.apps.launch('finder', { path: this.tab.path }) };
      if (map[l] && !(l === 'o' && !sel.length)) return run(map[l]);
    }
    if (mod && e.shiftKey) {
      const l = k.toLowerCase(), home = sys.fs.home();
      const map = { n: () => this.newFolder(), h: () => this.navigate(home), d: () => this.navigate(join(home, 'Desktop')), o: () => this.navigate(join(home, 'Documents')), l: () => this.navigate(join(home, 'Downloads')), a: () => this.navigate('/Applications'), g: () => this.goTo(), '.': () => sys.settings.set('finder.hidden', !sys.settings.get('finder.hidden')), '>': () => sys.settings.set('finder.hidden', !sys.settings.get('finder.hidden')) };
      if (map[l]) return run(map[l]);
    }
    if (k === 'Backspace' && !mod) return run(() => this.go(-1));
    if (k.startsWith('Arrow') && this.items.length) return run(() => this.arrow(k, e.shiftKey));
    if (k.length === 1 && !mod && /\S/.test(k)) {
      clearTimeout(this._tt); this._typed = (this._typed || '') + k.toLowerCase();
      this._tt = setTimeout(() => { this._typed = ''; }, 800);
      const hit = this.items.find((x) => x.name.toLowerCase().startsWith(this._typed));
      if (hit) { e.preventDefault(); this.select([hit.path]); this.content.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }
    }
  }
  arrow(k, extend) {
    const items = this.view === 'columns' ? this.columns?.[this.columns.length - 1]?.items || this.items : this.items;
    const cur = items.findIndex((x) => this.tab.sel.has(x.path));
    if (this.view === 'columns') {
      if (k === 'ArrowLeft') return this.up();
      if (k === 'ArrowRight') { const s = items[cur]; if (s?.type === 'dir') this.navigate(s.path); return; }
    }
    let per = 1;
    if (this.view === 'icons') { const els = [...this.content.querySelectorAll('.fd-item')]; const top = els[0]?.offsetTop; per = Math.max(1, els.filter((x) => x.offsetTop === top).length); }
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: this.view === 'icons' ? per : 1, ArrowUp: this.view === 'icons' ? -per : -1 }[k];
    if ((this.view === 'list' || this.view === 'columns') && (k === 'ArrowLeft' || k === 'ArrowRight')) return;
    const i = Math.max(0, Math.min(items.length - 1, cur < 0 ? 0 : cur + d));
    this.tab.anchor ||= items[i].path;
    if (extend) { const a = items.findIndex((x) => x.path === this.tab.anchor); this.select(items.slice(Math.min(a, i), Math.max(a, i) + 1).map((x) => x.path)); }
    else { this.tab.anchor = items[i].path; this.select([items[i].path]); }
    this.content.querySelector(`[data-path="${CSS.escape(items[i].path)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------------------------------------------------------------- actions
  canWrite() { const p = this.tab.path; return !p.includes(':') && !this.isTrash() && !sys.fs.mountOf(p).readonly && !this.tab.search; }
  async newFolder() {
    try { const p = await newFolder(this.tab.path); await this.load(basename(p)); this.rename(this.items.find((x) => x.path === p)); } catch (x) { sys.shell.toastError(x); }
  }
  async newFile(type) { try { const p = await newFile(this.tab.path, type); await this.load(basename(p)); this.rename(this.items.find((x) => x.path === p)); } catch (x) { sys.shell.toastError(x); } }
  rename(e) {
    if (!e || e.readonly) return;
    const el = this.content.querySelector(`[data-path="${CSS.escape(e.path)}"]`);
    const nameEl = el?.querySelector('.fd-name, .c-name .ellipsis, .fd-ci-row .ellipsis');
    if (!nameEl) return;
    const input = h('input', { class: 'rename-box', value: e.name, spellcheck: 'false', autocapitalize: 'off' });
    this.renaming = true;
    let done = false;
    const finish = async (ok) => {
      if (done) return;
      done = true; this.renaming = false;
      input.remove(); nameEl.hidden = false;
      let sel;
      if (ok && input.value.trim() && input.value !== e.name) {
        try { sel = (await sys.fs.rename(e.path, input.value.trim())).name; } catch (x) { sys.shell.toastError(x); }
      }
      if (sel || this.pendingLoad) { this.pendingLoad = false; await this.load(sel || undefined); }
      this.content.focus();
    };
    input.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true), { once: true });
    input.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    nameEl.hidden = true;
    nameEl.after(input);
    input.focus();
    const dot = e.type === 'file' ? e.name.lastIndexOf('.') : -1;
    input.setSelectionRange(0, dot > 0 ? dot : e.name.length);
  }
  copy() { const s = this.selected(); if (s.length) sys.clipboard.setFiles(s.map((x) => x.path), 'copy'); }
  cutSel() { const s = this.selected().filter((x) => !x.readonly); if (s.length) sys.clipboard.setFiles(s.map((x) => x.path), 'cut'); }
  async paste() {
    if (!this.canWrite()) return;
    try { const out = await sys.clipboard.pasteFiles(this.tab.path); await this.load(out.map((p) => basename(p))); } catch (x) { sys.shell.toastError(x); }
  }
  async duplicate() {
    const out = [];
    for (const e of this.selected()) {
      try { const to = await sys.fs.freeName(dirname(e.path), e.name.replace(/(\.[^.]+)?$/, (m) => ' копия' + m)); out.push((await sys.fs.copy(e.path, to)).path); } catch (x) { sys.shell.toastError(x); }
    }
    if (out.length) this.load(out.map(basename));
  }
  async trash() {
    const s = this.selected();
    if (!s.length) return;
    if (this.isTrash()) { if (await confirmBox('Удалить навсегда?', `${countWord(s.length, 'объект', 'объекта', 'объектов')} будет удалено без возможности восстановления.`, { ok: 'Удалить', danger: true })) for (const e of s) await sys.fs.remove(e.path).catch((x) => sys.shell.toastError(x)); return; }
    trashItems(s.map((x) => x.path)).catch((x) => sys.shell.toastError(x));
  }
  async undo() {
    try { const h0 = await sys.fs.undo(); sys.notify.post({ app: 'finder', title: h0 ? 'Отменено' : 'Нечего отменять', body: h0 ? opName(h0) : '', transient: true, sound: false, timeout: 2500 }); } catch (x) { sys.shell.toastError(x); }
  }
  async goTo() {
    const p = await prompt('Перейти к папке', { value: this.tab.path.includes(':') ? sys.fs.home() : this.tab.path, placeholder: '~/Documents', ok: 'Перейти' });
    if (!p) return;
    const target = this.expand(p.trim());
    try { const st = await sys.fs.stat(target); if (st.type === 'dir') this.navigate(target); else this.navigate(dirname(target), { select: st.name }); } catch (x) { sys.shell.toastError(x); }
  }
  async upload() {
    if (!this.canWrite()) return sys.shell.toastError(new Error('Сюда нельзя загрузить файлы — откройте обычную папку.'));
    const files = await pickFiles();
    if (!files.length) return;
    const out = await importFiles(files, this.tab.path).catch((x) => { sys.shell.toastError(x); return []; });
    this.load((out || []).map(basename));
  }
  async download(e) {
    // "Download" hands a copy of the file to the device (Files app on iPad, Downloads elsewhere).
    try {
      let blob = await sys.fs.read(e.path), name = e.name;
      if (e.type === 'dir') { const zip = await compress([e.path]); blob = await sys.fs.read(zip); name = basename(zip); await sys.fs.remove(zip); }
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (x) { sys.shell.toastError(x); }
  }
  async moveTo(copy) {
    const s = this.selected();
    if (!s.length) return;
    const dest = await pickFolder(copy ? 'Скопировать в…' : 'Переместить в…', this.tab.path.includes(':') ? sys.fs.home() : this.tab.path);
    if (!dest) return;
    for (const e of s) {
      try { const to = await sys.fs.freeName(dest, e.name); copy || sys.fs.mountOf(e.path) !== sys.fs.mountOf(dest) ? await sys.fs.copy(e.path, to) : await sys.fs.move(e.path, to); } catch (x) { sys.shell.toastError(x); }
    }
  }
  async share(e) {
    try {
      const blob = await sys.fs.read(e.path);
      const file = new File([blob], e.name, { type: e.mime || blob.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: e.name });
      else { await this.download(e); }
    } catch (x) { if (x.name !== 'AbortError') sys.shell.toastError(x); }
  }

  // ---------------------------------------------------------------- menus
  itemMenu() {
    const s = this.selected(), one = s.length === 1 ? s[0] : null;
    const base = fileMenu(s, { dir: this.tab.path, inTrash: this.isTrash(), onRename: (e) => this.rename(e), onChange: () => this.load() });
    if (this.isTrash()) return base;
    const extra = [
      { divider: true },
      { label: 'Быстрый просмотр', icon: 'eye', shortcut: 'Space', action: () => quickLook(s, 0) },
      one?.type === 'dir' ? { label: 'Открыть в новой вкладке', icon: 'plus', action: () => this.newTab(one.path) } : null,
      one?.type === 'dir' ? { label: 'Добавить в боковую панель', icon: 'star', action: () => sys.settings.set('finder.favorites', [...new Set([...(sys.settings.get('finder.favorites') || []), one.path])]) } : null,
      this.tab.search || this.tab.path.includes(':') ? { label: 'Показать в папке', icon: 'folder-open', hidden: !one, action: () => this.navigate(dirname(one.path), { select: one.name }) } : null,
      { label: 'Переместить в…', icon: 'folder-input', hidden: s.some((e) => e.readonly), action: () => this.moveTo(false) },
      { label: 'Скопировать в…', icon: 'copy', action: () => this.moveTo(true) },
      { label: 'Дублировать', icon: 'files', shortcut: 'Mod+D', hidden: s.some((e) => e.readonly), action: () => this.duplicate() },
      { label: 'Скачать на устройство', icon: 'download', hidden: !one, action: () => this.download(one) },
      navigator.share && one?.type === 'file' ? { label: 'Поделиться…', icon: 'share', action: () => this.share(one) } : null,
      { label: 'Скопировать путь', icon: 'link', action: () => sys.clipboard.copyText(s.map((e) => e.path).join('\n')) },
    ];
    return [...base, ...extra];
  }
  bgMenu() {
    const w = this.canWrite();
    return [
      { label: 'Новая папка', icon: 'folder-plus', shortcut: 'Mod+Shift+N', disabled: !w, action: () => this.newFolder() },
      { label: 'Новый документ', icon: 'file-plus', disabled: !w, items: Object.entries(TEMPLATES).map(([k, [n]]) => ({ label: `${n} (.${k})`, action: () => this.newFile(k) })) },
      { label: 'Вставить', icon: 'clipboard-paste', shortcut: 'Mod+V', disabled: !w || !sys.clipboard.files, action: () => this.paste() },
      { label: 'Загрузить файлы…', icon: 'upload', disabled: !w, action: () => this.upload() },
      { divider: true },
      { label: 'Вид', items: VIEWS.map(([v, , l]) => ({ label: l, checked: this.view === v, action: () => this.setView(v) })) },
      { label: 'Сортировка', items: this.sortMenu() },
      { label: 'Показывать скрытые файлы', checked: sys.settings.get('finder.hidden'), shortcut: 'Mod+Shift+.', action: () => sys.settings.set('finder.hidden', !sys.settings.get('finder.hidden')) },
      { divider: true },
      { label: 'Открыть в Терминале', icon: 'square-terminal', hidden: this.tab.path.includes(':'), action: () => sys.apps.launch('terminal', { cwd: this.tab.path }) },
      { label: 'Свойства папки', icon: 'info', hidden: this.tab.path.includes(':'), action: () => getInfo(this.tab.path) },
    ];
  }
  sortMenu() {
    const s = sys.settings;
    return [...SORTS.map(([k, l]) => ({ label: l, checked: s.get('finder.sort') === k, action: () => s.set('finder.sort', k) })), { divider: true },
      { label: 'По возрастанию', checked: !s.get('finder.sortDesc'), action: () => s.set('finder.sortDesc', false) }, { label: 'По убыванию', checked: s.get('finder.sortDesc'), action: () => s.set('finder.sortDesc', true) },
      { divider: true }, { label: 'Папки сверху', checked: s.get('finder.foldersFirst'), action: () => s.set('finder.foldersFirst', !s.get('finder.foldersFirst')) }];
  }
  actionMenu() {
    const sel = this.selected();
    return sel.length ? this.itemMenu() : this.bgMenu();
  }
  historyPopover(anchor) {
    const list = [...sys.fs.history].filter((x) => x.user === sys.users.current?.name).reverse().slice(0, 40);
    const last = sys.fs.lastUndoable();
    popover(anchor, h('div', { class: 'col-flex', style: { width: '340px', maxHeight: '380px', gap: '6px' } },
      h('div', { class: 'row-flex' }, h('b', { class: 'grow' }, 'История операций'), h('button', { class: 'btn sm', disabled: !last, onclick: () => this.undo() }, 'Отменить последнее')),
      list.length ? h('div', { class: 'fd-hist' }, list.map((x) => h('div', { class: ['fd-hist-row', x.undone && 'undone'] }, h('span', { class: 'grow small' }, opName(x)), h('span', { class: 'xs faint num' }, fmtDate(x.t, { relative: true }))))) : h('div', { class: 'small muted' }, 'Операций пока не было.'),
      h('div', { class: 'xs faint' }, 'Можно отменить перемещение, переименование, копирование, удаление в Корзину и создание (⌘Z).')));
  }
  menus() {
    const sel = this.selected(), s = sys.settings, w = this.canWrite(), home = sys.fs.home();
    return [
      { label: 'Файл', items: [
        { label: 'Новое окно Finder', shortcut: 'Mod+N', action: () => sys.apps.launch('finder', { path: this.tab.path }) },
        { label: 'Новая вкладка', shortcut: 'Mod+T', action: () => this.newTab(this.tab.path) },
        { label: 'Новая папка', shortcut: 'Mod+Shift+N', disabled: !w, action: () => this.newFolder() },
        { label: 'Новый документ', disabled: !w, items: Object.entries(TEMPLATES).map(([k, [n]]) => ({ label: n, action: () => this.newFile(k) })) },
        { divider: true },
        { label: 'Открыть', shortcut: 'Mod+O', disabled: !sel.length, action: () => this.openEntries(sel) },
        { label: 'Быстрый просмотр', shortcut: 'Space', disabled: !sel.length, action: () => quickLook(sel, 0) },
        { label: 'Свойства', shortcut: 'Mod+I', disabled: !sel.length, action: () => sel.slice(0, 5).forEach((x) => getInfo(x.path)) },
        { label: 'Загрузить файлы с устройства…', disabled: !w, action: () => this.upload() },
        { label: 'Скачать на устройство', disabled: sel.length !== 1, action: () => this.download(sel[0]) },
        { divider: true },
        { label: 'В Корзину', shortcut: 'Mod+Backspace', disabled: !sel.length, action: () => this.trash() },
        { label: 'Закрыть вкладку', disabled: this.tabs.length < 2, action: () => this.closeTab(this.tab) },
      ] },
      { label: 'Правка', items: [
        { label: sys.fs.lastUndoable() ? `Отменить: ${opName(sys.fs.lastUndoable())}` : 'Отменить', shortcut: 'Mod+Z', disabled: !sys.fs.lastUndoable(), action: () => this.undo() },
        { divider: true },
        { label: 'Вырезать', shortcut: 'Mod+X', disabled: !sel.length, action: () => this.cutSel() },
        { label: 'Скопировать', shortcut: 'Mod+C', disabled: !sel.length, action: () => this.copy() },
        { label: 'Вставить', shortcut: 'Mod+V', disabled: !w || !sys.clipboard.files, action: () => this.paste() },
        { label: 'Дублировать', shortcut: 'Mod+D', disabled: !sel.length, action: () => this.duplicate() },
        { label: 'Выбрать все', shortcut: 'Mod+A', action: () => this.select(this.items.map((x) => x.path)) },
        { divider: true },
        { label: 'Найти', shortcut: 'Mod+F', action: () => this.searchInput.focus() },
      ] },
      { label: 'Вид', items: [
        ...VIEWS.map(([v, , l], i) => ({ label: l, shortcut: `Mod+${i + 1}`, checked: this.view === v, action: () => this.setView(v) })),
        { divider: true },
        { label: 'Сортировка', items: this.sortMenu() },
        { label: 'Панель просмотра', checked: this.showPreview, action: () => sys.settings.set('finder.preview', !this.showPreview) },
        { label: 'Строка пути', checked: s.get('finder.pathbar'), action: () => s.set('finder.pathbar', !s.get('finder.pathbar')) },
        { label: 'Строка состояния', checked: s.get('finder.statusbar'), action: () => s.set('finder.statusbar', !s.get('finder.statusbar')) },
        { label: 'Расширения имён файлов', checked: s.get('finder.extensions'), action: () => s.set('finder.extensions', !s.get('finder.extensions')) },
        { label: 'Скрытые файлы', shortcut: 'Mod+Shift+.', checked: s.get('finder.hidden'), action: () => s.set('finder.hidden', !s.get('finder.hidden')) },
      ] },
      { label: 'Переход', items: [
        { label: 'Назад', shortcut: 'Mod+[', disabled: this.tab.idx <= 0, action: () => this.go(-1) },
        { label: 'Вперёд', shortcut: 'Mod+]', disabled: this.tab.idx >= this.tab.history.length - 1, action: () => this.go(1) },
        { label: 'Вверх', shortcut: 'Mod+ArrowUp', action: () => this.up() },
        { divider: true },
        { label: 'Недавние', action: () => this.navigate('recents:') },
        { label: 'Документы', shortcut: 'Mod+Shift+O', action: () => this.navigate(join(home, 'Documents')) },
        { label: 'Рабочий стол', shortcut: 'Mod+Shift+D', action: () => this.navigate(join(home, 'Desktop')) },
        { label: 'Загрузки', shortcut: 'Mod+Shift+L', action: () => this.navigate(join(home, 'Downloads')) },
        { label: 'Домой', shortcut: 'Mod+Shift+H', action: () => this.navigate(home) },
        { label: 'Приложения', shortcut: 'Mod+Shift+A', action: () => this.navigate('/Applications') },
        { label: 'Корзина', action: () => this.navigate(sys.fs.trashDir()) },
        { divider: true },
        { label: 'Перейти к папке…', shortcut: 'Mod+Shift+G', action: () => this.goTo() },
      ] },
    ];
  }
}

function opName(x) {
  const b = (p) => (p ? `«${basename(p)}»` : '');
  return { move: `Перемещение ${b(x.from)}`, rename: `Переименование ${b(x.from)} → ${b(x.to)}`, copy: `Копирование ${b(x.from)}`, trash: `В Корзину ${b(x.from)}`, mkdir: `Новая папка ${b(x.path)}`, create: `Создание ${b(x.path)}`, remove: `Удаление ${b(x.path)}`, write: `Сохранение ${b(x.path)}`, undo: 'Отмена' }[x.op] || x.op;
}

// A small folder chooser used by "Move to…" / "Copy to…" (works well with touch, where dragging is awkward).
export async function pickFolder(title, start) {
  let cur = start;
  const list = h('div', { class: 'fd-pick' });
  const path = h('div', { class: 'small muted ellipsis' });
  const render = async () => {
    path.textContent = cur;
    const items = (await sys.fs.list(cur).catch(() => [])).filter((e) => e.type === 'dir');
    fill(list,
      cur !== '/' ? h('button', { class: 'list-row', ondblclick: () => { cur = dirname(cur); render(); }, onclick: () => { cur = dirname(cur); render(); } }, sym('arrow-up'), h('span', {}, '..')) : null,
      ...items.map((e) => h('button', { class: 'list-row', onclick: () => { cur = e.path; render(); } }, h('span', { class: 'fd-ico sm', html: folderIcon(e.name) }), h('span', { class: 'ellipsis' }, e.name))));
  };
  await render();
  const quick = h('div', { class: 'btn-row' }, [['Дом', sys.fs.home()], ['Документы', join(sys.fs.home(), 'Documents')], ['Рабочий стол', join(sys.fs.home(), 'Desktop')]].map(([l, p]) => h('button', { class: 'btn sm', onclick: () => { cur = p; render(); } }, l)));
  return dialog({ title, wide: true, body: h('div', { class: 'col-flex', style: { gap: '8px' } }, quick, path, list), buttons: [{ label: 'Отмена', value: null }, { label: 'Выбрать эту папку', value: () => cur, primary: true }] });
}

export default {
  window: {},
  async main(ctx) { new Finder(ctx); },
};
