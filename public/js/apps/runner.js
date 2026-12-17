// Runner: executes programs in an isolated sandbox iframe (opaque origin, no access to Nimbus data).
// HTML apps, JavaScript, Python (Pyodide) and DOS programs .exe/.com/.zip/.jsdos (js-dos emulator).
import { api } from '../api.js';
import { h, dialog, on } from '../ui.js';
import { APP_ICONS, fileIcon } from '../icons.js';
import { basename, ext, isRunnable } from '../filetypes.js';
import { zipEntries, scan } from '../scanner.js';
import { launch } from '../wm.js';
import { pickFiles } from '../main.js';

const KIND = { html: 'html', htm: 'html', js: 'js', py: 'py', exe: 'dos', com: 'dos', jsdos: 'dos', zip: 'dos' };

export default {
  id: 'runner', name: 'Запуск', icon: APP_ICONS.runner, width: 800, height: 560,
  async launch(win, args) {
    if (!args.path) return home(win);
    const path = args.path, name = basename(path), kind = KIND[ext(name)];
    win.setTitle(name);
    if (!kind) { win.body.append(h('div', { class: 'empty' }, 'Этот файл нельзя запустить')); return; }

    const blob = await api.fs.read(path);
    const bytes = await blob.arrayBuffer();

    // Shield checks every program right before it starts.
    const verdict = await scan(new Uint8Array(bytes.slice(0, 32 * 1048576)), name, { size: bytes.byteLength });
    if (verdict.verdict !== 'clean') {
      const ok = await dialog({
        title: verdict.verdict === 'malicious' ? 'Shield заблокировал запуск' : 'Подозрительная программа',
        message: verdict.threats.map((t) => `• ${t.name}: ${t.detail}`).join('\n') + (verdict.verdict === 'malicious' ? '' : '\n\nПрограмма запустится в изолированной песочнице.'),
        buttons: verdict.verdict === 'malicious' ? [{ label: 'OK', value: false, primary: true }] : [{ label: 'Отмена', value: false }, { label: 'Всё равно запустить', value: true, primary: true }],
      });
      if (!ok) return win.close();
    }

    let exe = null;
    if (ext(name) === 'zip') {
      const runnable = (zipEntries(new Uint8Array(bytes)) || []).map((e) => e.name).filter((n) => /\.(exe|com|bat)$/i.test(n) && !/\/$/.test(n));
      if (!runnable.length) { win.body.append(h('div', { class: 'empty' }, 'В архиве нет DOS-программы (.exe, .com или .bat)')); return; }
      exe = runnable.length === 1 ? runnable[0] : await dialog({
        title: 'Что запустить?', message: 'В архиве несколько программ',
        buttons: [...runnable.slice(0, 5).map((n) => ({ label: n, value: n })), { label: 'Отмена', value: null }],
      });
      if (!exe) return win.close();
    }

    // allow-same-origin is deliberately absent: the program cannot read cookies, storage or call the Nimbus API.
    const frame = h('iframe', {
      class: 'runner-frame', src: 'sandbox.html', title: name,
      sandbox: 'allow-scripts allow-pointer-lock allow-forms allow-popups allow-downloads',
      allow: 'fullscreen; autoplay; gamepad', referrerpolicy: 'no-referrer',
    });
    win.body.append(frame);
    const onMsg = (e) => {
      if (e.source !== frame.contentWindow || !e.data) return;
      if (e.data.nimbus === 'ready') frame.contentWindow.postMessage({ nimbus: 'run', kind, name, bytes, exe }, '*', [bytes]);
      if (e.data.nimbus === 'status' && e.data.message) win.setTitle(`${name} — ${e.data.message}`);
      if (e.data.nimbus === 'status' && !e.data.message) win.setTitle(name);
    };
    addEventListener('message', onMsg);
    win.onClose.push(() => removeEventListener('message', onMsg));
    win.menus = () => [{ label: 'Программа', items: [
      { label: 'Перезапустить', action: () => { win.close(); launch('runner', { path }); } },
      { label: 'Открыть код', action: () => launch('textedit', { path }), hidden: kind === 'dos' },
    ] }];
  },
};

async function home(win) {
  const list = h('div', { class: 'files grid' });
  win.body.append(h('div', { class: 'content' },
    h('div', { class: 'pane', style: { flex: 'none', paddingBottom: '0' } },
      h('h2', {}, 'Программы'),
      h('p', { style: { color: 'var(--fg2)', margin: '0 0 6px' } }, 'Положи программы в папку «Программы» и запускай отсюда. Поддерживаются: веб-приложения (.html), JavaScript (.js), Python (.py), программы и игры DOS (.exe, .com, .zip, .jsdos). Всё запускается в изолированной песочнице.'),
      h('button', { class: 'btn', onclick: () => pickFiles('/Apps') }, 'Добавить программу…')),
    list));
  const render = async () => {
    const files = (await api.fs.list('/Apps').catch(() => [])).filter((e) => e.type === 'file' && isRunnable(e.name));
    list.replaceChildren(...files.map((e) => {
      const el = h('div', { class: 'fi' }, h('div', { class: 'fi-img', html: fileIcon(e) }), h('div', { class: 'fi-name' }, e.name));
      el.addEventListener('click', () => launch('runner', { path: e.path }));
      return el;
    }));
    if (!files.length) list.append(h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, 'Пока пусто'));
  };
  win.onClose.push(on('fs-change', render));
  render();
}
