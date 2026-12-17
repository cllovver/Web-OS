// Event bus: the backbone subsystems use to talk to each other. on() returns an unsubscribe function.
export class Bus {
  constructor() { this.map = new Map(); }
  on(type, fn) {
    if (!this.map.has(type)) this.map.set(type, new Set());
    this.map.get(type).add(fn);
    return () => this.map.get(type)?.delete(fn);
  }
  once(type, fn) { const off = this.on(type, (d) => { off(); fn(d); }); return off; }
  emit(type, data) {
    for (const fn of [...(this.map.get(type) || []), ...(this.map.get('*') || [])]) {
      try { fn(data, type); } catch (e) { console.error(`[bus] ${type}:`, e); }
    }
  }
  wait(type, pred = () => true) { return new Promise((res) => { const off = this.on(type, (d) => { if (pred(d)) { off(); res(d); } }); }); }
}
