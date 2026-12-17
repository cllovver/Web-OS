// Remote browser: a real Chromium runs on the server, the client only sees JPEG frames
// and sends input back. Sites never talk to the iPad directly.
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';

let pw = null;
async function playwright() {
  if (pw) return pw;
  for (const name of ['playwright-core', 'playwright']) {
    try { pw = await import(name); return pw; } catch {}
  }
  throw new Error('playwright-core не установлен на сервере');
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

export class RemoteBrowser {
  constructor(dataDir, saveDownload) {
    this.profile = path.join(dataDir, 'browser-profile');
    this.saveDownload = saveDownload;
    this.ctx = null;
    this.starting = null;
  }

  async context() {
    if (this.ctx) return this.ctx;
    this.starting ||= (async () => {
      const { chromium } = await playwright();
      fs.mkdirSync(this.profile, { recursive: true, mode: 0o700 });
      const ctx = await chromium.launchPersistentContext(this.profile, {
        headless: true,
        executablePath: process.env.CHROMIUM_PATH || undefined,
        viewport: { width: 1024, height: 700 },
        deviceScaleFactor: 1,
        acceptDownloads: true,
        locale: 'ru-RU',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      await ctx.route('**/*', async (route) => {
        if (await isBlockedUrl(route.request().url())) return route.abort('blockedbyclient');
        return route.continue();
      });
      ctx.on('close', () => { this.ctx = null; this.starting = null; });
      this.ctx = ctx;
      return ctx;
    })();
    return this.starting;
  }

  // One WebSocket = one tab. Messages in: JSON commands. Messages out: binary JPEG frames + JSON state.
  async attach(ws) {
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    // Commands can arrive while Chromium is still starting: keep them until the tab is ready.
    const early = [];
    let handle = (raw) => early.push(raw);
    ws.on('message', (raw) => handle(raw));
    let page, cdp;
    try {
      const ctx = await this.context();
      page = await ctx.newPage();
      cdp = await ctx.newCDPSession(page);
    } catch (e) {
      send({ t: 'error', message: 'Браузер на сервере не запустился: ' + e.message });
      ws.close();
      return;
    }
    let size = { w: 1024, h: 700 };
    const state = () => send({ t: 'state', url: page.url(), title: '' });
    const startCast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: size.w, maxHeight: size.h, everyNthFrame: 1 }).catch(() => {});
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      if (ws.readyState === 1 && ws.bufferedAmount < 2e6) ws.send(Buffer.from(data, 'base64'));
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    page.on('framenavigated', async (f) => { if (f === page.mainFrame()) send({ t: 'state', url: page.url(), title: await page.title().catch(() => '') }); });
    page.on('load', async () => send({ t: 'state', url: page.url(), title: await page.title().catch(() => ''), loading: false }));
    page.on('popup', async (p) => { const u = p.url(); await p.close().catch(() => {}); if (u && u !== 'about:blank') page.goto(u).catch(() => {}); });
    page.on('download', async (d) => {
      try {
        const name = d.suggestedFilename().replace(/[\/\\]/g, '_');
        send({ t: 'toast', message: `Загрузка: ${name}` });
        const res = await this.saveDownload(name, await d.createReadStream());
        send({ t: 'download', name, result: res });
      } catch (e) { send({ t: 'toast', message: 'Загрузка не удалась: ' + e.message }); }
    });
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await startCast();
    state();

    handle = async (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      try {
        switch (m.t) {
          case 'nav': {
            const url = normalizeUrl(m.url);
            if (await isBlockedUrl(url) && url !== 'about:blank') return send({ t: 'toast', message: 'Этот адрес заблокирован защитой' });
            send({ t: 'state', url, loading: true });
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => send({ t: 'toast', message: 'Не открылось: ' + e.message.split('\n')[0] }));
            break;
          }
          case 'back': await page.goBack().catch(() => {}); break;
          case 'fwd': await page.goForward().catch(() => {}); break;
          case 'reload': await page.reload().catch(() => {}); break;
          case 'resize': {
            size = { w: Math.max(320, Math.min(1920, m.w | 0)), h: Math.max(240, Math.min(1400, m.h | 0)) };
            await page.setViewportSize({ width: size.w, height: size.h });
            await cdp.send('Page.stopScreencast').catch(() => {});
            await startCast();
            break;
          }
          case 'click': await page.mouse.click(+m.x, +m.y, { button: m.button === 2 ? 'right' : 'left' }); break;
          case 'down': await page.mouse.move(+m.x, +m.y); await page.mouse.down(); break;
          case 'move': await page.mouse.move(+m.x, +m.y); break;
          case 'up': await page.mouse.move(+m.x, +m.y); await page.mouse.up(); break;
          case 'wheel': await page.mouse.move(+m.x, +m.y); await page.mouse.wheel(+m.dx || 0, +m.dy || 0); break;
          case 'type': if (typeof m.text === 'string') await page.keyboard.insertText(m.text.slice(0, 5000)); break;
          case 'key': if (typeof m.key === 'string' && m.key.length < 40) await page.keyboard.press(m.key).catch(() => {}); break;
        }
      } catch { /* page may be mid-navigation */ }
    };
    for (const raw of early.splice(0)) await handle(raw);
    // Titles and URLs also change without a page load (single-page sites): poll them.
    let lastSeen = '';
    const poll = setInterval(async () => {
      const title = await page.title().catch(() => null);
      if (title === null) return;
      const key = page.url() + '\n' + title;
      if (key !== lastSeen) { lastSeen = key; send({ t: 'state', url: page.url(), title }); }
    }, 1000);
    ws.on('close', () => { clearInterval(poll); cdp.detach().catch(() => {}); page.close().catch(() => {}); });
  }

  async close() { await this.ctx?.close().catch(() => {}); }
}
