import { api, freeName } from '../api.js';
import { h, ask, confirmBox, notify, emit } from '../ui.js';
import { APP_ICONS, UI } from '../icons.js';
import { basename, dirname, ext, kindOf, isRunnable } from '../filetypes.js';
import { launch } from '../wm.js';

const CODE = ['js', 'mjs', 'ts', 'css', 'py', 'sh', 'json', 'html', 'htm', 'xml', 'c', 'h', 'cpp', 'rs', 'go', 'java', 'sql', 'yml', 'yaml', 'toml', 'ini', 'bat'];

export default {
  id: 'textedit', name: 'Заметки', icon: APP_ICONS.notes, width: 680, height: 520,
  async launch(win, args) {
    let path = args.path || null;
    let saved = '';
    const ta = h('textarea', { class: 'editor', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', placeholder: 'Начни писать…' });
    const runBtn = h('button', { class: 'tb', 'aria-label': 'Запустить', html: UI.play, hidden: true, onclick: async () => { await save(); launch('runner', { path }); } });
    win.toolbar.append(runBtn, h('button', { class: 'tb', 'aria-label': 'Сохранить', html: UI.save, onclick: () => save() }));
    win.body.append(ta);

    const title = () => {
      win.setTitle(path ? basename(path) : 'Без названия');
      win.el.querySelector('.w-title').classList.toggle('dirty-dot', ta.value !== saved);
      ta.classList.toggle('code', !!path && CODE.includes(ext(path)));
      runBtn.hidden = !path || !isRunnable(path);
    };
    if (path) {
      try {
        const st = await api.fs.stat(path);
        if (st.size > 5 * 1048576) { ta.value = ''; ta.placeholder = 'Файл слишком большой для текстового редактора'; ta.disabled = true; }
        else if (kindOf(path) !== 'text' && kindOf(path) !== 'web' && kindOf(path) !== 'other') { ta.value = ''; ta.placeholder = 'Это не текстовый файл'; ta.disabled = true; }
        else ta.value = saved = await api.fs.readText(path);
      } catch (e) { notify('Заметки', e.message); }
    }
    title();
    ta.addEventListener('input', title);
    ta.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
      if (e.key === 'Tab' && ta.classList.contains('code')) { e.preventDefault(); document.execCommand('insertText', false, '    '); }
    });
    async function save() {
      if (ta.disabled) return;
      if (!path) {
        const n = await ask('Сохранить как', 'Заметка.txt');
        if (!n) return;
        path = await freeName('/Documents', n.replace(/\//g, '_'));
      }
      const r = await api.fs.write(path, new Blob([ta.value], { type: 'text/plain' })).catch((e) => { notify('Не сохранено', e.message); return null; });
      if (!r) return;
      if (r.quarantined) { notify('Shield', 'Содержимое похоже на вредоносный код, файл помещён в карантин'); return; }
      saved = ta.value; title();
      emit('fs-change', { dir: dirname(path) });
    }
    win.beforeClose = () => {
      if (ta.value === saved) return true;
      confirmBox('Закрыть без сохранения?', 'Изменения будут потеряны.', 'Закрыть', true).then((ok) => { if (ok) { saved = ta.value; win.close(); } });
      return false;
    };
    win.menus = () => [{ label: 'Файл', items: [
      { label: 'Новая заметка', action: () => launch('textedit') },
      { label: 'Сохранить', shortcut: '⌘S', action: save },
    ] }];
    setTimeout(() => ta.focus(), 50);
  },
};
