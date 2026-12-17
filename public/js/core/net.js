// Network service: connection state, airplane mode for Nimbus, per-app firewall, proxy, /etc/hosts,
// DNS-over-HTTPS lookups and real latency/throughput measurements.
import { sys } from './sys.js';
import { err } from './errors.js';

export class Net {
  constructor(bus) { this.bus = bus; this.hosts = new Map(); this.stats = { requests: 0, bytes: 0, failed: 0 }; this.log = []; }
  init() {
    const upd = () => this.bus.emit('net', this.state());
    addEventListener('online', upd); addEventListener('offline', upd);
    navigator.connection?.addEventListener?.('change', upd);
    sys.settings.on('net.offline', upd);
    this.loadHosts();
    sys.bus.on('fs', (e) => { if (e.path === '/etc/hosts' || e.to === '/etc/hosts') this.loadHosts(); });
  }
  async loadHosts() {
    this.hosts.clear();
    const text = await sys.fs.readText('/etc/hosts', { sys: true }).catch(() => '');
    for (const line of text.split('\n')) {
      const t = line.replace(/#.*/, '').trim().split(/\s+/);
      if (t.length >= 2) for (const name of t.slice(1)) this.hosts.set(name.toLowerCase(), t[0]);
    }
  }
  state() {
    const c = navigator.connection;
    return {
      online: navigator.onLine && !sys.settings.get('net.offline'), deviceOnline: navigator.onLine, airplane: sys.settings.get('net.offline'),
      type: c?.type || null, effectiveType: c?.effectiveType || null, downlink: c?.downlink ?? null, rtt: c?.rtt ?? null, saveData: c?.saveData ?? null,
      proxy: sys.settings.get('net.proxyEnabled') ? sys.settings.get('net.proxy') : null,
    };
  }
  // Resolve a user-typed address: hosts file aliases, bare domains, search queries.
  resolveUrl(input) {
    let s = String(input).trim();
    const alias = this.hosts.get(s.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    if (alias) s = /^https?:/.test(alias) ? alias : 'https://' + alias;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
    if (/^[^\s]+\.[a-z]{2,}(\/|$)/i.test(s) || /^localhost(:\d+)?/.test(s)) return 'https://' + s;
    return null;
  }
  async fetch(url, opts = {}, { app = 'system', raw = false } = {}) {
    if (!navigator.onLine) throw err('ENETDOWN', 'no internet connection');
    if (sys.settings.get('net.offline')) throw err('ENETDOWN', 'Nimbus airplane mode is on');
    if (app !== 'system' && sys.settings.get('net.firewall') && sys.perms.status(app, 'network') !== 'granted') {
      if (!(await sys.perms.request(app, 'network'))) throw err('EACCES', `the firewall blocked network access for “${sys.apps.get(app)?.name || app}”`);
    }
    let target = this.resolveUrl(url) || url;
    if (sys.settings.get('net.proxyEnabled') && sys.settings.get('net.proxy') && !raw) target = sys.settings.get('net.proxy') + encodeURIComponent(target);
    const t0 = performance.now();
    this.stats.requests++;
    try {
      const r = await fetch(target, opts);
      const len = Number(r.headers.get('content-length')) || 0;
      this.stats.bytes += len;
      this.record({ app, url, status: r.status, ms: performance.now() - t0, bytes: len });
      return r;
    } catch (e) {
      this.stats.failed++;
      this.record({ app, url, status: 0, ms: performance.now() - t0, error: e.message });
      throw err('EUNREACH', `${url}: ${e.message === 'Failed to fetch' ? 'the server is unreachable or refuses such requests (CORS)' : e.message}`);
    }
  }
  record(e) { this.log.unshift({ t: Date.now(), ...e }); if (this.log.length > 200) this.log.pop(); this.bus.emit('net-request', e); }
  async dns(name, type = 'A') {
    const prov = sys.settings.get('net.doh');
    const url = prov === 'google' ? `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}` : `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`;
    const r = await this.fetch(url, { headers: { accept: 'application/dns-json' } }, { raw: true });
    return r.json();
  }
  // HTTP round trip to a host (ICMP ping is impossible in a browser).
  async ping(host, n = 4, onEach) {
    const url = /^https?:/.test(host) ? host : `https://${host}/favicon.ico`;
    const res = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      try { await fetch(url + (url.includes('?') ? '&' : '?') + '_=' + Math.random(), { mode: 'no-cors', cache: 'no-store' }); const ms = performance.now() - t0; res.push(ms); onEach?.(i, ms); }
      catch (e) { res.push(null); onEach?.(i, null, e); }
    }
    return res;
  }
  // Measures latency and download speed against the server Nimbus is loaded from.
  async speedTest(onProgress) {
    const lat = [];
    for (let i = 0; i < 5; i++) { const t = performance.now(); await fetch('version.json?_=' + Math.random(), { cache: 'no-store' }); lat.push(performance.now() - t); onProgress?.('latency', i / 5); }
    let bytes = 0; const t0 = performance.now();
    for (let i = 0; i < 4; i++) { const b = await (await fetch('js/ui/symbols.js?_=' + Math.random(), { cache: 'no-store' })).arrayBuffer(); bytes += b.byteLength; onProgress?.('download', (i + 1) / 4); }
    const sec = (performance.now() - t0) / 1000;
    lat.sort((a, b) => a - b);
    return { latency: lat[2], jitter: lat[4] - lat[0], mbps: bytes * 8 / sec / 1e6, bytes, server: location.host };
  }
}
