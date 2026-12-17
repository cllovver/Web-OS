// Permission System: which app may use what. Builtin apps are trusted but still revocable for sensitive data;
// third-party apps are asked on first use, and the answer is remembered per user.
import { kv } from './kv.js';
import { sys } from './sys.js';

export const PERMS = {
  network: { name: 'Network', desc: 'Download data from the internet', icon: 'globe', color: '#0a84ff' },
  files: { name: 'Files', desc: 'Open and save your files', icon: 'folder', color: '#40c8e0' },
  notifications: { name: 'Notifications', desc: 'Show notifications', icon: 'bell', color: '#ff453a' },
  location: { name: 'Location', desc: 'Know where you are', icon: 'map-pin', color: '#0a84ff' },
  camera: { name: 'Camera', desc: 'Take photos and video', icon: 'camera', color: '#8e8e93' },
  microphone: { name: 'Microphone', desc: 'Record sound', icon: 'mic', color: '#ff9f0a' },
  clipboard: { name: 'Clipboard', desc: 'Read what you copied', icon: 'clipboard', color: '#bf5af2' },
  background: { name: 'Background', desc: 'Keep running with no windows open', icon: 'activity', color: '#30d158' },
};

export class Perms {
  constructor(bus) { this.bus = bus; this.grants = {}; }
  key() { return 'perms.' + (sys.users.current?.name || 'root'); }
  async load() { this.grants = await kv.get(this.key(), {}); }
  save() { return kv.set(this.key(), this.grants); }
  // "granted" | "denied" | "ask"
  status(appId, perm) {
    const g = this.grants[appId]?.[perm];
    if (g) return g;
    const app = sys.apps?.get(appId);
    if (!app) return 'denied';
    if (app.builtin) return 'granted';
    return (app.permissions || []).includes(perm) ? 'ask' : 'denied';
  }
  async request(appId, perm, reason) {
    const st = this.status(appId, perm);
    if (st !== 'ask') return st === 'granted';
    const app = sys.apps.get(appId);
    const ok = await sys.shell?.askPermission?.(app, perm, reason) ?? false;
    await this.set(appId, perm, ok ? 'granted' : 'denied');
    return ok;
  }
  async set(appId, perm, state) {
    if (!PERMS[perm]) throw new Error('unknown permission ' + perm);
    (this.grants[appId] ||= {})[perm] = state;
    await this.save();
    sys.log?.info('perms', `${appId}: ${perm} → ${state}`);
    this.bus.emit('perms', { appId, perm, state });
  }
  async reset(appId) { delete this.grants[appId]; await this.save(); this.bus.emit('perms', { appId }); }
  // Every app that declares or was given a permission, for Settings → Privacy.
  table(perm) {
    return (sys.apps?.all() || []).filter((a) => (a.permissions || []).includes(perm) || this.grants[a.id]?.[perm]).map((a) => ({ app: a, state: this.status(a.id, perm) }));
  }
}
