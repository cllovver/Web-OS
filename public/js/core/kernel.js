// Kernel: creates every subsystem, mounts the file system, migrates old data and runs system services.
import { sys } from './sys.js';
import { Bus } from './bus.js';
import { kv } from './kv.js';
import { log } from './log.js';
import { Settings } from './settings.js';
import { VFS, HOME_DIRS } from './vfs.js';
import { IdbBackend } from './fs/idb.js';
import { MemBackend } from './fs/mem.js';
import { RemoteBackend } from './fs/remote.js';
import { Users } from './users.js';
import { Perms } from './perms.js';
import { ProcessManager } from './proc.js';
import { AppManager, AppsBackend } from './apps.js';
import { Notifier } from './notify.js';
import { Clipboard } from './clipboard.js';
import { Sound } from './sound.js';
import { Power } from './power.js';
import { Net } from './net.js';
import { Devices } from './devices.js';
import { Updater } from './update.js';
import { Shortcuts, speech } from './shortcuts.js';
import { Theme } from './theme.js';
import { join } from './util.js';

const HOSTS = `# /etc/hosts — короткие имена для Браузера и curl в Nimbus.
# Формат: адрес  имя [имя…]
https://ru.wikipedia.org  wiki
https://duckduckgo.com    ddg
https://github.com        gh
`;
const MOTD = 'Добро пожаловать в Nimbus. Введите help, чтобы увидеть команды, или man <команда> для справки.\n';

export async function boot(onStep = () => {}) {
  const bus = new Bus();
  Object.assign(sys, { bus, kv, log, speech });
  log.onwrite = (e) => bus.emit('log', e);
  await log.load();
  log.notice('kernel', `Nimbus ${sys.version} загружается`);
  onStep(0.1);

  sys.proc = new ProcessManager(bus);
  sys.settings = new Settings(bus);
  sys.users = new Users(bus);
  sys.fs = new VFS(bus);
  sys.perms = new Perms(bus);
  sys.apps = new AppManager(bus);
  sys.notify = new Notifier(bus);
  sys.clipboard = new Clipboard(bus);
  sys.sound = new Sound(bus);
  sys.power = new Power(bus);
  sys.net = new Net(bus);
  sys.devices = new Devices(bus);
  sys.update = new Updater(bus);
  sys.shortcuts = new Shortcuts(bus);
  sys.theme = new Theme(bus);

  // ---- server mode? ----
  sys.mode = 'local';
  try {
    const r = await fetch('api/status', { cache: 'no-store' });
    const s = r.ok ? await r.json() : null;
    if (s?.mode === 'server') { sys.mode = 'server'; sys.server = s; }
  } catch {}
  onStep(0.25);

  await sys.users.load();
  await sys.settings.load(null);
  await sys.apps.load();
  onStep(0.4);

  // ---- file system ----
  const root = new IdbBackend();
  const fresh = await root.init();
  sys.fs.mount('/', root, { name: 'Nimbus HD' });
  sys.fs.mount('/tmp', new MemBackend(), { name: 'tmpfs' });
  sys.fs.mount('/Applications', new AppsBackend(sys.apps), { readonly: true, virtual: true, name: 'Приложения', decorate: (e) => { const a = sys.apps.all().find((x) => x.name + '.app' === e.name); if (a) { e.app = a.id; e.kind = 'app'; e.kindName = 'Приложение'; } } });
  await sys.fs.init();
  for (const d of ['/Users', '/System', '/System/Apps', '/etc', '/Library', '/var', '/Applications', '/tmp']) await root.mkdir(d).catch(() => {});
  if (!(await root.stat('/etc/hosts').catch(() => null))) await root.write('/etc/hosts', new Blob([HOSTS]));
  if (!(await root.stat('/etc/motd').catch(() => null))) await root.write('/etc/motd', new Blob([MOTD]));
  sys.fs.createHome = (name) => createHome(name);
  if (fresh) log.notice('kernel', 'Создана новая файловая система');
  onStep(0.55);

  if (sys.mode === 'local' && sys.users.needsSetup) await migrateV1().catch((e) => log.warn('kernel', 'Перенос данных v1 не удался: ' + e.message));

  sys.theme.init();
  await sys.power.init();
  sys.power.apply();
  sys.net.init();
  sys.shortcuts.init();
  await sys.update.init();
  onStep(0.7);

  // ---- system services ----
  const P = sys.proc;
  P.define('notifyd', { desc: 'Доставка запланированных уведомлений, будильников и напоминаний', critical: true, start: (p) => p.setInterval(() => sys.users.current && sys.notify.tick(), 5000) });
  P.define('powerd', { desc: 'Простой, отключение дисплея и автоблокировка', critical: true, start: (p) => p.setInterval(() => sys.power.tick(), 5000) });
  P.define('shieldd', { desc: 'Защита Shield в реальном времени: проверка каждого сохраняемого файла', start: () => {} });
  P.define('updated', { desc: 'Проверка обновлений системы и приложений', start: (p) => { const run = () => { if (sys.update.due()) { sys.update.check().catch((e) => log.warn('update', e.message)); sys.apps.autoUpdate().catch(() => {}); } }; p.setTimeout(run, 8000); p.setInterval(run, 10 * 60e3); } });
  P.define('trashd', { desc: 'Автоматическая очистка старых объектов в Корзине', start: (p) => { const run = async () => { const d = sys.users.current && sys.settings.get('finder.trashDays'); if (d) { const n = await sys.fs.emptyTrash(d * 86400e3).catch(() => 0); if (n) log.info('trash', `Удалено из Корзины: ${n}`); } }; p.setTimeout(run, 20000); p.setInterval(run, 3600e3); } });
  P.define('sessiond', { desc: 'Сохранение открытых окон для восстановления сеанса', start: (p) => p.setInterval(() => sys.shell?.saveSession?.(), 20000) });
  for (const name of ['notifyd', 'powerd', 'shieldd', 'updated', 'trashd', 'sessiond']) await P.start(name).catch(() => {});
  P.startMonitor();
  log.info('kernel', `Режим: ${sys.mode === 'server' ? 'сервер' : 'локальный'}`);
  sys.booted = true;
  onStep(0.85);
  return sys;
}

