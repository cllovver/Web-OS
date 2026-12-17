// Application Manager: the registry of built-in and installed apps, launching, file associations,
// installation, removal, updates and login items.
import { BUILTIN } from './registry.js';
import { kv } from './kv.js';
import { sys } from './sys.js';
import { err } from './errors.js';
import { ext, kindOf } from '../filetypes.js';
import { join, basename, normPath } from './util.js';

const APPDIR = '/System/Apps';
const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
export { cmpVer };

export class AppManager {
  constructor(bus) {
    this.bus = bus;
    this.builtin = new Map(BUILTIN.map((a) => [a.id, a]));
    this.installed = {};
    this.modules = new Map();
    this.instances = new Map(); // pid -> instance
  }
  async load() { this.installed = await kv.get('apps.installed', {}); }
  isHidden(id) { return (sys.settings?.get('apps.hidden') || []).includes(id); }
  get(id) {
    const b = this.builtin.get(id);
    if (b) return b;
    const i = this.installed[id];
    return i ? { ...i.manifest, id, builtin: false, removable: true, installed: i.installed, source: i.source, icon: i.manifest.icon ? `${APPDIR}/${id}/${i.manifest.icon}` : 'generic' } : null;
  }
  all({ hidden = false } = {}) {
    const list = [...this.builtin.values(), ...Object.keys(this.installed).map((id) => this.get(id))];
    return hidden ? list : list.filter((a) => !this.isHidden(a.id));
  }
  find(q) {
    q = String(q).toLowerCase();
    return this.all().find((a) => a.id === q || a.name.toLowerCase() === q) || this.all().find((a) => a.name.toLowerCase().startsWith(q));
  }
  running(id) { return sys.proc.byApp(id).filter((p) => p.state !== 'zombie'); }

  // ---------- launching ----------
  async launch(id, args = {}, opts = {}) {
    const app = this.get(id);
    if (!app || this.isHidden(id)) throw err('ENOAPP', id);
    if (app.singleInstance) {
      const p = this.running(id)[0];
      if (p) {
        const inst = this.instances.get(p.pid);
        if (Object.keys(args).length && inst?.module.onArgs) await inst.module.onArgs(inst.ctx, args);
        const w = [...p.windows].pop();
        if (w) { w.minimized ? w.restore() : w.focus(); }
        else if (inst?.module.reopen) await inst.module.reopen(inst.ctx);
        return p;
      }
    }
    const proc = sys.proc.spawn({ appId: id, name: app.name, icon: app.icon, args });
    this.bus.emit('app-launch', { id, pid: proc.pid });
    try {
      const mod = await this.module(app);
      const ctx = this.context(app, mod, proc, args);
      this.instances.set(proc.pid, { ctx, module: mod });
      proc.atExit(() => this.instances.delete(proc.pid));
      await mod.main(ctx);
      if (!proc.windows.size && !mod.background && proc.state !== 'zombie') await proc.exit();
      if (!opts.silent) this.addRecent(id);
    } catch (e) {
      sys.log?.error('apps', `${app.name}: ${e.message}`, e.stack);
      await proc.exit(1);
      sys.notify?.post({ app: id, title: `Не удалось открыть «${app.name}»`, body: e.message, icon: 'circle-alert' });
      throw e;
    }
    return proc;
  }
  async module(app) {
    if (!app.builtin) return import('../apps/host.js').then((m) => m.default);
    if (!this.modules.has(app.id)) this.modules.set(app.id, import(app.module).then((m) => m.default));
    return this.modules.get(app.id);
  }
  context(app, mod, proc, args) {
    const ctx = {
      app, proc, args, sys, module: mod,
      win: null,
      openWindow: (o = {}) => {
        const w = sys.wm.create({ ...mod.window, ...o, app, proc, menus: o.menus || (mod.menus ? () => mod.menus(ctx, w) : null) });
        if (!ctx.win) ctx.win = w;
        return w;
      },
    };
    return ctx;
  }
  async quit(id) { for (const p of this.running(id)) await sys.proc.kill(p.pid, 'TERM'); }
  addRecent(id) { const r = (kv.peek('recentApps', []) || []).filter((x) => x !== id); r.unshift(id); kv.set('recentApps', r.slice(0, 8)); }

