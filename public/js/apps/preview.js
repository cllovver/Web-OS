import { api } from '../api.js';
import { h, notify } from '../ui.js';
import { APP_ICONS, UI } from '../icons.js';
import { basename, dirname, kindOf } from '../filetypes.js';
import { download } from '../main.js';

const L = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5${d}"/></svg>`;

export default {
  id: 'preview', name: 'Просмотр', icon: APP_ICONS.preview, width: 820, height: 580,
  async launch(win, args) {
    let path = args.path;
    if (!path) { win.body.append(h('div', { class: 'empty' }, 'Открой файл через Finder или рабочий стол')); return; }
    let scale = 1, rot = 0;
    const stage = h('div', { class: 'stage' });
    const prev = h('button', { class: 'tb', 'aria-label': 'Предыдущий', html: UI.back, onclick: () => step(-1) });
    const next = h('button', { class: 'tb', 'aria-label': 'Следующий', html: UI.fwd, onclick: () => step(1) });
    win.toolbar.append(prev, next,
      h('button', { class: 'tb', 'aria-label': 'Уменьшить', html: L('M8.5 11h5'), onclick: () => zoom(1 / 1.25) }),
      h('button', { class: 'tb', 'aria-label': 'Увеличить', html: L('M8.5 11h5M11 8.5v5'), onclick: () => zoom(1.25) }),
      h('button', { class: 'tb', 'aria-label': 'Повернуть', html: UI.reload, onclick: () => { rot = (rot + 90) % 360; apply(); } }),
      h('button', { class: 'tb', 'aria-label': 'Скачать', html: UI.share, onclick: () => download({ path, name: basename(path) }) }));
    win.body.append(stage);
    let siblings = [];

    const apply = () => { const img = stage.querySelector('img'); if (img) img.style.transform = `scale(${scale}) rotate(${rot}deg)`; };
    const zoom = (f) => { scale = Math.min(8, Math.max(.2, scale * f)); apply(); };
    async function show() {
      scale = 1; rot = 0;
      win.setTitle(basename(path));
      const k = kindOf(path);
      const url = await api.fs.url(path);
      if (k === 'pdf') {
        stage.replaceChildren(h('iframe', { src: url, title: basename(path) }));
      } else {
        const img = h('img', { src: url, alt: basename(path), draggable: 'false' });
        img.onerror = () => stage.replaceChildren(h('div', { class: 'empty' }, 'Не удалось показать изображение'));
        img.addEventListener('dblclick', () => { scale = scale === 1 ? 2 : 1; apply(); });
        stage.replaceChildren(img);
      }
      prev.hidden = next.hidden = k === 'pdf' || siblings.length < 2;
    }
    async function step(d) {
      const i = siblings.indexOf(path);
      if (i < 0) return;
      path = siblings[(i + d + siblings.length) % siblings.length];
      show();
    }
    win.el.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); });
    win.el.tabIndex = -1;
    try {
      siblings = (await api.fs.list(dirname(path))).filter((e) => kindOf(e.name) === 'image').map((e) => e.path).sort();
    } catch {}
    try { await show(); } catch (e) { notify('Просмотр', e.message); }
  },
};
