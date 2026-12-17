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
const LABEL = { html: 'web app', js: 'JavaScript', py: 'Python', dos: 'DOS' };
const EXAMPLES = {
  'Hello.py': 'name = "Nimbus"\nfor i in range(3):\n    print(f"{i + 1}. Hello from Python in {name}!")\n\nimport math\nprint("π ≈", round(math.pi, 6))\n',
  'Clock.html': '<!DOCTYPE html>\n<html lang="en"><meta charset="utf-8"><title>Clock</title>\n<body style="margin:0;display:grid;place-items:center;height:100vh;background:#111;color:#fff;font:64px system-ui">\n<div id="t"></div>\n<script>setInterval(() => t.textContent = new Date().toLocaleTimeString("en-US"), 250)</script>\n</body></html>\n',
  'Fibonacci.js': 'const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));\nfor (let i = 0; i <= 15; i++) console.log(i, fib(i));\nreturn "done";\n',
};

export const runnable = (name) => !!KIND[ext(name)];

async function shieldCheck(bytes, name) {
  const v = await scan(new Uint8Array(bytes.slice(0, 32 * 1048576)), name, { size: bytes.byteLength });
  if (v.verdict === 'clean') return true;
  sys.log?.warn('shield', `Pre-launch check of ${name}: ${v.verdict}`);
  return dialog({
    title: v.verdict === 'malicious' ? 'Shield blocked the launch' : 'Suspicious program', icon: 'shield-alert',
    message: v.threats.map((t) => `• ${t.name}: ${t.detail}`).join('\n') + (v.verdict === 'malicious' ? '' : '\n\nIt will run in an isolated sandbox with no access to your files.'),
    buttons: v.verdict === 'malicious' ? [{ label: 'OK', value: false, primary: true }] : [{ label: 'Cancel', value: false }, { label: 'Run Anyway', value: true, primary: true }],
  });
}

