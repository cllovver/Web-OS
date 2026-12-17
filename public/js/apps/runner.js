// Runner: runs programs in an isolated sandbox iframe (opaque origin: no access to Nimbus files, storage or the
// session). Web apps (.html), JavaScript, Python (Pyodide) and DOS programs (.exe, .com, .zip, .jsdos via js-dos).
// Shield checks every program right before it starts.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { fileIcon } from '../ui/icons.js';
import { dialog, limitNote } from '../ui/components.js';
import { openFile } from '../ui/filedialog.js';
import { scan, zipEntries } from '../scanner.js';
import { basename, ext } from '../core/util.js';

const KIND = { html: 'html', htm: 'html', js: 'js', mjs: 'js', py: 'py', exe: 'dos', com: 'dos', jsdos: 'dos', zip: 'dos' };
const LABEL = { html: 'веб-приложение', js: 'JavaScript', py: 'Python', dos: 'DOS' };
const EXAMPLES = {
  'Привет.py': 'name = "Nimbus"\nfor i in range(3):\n    print(f"{i + 1}. Привет из Python в {name}!")\n\nimport math\nprint("π ≈", round(math.pi, 6))\n',
  'Часы.html': '<!DOCTYPE html>\n<html lang="ru"><meta charset="utf-8"><title>Часы</title>\n<body style="margin:0;display:grid;place-items:center;height:100vh;background:#111;color:#fff;font:64px system-ui">\n<div id="t"></div>\n<script>setInterval(() => t.textContent = new Date().toLocaleTimeString("ru-RU"), 250)</script>\n</body></html>\n',
  'Фибоначчи.js': 'const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));\nfor (let i = 0; i <= 15; i++) console.log(i, fib(i));\nreturn "готово";\n',
};

export const runnable = (name) => !!KIND[ext(name)];

async function shieldCheck(bytes, name) {
  const v = await scan(new Uint8Array(bytes.slice(0, 32 * 1048576)), name, { size: bytes.byteLength });
  if (v.verdict === 'clean') return true;
  sys.log?.warn('shield', `Проверка перед запуском ${name}: ${v.verdict}`);
  return dialog({
    title: v.verdict === 'malicious' ? 'Shield заблокировал запуск' : 'Подозрительная программа', icon: 'shield-alert',
    message: v.threats.map((t) => `• ${t.name}: ${t.detail}`).join('\n') + (v.verdict === 'malicious' ? '' : '\n\nОна запустится в изолированной песочнице без доступа к вашим файлам.'),
    buttons: v.verdict === 'malicious' ? [{ label: 'OK', value: false, primary: true }] : [{ label: 'Отмена', value: false }, { label: 'Всё равно запустить', value: true, primary: true }],
  });
}

