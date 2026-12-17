// File actions shared by Finder, the desktop, Spotlight and the Dock: menus, new items, Get Info,
// compression, extraction, tags.
import { sys } from '../core/sys.js';
import { h, sym, fmtDate } from '../ui/dom.js';
import { prompt, confirmBox, dialog, selectEl, switchEl } from '../ui/components.js';
import { fileIcon, appIcon, thumbnail, hydrateIcons } from '../ui/icons.js';
import { join, dirname, basename, ext, humanSize, stem } from '../core/util.js';
import { kindOf } from '../filetypes.js';
import { zipCreate, openArchive } from '../core/archive.js';

export const TAGS = [['red', '#ff453a', 'Красный'], ['orange', '#ff9f0a', 'Оранжевый'], ['yellow', '#ffd60a', 'Жёлтый'], ['green', '#30d158', 'Зелёный'], ['blue', '#0a84ff', 'Синий'], ['purple', '#bf5af2', 'Фиолетовый'], ['gray', '#8e8e93', 'Серый']];
export const tagColor = (t) => TAGS.find((x) => x[0] === t)?.[1] || '#8e8e93';
export const TEMPLATES = {
  txt: ['Текстовый документ', ''],
  md: ['Документ Markdown', '# Заголовок\n\nТекст заметки.\n'],
  html: ['Веб-страница', '<!DOCTYPE html>\n<html lang="ru">\n<head><meta charset="utf-8"><title>Страница</title></head>\n<body>\n  <h1>Привет!</h1>\n</body>\n</html>\n'],
  js: ['Программа JavaScript', 'console.log("Привет из Nimbus!");\n'],
  py: ['Программа Python', 'print("Привет из Nimbus!")\n'],
  nsh: ['Сценарий Nimbus Shell', '#!/bin/nsh\n# Сценарий для Терминала Nimbus\necho "Сегодня: $(date)"\n'],
  csv: ['Таблица CSV', 'Имя,Значение\nПервый,1\n'],
  json: ['Файл JSON', '{\n  "ключ": "значение"\n}\n'],
};

