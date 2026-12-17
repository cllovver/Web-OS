// Notification System: banners, history, Do Not Disturb with schedule, per-app rules, scheduled notifications
// (alarms, reminders) that fire even when their app is closed, and optional device notifications.
import { kv } from './kv.js';
import { sys } from './sys.js';
import { uid } from './util.js';

const inRange = (from, to, d = new Date()) => {
  const m = d.getHours() * 60 + d.getMinutes();
  const [a, b] = [from, to].map((s) => { const [h, mm] = s.split(':').map(Number); return h * 60 + mm; });
  return a <= b ? m >= a && m < b : m >= a || m < b;
};

export class Notifier {
  constructor(bus) { this.bus = bus; this.history = []; this.scheduled = []; this.focus = null; }
  key() { return 'notifications.' + (sys.users.current?.name || 'root'); }
  async load() {
    this.history = await kv.get(this.key(), []);
    this.scheduled = await kv.get('scheduled.' + (sys.users.current?.name || 'root'), []);
  }
  save() { clearTimeout(this.t); this.t = setTimeout(() => kv.set(this.key(), this.history.slice(0, 200)), 400); }
  saveScheduled() { return kv.set('scheduled.' + (sys.users.current?.name || 'root'), this.scheduled); }
  dndActive() {
    const s = sys.settings;
    if (this.focus && (!this.focus.until || this.focus.until > Date.now())) return true;
    if (s.get('notify.dnd')) return true;
    return s.get('notify.dndSchedule') && inRange(s.get('notify.dndFrom'), s.get('notify.dndTo'));
  }
  rules(app) { return { allow: true, banner: true, sound: true, ...(sys.settings.get('notify.apps')[app] || {}) }; }
  async setRule(app, patch) { const all = sys.settings.get('notify.apps'); all[app] = { ...this.rules(app), ...patch }; await sys.settings.set('notify.apps', all); }
  setFocus(minutes) { this.focus = minutes == null ? null : { until: minutes ? Date.now() + minutes * 60e3 : 0 }; this.bus.emit('dnd', this.dndActive()); }
  post(n) {
    const app = n.app || 'system';
    const rule = this.rules(app);
    if (!rule.allow) return null;
    if (sys.apps?.get(app) && !sys.apps.get(app).builtin && sys.perms?.status(app, 'notifications') === 'denied') return null;
    const item = { id: n.id || uid(), app, title: String(n.title || ''), body: String(n.body || ''), icon: n.icon, t: Date.now(), actions: n.actions || [], read: false, urgent: !!n.urgent };
    // history is persisted: keep the action labels, not their callbacks
    if (!n.transient) { this.history.unshift({ ...item, actions: item.actions.map(({ id, label }) => ({ id, label })) }); this.save(); }
    const quiet = this.dndActive() && !n.urgent;
    if (!quiet && rule.banner) this.bus.emit('notify:show', { ...item, timeout: n.timeout ?? sys.settings.get('notify.bannerSeconds') * 1000, onClick: n.onClick });
    if (!quiet && rule.sound && n.sound !== false && sys.settings.get('notify.sound')) sys.sound?.play(n.sound || 'alert');
    if (!quiet && sys.settings.get('a11y.speakNotifications')) sys.speech?.say(`${item.title}. ${item.body}`);
    if (!quiet && sys.settings.get('a11y.flashAlerts')) this.bus.emit('flash');
    if (!quiet && document.hidden && 'Notification' in window && Notification.permission === 'granted' && sys.settings.get('notify.previews') !== 'never') {
      try { new Notification(item.title, { body: item.body, tag: item.id }); } catch {}
    }
    this.bus.emit('notify', item);
    return item;
  }
  dismiss(id) { this.history = this.history.filter((x) => x.id !== id); this.save(); this.bus.emit('notify', null); }
  clear(app) { this.history = app ? this.history.filter((x) => x.app !== app) : []; this.save(); this.bus.emit('notify', null); }
  markRead() { this.history.forEach((x) => { x.read = true; }); this.save(); this.bus.emit('notify', null); }
  unread() { return this.history.filter((x) => !x.read).length; }
  // Scheduled notifications survive reloads; the "notifyd" service checks them.
  async schedule(n) { const item = { id: n.id || uid(), ...n }; this.scheduled = this.scheduled.filter((x) => x.id !== item.id); this.scheduled.push(item); await this.saveScheduled(); return item.id; }
  async unschedule(id) { this.scheduled = this.scheduled.filter((x) => x.id !== id && !(typeof id === 'function' && id(x))); await this.saveScheduled(); }
  tick() {
    const now = Date.now();
    const due = this.scheduled.filter((x) => x.at <= now);
    if (!due.length) return;
    for (const d of due) {
      const stop = () => sys.sound?.stopAlarm?.();
      const actions = d.alarm ? [{ id: 'stop', label: 'Остановить', run: stop },
        { id: 'snooze', label: 'Отложить на 9 мин', run: () => { stop(); this.schedule({ ...d, id: d.id + ':snooze', at: Date.now() + 9 * 60e3, repeat: undefined, done: undefined }); } }] : d.actions;
      this.post({ ...d, actions, urgent: d.urgent ?? d.alarm, id: undefined, timeout: d.alarm ? 60e3 : d.timeout, onClick: d.alarm ? stop : undefined });
      if (d.alarm) sys.sound?.alarm?.(d.app);
      if (d.repeat === 'daily') d.at += 86400e3; else if (d.repeat === 'weekly') d.at += 7 * 86400e3; else d.done = true;
      this.bus.emit('scheduled-fired', d);
    }
    this.scheduled = this.scheduled.filter((x) => !x.done);
    this.saveScheduled();
  }
  async requestDevicePermission() { if ('Notification' in window) return Notification.requestPermission(); return 'unsupported'; }
}
