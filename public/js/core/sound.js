// Sound service: one master volume and balance for everything Nimbus plays, synthesized system sounds,
// and audio routing for media players (Web Audio).
import { sys } from './sys.js';

const SOUNDS = {
  glass: [[1568, 0, .35, 'sine'], [2093, .02, .5, 'sine']],
  pop: [[880, 0, .09, 'triangle'], [660, .05, .08, 'triangle']],
  chime: [[1047, 0, .4, 'sine'], [1319, .12, .4, 'sine'], [1568, .24, .6, 'sine']],
  bell: [[784, 0, .9, 'sine'], [1568, 0, .5, 'sine'], [2352, 0, .25, 'sine']],
  pulse: [[440, 0, .08, 'square'], [440, .14, .08, 'square']],
  error: [[196, 0, .18, 'sawtooth'], [147, .09, .22, 'sawtooth']],
  trash: [[400, 0, .06, 'triangle'], [220, .05, .12, 'triangle'], [120, .12, .15, 'triangle']],
  shutter: [[2400, 0, .03, 'square'], [1200, .04, .05, 'square']],
  startup: [[262, 0, 1.4, 'sine'], [330, 0, 1.4, 'sine'], [392, 0, 1.4, 'sine'], [523, .02, 1.6, 'sine']],
  volume: [[1200, 0, .05, 'sine']],
  lock: [[660, 0, .06, 'triangle'], [440, .06, .08, 'triangle']],
};
export const SOUND_NAMES = { glass: 'Стекло', pop: 'Хлопок', chime: 'Перезвон', bell: 'Колокол', pulse: 'Пульс', none: 'Без звука' };

export class Sound {
  constructor(bus) { this.bus = bus; this.ctx = null; this.media = new Set(); }
  get volume() { return sys.settings.get('sound.muted') ? 0 : sys.settings.get('sound.volume') / 100; }
  audio() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (this.pan) this.master.connect(this.pan).connect(this.ctx.destination);
      else this.master.connect(this.ctx.destination);
      this.apply();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  apply() {
    if (this.master) this.master.gain.value = this.volume;
    if (this.pan) this.pan.pan.value = sys.settings.get('sound.balance');
    for (const m of this.media) if (!m._routed) m.volume = this.volume;
    this.bus.emit('volume', this.volume);
  }
  // Media elements follow the master volume (and balance when routed through Web Audio).
  attach(el, route = true) {
    this.media.add(el);
    if (route) {
      try {
        const ctx = this.audio();
        const src = ctx.createMediaElementSource(el);
        src.connect(this.master);
        el._routed = true;
      } catch { el._routed = false; }
    }
    if (!el._routed) el.volume = this.volume;
    const sink = sys.settings.get('sound.output');
    if (sink !== 'default' && el.setSinkId) el.setSinkId(sink).catch(() => {});
    return () => this.media.delete(el);
  }
  async setOutput(id) {
    await sys.settings.set('sound.output', id);
    if (this.ctx?.setSinkId) await this.ctx.setSinkId(id === 'default' ? '' : id).catch(() => {});
    for (const m of this.media) if (m.setSinkId) m.setSinkId(id === 'default' ? '' : id).catch(() => {});
  }
  tone(spec, gain = 1) {
    const ctx = this.audio();
    if (!ctx || this.volume === 0) return;
    const t0 = ctx.currentTime + .01;
    for (const [f, at, dur, type] of spec) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(.22 * gain, t0 + at + .01);
      g.gain.exponentialRampToValueAtTime(.0001, t0 + at + dur);
      o.connect(g).connect(this.master);
      o.start(t0 + at); o.stop(t0 + at + dur + .05);
    }
  }
  play(name) {
    if (name === 'alert') { name = sys.settings.get('sound.alert'); if (name === 'none') return; return this.tone(SOUNDS[name] || SOUNDS.glass, sys.settings.get('sound.alertVolume') / 100); }
    if (!sys.settings.get('sound.systemSounds') && !['startup', 'volume'].includes(name)) return;
    if (SOUNDS[name]) this.tone(SOUNDS[name]);
  }
  preview(name) { if (SOUNDS[name]) this.tone(SOUNDS[name], sys.settings.get('sound.alertVolume') / 100); }
  alarm() {
    let n = 0;
    clearInterval(this._alarm);
    this._alarm = setInterval(() => { this.tone(SOUNDS.bell, 1); if (++n >= 8) clearInterval(this._alarm); }, 1200);
    this.tone(SOUNDS.bell, 1);
  }
  stopAlarm() { clearInterval(this._alarm); }
}