class Runner {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Runner', width: 820, height: 580, minWidth: 340, minHeight: 300 });
    this.win.menus = () => this.menus();
    this.onMsg = (e) => this.message(e);
    addEventListener('message', this.onMsg);
    this.win.onClose.push(() => removeEventListener('message', this.onMsg));
    if (ctx.args?.path) this.run(ctx.args.path); else this.home();
  }
  async home() {
    this.path = null; this.frame = null;
    this.win.setTitle('Runner');
    fill(this.win.toolbar, h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => this.pick() }, 'Open Program…'));
    const list = h('div', { class: 'rn-grid' });
    fill(this.win.body, h('div', { class: 'rn-home' },
      h('h2', {}, 'Programs'),
      h('p', { class: 'muted' }, "Run web apps (.html), JavaScript (.js), Python (.py) and DOS programs and games (.exe, .com, .zip, .jsdos) here. Each one runs in an isolated sandbox and can't see your files. Put them in the Apps folder or open them from anywhere."),
      list,
      limitNote("A browser can't run programs for Windows, macOS and iPadOS (Windows .exe, .app, .ipa). The closest alternatives: DOS versions of programs and games through the emulator, web versions of apps through Browser, or Python and JavaScript scripts right here.", "What doesn't run")));
    const dir = sys.fs.home() + '/Apps';
    let files = (await sys.fs.list(dir).catch(() => [])).filter((e) => e.type === 'file' && runnable(e.name));
    if (!files.length && !(await sys.kv.get('runner.examples.' + sys.users.current?.name))) {
      await sys.kv.set('runner.examples.' + sys.users.current?.name, true);
      for (const [n, src] of Object.entries(EXAMPLES)) await sys.fs.write(`${dir}/${n}`, src).catch(() => {});
      files = (await sys.fs.list(dir).catch(() => [])).filter((e) => e.type === 'file' && runnable(e.name));
    }
    fill(list, files.length ? files.map((e) => h('button', { class: 'rn-item', onclick: () => this.run(e.path), title: e.name },
      h('span', { class: 'rn-ico', html: fileIcon(e) }), h('span', { class: 'rn-name' }, e.name), h('span', { class: 'xs muted' }, LABEL[KIND[ext(e.name)]]))) : h('div', { class: 'empty small' }, 'The Apps folder is empty so far'));
  }
  async pick() { const [p] = (await openFile({ title: 'Run a program', accept: Object.keys(KIND) })) || []; if (p) this.run(p); }
  async run(path) {
    const name = basename(path), kind = KIND[ext(name)];
    this.path = path; this.kind = kind;
    this.win.setTitle(name);
    fill(this.win.toolbar,
      h('button', { class: 'tb', 'aria-label': 'All Programs', 'data-tip': 'All Programs', html: svgSym('layout-grid'), onclick: () => this.home() }),
      h('span', { class: 'grow small muted rn-status' }, LABEL[kind] || ''),
      kind !== 'dos' ? h('button', { class: 'tb', 'aria-label': 'Open Code', 'data-tip': 'Open Code', html: svgSym('code'), onclick: () => sys.apps.launch('textedit', { path }) }) : null,
      h('button', { class: 'tb', 'aria-label': 'Restart', 'data-tip': 'Restart', html: svgSym('rotate-cw'), onclick: () => this.run(path) }),
      h('button', { class: 'tb', 'aria-label': 'Stop', 'data-tip': 'Stop', html: svgSym('square'), onclick: () => this.stop() }));
    if (!kind) return fill(this.win.body, h('div', { class: 'empty' }, sym('circle-x'), "This kind of file can't be run"));
    let bytes;
    try { bytes = await (await sys.fs.read(path)).arrayBuffer(); } catch (e) { return fill(this.win.body, h('div', { class: 'empty' }, sym('file-x'), e.message)); }
    fill(this.win.body, h('div', { class: 'empty small' }, 'Shield check…'));
    if (!(await shieldCheck(bytes, name))) return this.home();
    let exe = null;
    if (ext(name) === 'zip') {
      const progs = (zipEntries(new Uint8Array(bytes)) || []).map((e) => e.name).filter((n) => /\.(exe|com|bat)$/i.test(n));
      if (!progs.length) return fill(this.win.body, h('div', { class: 'empty' }, sym('package'), 'The archive has no DOS program (.exe, .com or .bat)'));
      exe = progs.length === 1 ? progs[0] : await dialog({ title: 'What should run?', message: 'The archive has several programs', buttons: [...progs.slice(0, 6).map((n) => ({ label: n, value: n })), { label: 'Cancel', value: null }] });
      if (!exe) return this.home();
    }
    // allow-same-origin is deliberately absent: the program gets an opaque origin.
    this.frame = h('iframe', { class: 'rn-frame', src: 'sandbox.html', title: name, sandbox: 'allow-scripts allow-pointer-lock allow-forms allow-popups allow-downloads allow-modals', allow: 'fullscreen; autoplay; gamepad', referrerpolicy: 'no-referrer' });
    this.pending = { kind, name, bytes, exe };
    fill(this.win.body, this.frame);
    sys.log?.info('runner', `running ${path} (${LABEL[kind]})`);
  }
  message(e) {
    if (!this.frame || e.source !== this.frame.contentWindow || !e.data) return;
    const d = e.data;
    if (d.nimbus === 'ready' && this.pending) { const p = this.pending; this.pending = null; this.frame.contentWindow.postMessage({ nimbus: 'run', ...p }, '*', [p.bytes]); }
    if (d.nimbus === 'status') { const s = this.win.toolbar.querySelector('.rn-status'); if (s) s.textContent = d.message || LABEL[this.kind] || ''; }
  }
  stop() { if (!this.frame) return; this.frame.remove(); this.frame = null; fill(this.win.body, h('div', { class: 'empty' }, sym('square'), 'The program stopped', h('button', { class: 'btn primary', onclick: () => this.run(this.path) }, 'Run Again'))); }
  menus() {
    return [{ label: 'Program', items: [
      { label: 'Open…', shortcut: 'Mod+O', action: () => this.pick() },
      { label: 'Restart', disabled: !this.path, action: () => this.run(this.path) },
      { label: 'Stop', disabled: !this.frame, action: () => this.stop() },
      { label: 'Open Code', disabled: !this.path || this.kind === 'dos', action: () => sys.apps.launch('textedit', { path: this.path }) },
      { divider: true }, { label: 'All Programs', action: () => this.home() }] }];
  }
}

export default { window: {}, async main(ctx) { new Runner(ctx); } };