class Runner {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Запуск программ', width: 820, height: 580, minWidth: 340, minHeight: 300 });
    this.win.menus = () => this.menus();
    this.onMsg = (e) => this.message(e);
    addEventListener('message', this.onMsg);
    this.win.onClose.push(() => removeEventListener('message', this.onMsg));
    if (ctx.args?.path) this.run(ctx.args.path); else this.home();
  }
  async home() {
    this.path = null; this.frame = null;
    this.win.setTitle('Запуск программ');
    fill(this.win.toolbar, h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => this.pick() }, 'Открыть программу…'));
    const list = h('div', { class: 'rn-grid' });
    fill(this.win.body, h('div', { class: 'rn-home' },
      h('h2', {}, 'Программы'),
      h('p', { class: 'muted' }, 'Здесь запускаются веб-приложения (.html), JavaScript (.js), Python (.py) и программы и игры для DOS (.exe, .com, .zip, .jsdos). Каждая работает в изолированной песочнице и не видит ваши файлы. Положите их в папку «Программы» или откройте откуда угодно.'),
      list,
      limitNote('Программы для Windows, macOS и iPadOS (.exe Windows, .app, .ipa) браузер выполнить не может. Ближайшая замена: DOS-версии программ и игр через эмулятор, веб-версии приложений через Браузер или Python- и JavaScript-скрипты здесь же.', 'Что не запускается')));
    const dir = sys.fs.home() + '/Apps';
    let files = (await sys.fs.list(dir).catch(() => [])).filter((e) => e.type === 'file' && runnable(e.name));
    if (!files.length && !(await sys.kv.get('runner.examples.' + sys.users.current?.name))) {
      await sys.kv.set('runner.examples.' + sys.users.current?.name, true);
      for (const [n, src] of Object.entries(EXAMPLES)) await sys.fs.write(`${dir}/${n}`, src).catch(() => {});
      files = (await sys.fs.list(dir).catch(() => [])).filter((e) => e.type === 'file' && runnable(e.name));
    }
    fill(list, files.length ? files.map((e) => h('button', { class: 'rn-item', onclick: () => this.run(e.path), title: e.name },
      h('span', { class: 'rn-ico', html: fileIcon(e) }), h('span', { class: 'rn-name' }, e.name), h('span', { class: 'xs muted' }, LABEL[KIND[ext(e.name)]]))) : h('div', { class: 'empty small' }, 'В папке «Программы» пока пусто'));
  }
  async pick() { const [p] = (await openFile({ title: 'Запустить программу', accept: Object.keys(KIND) })) || []; if (p) this.run(p); }
  async run(path) {
    const name = basename(path), kind = KIND[ext(name)];
    this.path = path; this.kind = kind;
    this.win.setTitle(name);
    fill(this.win.toolbar,
      h('button', { class: 'tb', 'aria-label': 'Все программы', 'data-tip': 'Все программы', html: svgSym('layout-grid'), onclick: () => this.home() }),
      h('span', { class: 'grow small muted rn-status' }, LABEL[kind] || ''),
      kind !== 'dos' ? h('button', { class: 'tb', 'aria-label': 'Открыть код', 'data-tip': 'Открыть код', html: svgSym('code'), onclick: () => sys.apps.launch('textedit', { path }) }) : null,
      h('button', { class: 'tb', 'aria-label': 'Перезапустить', 'data-tip': 'Перезапустить', html: svgSym('rotate-cw'), onclick: () => this.run(path) }),
      h('button', { class: 'tb', 'aria-label': 'Остановить', 'data-tip': 'Остановить', html: svgSym('square'), onclick: () => this.stop() }));
    if (!kind) return fill(this.win.body, h('div', { class: 'empty' }, sym('circle-x'), 'Этот тип файлов нельзя запустить'));
    let bytes;
    try { bytes = await (await sys.fs.read(path)).arrayBuffer(); } catch (e) { return fill(this.win.body, h('div', { class: 'empty' }, sym('file-x'), e.message)); }
    fill(this.win.body, h('div', { class: 'empty small' }, 'Проверка Shield…'));
    if (!(await shieldCheck(bytes, name))) return this.home();
    let exe = null;
    if (ext(name) === 'zip') {
      const progs = (zipEntries(new Uint8Array(bytes)) || []).map((e) => e.name).filter((n) => /\.(exe|com|bat)$/i.test(n));
      if (!progs.length) return fill(this.win.body, h('div', { class: 'empty' }, sym('package'), 'В архиве нет DOS-программы (.exe, .com или .bat)'));
      exe = progs.length === 1 ? progs[0] : await dialog({ title: 'Что запустить?', message: 'В архиве несколько программ', buttons: [...progs.slice(0, 6).map((n) => ({ label: n, value: n })), { label: 'Отмена', value: null }] });
      if (!exe) return this.home();
    }
    // allow-same-origin is deliberately absent: the program gets an opaque origin.
    this.frame = h('iframe', { class: 'rn-frame', src: 'sandbox.html', title: name, sandbox: 'allow-scripts allow-pointer-lock allow-forms allow-popups allow-downloads allow-modals', allow: 'fullscreen; autoplay; gamepad', referrerpolicy: 'no-referrer' });
    this.pending = { kind, name, bytes, exe };
    fill(this.win.body, this.frame);
    sys.log?.info('runner', `запуск ${path} (${LABEL[kind]})`);
  }
  message(e) {
    if (!this.frame || e.source !== this.frame.contentWindow || !e.data) return;
    const d = e.data;
    if (d.nimbus === 'ready' && this.pending) { const p = this.pending; this.pending = null; this.frame.contentWindow.postMessage({ nimbus: 'run', ...p }, '*', [p.bytes]); }
    if (d.nimbus === 'status') { const s = this.win.toolbar.querySelector('.rn-status'); if (s) s.textContent = d.message || LABEL[this.kind] || ''; }
  }
  stop() { if (!this.frame) return; this.frame.remove(); this.frame = null; fill(this.win.body, h('div', { class: 'empty' }, sym('square'), 'Программа остановлена', h('button', { class: 'btn primary', onclick: () => this.run(this.path) }, 'Запустить снова'))); }
  menus() {
    return [{ label: 'Программа', items: [
      { label: 'Открыть…', shortcut: 'Mod+O', action: () => this.pick() },
      { label: 'Перезапустить', disabled: !this.path, action: () => this.run(this.path) },
      { label: 'Остановить', disabled: !this.frame, action: () => this.stop() },
      { label: 'Открыть код', disabled: !this.path || this.kind === 'dos', action: () => sys.apps.launch('textedit', { path: this.path }) },
      { divider: true }, { label: 'Все программы', action: () => this.home() }] }];
  }
}

export default { window: {}, async main(ctx) { new Runner(ctx); } };
