// Remote browser: a real Chromium runs on the server, the client only sees JPEG frames
// and sends input back. Sites never talk to the iPad directly.
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

let pw = null;
async function playwright() {
  if (pw) return pw;
  for (const name of ['playwright-core', 'playwright']) {
    try { pw = await import(name); return pw; } catch {}
  }
  throw new Error('playwright-core is not installed on the server');
}

// Block the browser from reaching the server itself or the private network (SSRF protection).
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
const dnsCache = new Map();
export async function isBlockedUrl(u) {
  if (process.env.NIMBUS_BROWSER_ALLOW_PRIVATE === '1') return false; // tests only
  let url;
  try { url = new URL(u); } catch { return true; }
  if (['data:', 'blob:', 'about:'].includes(url.protocol)) return false;
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return true;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) return true;
  if (net.isIP(host)) return privateIp(host);
  const hit = dnsCache.get(host);
  if (hit && hit.t > Date.now() - 60e3) return hit.blocked;
  let blocked = true;
  try { blocked = (await dns.lookup(host, { all: true })).some((r) => privateIp(r.address)); } catch {}
  dnsCache.set(host, { t: Date.now(), blocked });
  return blocked;
}

export function normalizeUrl(input) {
  const s = String(input || '').trim();
  if (!s) return 'about:blank';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) && !s.includes(' ')) return 'https://' + s;
  return 'https://duckduckgo.com/?q=' + encodeURIComponent(s);
}

// The client authenticates a cross-origin connection with a key sent as the WebSocket subprotocol
// ("nimbus", "<key>"), so the key never appears in a URL or a server log.
export const keyOf = (req) => String(req.headers['sec-websocket-protocol'] || '').split(',').map((x) => x.trim()).find((x) => x && x !== 'nimbus') || '';
export function sameKey(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}
export const sessionOf = (req) => (new URL(req.url, 'http://x').searchParams.get('s') || '').replace(/[^\w-]/g, '').slice(0, 40);

const KEEP_MS = 120e3, MAX_SESSIONS = 12, MAX_FILE = 25 * 1048576;
// Text fields on the page, so a tap there can bring up the iPad keyboard right away (it only opens inside the tap).
const LOOK = () => {
  const sel = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=file]):not([type=image]), textarea, [contenteditable=""], [contenteditable="true"]';
  const rects = [];
  for (const e of document.querySelectorAll(sel)) {
    const r = e.getBoundingClientRect();
    if (r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) rects.push([r.x, r.y, r.width, r.height].map(Math.round));
    if (rects.length >= 150) break;
  }
  return { title: document.title, rects };
};

