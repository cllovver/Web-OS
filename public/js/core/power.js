// Power service: energy modes that really change how the system runs, idle → display off → lock,
// keeping the device awake (Wake Lock API) and the battery where the browser exposes it.
import { sys } from './sys.js';

export const POWER_MODES = {
  saver: { name: 'Энергосбережение', desc: 'Без прозрачности и анимаций, фоновые службы реже' },
  balanced: { name: 'Сбалансированный', desc: 'Обычная работа' },
  performance: { name: 'Высокая производительность', desc: 'Службы и мониторы обновляются чаще' },
};

export class Power {
  constructor(bus) { this.bus = bus; this.lastActive = Date.now(); this.battery = null; this.wake = null; this.autoSaver = false; }
  async init() {
    const mark = () => { this.lastActive = Date.now(); if (this.screensaver) this.bus.emit('wake'); };
    for (const t of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(t, mark, { passive: true, capture: true });
    if (navigator.getBattery) {
      try {
        this.battery = await navigator.getBattery();
        const upd = () => { this.bus.emit('battery', this.batteryInfo()); this.checkAutoSaver(); };
        for (const t of ['levelchange', 'chargingchange']) this.battery.addEventListener(t, upd);
      } catch { this.battery = null; }
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && sys.settings.get('power.keepAwake')) this.setKeepAwake(true); });
    sys.settings.on('power.keepAwake', (v) => this.setKeepAwake(v), true);
    sys.settings.on('power.mode', () => this.apply(), true);
  }
  get mode() { return this.autoSaver ? 'saver' : sys.settings.get('power.mode'); }
  apply() {
    const m = this.mode;
    document.documentElement.dataset.power = m;
    sys.proc.throttle = m === 'saver' ? 3 : m === 'performance' ? 0.5 : 1;
    this.bus.emit('power', m);
  }
  batteryInfo() { const b = this.battery; return b ? { level: b.level, charging: b.charging, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime } : null; }
  checkAutoSaver() {
    const b = this.battery;
    const want = !!(b && sys.settings.get('power.autoSaver') && !b.charging && b.level <= 0.2);
    if (want !== this.autoSaver) { this.autoSaver = want; this.apply(); if (want) sys.notify.post({ app: 'settings', title: 'Включено энергосбережение', body: `Заряд ${Math.round(b.level * 100)} %`, icon: 'battery-low' }); }
  }
  async setKeepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator) { this.wake = await navigator.wakeLock.request('screen'); this.wake.addEventListener('release', () => { this.wake = null; this.bus.emit('wakelock', false); }); }
      else if (!on && this.wake) { await this.wake.release(); this.wake = null; }
    } catch { this.wake = null; }
    this.bus.emit('wakelock', !!this.wake);
  }
  get wakeSupported() { return 'wakeLock' in navigator; }
  // Called every few seconds by the power service.
  tick() {
    if (!sys.users.current || sys.shell?.locked) return;
    const idle = (Date.now() - this.lastActive) / 60e3;
    const off = sys.settings.get('power.displayOff'), lock = sys.settings.get('power.lockAfter');
    if (lock && idle >= lock && !sys.settings.get('power.keepAwake')) { sys.shell?.lock('idle'); return; }
    if (off && idle >= off && !this.screensaver && !sys.settings.get('power.keepAwake')) { this.screensaver = true; this.bus.emit('screensaver', true); }
  }
  sleep() { this.screensaver = true; this.bus.emit('screensaver', true); }
}
