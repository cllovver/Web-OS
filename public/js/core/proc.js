// Process Manager: every running app and background service is a process with a pid. A process owns its timers,
// subscriptions and windows, so kill() always cleans up. Work done in timers and window event handlers is timed
// to give a real per-process CPU figure.
import { sys } from './sys.js';
import { err } from './errors.js';

let nextPid = 100;
export class Process {
  constructor(mgr, o) {
    this.mgr = mgr;
    this.pid = o.pid ?? nextPid++;
    this.appId = o.appId || null;
    this.name = o.name;
    this.kind = o.kind || 'app';
    this.icon = o.icon;
    this.args = o.args || {};
    this.user = o.user ?? sys.users?.current?.name ?? 'root';
    this.started = Date.now();
    this.state = 'running';
    this.windows = new Set();
    this.timers = new Map();
    this.cleanups = [];
    this.cpu = 0; this.cpuWindow = 0; this.wakeups = 0;
    this.critical = !!o.critical;
    this.onTerm = null;
  }
  account(ms) { this.cpu += ms; this.cpuWindow += ms; this.wakeups++; }
  wrap(fn) { return (...a) => { if (this.state !== 'running') return; const t = performance.now(); try { return fn(...a); } finally { this.account(performance.now() - t); } }; }
  setTimeout(fn, ms) { const id = setTimeout(() => { this.timers.delete(id); this.wrap(fn)(); }, ms); this.timers.set(id, 't'); return id; }
  setInterval(fn, ms) { const w = this.wrap(fn); const id = setInterval(w, ms * (this.mgr.throttle || 1)); this.timers.set(id, 'i'); return id; }
  clearTimer(id) { clearTimeout(id); clearInterval(id); this.timers.delete(id); }
  on(off) { this.cleanups.push(off); return off; }
  listen(target, type, fn, opts) { const w = this.wrap(fn); target.addEventListener(type, w, opts); this.cleanups.push(() => target.removeEventListener(type, w, opts)); }
  atExit(fn) { this.cleanups.push(fn); }
  async exit(code = 0) { return this.mgr.reap(this, code); }
  get memory() { let n = 0; for (const w of this.windows) n += w.el?.getElementsByTagName('*').length || 0; return n; }
}

export class ProcessManager {
  constructor(bus) {
    this.bus = bus;
    this.procs = new Map();
    this.services = new Map();
    this.throttle = 1;
    this.load = { cpu: 0, fps: 60, longTasks: 0 };
    this.samples = [];
    this.kernel = this.spawn({ pid: 1, name: 'kernel_task', kind: 'system', critical: true, user: 'root' });
  }
  spawn(o) {
    const p = new Process(this, o);
    this.procs.set(p.pid, p);
    this.bus.emit('proc', { op: 'spawn', pid: p.pid });
    sys.log?.debug('proc', `spawn ${p.pid} ${p.name}`);
    return p;
  }
  get(pid) { return this.procs.get(Number(pid)); }
  list() { return [...this.procs.values()]; }
  byApp(appId) { return this.list().filter((p) => p.appId === appId); }
  async kill(pid, signal = 'TERM') {
    const p = this.get(pid);
    if (!p) throw err('ESRCH', String(pid));
    if (p.critical && signal !== 'FORCE') throw err('EPERM', `${p.name} — системный процесс`);
    if (p.user !== (sys.users?.current?.name) && p.user !== 'root' && !sys.users?.isElevated()) throw err('EPERM', 'процесс другого пользователя');
    if (signal === 'STOP') return this.suspend(p);
    if (signal === 'CONT') return this.resume(p);
    if (signal === 'TERM' && p.onTerm) { const ok = await p.onTerm(); if (ok === false) return false; }
    return this.reap(p, signal === 'KILL' ? 137 : 143);
  }
  async reap(p, code = 0) {
    if (p.state === 'zombie' || !this.procs.has(p.pid)) return true;
    p.state = 'zombie';
    for (const id of p.timers.keys()) { clearTimeout(id); clearInterval(id); }
    p.timers.clear();
    for (const w of [...p.windows]) w.destroy?.();
    for (const fn of p.cleanups.splice(0)) { try { fn(); } catch (e) { console.error(e); } }
    this.procs.delete(p.pid);
    sys.log?.debug('proc', `exit ${p.pid} ${p.name} (${code})`);
    this.bus.emit('proc', { op: 'exit', pid: p.pid, appId: p.appId, code });
    return true;
  }
  suspend(p) { p.state = 'suspended'; this.bus.emit('proc', { op: 'state', pid: p.pid }); for (const w of p.windows) w.el?.classList.add('suspended'); return true; }
  resume(p) { p.state = 'running'; this.bus.emit('proc', { op: 'state', pid: p.pid }); for (const w of p.windows) w.el?.classList.remove('suspended'); return true; }

  // ---------- services (daemons) ----------
  define(name, svc) { this.services.set(name, { name, state: 'stopped', proc: null, ...svc }); }
  async start(name) {
    const s = this.services.get(name);
    if (!s) throw err('ESRCH', name);
    if (s.state === 'running') return s;
    const p = this.spawn({ name, kind: 'service', critical: s.critical, user: 'root', icon: s.icon });
    s.proc = p; s.state = 'running'; s.since = Date.now();
    p.atExit(() => { s.state = 'stopped'; s.proc = null; s.stop?.(); this.bus.emit('service', { name, state: 'stopped' }); });
    try { await s.start?.(p); } catch (e) { sys.log?.error('proc', `служба ${name} не запустилась: ${e.message}`); await this.reap(p, 1); s.state = 'failed'; throw e; }
    sys.log?.info('proc', `служба ${name} запущена (pid ${p.pid})`);
    this.bus.emit('service', { name, state: 'running' });
    return s;
  }
  async stop(name) {
    const s = this.services.get(name);
    if (!s) throw err('ESRCH', name);
    if (s.critical && !sys.users?.isElevated()) throw err('EPERM', `${name} — системная служба`);
    if (s.proc) await this.reap(s.proc, 0);
    sys.log?.info('proc', `служба ${name} остановлена`);
  }
  async restart(name) { await this.stop(name).catch(() => {}); return this.start(name); }

  // ---------- measuring ----------
  startMonitor() {
    let frames = 0, last = performance.now();
    const raf = () => { frames++; requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) this.load.longTasks += e.duration; }).observe({ type: 'longtask', buffered: false }); } catch {}
    setInterval(() => {
      const now = performance.now(), dt = now - last; last = now;
      let used = 0;
      for (const p of this.procs.values()) { p.cpuPct = Math.min(100, p.cpuWindow / dt * 100); used += p.cpuWindow; p.cpuWindow = 0; }
      const fps = document.hidden ? 0 : Math.round(frames * 1000 / dt); frames = 0;
      // Main-thread load: time in long tasks + time spent in measured handlers, plus dropped frames as a signal.
      const busy = Math.min(100, (this.load.longTasks + used) / dt * 100 + (document.hidden ? 0 : Math.max(0, 55 - fps) * 0.6));
      this.load = { cpu: busy, fps, longTasks: 0, t: Date.now() };
      const mem = performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.jsHeapSizeLimit } : null;
      const dom = document.getElementsByTagName('*').length;
      this.samples.push({ t: Date.now(), cpu: busy, fps, mem: mem?.used ?? null, dom, procs: this.procs.size });
      if (this.samples.length > 300) this.samples.shift();
      this.bus.emit('load', this.load);
    }, 1000);
  }
}