// One session = one tab. It outlives its WebSocket for a while, so a dropped connection (iPad asleep, a network
// switch, a hosting time limit) resumes the same page instead of loading it again.
class Session {
  constructor(rb, id) { this.rb = rb; this.id = id; this.ws = null; this.size = { w: 1024, h: 700, dpr: 1 }; this.seen = ''; this.rects = ''; }
  send(o) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); }
  async open() {
    const ctx = await this.rb.context();
    const page = this.page = await ctx.newPage();
    const cdp = this.cdp = await ctx.newCDPSession(page);
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      const ws = this.ws;
      if (ws?.readyState === 1 && ws.bufferedAmount < 2e6) ws.send(Buffer.from(data, 'base64'));
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    page.on('framenavigated', async (f) => { if (f === page.mainFrame()) this.send({ t: 'state', url: page.url(), title: await page.title().catch(() => ''), ...await this.hist() }); });
    page.on('load', async () => { this.send({ t: 'state', url: page.url(), title: await page.title().catch(() => ''), loading: false, ...await this.hist() }); this.soon(); });
    page.on('popup', async (p) => { const u = p.url(); await p.close().catch(() => {}); if (u && u !== 'about:blank') page.goto(u).catch(() => {}); });
    page.on('download', (d) => this.download(d));
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    page.on('close', () => this.close());
    this.poll = setInterval(() => this.look(), 1000);
    await this.resize(this.size);
  }
  // Downloads go to the server's Downloads (checked by Shield there) or, without server storage, to the client.
  async download(d) {
    try {
      const name = d.suggestedFilename().replace(/[\/\\]/g, '_');
      this.send({ t: 'toast', message: `Download: ${name}` });
      const stream = await d.createReadStream();
      if (this.rb.saveDownload) return this.send({ t: 'download', name, result: await this.rb.saveDownload(name, stream) });
      const parts = [];
      let size = 0;
      for await (const c of stream) { size += c.length; if (size > MAX_FILE) throw new Error('the file is larger than 25 MB'); parts.push(c); }
      this.send({ t: 'file', name, data: Buffer.concat(parts).toString('base64') });
    } catch (e) { this.send({ t: 'toast', message: 'Download failed: ' + e.message }); }
  }
  async resize(m) {
    const w = Math.max(320, Math.min(1920, m.w | 0)), h = Math.max(240, Math.min(1400, m.h | 0)), dpr = Math.max(1, Math.min(2, +m.dpr || 1));
    this.size = { w, h, dpr };
    await this.page.setViewportSize({ width: w, height: h });
    await this.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false }).catch(() => {});
    await this.cast();
  }
  async cast() {
    const { w, h, dpr } = this.size;
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 65, maxWidth: Math.round(w * dpr), maxHeight: Math.round(h * dpr), everyNthFrame: 1 }).catch(() => {});
  }
  // Title, address and text fields change without a page load (single-page sites, scrolling): check them.
  async look() {
    if (!this.ws) return;
    const r = await this.page.evaluate(LOOK).catch(() => null);
    if (!r) return;
    const key = this.page.url() + '\n' + r.title;
    if (key !== this.seen) { this.seen = key; this.send({ t: 'state', url: this.page.url(), title: r.title }); }
    const rects = JSON.stringify(r.rects);
    if (rects !== this.rects) { this.rects = rects; this.send({ t: 'edit', rects: r.rects }); }
  }
  // Whether Back and Forward have somewhere to go in this tab's own history.
  async hist() {
    const r = await this.cdp.send('Page.getNavigationHistory').catch(() => null);
    if (!r) return {};
    const first = r.entries.findIndex((x) => x.url !== 'about:blank'); // the blank page a tab starts on is not "back"
    return { canBack: r.currentIndex > Math.max(0, first), canForward: r.currentIndex < r.entries.length - 1 };
  }
  soon() { clearTimeout(this.lookT); this.lookT = setTimeout(() => this.look(), 250); }
  async handle(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const page = this.page;
    try {
      switch (m.t) {
        case 'nav': {
          const url = normalizeUrl(m.url);
          if (await isBlockedUrl(url) && url !== 'about:blank') return this.send({ t: 'toast', message: 'This address is blocked for protection' });
          this.send({ t: 'state', url, loading: true });
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => this.send({ t: 'toast', message: "Didn't open: " + e.message.split('\n')[0] }));
          break;
        }
        case 'back': await page.goBack().catch(() => {}); break;
        case 'fwd': await page.goForward().catch(() => {}); break;
        case 'reload': await page.reload().catch(() => {}); break;
        case 'resize': await this.resize(m); break;
        case 'click': await page.mouse.click(+m.x, +m.y, { button: m.button === 2 ? 'right' : 'left' }); this.soon(); break;
        case 'down': await page.mouse.move(+m.x, +m.y); await page.mouse.down(); break;
        case 'move': await page.mouse.move(+m.x, +m.y); break;
        case 'up': await page.mouse.move(+m.x, +m.y); await page.mouse.up(); this.soon(); break;
        case 'wheel': await page.mouse.move(+m.x, +m.y); await page.mouse.wheel(+m.dx || 0, +m.dy || 0); this.soon(); break;
        case 'type': if (typeof m.text === 'string') await page.keyboard.insertText(m.text.slice(0, 5000)); break;
        case 'key': if (typeof m.key === 'string' && m.key.length < 40) await page.keyboard.press(m.key).catch(() => {}); break;
        case 'close': this.close(); break; // the tab was closed or left the web: no need to keep it for a reconnect
      }
    } catch { /* page may be mid-navigation */ }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.poll); clearTimeout(this.lookT); clearTimeout(this.expire);
    this.rb.sessions.delete(this.id);
    this.ws?.close();
    this.cdp?.detach().catch(() => {});
    this.page?.close().catch(() => {});
  }
}