  // ---------- files ----------
  handlers(path, isDir) {
    if (isDir) return [this.get('finder')];
    const e = ext(path), k = kindOf(basename(path));
    return this.all().filter((a) => (a.handles || []).some((h) => h === e || h === k));
  }
  defaultFor(path, isDir) {
    if (isDir) return 'finder';
    const e = ext(path);
    if (e === 'app') return null;
    const d = sys.settings.get('apps.defaults')[e];
    if (d && this.get(d) && !this.isHidden(d)) return d;
    if (['html', 'htm'].includes(e)) return 'runner';
    return this.handlers(path)[0]?.id || null;
  }
  async setDefault(e, appId) {
    const d = sys.settings.get('apps.defaults');
    if (appId) d[e.toLowerCase()] = appId; else delete d[e.toLowerCase()];
    await sys.settings.set('apps.defaults', d);
  }
  async open(path, { with: appId, ...args } = {}) {
    path = normPath(path);
    const st = await sys.fs.stat(path);
    if (st.app) return this.launch(st.app);
    const id = appId || this.defaultFor(path, st.type === 'dir');
    if (!id) {
      const pick = await sys.shell?.chooseApp?.(path);
      if (!pick) throw err('ENOAPP', `нет программы для «${basename(path)}»`);
      return this.launch(pick, { path, ...args });
    }
    if (st.type === 'file') sys.fs.addRecent(path);
    return this.launch(id, { path, ...args });
  }

