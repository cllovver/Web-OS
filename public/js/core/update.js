// Update Manager: compares the running system with version.json on the server, shows release notes,
// installs updates through the Service Worker and keeps an update history.
import { sys } from './sys.js';
import { kv } from './kv.js';
import { cmpVer } from './apps.js';

export class Updater {
  constructor(bus) { this.bus = bus; this.available = null; this.checking = false; this.lastCheck = 0; }
  async init() {
    this.lastCheck = await kv.get('update.last', 0);
    this.history = await kv.get('update.history', []);
    const v = sys.version;
    if (!this.history.length || this.history[0].version !== v) {
      this.history.unshift({ version: v, t: Date.now() });
      await kv.set('update.history', this.history.slice(0, 30));
    }
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      try { this.reg = await navigator.serviceWorker.register('sw.js'); } catch (e) { sys.log.warn('update', 'Service Worker недоступен: ' + e.message); }
    }
  }
  async check({ quiet = false } = {}) {
    this.checking = true; this.bus.emit('update', this.status());
    try {
      const r = await fetch('version.json?_=' + Date.now(), { cache: 'no-store' });
      const info = await r.json();
      this.lastCheck = Date.now(); await kv.set('update.last', this.lastCheck);
      this.available = cmpVer(info.version, sys.version) > 0 ? info : null;
      this.latest = info;
      sys.log.info('update', this.available ? `Доступно обновление ${info.version}` : 'Обновлений нет');
      if (this.available && !quiet) sys.notify.post({ app: 'settings', title: `Доступен Nimbus ${info.version}`, body: info.notes?.[0] || 'Откройте Настройки → Обновления', icon: 'cloud-download' });
      if (this.available && sys.settings.get('update.autoInstall')) setTimeout(() => this.install(), 3000);
      return this.available;
    } finally { this.checking = false; this.bus.emit('update', this.status()); }
  }
  status() { return { current: sys.version, build: sys.build, available: this.available, latest: this.latest, checking: this.checking, lastCheck: this.lastCheck, history: this.history, sw: !!this.reg }; }
  async install() {
    sys.log.notice('update', `Установка обновления ${this.available?.version || ''}`);
    await sys.shell?.saveSession?.();
    if (this.reg) {
      await this.reg.update().catch(() => {});
      const caches_ = await caches?.keys?.().catch(() => []) || [];
      for (const k of caches_) await caches.delete(k);
    }
    location.reload();
  }
  due() { return sys.settings.get('update.auto') && Date.now() - this.lastCheck > sys.settings.get('update.everyHours') * 3600e3; }
}