export class RemoteBrowser {
  // saveDownload(name, stream): store a download on the server; without it downloads are sent to the client.
  // engine: { chromium, executablePath(), args } to use another Chromium build (serverless hosting).
  constructor(dataDir, saveDownload, engine = null) {
    this.profile = path.join(dataDir, 'browser-profile');
    this.saveDownload = saveDownload;
    this.engine = engine;
    this.ctx = null;
    this.starting = null;
    this.sessions = new Map();
  }

  async context() {
    if (this.ctx) return this.ctx;
    this.starting ||= (async () => {
      const e = this.engine || {};
      const chromium = e.chromium || (await playwright()).chromium;
      fs.mkdirSync(this.profile, { recursive: true, mode: 0o700 });
      const ctx = await chromium.launchPersistentContext(this.profile, {
        headless: true,
        executablePath: (await e.executablePath?.()) || process.env.CHROMIUM_PATH || undefined,
        viewport: { width: 1024, height: 700 },
        deviceScaleFactor: 1,
        acceptDownloads: true,
        locale: 'en-US',
        args: [...(e.args || []), '--no-sandbox', '--disable-dev-shm-usage'],
      });
      await ctx.route('**/*', async (route) => {
        if (await isBlockedUrl(route.request().url())) return route.abort('blockedbyclient');
        return route.continue();
      });
      ctx.on('close', () => { this.ctx = null; this.starting = null; for (const s of [...this.sessions.values()]) s.close(); });
      this.ctx = ctx;
      return ctx;
    })().catch((e) => { this.starting = null; throw e; });
    return this.starting;
  }

  // One WebSocket = one tab (session id from the client). Messages in: JSON commands. Out: JPEG frames + JSON.
  async attach(ws, sid) {
    let s = sid && this.sessions.get(sid);
    const resumed = !!s && !s.closed;
    if (!resumed) {
      for (const old of [...this.sessions.values()]) if (this.sessions.size >= MAX_SESSIONS && !old.ws) old.close();
      s = new Session(this, sid || crypto.randomUUID());
      this.sessions.set(s.id, s);
    }
    clearTimeout(s.expire);
    const prev = s.ws;
    s.ws = ws;
    prev?.close(); // a newer connection to the same tab takes over
    // Commands can arrive while Chromium is still starting: keep them until the tab is ready.
    const early = [];
    let handle = (raw) => early.push(raw);
    ws.on('message', (raw) => handle(raw));
    ws.on('close', () => { if (s.ws !== ws || s.closed) return; s.ws = null; s.expire = setTimeout(() => s.close(), KEEP_MS); });
    try {
      if (!resumed) await (s.opening ||= s.open());
      else await s.opening;
    } catch (e) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', message: "The server browser didn't start: " + e.message }));
      ws.close(); s.close();
      return;
    }
    s.seen = ''; s.rects = '';
    s.send({ t: 'hello', resumed, url: s.page.url() });
    if (resumed) await s.cast(); // a fresh frame for the new connection
    handle = (raw) => s.handle(raw);
    for (const raw of early.splice(0)) await s.handle(raw);
    s.look();
  }

  async close() { for (const s of [...this.sessions.values()]) s.close(); await this.ctx?.close().catch(() => {}); }
}