  // ---------- install / remove / update ----------
  async install(entry, files, source = 'store', { auto = false } = {}) {
    if (!entry?.id || !/^[a-z0-9][a-z0-9.-]{1,60}$/.test(entry.id)) throw err('EINVAL', 'неверный идентификатор приложения');
    if (this.builtin.has(entry.id)) {
      await sys.users.withAdmin(() => sys.settings.set('apps.hidden', sys.settings.get('apps.hidden').filter((x) => x !== entry.id)), `Установка «${entry.name}»`);
      this.bus.emit('apps', { op: 'install', id: entry.id });
      return this.get(entry.id);
    }
    if (source === 'local' && !sys.settings.get('apps.allowUnsigned')) throw err('EPERM', 'установка приложений не из App Store запрещена (Настройки → Конфиденциальность и безопасность)');
    const manifest = { name: entry.name, version: entry.version || '1.0.0', developer: entry.developer || 'неизвестный разработчик', desc: entry.desc || '', category: entry.category || 'utilities', permissions: entry.permissions || [], handles: entry.handles || [], entry: entry.entry || 'index.html', icon: entry.icon || null, window: entry.window || {}, singleInstance: !!entry.singleInstance };
    const run = async () => {
      await this.quit(entry.id);
      const dir = join(APPDIR, entry.id);
      await sys.fs.remove(dir, { sys: true }).catch(() => {});
      await sys.fs.mkdirp(dir, { sys: true });
      for (const [name, blob] of Object.entries(files)) {
        if (name.includes('..')) continue;
        await sys.fs.mkdirp(join(dir, name, '..'), { sys: true });
        await sys.fs.write(join(dir, name), blob, { sys: true, journal: false });
      }
      const was = this.installed[entry.id];
      this.installed[entry.id] = { manifest, installed: was?.installed || Date.now(), updated: Date.now(), source };
      await kv.setSynced('apps.installed', this.installed);
    };
    // An automatic update of an app the administrator already installed needs no password (as on macOS).
    if (auto && this.installed[entry.id]?.source === 'store') await run(); else await sys.users.withAdmin(run, `Установка «${entry.name}»`);
    sys.log?.notice('apps', `Установлено: ${entry.name} ${manifest.version}`);
    this.bus.emit('apps', { op: 'install', id: entry.id });
    return this.get(entry.id);
  }
  async uninstall(id) {
    const app = this.get(id);
    if (!app) throw err('ENOAPP', id);
    if (app.builtin && !app.removable) throw err('EPERM', `«${app.name}» — часть системы`);
    await sys.users.withAdmin(async () => {
      await this.quit(id);
      if (app.builtin) await sys.settings.set('apps.hidden', [...new Set([...sys.settings.get('apps.hidden'), id])]);
      else {
        await sys.fs.remove(join(APPDIR, id), { sys: true }).catch(() => {});
        delete this.installed[id];
        await kv.setSynced('apps.installed', this.installed);
        await kv.del(`appdata.${id}.${sys.users.current?.name}`).catch(() => {});
      }
      await sys.perms.reset(id);
      const d = sys.settings.get('apps.defaults');
      for (const k of Object.keys(d)) if (d[k] === id) delete d[k];
      await sys.settings.set('apps.defaults', d);
      await sys.settings.set('dock.pinned', sys.settings.get('dock.pinned').filter((x) => x !== id));
      await sys.settings.set('apps.startup', sys.settings.get('apps.startup').filter((x) => x !== id));
    }, `Удаление «${app.name}»`);
    sys.log?.notice('apps', `Удалено: ${app.name}`);
    this.bus.emit('apps', { op: 'uninstall', id });
  }
  async installFromFolder(dir) {
    const manifest = await sys.fs.readJSON(join(dir, 'manifest.json')).catch(() => { throw err('EINVAL', `в ${dir} нет manifest.json`); });
    const files = {};
    for (const e of await sys.fs.walk(dir)) if (e.type === 'file') files[e.path.slice(normPath(dir).length + 1)] = await sys.fs.read(e.path);
    if (!files[manifest.entry || 'index.html']) throw err('EINVAL', `нет файла ${manifest.entry || 'index.html'}`);
    return this.install(manifest, files, 'local');
  }
  async readAppFile(id, name) { return sys.fs.read(join(APPDIR, id, name), { sys: true }); }
  async catalog() {
    const r = await fetch('store/catalog.json', { cache: 'no-cache' });
    if (!r.ok) throw err('ENETDOWN', 'каталог недоступен');
    return (await r.json()).apps;
  }
  async updatesAvailable() {
    const cat = await this.catalog();
    return cat.filter((c) => this.installed[c.id] && cmpVer(c.version, this.installed[c.id].manifest.version) > 0);
  }
  async installFromStore(entry, opts) {
    if (this.builtin.has(entry.id)) return this.install(entry, {});
    const files = {};
    for (const f of entry.files || ['index.html']) {
      const r = await fetch(`store/apps/${entry.id}/${f}`, { cache: 'no-cache' });
      if (!r.ok) throw err('ENETDOWN', `не удалось загрузить ${f}`);
      files[f] = await r.blob();
    }
    return this.install(entry, files, 'store', opts);
  }
  // Called by the updated service: quietly update store apps when Settings → Apps → auto-update is on.
  async autoUpdate() {
    if (!sys.users.current || !sys.settings.get('apps.autoUpdate')) return [];
    const done = [];
    for (const e of await this.updatesAvailable()) { try { await this.installFromStore(e, { auto: true }); done.push(e.name); } catch (x) { sys.log?.warn('apps', `Обновление ${e.name}: ${x.message}`); } }
    if (done.length) sys.notify?.post({ app: 'appstore', title: 'Приложения обновлены', body: done.join(', '), icon: 'download' });
    return done;
  }
  async startupItems() {
    for (const id of sys.settings.get('apps.startup')) if (this.get(id)) this.launch(id, {}, { silent: true }).catch(() => {});
  }
}

// /Applications: a read-only virtual folder showing every app as "Name.app".
export class AppsBackend {
  constructor(apps) { this.apps = apps; this.readonly = true; }
  entry(a) { return { name: a.name + '.app', type: 'file', size: 0, mtime: a.installed || 0, ctime: a.installed || 0 }; }
  async stat(p) {
    if (p === '/') return { name: 'Applications', type: 'dir', size: null, mtime: 0, ctime: 0 };
    const a = this.apps.all().find((x) => '/' + x.name + '.app' === p);
    if (!a) throw err('ENOENT', p);
    return this.entry(a);
  }
  async list(p) { if (p !== '/') throw err('ENOTDIR', p); return this.apps.all().map((a) => this.entry(a)); }
  async read(p) { const a = this.apps.all().find((x) => '/' + x.name + '.app' === p); if (!a) throw err('ENOENT', p); return new Blob([JSON.stringify(a, null, 2)], { type: 'application/json' }); }
  async write() { throw err('EROFS'); } async mkdir() { throw err('EROFS'); } async remove() { throw err('EROFS'); }
  async move() { throw err('EROFS'); } async copy() { throw err('EROFS'); }
  async all() { return this.apps.all().map((a) => ({ path: '/' + a.name + '.app', ...this.entry(a) })); }
}