export async function newFolder(dir) {
  const p = await sys.fs.freeName(dir, 'Новая папка');
  await sys.fs.mkdir(p);
  return p;
}
export async function newFile(dir, type = 'txt') {
  const [name, body] = TEMPLATES[type] || TEMPLATES.txt;
  const p = await sys.fs.freeName(dir, `${name}.${type}`);
  await sys.fs.writeText(p, body);
  return p;
}
export async function compress(paths) {
  const files = [];
  const base = dirname(paths[0]);
  for (const p of paths) {
    const st = await sys.fs.stat(p);
    if (st.type === 'file') files.push({ name: basename(p), data: await sys.fs.read(p), mtime: st.mtime });
    else {
      files.push({ name: basename(p), dir: true, mtime: st.mtime });
      for (const e of await sys.fs.walk(p, { hidden: true })) files.push(e.type === 'dir' ? { name: e.path.slice(base.length + 1), dir: true, mtime: e.mtime } : { name: e.path.slice(base.length + 1), data: await sys.fs.read(e.path), mtime: e.mtime });
    }
  }
  const blob = await zipCreate(files);
  const out = await sys.fs.freeName(base, paths.length === 1 ? `${basename(paths[0])}.zip` : 'Архив.zip');
  await sys.fs.write(out, blob);
  return out;
}
export async function extract(path, dest) {
  const a = await openArchive(basename(path), await sys.fs.read(path));
  const dir = dest || await sys.fs.freeName(dirname(path), stem(basename(path)).replace(/\.tar$/, ''));
  await sys.fs.mkdirp(dir);
  let n = 0;
  for (const e of a.entries) {
    const target = join(dir, e.name);
    if (!target.startsWith(dir + '/')) continue; // zip-slip guard
    if (e.dir) { await sys.fs.mkdirp(target); continue; }
    await sys.fs.write(target, new Blob([await a.extract(e)]), { parents: true });
    n++;
  }
  return { dir, files: n };
}
export async function renameDialog(path) {
  const name = basename(path);
  const e = ext(name);
  const v = await prompt('Переименовать', { value: name, ok: 'Переименовать', select: [0, e ? name.length - e.length - 1 : name.length], validate: (x) => (!x || /[/\0]/.test(x) ? 'Недопустимое имя' : null) });
  if (v && v !== name) return sys.fs.rename(path, v);
  return null;
}
export async function trashItems(paths) {
  if (sys.settings.get('finder.confirmTrash') && !(await confirmBox(`Переместить в Корзину (${paths.length})?`, paths.map(basename).join(', '), { ok: 'В Корзину', danger: true }))) return;
  for (const p of paths) await sys.fs.trash(p);
  sys.sound.play('trash');
}
export async function emptyTrash() {
  const items = await sys.fs.trashList();
  if (!items.length) return;
  if (sys.settings.get('finder.confirmEmpty') && !(await confirmBox('Очистить Корзину?', `Объектов: ${items.length}. Это действие нельзя отменить.`, { ok: 'Очистить', danger: true }))) return;
  await sys.fs.emptyTrash();
  sys.sound.play('trash');
}
export async function openWithMenu(path) {
  const apps = sys.apps.handlers(path).concat(sys.apps.all().filter((a) => ['textedit', 'runner'].includes(a.id)));
  const seen = new Set();
  const def = sys.apps.defaultFor(path);
  return [...apps.filter((a) => !seen.has(a.id) && seen.add(a.id))].map((a) => ({ label: a.name + (a.id === def ? ' (по умолчанию)' : ''), icon: appIcon(a.icon), action: () => sys.apps.open(path, { with: a.id }) }))
    .concat([{ divider: true }, { label: 'Другая программа…', action: async () => { const id = await sys.shell.chooseApp(path, true); if (id) sys.apps.open(path, { with: id }); } }]);
}
// Context menu items for a selection of entries.
export function fileMenu(entries, { dir, onRename, onChange, inTrash } = {}) {
  const paths = entries.map((e) => e.path);
  const one = entries.length === 1 ? entries[0] : null;
  if (inTrash) return [
    { label: 'Вернуть', icon: 'undo-2', action: async () => { for (const e of entries) await sys.fs.putBack(e.name).catch((x) => sys.shell.toastError(x)); } },
    { label: 'Удалить навсегда', icon: 'trash-2', danger: true, action: async () => { if (await confirmBox('Удалить навсегда?', 'Объекты нельзя будет восстановить.', { ok: 'Удалить', danger: true })) for (const p of paths) await sys.fs.remove(p); } },
    { divider: true }, { label: 'Свойства', icon: 'info', action: () => getInfo(paths[0]), hidden: !one },
  ];
  const archive = one && kindOf(one.name) === 'archive';
  return [
    { label: 'Открыть', icon: 'external-link', shortcut: 'Mod+O', action: () => { for (const p of paths) sys.apps.open(p).catch((x) => sys.shell.toastError(x)); } },
    one && one.type === 'file' && !one.app ? { label: 'Открыть в программе', items: () => openWithMenuSync(one.path) } : null,
    { divider: true },
    { label: 'Свойства', icon: 'info', shortcut: 'Mod+I', action: () => { for (const p of paths.slice(0, 5)) getInfo(p); } },
    { label: 'Переименовать', icon: 'pencil', action: () => (onRename ? onRename(one) : renameDialog(one.path)), hidden: !one || one.readonly },
    { label: 'Дублировать', icon: 'copy', shortcut: 'Mod+D', action: async () => { for (const p of paths) await sys.fs.copy(p, await sys.fs.freeName(dirname(p), stem(basename(p)) + ' копия' + (ext(p) ? '.' + ext(p) : ''))); }, hidden: entries.some((e) => e.readonly) },
    { label: archive ? 'Распаковать' : 'Сжать в ZIP', icon: 'archive', action: async () => { try { if (archive) { const r = await extract(one.path); sys.notify.post({ app: 'archiver', title: 'Распаковано', body: `${r.files} файлов → ${basename(r.dir)}`, transient: true, sound: false }); } else { const out = await compress(paths); sys.notify.post({ app: 'archiver', title: 'Архив создан', body: basename(out), transient: true, sound: false }); } } catch (x) { sys.shell.toastError(x); } }, hidden: entries.some((e) => e.readonly) },
    { divider: true },
    { label: 'Скопировать', icon: 'copy', shortcut: 'Mod+C', action: () => sys.clipboard.setFiles(paths, 'copy') },
    { label: 'Вырезать', icon: 'scissors', shortcut: 'Mod+X', action: () => sys.clipboard.setFiles(paths, 'cut'), hidden: entries.some((e) => e.readonly) },
    { label: 'Скопировать путь', icon: 'link', action: () => sys.clipboard.copyText(paths.join('\n')) },
    { node: tagRow(entries, onChange) },
    { divider: true },
    { label: 'Показать в Finder', icon: 'folder-search', action: () => sys.apps.launch('finder', { path: dirname(paths[0]), select: basename(paths[0]) }), hidden: !!dir },
    { label: 'Открыть в Терминале', icon: 'square-terminal', action: () => sys.apps.launch('terminal', { cwd: one?.type === 'dir' ? one.path : dirname(paths[0]) }) },
    one && one.type === 'file' && kindOf(one.name) === 'image' ? { label: 'Сделать обоями', icon: 'image', action: () => sys.settings.set('appearance.wallpaper', 'file:' + one.path) } : null,
    { divider: true },
    { label: 'В Корзину', icon: 'trash-2', shortcut: 'Mod+Backspace', danger: true, action: () => trashItems(paths).catch((x) => sys.shell.toastError(x)), hidden: entries.some((e) => e.readonly || sys.fs.isProtected(e.path)) },
  ];
}
function openWithMenuSync(path) {
  const def = sys.apps.defaultFor(path);
  const seen = new Set();
  const list = [...sys.apps.handlers(path), sys.apps.get('textedit')].filter((a) => a && !seen.has(a.id) && seen.add(a.id));
  return list.map((a) => ({ label: a.name + (a.id === def ? ' (по умолчанию)' : ''), icon: appIcon(a.icon), action: () => sys.apps.open(path, { with: a.id }) }))
    .concat([{ divider: true }, { label: 'Другая программа…', action: async () => { const id = await sys.shell.chooseApp(path, true); if (id) sys.apps.open(path, { with: id }); } }]);
}
function tagRow(entries, onChange) {
  const cur = new Set(entries.flatMap((e) => e.tags || []));
  return h('div', { class: 'menu-tags' }, TAGS.map(([t, c, name]) => h('button', { class: ['swatch', cur.has(t) && 'on'], style: { '--c': c, width: '16px', height: '16px' }, title: name, 'aria-label': `Метка: ${name}`, onclick: async (e) => {
    e.stopPropagation();
    const on = !cur.has(t);
    for (const en of entries) await sys.fs.setTags(en.path, on ? [...(en.tags || []), t] : (en.tags || []).filter((x) => x !== t));
    on ? cur.add(t) : cur.delete(t);
    e.currentTarget.classList.toggle('on', on);
    onChange?.();
  } })));
}

