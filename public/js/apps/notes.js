// Notes: plain Markdown files in ~/Notes (folders = subfolders), so they are also visible in Finder and the
// Terminal. Pinning, search across all notes, checklists, autosave, export, deleted notes go to the Trash.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, fill, fmtDate } from '../ui/dom.js';
import { contextMenu, prompt, confirmBox, searchField } from '../ui/components.js';
import { saveFile } from '../ui/filedialog.js';
import { markdown } from '../ui/markdown.js';
import { IS_MAC } from '../core/shortcuts.js';
import { basename, dirname, join, debounce, countWord } from '../core/util.js';

const root = () => join(sys.fs.home(), 'Notes');
const pinKey = () => `notes.pinned.${sys.users.current?.name}`;
const titleOf = (text) => (text.split('\n').find((l) => l.trim()) || 'Новая заметка').replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim().slice(0, 80) || 'Новая заметка';
const fileName = (title) => (title.replace(/[/\\:*?"<>|\0]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Заметка') + '.md';
const snippet = (text) => text.split('\n').filter((l) => l.trim()).slice(1).join(' ').replace(/[#*_`>[\]-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);

class Notes {
  constructor(ctx) {
    this.ctx = ctx;
    this.folder = null; // null = all notes
    this.notes = [];
    this.current = null;
    this.query = '';
    this.win = ctx.openWindow({ title: 'Заметки', width: 980, height: 620, minWidth: 380, minHeight: 300, chrome: 'overlay' });
    this.win.menus = () => this.menus();
    this.win.sessionArgs = () => (this.current ? { path: this.current.path } : {});
    this.win.onBeforeClose = async () => { await this.flush(); return true; };
    this.build();
    const reload = debounce(() => { if (!this.saving) this.load(); }, 200);
    ctx.proc.on(sys.bus.on('fs', (e) => { if ([e.path, e.from, e.to].some((p) => p && p.startsWith(root() + '/'))) reload(); }));
  }
  build() {
    this.sidebar = h('nav', { class: 'sidebar nt-side drag-region', 'aria-label': 'Папки' });
    this.search = searchField('Поиск во всех заметках', debounce((q) => { this.query = q.trim().toLowerCase(); this.renderList(); }, 150));
    this.list = h('div', { class: 'nt-list', role: 'listbox', 'aria-label': 'Заметки' });
    this.listHead = h('div', { class: 'nt-listhead' });
    this.listPane = h('div', { class: 'nt-listpane' }, h('div', { class: 'app-toolbar drag-region nt-tb1' }, h('div', { class: 'fd-side-pad' }), this.listHead,
      h('button', { class: 'tb', 'aria-label': 'Новая заметка', 'data-tip': 'Новая заметка', html: svgSym('square-pen'), onclick: () => this.create() })), h('div', { class: 'nt-search' }, this.search), this.list);
    this.ta = h('textarea', { class: 'nt-ta', placeholder: 'Начните писать. Первая строка станет заголовком.', 'aria-label': 'Текст заметки', spellcheck: 'true' });
    this.view = h('div', { class: 'nt-view md-body', hidden: true });
    this.meta = h('div', { class: 'nt-meta small muted' });
    this.backBtn = h('button', { class: 'tb nt-back', 'aria-label': 'К списку', html: svgSym('chevron-left'), onclick: () => this.main.classList.remove('show') });
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.viewBtn = tb('eye', 'Просмотр', () => this.toggleView());
    this.editor = h('div', { class: 'nt-editor' },
      h('div', { class: 'app-toolbar drag-region' }, this.backBtn, h('span', { class: 'grow' }),
        tb('list-checks', 'Пункт списка дел', () => this.insertCheck()), this.viewBtn, tb('pin', 'Закрепить', () => this.togglePin()),
        tb('trash-2', 'Удалить заметку', () => this.remove()), tb('ellipsis', 'Ещё', (e) => contextMenu(e, this.noteMenu(this.current)))),
      this.meta, this.ta, this.view);
    this.main = h('div', { class: 'nt-main' }, this.listPane, this.editor);
    this.win.body.append(h('div', { class: 'split nt' }, this.sidebar, this.main));
    this.ta.addEventListener('input', () => { if (!this.current) return; this.current.text = this.ta.value; this.dirty = true; this.saveSoon(); this.renderMeta(); });
    this.ta.addEventListener('keydown', (e) => this.key(e));
    this.ta.addEventListener('blur', () => this.flush());
    this.view.addEventListener('click', (e) => { const cb = e.target.closest('input[type=checkbox]'); if (cb) this.toggleCheck([...this.view.querySelectorAll('input[type=checkbox]')].indexOf(cb)); });
    const narrow = () => this.win.body.firstChild.classList.toggle('narrow', this.win.w < 720);
    this.win.onResize.push(narrow); narrow();
    this.saveSoon = debounce(() => this.flush(), 700);
  }

  // ---------------------------------------------------------------- data
  async load() {
    await sys.fs.mkdirp(root()).catch(() => {});
    this.pins = new Set(await sys.kv.get(pinKey(), []));
    const files = [];
    const walk = async (dir, depth) => {
      for (const e of await sys.fs.list(dir).catch(() => [])) {
        if (e.name.startsWith('.')) continue;
        if (e.type === 'dir' && depth < 2) await walk(e.path, depth + 1);
        else if (/\.(md|txt)$/i.test(e.name)) files.push(e);
      }
    };
    await walk(root(), 0);
    this.folders = (await sys.fs.list(root()).catch(() => [])).filter((e) => e.type === 'dir' && !e.name.startsWith('.')).map((e) => e.path);
    const prev = new Map(this.notes.map((n) => [n.path, n]));
    this.notes = await Promise.all(files.map(async (e) => {
      const old = prev.get(e.path);
      const text = old && old.mtime === e.mtime ? old.text : await sys.fs.readText(e.path).catch(() => '');
      return { path: e.path, mtime: e.mtime, ctime: e.ctime, text, folder: dirname(e.path) };
    }));
    if (this.current) { const fresh = this.notes.find((n) => n.path === this.current.path); if (fresh && this.dirty) fresh.text = this.current.text; this.current = fresh || null; }
    this.renderSidebar(); this.renderList();
    if (!this.current) this.open(this.visible()[0] || null);
  }
  visible() {
    const q = this.query;
    return this.notes.filter((n) => (this.folder == null || n.folder === this.folder) && (!q || n.text.toLowerCase().includes(q)))
      .sort((a, b) => (this.pins.has(b.path) - this.pins.has(a.path)) || b.mtime - a.mtime);
  }
  async flush() {
    const n = this.current;
    if (!n || !this.dirty) return;
    this.dirty = false;
    this.saving = true;
    try {
      // keep the file name in step with the title (first line)
      const want = fileName(titleOf(n.text));
      if (basename(n.path) !== want && !n.renameFailed) {
        const to = await sys.fs.freeName(n.folder, want);
        try { await sys.fs.move(n.path, to); this.repin(n.path, to); n.path = to; } catch { n.renameFailed = true; }
      }
      await sys.fs.writeText(n.path, n.text);
      n.mtime = Date.now();
      this.renderList();
    } catch (e) { sys.shell.toastError(e); this.dirty = true; }
    finally { setTimeout(() => { this.saving = false; }, 300); }
  }
  repin(from, to) { if (this.pins.has(from)) { this.pins.delete(from); this.pins.add(to); sys.kv.set(pinKey(), [...this.pins]); } }

  // ---------------------------------------------------------------- actions
  async create(text = '') {
    await this.flush();
    const dir = this.folder || root();
    const path = await sys.fs.freeName(dir, 'Новая заметка.md');
    await sys.fs.writeText(path, text);
    const n = { path, mtime: Date.now(), ctime: Date.now(), text, folder: dir };
    this.notes.push(n);
    this.query = ''; this.search.querySelector('input').value = '';
    await this.open(n); this.renderList();
    this.ta.focus();
  }
  async open(n) {
    if (n !== this.current) await this.flush();
    this.current = n;
    this.editor.classList.toggle('empty-note', !n);
    this.ta.value = n?.text || '';
    this.ta.disabled = !n;
    this.view.hidden = true; this.ta.hidden = false; this.viewBtn.classList.remove('on');
    this.renderMeta(); this.renderList();
    if (n) this.main.classList.add('show');
    this.win.setTitle(n ? titleOf(n.text) : 'Заметки');
  }
  async remove(n = this.current) {
    if (!n) return;
    await sys.fs.trash(n.path).catch((e) => sys.shell.toastError(e));
    this.notes = this.notes.filter((x) => x !== n);
    if (this.current === n) { this.current = null; this.dirty = false; this.open(this.visible()[0] || null); }
    this.renderList();
    sys.shell.toast('Заметка перемещена в Корзину. Вернуть: Finder → Корзина или Правка → Отменить (Mod+Z в Finder).', { title: 'Удалено', icon: 'trash-2' });
  }
  togglePin(n = this.current) {
    if (!n) return;
    this.pins.has(n.path) ? this.pins.delete(n.path) : this.pins.add(n.path);
    sys.kv.set(pinKey(), [...this.pins]);
    this.renderList();
  }
  async newFolder() {
    const name = await prompt('Новая папка', { value: 'Новая папка', validate: (v) => (!v.trim() || /[/\0]/.test(v) ? 'Недопустимое имя' : null) });
    if (!name) return;
    const p = await sys.fs.freeName(root(), name.trim());
    await sys.fs.mkdir(p);
    this.folder = p;
    await this.load();
  }
  async moveTo(n, dir) { await this.flush(); const to = await sys.fs.freeName(dir, basename(n.path)); await sys.fs.move(n.path, to); this.repin(n.path, to); n.path = to; n.folder = dir; await this.load(); }
  insertCheck() {
    const t = this.ta, s = t.selectionStart, line0 = t.value.lastIndexOf('\n', s - 1) + 1;
    t.focus(); t.setSelectionRange(line0, line0);
    document.execCommand('insertText', false, '- [ ] ');
  }
  toggleCheck(k) {
    let i = -1;
    this.current.text = this.current.text.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (m, a, c, b) => (++i === k ? a + (c === ' ' ? 'x' : ' ') + b : m));
    this.ta.value = this.current.text; this.dirty = true; this.flush();
    this.view.innerHTML = markdown(this.current.text);
    for (const cb of this.view.querySelectorAll('input[type=checkbox]')) cb.disabled = false;
  }
  toggleView() {
    if (!this.current) return;
    const on = this.view.hidden;
    this.view.hidden = !on; this.ta.hidden = on; this.viewBtn.classList.toggle('on', on);
    if (on) { this.view.innerHTML = markdown(this.current.text); for (const cb of this.view.querySelectorAll('input[type=checkbox]')) cb.disabled = false; }
  }
  async exportNote(n = this.current) {
    const p = await saveFile({ title: 'Экспорт заметки', name: fileName(titleOf(n.text)) });
    if (p) { await sys.fs.writeText(p, n.text); sys.shell.toast(p.replace(sys.fs.home(), '~'), { title: 'Заметка экспортирована' }); }
  }
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (e.key === 'Enter' && !mod && !e.shiftKey) {
      // continue lists and checklists automatically
      const t = this.ta, before = t.value.slice(0, t.selectionStart), line = before.slice(before.lastIndexOf('\n') + 1);
      const m = /^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)\.\s+)/.exec(line);
      if (m) {
        e.preventDefault();
        if (line.trim() === m[0].trim()) { t.setSelectionRange(t.selectionStart - line.length, t.selectionStart); document.execCommand('insertText', false, ''); return; }
        const next = m[3] ? `${Number(m[3]) + 1}. ` : m[2].replace(/\[[xX]\]/, '[ ]');
        document.execCommand('insertText', false, '\n' + m[1] + next);
      }
      return;
    }
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'n') { e.preventDefault(); this.create(); }
    else if (k === 'l' && e.shiftKey) { e.preventDefault(); this.insertCheck(); }
    else if (k === 'f' && e.altKey) { e.preventDefault(); this.search.querySelector('input').focus(); }
    else if (k === 'p' && e.shiftKey) { e.preventDefault(); this.toggleView(); }
  }

  // ---------------------------------------------------------------- rendering
  renderSidebar() {
    const count = (f) => this.notes.filter((n) => f == null || n.folder === f).length;
    const item = (f, icon, label) => {
      const b = h('button', { class: ['side-item', this.folder === f && 'on'], dataset: { dropDir: f || root() }, onclick: () => { this.folder = f; this.renderSidebar(); this.renderList(); this.open(this.visible()[0] || null); } },
        sym(icon), h('span', { class: 'ellipsis' }, label), h('span', { class: 'count' }, count(f)));
      if (f && f !== root()) b.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, [
        { label: 'Переименовать…', action: async () => { const n = await prompt('Имя папки', { value: basename(f) }); if (n) { await sys.fs.rename(f, n.trim()); if (this.folder === f) this.folder = join(dirname(f), n.trim()); this.load(); } } },
        { label: 'Удалить папку', action: async () => { if (await confirmBox(`Удалить папку «${basename(f)}»?`, 'Папка и заметки в ней будут перемещены в Корзину.', { ok: 'Удалить', danger: true })) { await sys.fs.trash(f); if (this.folder === f) this.folder = null; this.load(); } } },
      ]); });
      return b;
    };
    fill(this.sidebar, h('div', { class: 'fd-side-pad' }),
      h('div', { class: 'side-sec' }, 'Заметки'),
      item(null, 'notebook', 'Все заметки'), item(root(), 'folder', 'Без папки'),
      this.folders.length ? h('div', { class: 'side-sec' }, 'Папки') : null,
      ...this.folders.map((f) => item(f, 'folder', basename(f))),
      h('button', { class: 'side-item muted', onclick: () => this.newFolder() }, sym('folder-plus'), 'Новая папка'));
  }
  renderList() {
    const items = this.visible();
    fill(this.listHead, h('div', { class: 'grow' }, h('div', { class: 'at-title' }, this.folder == null ? 'Все заметки' : this.folder === root() ? 'Без папки' : basename(this.folder)), h('div', { class: 'xs muted' }, countWord(items.length, 'заметка', 'заметки', 'заметок'))));
    let pinnedHead = false, restHead = false;
    fill(this.list, items.length ? items.flatMap((n) => {
      const pinned = this.pins.has(n.path);
      const head = pinned && !pinnedHead ? (pinnedHead = h('div', { class: 'nt-sect' }, sym('pin', 'sm'), 'Закреплённые')) : !pinned && pinnedHead && !restHead ? (restHead = h('div', { class: 'nt-sect' }, 'Заметки')) : null;
      const row = h('button', { class: ['nt-item', n === this.current && 'sel'], role: 'option', 'aria-selected': String(n === this.current), onclick: () => this.open(n), dataset: { path: n.path } },
        h('div', { class: 'nt-title ellipsis' }, titleOf(n.text)),
        h('div', { class: 'nt-sub ellipsis' }, h('span', { class: 'nt-date' }, fmtDate(n.mtime)), ' ', snippet(n.text) || 'Нет текста'));
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, this.noteMenu(n)); });
      return [head, row];
    }) : h('div', { class: 'empty' }, sym('sticky-note'), this.query ? 'Ничего не найдено' : 'Нет заметок', !this.query ? h('button', { class: 'btn sm', onclick: () => this.create() }, 'Новая заметка') : null));
  }
  renderMeta() {
    const n = this.current;
    fill(this.meta, n ? `${new Date(n.mtime).toLocaleString('ru', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${countWord((n.text.match(/\S+/g) || []).length, 'слово', 'слова', 'слов')}` : '');
    if (n) this.win.setTitle(titleOf(n.text));
  }
  noteMenu(n) {
    if (!n) return [];
    return [
      { label: this.pins.has(n.path) ? 'Открепить' : 'Закрепить', action: () => this.togglePin(n) },
      { label: 'Переместить в папку', items: [{ label: 'Без папки', disabled: n.folder === root(), action: () => this.moveTo(n, root()) }, ...this.folders.map((f) => ({ label: basename(f), disabled: n.folder === f, action: () => this.moveTo(n, f) }))] },
      { label: 'Открыть в редакторе «Текст»', action: () => sys.apps.launch('textedit', { path: n.path }) },
      { label: 'Показать в Finder', action: () => sys.apps.launch('finder', { path: n.folder, select: n.path }) },
      { label: 'Копировать текст', action: () => sys.clipboard.copyText(n.text) },
      { label: 'Экспортировать…', action: () => this.exportNote(n) },
      { divider: true },
      { label: 'Удалить', action: () => this.remove(n) },
    ];
  }
  menus() {
    return [
      { label: 'Файл', items: [
        { label: 'Новая заметка', shortcut: 'Mod+N', action: () => this.create() },
        { label: 'Новая папка', action: () => this.newFolder() },
        { divider: true },
        { label: 'Экспортировать заметку…', disabled: !this.current, action: () => this.exportNote() },
        { label: 'Открыть папку заметок в Finder', action: () => sys.apps.launch('finder', { path: root() }) },
      ] },
      { label: 'Формат', items: [
        { label: 'Пункт списка дел', shortcut: 'Mod+Shift+L', action: () => this.insertCheck() },
        { label: 'Просмотр с форматированием', shortcut: 'Mod+Shift+P', action: () => this.toggleView() },
        { label: 'Закрепить / открепить', action: () => this.togglePin() },
      ] },
    ];
  }
}

let instance;
export default {
  window: {},
  async main(ctx) {
    instance = new Notes(ctx);
    await instance.load();
    if (ctx.args?.path) { const n = instance.notes.find((x) => x.path === ctx.args.path); if (n) instance.open(n); }
    if (ctx.args?.text) instance.create(ctx.args.text);
  },
  async onArgs(ctx, args) { if (args.text) instance?.create(args.text); },
};
