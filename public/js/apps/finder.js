import { api, freeName } from '../api.js';
import { h, contextMenu, onContext, ask, confirmBox, notify, on, emit, fmtDate } from '../ui.js';
import { APP_ICONS, UI, fileIcon } from '../icons.js';
import { humanSize, join, basename, dirname, kindOf, isRunnable, normPath } from '../filetypes.js';
import { launch } from '../wm.js';
import { openFile, download, uploadFiles, pickFiles, moveToTrash, thumb } from '../main.js';

const PLACES = [
  ['Рабочий стол', '/Desktop'], ['Документы', '/Documents'], ['Загрузки', '/Downloads'], ['Изображения', '/Pictures'],
  ['Музыка', '/Music'], ['Фильмы', '/Movies'], ['Программы', '/Apps'],
];

export default {
  id: 'finder', name: 'Finder', icon: APP_ICONS.finder, width: 860, height: 540,
  async launch(win, args) {
    let cwd = normPath(args.path || '/Desktop');
    const history = [cwd]; let hi = 0;
    let view = localStorage.getItem('nimbus.finder.view') || 'grid';
    let items = [], sel = new Set(), filter = '';

    const back = h('button', { class: 'tb', 'aria-label': 'Назад', html: UI.back, onclick: () => { if (hi > 0) go(history[--hi], false); } });
    const fwd = h('button', { class: 'tb', 'aria-label': 'Вперёд', html: UI.fwd, onclick: () => { if (hi < history.length - 1) go(history[++hi], false); } });
    const viewBtn = h('button', { class: 'tb', 'aria-label': 'Вид', onclick: () => { view = view === 'grid' ? 'list' : 'grid'; localStorage.setItem('nimbus.finder.view', view); render(); } });
    const search = h('input', { class: 'field', type: 'search', placeholder: 'Поиск', style: { width: '130px' }, oninput: () => { filter = search.value.toLowerCase(); render(); } });
    const emptyTrash = h('button', { class: 'tb', hidden: true, onclick: async () => {
      if (!(await confirmBox('Очистить корзину?', 'Файлы будут удалены навсегда.', 'Очистить', true))) return;
      for (const e of await api.fs.list('/Trash')) await api.fs.remove(e.path);
      emit('fs-change', {});
    } }, 'Очистить');
    win.toolbar.append(
      h('button', { class: 'tb', 'aria-label': 'Боковая панель', html: UI.sidebar, onclick: () => win.el.classList.toggle('sidebar-open') }),
      back, fwd, emptyTrash,
      h('button', { class: 'tb', 'aria-label': 'Новая папка', html: UI.newFolder, onclick: newFolder }),
      h('button', { class: 'tb', 'aria-label': 'Загрузить', html: UI.upload, onclick: () => pickFiles(cwd) }),
      viewBtn, search);

    const side = h('nav', { class: 'sidebar' }, h('h4', {}, 'Избранное'),
      ...PLACES.map(([name, p]) => sideItem(name, p)),
      h('h4', {}, 'Nimbus'), sideItem('Корзина', '/Trash'), sideItem('Всё облако', '/'));
    function sideItem(name, p) {
      const b = h('button', { class: 'side-item', dataset: { path: p }, onclick: () => { go(p); win.el.classList.remove('sidebar-open'); } },
        h('span', { class: 'mini', html: fileIcon({ type: 'dir', path: p, name }) }), name);
      dropTarget(b, p);
      return b;
    }
    const crumbs = h('div', { class: 'path-crumbs' });
    const grid = h('div', { class: 'files', tabindex: 0 });
    const status = h('div', { class: 'statusbar' });
    win.body.append(h('div', { class: 'split' }, side, h('div', { class: 'content' }, grid, h('div', { class: 'statusbar' }, crumbs, h('span', { style: { marginLeft: 'auto' } }), status))));
    status.style.cssText = 'border:0;background:none;padding:0;height:auto';

    async function go(p, push = true) {
      cwd = normPath(p);
      if (push) { history.splice(hi + 1); history.push(cwd); hi = history.length - 1; }
      sel.clear(); filter = ''; search.value = '';
      await load();
    }
    async function load() {
      try { items = await api.fs.list(cwd); } catch (e) { items = []; notify('Finder', e.message); }
      items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'ru', { numeric: true }) : a.type === 'dir' ? -1 : 1));
      render();
    }
    function render() {
      win.setTitle(cwd === '/' ? 'Облако' : basename(cwd) === 'Trash' ? 'Корзина' : PLACES.find((x) => x[1] === cwd)?.[0] || basename(cwd));
      back.disabled = hi === 0; fwd.disabled = hi >= history.length - 1;
      viewBtn.innerHTML = view === 'grid' ? UI.list : UI.grid;
      emptyTrash.hidden = cwd !== '/Trash';
      side.querySelectorAll('.side-item').forEach((b) => b.classList.toggle('on', b.dataset.path === cwd));
      grid.className = 'files ' + view;
      const shown = items.filter((e) => !filter || e.name.toLowerCase().includes(filter));
      grid.replaceChildren(...shown.map(itemEl));
      if (!shown.length) grid.append(h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, filter ? 'Ничего не найдено' : cwd === '/Trash' ? 'Корзина пуста' : 'Папка пуста. Перетащи сюда файлы или нажми ⇪'));
      const total = items.reduce((s, e) => s + (e.size || 0), 0);
      status.textContent = `${items.length} объект(ов) · ${humanSize(total)}`;
      crumbs.replaceChildren(...['/', ...cwd.split('/').filter(Boolean)].map((part, i, arr) => {
        const p = i === 0 ? '/' : '/' + arr.slice(1, i + 1).join('/');
        return h('button', { onclick: () => go(p) }, i === 0 ? 'Облако' : part, i < arr.length - 1 ? ' ›' : '');
      }));
    }
    function itemEl(e) {
      const el = h('div', { class: 'fi' + (sel.has(e.path) ? ' sel' : ''), draggable: 'true', dataset: { path: e.path } },
        h('div', { class: 'fi-img', html: fileIcon(e) }), h('div', { class: 'fi-name' }, e.name),
        h('div', { class: 'fi-meta date' }, fmtDate(e.mtime)), h('div', { class: 'fi-meta' }, e.type === 'dir' ? '—' : humanSize(e.size)));
      if (kindOf(e.name) === 'image' && view === 'grid') thumb(el.querySelector('.fi-img'), e);
      el.addEventListener('click', (ev) => {
        if (el.dataset.longpressed) return;
        if (ev.pointerType === 'touch' || ev.pointerType === 'pen' || el.dataset.touch) return openEntry(e); // one tap opens on iPad, like Files
        if (!(ev.metaKey || ev.ctrlKey || ev.shiftKey)) sel.clear();
        sel.has(e.path) && (ev.metaKey || ev.ctrlKey) ? sel.delete(e.path) : sel.add(e.path);
        grid.querySelectorAll('.fi').forEach((x) => x.classList.toggle('sel', sel.has(x.dataset.path)));
      });
      el.addEventListener('pointerdown', (ev) => { if (ev.pointerType !== 'mouse') el.dataset.touch = '1'; else delete el.dataset.touch; });
      el.addEventListener('dblclick', () => openEntry(e));
      el.addEventListener('dragstart', (ev) => { if (!sel.has(e.path)) { sel.clear(); sel.add(e.path); } ev.dataTransfer.setData('application/x-nimbus', JSON.stringify([...sel])); });
      if (e.type === 'dir') dropTarget(el, e.path);
      onContext(el, (x, y) => { if (!sel.has(e.path)) { sel.clear(); sel.add(e.path); render(); } menuFor(e, x, y); });
      return el;
    }
    const openEntry = (e) => (e.type === 'dir' ? go(e.path) : openFile(e));
    const selected = () => items.filter((e) => sel.has(e.path));

    function menuFor(e, x, y) {
      const inTrash = cwd === '/Trash';
      contextMenu(x, y, [
        { label: 'Открыть', action: () => openEntry(e) },
        { label: 'Запустить', action: () => launch('runner', { path: e.path }), hidden: !isRunnable(e.name) || e.type === 'dir' },
        { label: 'Открыть как текст', action: () => launch('textedit', { path: e.path }), hidden: e.type === 'dir' },
        '-',
        { label: 'Переименовать', action: () => rename(e), hidden: inTrash },
        { label: 'Дублировать', action: async () => { await api.fs.copy(e.path, await freeName(cwd, e.name.replace(/(\.[^.]+)?$/, ' копия$1'))).catch((er) => notify('Ошибка', er.message)); emit('fs-change', {}); }, hidden: inTrash },
        { label: 'Скачать', action: () => download(e), hidden: e.type === 'dir' },
        { label: 'Сделать обоями', action: () => import('../main.js').then((m) => m.saveSettings({ wallpaper: 'file:' + e.path })), hidden: kindOf(e.name) !== 'image' },
        { label: 'Проверить на вирусы', action: () => launch('shield', { scanPath: e.path }), hidden: e.type === 'dir' },
        '-',
        { label: 'Вернуть на рабочий стол', action: async () => { for (const s of selected()) await api.fs.move(s.path, await freeName('/Desktop', s.name)); emit('fs-change', {}); }, hidden: !inTrash },
        { label: inTrash ? 'Удалить навсегда' : 'Переместить в корзину', danger: true, action: () => trash() },
      ]);
    }
    async function rename(e) {
      const n = await ask('Новое имя', e.name);
      if (!n || n === e.name || n.includes('/')) return;
      await api.fs.move(e.path, join(cwd, n)).catch((er) => notify('Не удалось', er.message));
      emit('fs-change', {});
    }
    async function trash() {
      const list = selected();
      if (!list.length) return;
      if (cwd === '/Trash' && !(await confirmBox('Удалить навсегда?', `${list.length} объект(ов)`, 'Удалить', true))) return;
      await moveToTrash(list).catch((er) => notify('Ошибка', er.message));
    }
    async function newFolder() {
      const n = await ask('Имя папки', 'Новая папка');
      if (!n || n.includes('/')) return;
      await api.fs.mkdir(await freeName(cwd, n));
      emit('fs-change', {});
    }
    // Drop target: internal drag moves files, external files are uploaded there.
    function dropTarget(el, dest) {
      el.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.stopPropagation(); el.classList.add('drop-target'); });
      el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
      el.addEventListener('drop', async (ev) => {
        ev.preventDefault(); ev.stopPropagation(); el.classList.remove('drop-target');
        const internal = ev.dataTransfer.getData('application/x-nimbus');
        if (internal) {
          for (const p of JSON.parse(internal)) if (p !== dest && dirname(p) !== dest) await api.fs.move(p, await freeName(dest, basename(p))).catch((er) => notify('Ошибка', er.message));
          emit('fs-change', {});
        } else if (ev.dataTransfer.files.length) uploadFiles([...ev.dataTransfer.files], dest);
      });
    }
    grid.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); grid.classList.add('drop'); } });
    grid.addEventListener('dragleave', (ev) => { if (!grid.contains(ev.relatedTarget)) grid.classList.remove('drop'); });
    grid.addEventListener('drop', (ev) => { grid.classList.remove('drop'); if (ev.dataTransfer.files.length && !ev.dataTransfer.getData('application/x-nimbus')) { ev.preventDefault(); ev.stopPropagation(); uploadFiles([...ev.dataTransfer.files], cwd); } });
    grid.addEventListener('pointerdown', (ev) => { if (!ev.target.closest('.fi')) { sel.clear(); grid.querySelectorAll('.fi.sel').forEach((x) => x.classList.remove('sel')); } });
    onContext(grid, (x, y, ev) => {
      if (ev.target.closest('.fi')) return;
      contextMenu(x, y, [
        { label: 'Новая папка', action: newFolder },
        { label: 'Новый текстовый файл', action: async () => { const n = await ask('Имя файла', 'Документ.txt'); if (n) { const p = await freeName(cwd, n); await api.fs.write(p, ''); emit('fs-change', {}); launch('textedit', { path: p }); } } },
        { label: 'Загрузить файлы…', action: () => pickFiles(cwd) },
        '-', { label: 'Обновить', action: load },
      ]);
    });
    grid.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Backspace' && (ev.metaKey || ev.ctrlKey)) || ev.key === 'Delete') { ev.preventDefault(); trash(); }
      if (ev.key === 'Enter') { const s = selected(); if (s.length === 1) openEntry(s[0]); }
      if (ev.key === ' ') { const s = selected(); if (s.length === 1 && s[0].type === 'file') { ev.preventDefault(); openFile(s[0]); } }
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'a') { ev.preventDefault(); items.forEach((e) => sel.add(e.path)); render(); }
    });

    win.menus = () => [{ label: 'Файл', items: [
      { label: 'Новое окно Finder', action: () => launch('finder', { path: cwd }) },
      { label: 'Новая папка', action: newFolder },
      { label: 'Загрузить файлы…', action: () => pickFiles(cwd) },
      '-', { label: 'Переместить в корзину', action: trash },
    ] }, { label: 'Вид', items: [
      { label: 'Значки', action: () => { view = 'grid'; render(); } }, { label: 'Список', action: () => { view = 'list'; render(); } },
    ] }];
    const off = on('fs-change', () => load());
    win.onClose.push(off);
    await load();
  },
  onArgs(win, args) { /* multi-window app: not used */ },
};