export async function createHome(name) {
  const home = `/Users/${name}`;
  const fs = sys.fs;
  const isNew = !(await fs.exists(home));
  await fs.mkdirp(home, { sys: true });
  for (const d of [...HOME_DIRS, '.Trash', 'Library']) await fs.mkdir(join(home, d), { sys: true, journal: false }).catch(() => {});
  if (isNew) {
    try {
      const list = await fetch('seed/index.json').then((r) => r.json());
      for (const p of list) { const r = await fetch('seed' + encodeURI(p)); if (r.ok) await fs.write(join(home, p), await r.blob(), { sys: true, parents: true, noScan: true, journal: false }); }
    } catch {}
  }
  return home;
}

// Version 1 kept a single password in localStorage and files in the "nimbus" IndexedDB. Carry both over.
async function migrateV1() {
  const auth = JSON.parse(localStorage.getItem('nimbus.auth') || 'null');
  if (!auth?.hash) return;
  log.notice('kernel', 'Перенос данных из Nimbus 1');
  const acc = { name: 'owner', fullName: 'Владелец', role: 'admin', hint: '', created: Date.now(), avatar: { color: '#6366f1' }, hash: auth.hash, salt: auth.salt, iter: 310000 };
  sys.users.accounts.push(acc);
  await sys.users.save();
  await createHome('owner');
  const old = await new Promise((res) => { const r = indexedDB.open('nimbus'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onupgradeneeded = () => { r.transaction.abort(); res(null); }; });
  if (old?.objectStoreNames.contains('files')) {
    const all = await new Promise((res) => { const q = old.transaction('files').objectStore('files').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
    for (const r of all.sort((a, b) => a.path.length - b.path.length)) {
      if (r.path === '/' || r.path.startsWith('/Trash')) continue;
      const to = '/Users/owner' + r.path;
      if (r.type === 'dir') await sys.fs.mkdirp(to, { sys: true });
      else await sys.fs.write(to, r.blob, { sys: true, parents: true, noScan: true, journal: false }).catch(() => {});
    }
    old.close();
  }
  const s = JSON.parse(localStorage.getItem('nimbus.settings') || '{}');
  const user = {};
  if (s.theme) user['appearance.theme'] = s.theme;
  if (s.accent) user['appearance.accent'] = s.accent === 'blue' ? 'blue' : s.accent;
  if (s.wallpaper && !String(s.wallpaper).startsWith('file:')) user['appearance.wallpaper'] = 'aurora';
  if (s.autoLock != null) user['power.lockAfter'] = s.autoLock;
  await kv.set('settings.user.owner', user);
  localStorage.setItem('nimbus.migrated', String(Date.now()));
  log.notice('kernel', 'Данные Nimbus 1 перенесены в /Users/owner');
}

// Server mode: settings, accounts and app registry live on the server too.
export async function attachServer() {
  const blob = await fetch('api/settings').then((r) => r.json()).catch(() => ({}));
  const state = blob && blob.v === 2 ? blob.kv || {} : {};
  for (const [k, v] of Object.entries(state)) kv.prime(k, v);
  let timer = null;
  const pending = { ...state };
  kv.sync = (key, value) => {
    pending[key] = value;
    clearTimeout(timer);
    timer = setTimeout(() => fetch('api/settings', { method: 'PUT', headers: { 'x-nimbus': '1', 'content-type': 'application/json' }, body: JSON.stringify({ v: 2, kv: pending }) }).catch(() => {}), 500);
  };
  await sys.users.load();
  await sys.settings.load(null);
  await sys.apps.load();
  if (!sys.users.accounts.some((a) => a.server)) {
    const acc = { name: 'admin', fullName: 'Владелец', role: 'admin', server: true, hint: '', created: Date.now(), avatar: { color: '#6366f1' } };
    sys.users.accounts.unshift(acc);
    await sys.users.save();
  }
  const owner = sys.users.accounts.find((a) => a.server);
  await sys.fs.rootBackend().mkdir(`/Users/${owner.name}`).catch(() => {});
  sys.fs.mount(`/Users/${owner.name}`, new RemoteBackend('api/'), { name: 'Облако Nimbus', remote: true });
  for (const d of ['.Trash', 'Library']) await sys.fs.mkdir(`/Users/${owner.name}/${d}`, { sys: true, journal: false }).catch(() => {});
  return owner;
}
