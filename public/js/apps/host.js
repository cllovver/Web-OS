// Host for installed third-party apps. Each app runs in apphost.html inside a sandboxed iframe without
// allow-same-origin, so it has an opaque origin: no access to Nimbus storage, cookies or other apps. It talks to
// the system only through the SDK (js/sdk/nimbus-sdk.js) over postMessage, and every call is checked here
// against the permissions the user granted (Settings → Privacy & Security).
import { sys } from '../core/sys.js';
import { h } from '../ui/dom.js';
import { openFile, saveFile } from '../ui/filedialog.js';
import { PERMS } from '../core/perms.js';
import { basename, normPath } from '../core/util.js';

const APPDIR = '/System/Apps';
const DEVICE = { camera: 'camera', microphone: 'microphone', location: 'geolocation' };
let sdkText;

const baseCss = () => `:root{--accent:#6366f1;--bg:#fbfbfd;--fg:#1d1d1f;--fg2:#6e6e73;--fill:rgba(0,0,0,.05);--line:rgba(0,0,0,.1);color-scheme:light;font:14px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif}
:root.dark{--bg:#1e1e20;--fg:#f2f2f7;--fg2:#a1a1a6;--fill:rgba(255,255,255,.08);--line:rgba(255,255,255,.12);color-scheme:dark}
html,body{margin:0;background:var(--bg);color:var(--fg)}*{box-sizing:border-box}
button{font:inherit;color:inherit;background:var(--fill);border:0;border-radius:7px;padding:6px 12px;cursor:pointer;min-height:30px}
button.primary{background:var(--accent);color:#fff}button:disabled{opacity:.45}
input,textarea,select{font:inherit;color:inherit;background:var(--fill);border:1px solid var(--line);border-radius:7px;padding:6px 9px;font-size:max(16px,1em)}
:focus-visible{outline:2px solid var(--accent);outline-offset:1px}a{color:var(--accent)}`;