// ---------- Get Info ----------
export async function getInfo(path) {
  const st = await sys.fs.stat(path);
  const proc = sys.proc.spawn({ appId: 'finder', name: 'Свойства', icon: 'finder' });
  const win = sys.wm.create({ app: sys.apps.get('finder'), proc, title: `Свойства: ${st.name}`, width: 360, height: 560, minWidth: 320, resizable: true });
  win.noSession = true;
  const body = h('div', { class: 'scroll info-pane' });
  win.body.append(body);
  const render = async () => {
    const s = await sys.fs.stat(path).catch(() => null);
    if (!s) return win.close();
    const size = h('span', { class: 'val' }, s.type === 'dir' ? 'считаю…' : `${humanSize(s.size)} (${(s.size || 0).toLocaleString('ru-RU')} байт)`);
    const icon = h('div', { class: 'info-icon', html: s.app ? appIcon(sys.apps.get(s.app)?.icon) : fileIcon(s) });
    const th = await thumbnail(s, 200).catch(() => null);
    if (th) icon.replaceChildren(h('img', { src: th, alt: '' }));
    const name = h('input', { class: 'field', value: s.name, disabled: s.readonly || sys.fs.isProtected(path) });
    name.addEventListener('change', async () => { try { const n = await sys.fs.rename(path, name.value); path = n.path; win.setTitle(`Свойства: ${n.name}`); } catch (e) { sys.shell.toastError(e); name.value = basename(path); } });
    const kv = (k, v) => h('div', { class: 'info-row' }, h('span', { class: 'muted' }, k), v instanceof Node ? v : h('span', { class: 'val selectable' }, v));
    const mode = s.mode;
    const own = s.owner === sys.users.current?.name || sys.users.isElevated();
    const permRow = (label, shift) => h('div', { class: 'perm-row' }, h('span', {}, label), ...[['r', 4, 'чтение'], ['w', 2, 'запись'], ['x', 1, 'выполнение']].map(([k, bit, l]) => h('label', { class: 'row-flex small' }, h('input', { type: 'checkbox', class: 'check', checked: !!((mode >> shift) & bit), disabled: !own || s.readonly, onchange: async (e) => { const m = e.target.checked ? mode | (bit << shift) : mode & ~(bit << shift); try { await sys.fs.chmod(path, m); render(); } catch (x) { sys.shell.toastError(x); render(); } } }), l)));
    const assoc = s.type === 'file' && !s.app && ext(s.name) ? (() => {
      const apps = sys.apps.handlers(path).concat([sys.apps.get('textedit')]);
      const uniq = [...new Map(apps.filter(Boolean).map((a) => [a.id, a])).values()];
      const def = sys.apps.defaultFor(path);
      return h('div', { class: 'col-flex' }, selectEl(uniq.map((a) => [a.id, a.name]), def || '', (v) => sys.apps.setDefault(ext(s.name), v)), h('span', { class: 'xs faint' }, `Используется для всех файлов .${ext(s.name)}`));
    })() : null;
    body.replaceChildren(
      h('div', { class: 'info-head' }, icon, name),
      h('section', { class: 'info-sec' }, h('h4', {}, 'Основные'),
        kv('Тип', s.kindName), kv('Размер', size), kv('Где', s.path === '/' ? '/' : dirname(s.path)),
        kv('Создан', fmtDate(s.ctime)), kv('Изменён', fmtDate(s.mtime)),
        s.mount !== '/' ? kv('Том', sys.fs.mountOf(path).name || s.mount) : null,
        kv('Метки', h('div', { class: 'swatches' }, TAGS.map(([t, c, n]) => h('button', { class: ['swatch', s.tags.includes(t) && 'on'], style: { '--c': c }, title: n, onclick: async () => { await sys.fs.setTags(path, s.tags.includes(t) ? s.tags.filter((x) => x !== t) : [...s.tags, t]); render(); } }))))),
      assoc ? h('section', { class: 'info-sec' }, h('h4', {}, 'Открывать в программе'), assoc) : null,
      h('section', { class: 'info-sec' }, h('h4', {}, 'Доступ'),
        kv('Владелец', s.owner), kv('Права', h('code', {}, sys.fs.modeString(path, s.type) + '  ' + mode.toString(8).padStart(3, '0'))),
        permRow('Владелец', 6), permRow('Остальные', 0),
        s.readonly ? h('div', { class: 'xs faint' }, 'Том доступен только для чтения') : null),
    );
    hydrateIcons(body);
    if (s.type === 'dir') sys.fs.du(path).then((d) => { size.textContent = `${humanSize(d.bytes)} на диске, ${d.files} файлов, ${d.dirs} папок`; }).catch(() => { size.textContent = 'нет доступа'; });
  };
  win.proc.on(sys.bus.on('fs', (e) => { if (e.path === path) render(); }));
  render();
  return win;
}
