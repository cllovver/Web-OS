// Open / Save dialogs shared by all apps: places sidebar, folder browsing, type filter, file name field.
import { sys } from '../core/sys.js';
import { h, sym, fill, fmtDate } from './dom.js';
import { dialog } from './components.js';
import { fileIcon, folderIcon } from './icons.js';
import { join, dirname, basename, humanSize, ext } from '../core/util.js';
import { kindOf } from '../filetypes.js';
import { DISPLAY } from '../core/vfs.js';

function places() {
  const home = sys.fs.home();
  return [[home, 'home', sys.users.current?.name || 'Дом'], [join(home, 'Desktop'), 'monitor', 'Рабочий стол'], [join(home, 'Documents'), 'file-text', 'Документы'],
    [join(home, 'Downloads'), 'download', 'Загрузки'], [join(home, 'Pictures'), 'image', 'Изображения'], [join(home, 'Music'), 'music', 'Музыка'], [join(home, 'Movies'), 'film', 'Видео'], ['/', 'hard-drive', 'Nimbus HD']];
}

// accept: array of extensions ('txt') or kinds ('image', 'text'…); empty = everything.
// folders: folders can be selected too (single click selects, double click opens)
function browser({ start, accept = [], multiple = false, foldersOnly = false, folders = false, onPick, onDir }) {
  let cur = start, sel = new Set(), items = [];
  const list = h('div', { class: 'fdlg-list', role: 'listbox', 'aria-multiselectable': String(multiple) });
  const crumbs = h('div', { class: 'fdlg-crumbs' });
  const side = h('div', { class: 'fdlg-side' });
  const ok = (e) => e.type === 'dir' || !accept.length || accept.includes(ext(e.name)) || accept.includes(kindOf(e.name));
  const render = async () => {
    onDir?.(cur);
    fill(side, places().map(([p, icon, label]) => h('button', { class: ['side-item', p === cur && 'on'], onclick: () => go(p) }, sym(icon), h('span', { class: 'ellipsis' }, label))));
    const parts = cur.split('/').filter(Boolean);
    fill(crumbs, h('button', { class: 'btn plain sm', onclick: () => go('/') }, 'Nimbus HD'), parts.map((p, k) => [sym('chevron-right', 'sm'), h('button', { class: 'btn plain sm', onclick: () => go('/' + parts.slice(0, k + 1).join('/')) }, DISPLAY[p] || p)]));
    items = (await sys.fs.list(cur).catch(() => [])).filter((e) => !e.name.startsWith('.') && (!foldersOnly || e.type === 'dir'))
      .sort((a, b) => (a.type === 'dir') - (b.type === 'dir') ? (b.type === 'dir') - (a.type === 'dir') : a.name.localeCompare(b.name, 'ru', { numeric: true }));
    fill(list, items.length ? items.map((e) => {
      const enabled = ok(e);
      const row = h('button', { class: ['fdlg-row', sel.has(e.path) && 'sel'], disabled: !enabled, role: 'option', 'aria-selected': String(sel.has(e.path)),
        onclick: (ev) => { if (e.type === 'dir' && foldersOnly) { sel = new Set([e.path]); render(); return; } if (e.type === 'dir' && !folders) return go(e.path); if (multiple && (ev.metaKey || ev.ctrlKey || ev.shiftKey)) { sel.has(e.path) ? sel.delete(e.path) : sel.add(e.path); } else sel = new Set([e.path]); onPick?.([...sel], false); render(); },
        ondblclick: () => { if (e.type === 'dir') go(e.path); else onPick?.([e.path], true); } },
        h('span', { class: 'fdlg-ico', html: e.type === 'dir' ? folderIcon(e.name) : fileIcon(e) }), h('span', { class: 'ellipsis grow' }, DISPLAY[e.name] && dirname(e.path) === sys.fs.home() ? DISPLAY[e.name] : e.name),
        h('span', { class: 'small muted num' }, e.type === 'dir' ? '' : humanSize(e.size)), h('span', { class: 'small muted' }, fmtDate(e.mtime)));
      return row;
    }) : h('div', { class: 'empty small' }, 'Папка пуста'));
  };
  const go = (p) => { cur = p; sel.clear(); onPick?.([], false); render(); };
  render();
  return { el: h('div', { class: 'fdlg' }, side, h('div', { class: 'fdlg-main' }, crumbs, list)), get dir() { return cur; }, get selected() { return [...sel]; }, refresh: render };
}

// → array of paths (multiple) / one path / null
export async function openFile({ title = 'Открыть', accept = [], multiple = false, start, folders = false } = {}) {
  let picked = [];
  const b = browser({ start: start || join(sys.fs.home(), 'Documents'), accept, multiple, folders, onPick: (p, dbl) => { picked = p; if (dbl) b.el.closest('.alert')?.querySelector('.btn.primary')?.click(); } });
  const res = await dialog({ title, wide: true, body: b.el, buttons: [{ label: 'Отмена', value: null }, { label: 'Открыть', value: () => picked, primary: true }], validate: (v) => (!v.length ? 'Выберите файл' : null) });
  if (!res?.length) return null;
  return multiple ? res : res[0];
}

// → full path or null. Asks before replacing an existing file.
export async function saveFile({ title = 'Сохранить', name = 'Без названия.txt', dir } = {}) {
  const field = h('input', { class: 'field', value: name, autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Имя файла' });
  const b = browser({ start: dir || join(sys.fs.home(), 'Documents'), onPick: (p) => { if (p[0]) field.value = basename(p[0]); } });
  setTimeout(() => { field.focus(); const dot = field.value.lastIndexOf('.'); field.setSelectionRange(0, dot > 0 ? dot : field.value.length); }, 60);
  const body = h('div', { class: 'col-flex', style: { gap: '10px' } }, h('label', { class: 'row-flex', style: { gap: '8px' } }, h('span', { class: 'small muted' }, 'Имя:'), field), b.el);
  return dialog({ title, wide: true, body, buttons: [{ label: 'Отмена', value: null }, { label: 'Сохранить', value: () => join(b.dir, field.value.trim()), primary: true }],
    validate: async (p) => {
      const n = basename(p);
      if (!n || /[/\0]/.test(field.value) || n === '.' || n === '..') return 'Недопустимое имя файла';
      const st = await sys.fs.stat(p).catch(() => null);
      if (st?.type === 'dir') return 'Это папка';
      if (st && !(await dialog({ title: `«${n}» уже существует`, message: 'Заменить его?', buttons: [{ label: 'Отмена', value: false }, { label: 'Заменить', value: true, danger: true }] }))) return 'Выберите другое имя';
      return null;
    } });
}

export async function chooseFolder({ title = 'Выберите папку', start } = {}) {
  const b = browser({ start: start || sys.fs.home(), foldersOnly: true });
  return dialog({ title, wide: true, body: b.el, buttons: [{ label: 'Отмена', value: null }, { label: 'Выбрать', value: () => b.selected[0] || b.dir, primary: true }] });
}