class Host {
  constructor(ctx) {
    this.ctx = ctx; this.app = ctx.app; this.id = ctx.app.id;
    this.dataKey = `appdata.${this.id}.${sys.users.current?.name}`;
  }
  async start() {
    const app = this.app;
    // Device and network permissions are fixed when the frame loads, so ask for the declared ones up front.
    const granted = {};
    for (const p of app.permissions || []) if (DEVICE[p] || p === 'network') granted[p] = await sys.perms.request(this.id, p, `«${app.name}» запрашивает доступ при запуске`);
    const allow = Object.entries(DEVICE).filter(([p]) => granted[p]).map(([, f]) => f).concat('fullscreen', 'autoplay', 'gamepad').join('; ');
    this.csp = granted.network ? "default-src * data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'" : "default-src data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'";
    const w = app.window || {};
    this.win = this.ctx.openWindow({ title: app.name, width: Math.min(w.width || 640, innerWidth - 20), height: Math.min(w.height || 480, innerHeight - 80), minWidth: w.minWidth || 280, minHeight: w.minHeight || 200, chrome: 'title' });
    this.frame = h('iframe', { class: 'host-frame', src: 'apphost.html', title: app.name, sandbox: 'allow-scripts allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock', allow, referrerpolicy: 'no-referrer' });
    this.win.body.append(this.frame);
    this.onMsg = (e) => { if (e.source === this.frame.contentWindow) this.message(e.data || {}); };
    addEventListener('message', this.onMsg);
    const offs = [sys.bus.on('theme', () => this.send('theme', this.theme()))];
    this.win.onClose.push(() => { removeEventListener('message', this.onMsg); offs.forEach((f) => f()); });
    this.win.onFocus.push(() => this.frame.focus());
  }
  theme() { return { dark: !!sys.theme.dark, accent: sys.theme.accentColor() }; }
  send(ev, data) { this.frame.contentWindow?.postMessage({ nimbusEvent: ev, data }, '*'); }
  async load() {
    const dir = `${APPDIR}/${this.id}`;
    const files = {};
    for (const e of await sys.fs.walk(dir, { sys: true, hidden: true })) if (e.type === 'file') files[e.path.slice(dir.length + 1)] = await sys.fs.read(e.path, { sys: true });
    const entry = this.app.entry || 'index.html';
    if (!files[entry]) throw new Error(`в приложении нет файла ${entry}`);
    sdkText ||= await fetch('js/sdk/nimbus-sdk.js').then((r) => r.text());
    const u = sys.users.current || {};
    this.frame.contentWindow.postMessage({
      nimbusHost: 'load', entry, files, sdk: sdkText, csp: this.csp, baseCss: baseCss(),
      boot: { app: { id: this.id, name: this.app.name, version: this.app.version }, user: { name: u.name, fullName: u.fullName }, theme: this.theme() },
    }, '*');
    this.loaded = true;
    if (this.ctx.args?.path) this.openPath(this.ctx.args.path);
  }
  async openPath(p) {
    const data = await sys.fs.read(p);
    this.send('open', { name: basename(p), path: p, data });
  }
  async message(m) {
    if (m.nimbusHost === 'ready' && !this.loaded) return this.load().catch((e) => sys.shell.toastError(e));
    if (!m.nimbusRpc) return;
    const reply = (r) => this.frame.contentWindow?.postMessage({ nimbusReply: m.nimbusRpc, ...r }, '*');
    try { reply({ result: await this.rpc(String(m.method), Array.isArray(m.args) ? m.args : []) }); } catch (e) { reply({ error: e.message || String(e), code: e.code }); }
  }
  async need(perm, why) {
    if (!(await sys.perms.request(this.id, perm, why))) { const e = new Error(`нет разрешения «${PERMS[perm].name}»`); e.code = 'EPERM'; throw e; }
  }
  async rpc(method, a) {
    const app = this.app;
    switch (method) {
      case 'storage.get': return (await sys.kv.get(this.dataKey, {}))[String(a[0])];
      case 'storage.keys': return Object.keys(await sys.kv.get(this.dataKey, {}));
      case 'storage.set': case 'storage.remove': {
        const d = await sys.kv.get(this.dataKey, {});
        if (method === 'storage.set') d[String(a[0])] = a[1]; else delete d[String(a[0])];
        if (JSON.stringify(d).length > 5e6) throw new Error('хранилище приложения переполнено (лимит 5 МБ)');
        await sys.kv.set(this.dataKey, d); return true;
      }
      case 'files.open': {
        const o = a[0] || {};
        const r = await openFile({ title: `${app.name}: открыть`, accept: Array.isArray(o.accept) ? o.accept.map(String) : [], multiple: !!o.multiple });
        const paths = r ? [].concat(r) : [];
        return Promise.all(paths.map(async (p) => { const st = await sys.fs.stat(p); const data = await sys.fs.read(p); return { name: basename(p), path: p, size: st.size, type: data.type, data }; }));
      }
      case 'files.save': {
        const p = await saveFile({ title: `${app.name}: сохранить`, name: basename(String(a[0] || 'Без имени')) });
        if (!p) return null;
        await sys.fs.write(p, a[1] instanceof Blob ? a[1] : String(a[1] ?? ''));
        return p;
      }
      case 'files.read': await this.need('files', 'Прочитать файл'); return sys.fs.read(normPath(String(a[0])));
      case 'files.write': await this.need('files', 'Сохранить файл'); await sys.fs.write(normPath(String(a[0])), a[1] instanceof Blob ? a[1] : String(a[1] ?? '')); return true;
      case 'files.list': await this.need('files', 'Посмотреть папку'); return (await sys.fs.list(normPath(String(a[0] || sys.fs.home())))).map((e) => ({ name: e.name, type: e.type, size: e.size, mtime: e.mtime }));
      case 'notify': await this.need('notifications'); sys.notify.post({ app: this.id, title: String(a[0] || app.name).slice(0, 120), body: String(a[1] || '').slice(0, 500) }); return true;
      case 'toast': sys.shell.toast(String(a[0]).slice(0, 200), { title: app.name, icon: 'info' }); return true;
      case 'clipboard.write': await sys.clipboard.copyText(String(a[0]), app.name); return true;
      case 'clipboard.read': await this.need('clipboard', 'Прочитать буфер обмена'); return sys.clipboard.readText();
      case 'window.title': this.win.setTitle(String(a[0]).slice(0, 100)); return true;
      case 'window.resize': this.win.setGeometry({ w: Math.max(280, Math.min(innerWidth, +a[0] || this.win.w)), h: Math.max(200, Math.min(innerHeight - 60, +a[1] || this.win.h)) }); return true;
      case 'window.close': setTimeout(() => this.win.close()); return true;
      case 'perm.status': if (!PERMS[a[0]]) throw new Error('неизвестное разрешение'); return sys.perms.status(this.id, a[0]);
      case 'perm.request': if (!PERMS[a[0]]) throw new Error('неизвестное разрешение'); return sys.perms.request(this.id, a[0], String(a[1] || '').slice(0, 200));
      case 'openUrl': { const u = String(a[0]); if (!/^https?:\/\//i.test(u)) throw new Error('можно открывать только http(s)-ссылки'); await sys.apps.launch('browser', { url: u }); return true; }
      case 'log': sys.log?.[a[0] === 'error' ? 'error' : 'info'](this.id, String(a[1]).slice(0, 1000)); return true;
      default: throw new Error(`неизвестный метод ${method}`);
    }
  }
}

export default {
  window: {},
  async main(ctx) { ctx.host = new Host(ctx); await ctx.host.start(); },
  onArgs(ctx, a) { if (a?.path) ctx.host?.openPath(a.path); },
};
