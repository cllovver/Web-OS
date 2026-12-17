// End-to-end check of Nimbus 2 in headless Chromium: server mode, on-device (GitHub Pages) mode and an iPad
// viewport. Run: npm run test:e2e   (CHROMIUM_PATH=/path/to/chrome to use a specific browser)
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PW = 'e2e-Password-42!';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const SHOTS = process.env.E2E_SHOTS || path.join(os.tmpdir(), 'nimbus-shots');
fs.mkdirSync(SHOTS, { recursive: true });
process.env.NIMBUS_BROWSER_ALLOW_PRIVATE = '1';

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✔', name); }
  catch (e) { failed++; console.log('  ✖', name, '\n     ', e.message.split('\n')[0]); }
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
// Run fn(arg) in the page with the global `sys` (the Nimbus system facade) available.
const S = async (page, fn, arg) => { await page.evaluate(() => import('/js/core/sys.js').then((m) => { window.sys = m.sys; })); return page.evaluate(fn, arg); };
const watchErrors = (page, errors, tag = '') => {
  page.on('pageerror', (e) => errors.push(tag + e.message));
  page.on('console', (m) => {
    const u = m.location()?.url || '';
    if (m.type() === 'error' && !/favicon|Failed to load resource|example\.org/.test(m.text()) && !/sandbox|apphost|blob:/.test(u)) errors.push(tag + m.text());
  });
};
// Type a line into the focused Terminal and return its output.
async function term(page, cmd, wait = 400) {
  await page.keyboard.type(cmd); await page.keyboard.press('Enter'); await page.waitForTimeout(wait);
  return page.evaluate(() => document.querySelector('.win.focused .term-out')?.innerText || '');
}
async function adminIfAsked(page, pw) {
  await page.waitForTimeout(300);
  const f = page.locator('.alert input[type=password]');
  if (await f.count()) { await f.fill(pw); await page.click('.alert .btn.primary'); await page.waitForTimeout(400); }
}

// A small "internet" site for the remote browser test.
const site = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end('<title>Test Site</title><body style="background:#ff0000;margin:0"><h1>remote</h1></body>');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}`;

// ---------------------------------------------------------------- server mode
async function serverMode(browser) {
  console.log('Server mode');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-e2e-'));
  process.env.NIMBUS_PASSWORD = PW;
  const { createServer } = await import('../server/index.js');
  const s = createServer({ dataDir });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${s.server.address().port}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  watchErrors(page, errors);
  await page.goto(BASE);

  await step('lock screen rejects a wrong password', async () => {
    await page.waitForSelector('#lock input[type=password]');
    await page.fill('#lock input[type=password]', 'wrong-password');
    await page.press('#lock input[type=password]', 'Enter');
    await page.waitForFunction(() => document.querySelector('#lock .lk-msg')?.textContent.trim().length > 0);
  });
  await step('correct password opens the desktop', async () => {
    await page.fill('#lock input[type=password]', PW);
    await page.press('#lock input[type=password]', 'Enter');
    await page.waitForSelector('#dock .dock-item', { timeout: 10000 });
    await page.waitForTimeout(600);
    await shot(page, 'server-desktop');
  });
  await step('files are stored on the server', async () => {
    const p = await S(page, async () => { const p = sys.fs.home() + '/Documents/e2e.txt'; await sys.fs.write(p, 'с сервера'); return p; });
    const hits = [];
    const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else if (n.name === 'e2e.txt') hits.push(f); } };
    walk(dataDir);
    assert.ok(hits.length, `${p} not found under ${dataDir}`);
    assert.equal(fs.readFileSync(hits[0], 'utf8'), 'с сервера');
  });
  await step('a virus is blocked on save and quarantined', async () => {
    const r = await S(page, async (e) => { try { await sys.fs.write(sys.fs.home() + '/Downloads/eicar.com', e); return 'saved'; } catch (x) { return x.code || x.message; } }, EICAR);
    assert.notEqual(r, 'saved');
    assert.equal(await S(page, () => sys.fs.exists(sys.fs.home() + '/Downloads/eicar.com')), false);
  });
  await step('Terminal runs commands against the same files', async () => {
    await S(page, () => sys.apps.launch('terminal'));
    await page.waitForSelector('.win.focused .term-input');
    const out = await term(page, 'cat ~/Documents/e2e.txt && echo ok-$((6*7))');
    assert.ok(out.includes('с сервера') && out.includes('ok-42'), out.slice(-200));
  });
  await step('settings persist on the server', async () => {
    await S(page, () => sys.settings.set('appearance.accent', 'green'));
    await page.waitForTimeout(1200);
    assert.ok(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8').includes('green'));
  });
  if (process.env.E2E_REMOTE_BROWSER !== '0') await step('remote browser streams a page from the server', async () => {
    await S(page, (u) => sys.apps.launch('browser', { url: u }), SITE);
    await page.waitForFunction(() => { const c = document.querySelector('.win.focused .br-screen canvas'); if (!c || !c.width) return false; const d = c.getContext('2d').getImageData(c.width - 5, c.height - 5, 1, 1).data; return d[0] > 200 && d[1] < 60; }, null, { timeout: 25000 });
    await shot(page, 'server-browser');
  });
  await step('no JavaScript errors in server mode', async () => assert.deepEqual(errors, [], errors.join(' | ')));
  await ctx.close();
  await new Promise((r) => s.server.close(r));
  s.close?.();
}

// ---------------------------------------------------------------- on-device mode (GitHub Pages)
function staticServer() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
  return http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, 'public', path.normalize(p));
    if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
    fs.createReadStream(f).pipe(res);
  });
}
async function setup(page, BASE) {
  await page.goto(BASE);
  await page.waitForSelector('.setup .btn.primary', { timeout: 10000 });
  await page.click('.setup .btn.primary');
  await page.fill('.setup input >> nth=0', 'Тест');
  await page.fill('.setup input >> nth=1', 'test');
  await page.fill('.setup input >> nth=2', PW);
  await page.fill('.setup input >> nth=3', PW);
  for (let i = 0; i < 3; i++) await page.click('.setup .btn.primary');
  await page.waitForSelector('#dock .dock-item', { timeout: 10000 });
  await page.waitForTimeout(600);
}

async function localMode(browser) {
  console.log('On-device mode');
  const st = staticServer();
  await new Promise((r) => st.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${st.address().port}/`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  watchErrors(page, errors);
  await step('first run creates an account', async () => { await setup(page, BASE); await shot(page, 'local-desktop'); });
  await step('every built-in app opens a window', async () => {
    const ids = await S(page, () => sys.apps.all().filter((a) => a.builtin && a.id !== 'controlcenter').map((a) => a.id));
    const bad = [];
    for (const id of ids) {
      const ok = await S(page, async (id) => { await sys.apps.launch(id); await new Promise((r) => setTimeout(r, 350)); const p = sys.apps.running(id)[0]; const n = p ? p.windows.size : 0; if (p) await sys.proc.kill(p.pid, 'KILL'); return n; }, id).catch((e) => 'error ' + e.message);
      if (ok !== 1) bad.push(`${id}: ${ok}`);
    }
    await page.evaluate(() => document.querySelectorAll('.alert .btn').forEach((b) => /Отмена|Остаться/.test(b.textContent) && b.click()));
    assert.deepEqual(bad, []);
  });
  await step('Finder shows the home folders', async () => {
    await S(page, () => sys.apps.launch('finder'));
    await page.waitForSelector('.win.focused >> text=Документы');
    await shot(page, 'local-finder');
  });
  await step('Shield: quick scan finds a test virus and quarantines it', async () => {
    await S(page, (e) => sys.fs.write(sys.fs.home() + '/Downloads/test.com', e, { noScan: true }), EICAR);
    await S(page, () => sys.apps.launch('shield'));
    await page.click('.sh-scan >> text=Быстрая проверка');
    await page.waitForSelector('.sh-run .btn >> text=Готово', { timeout: 15000 });
    await page.click('.sh-hit .btn >> text=В карантин');
    await page.waitForTimeout(500);
    assert.equal(await S(page, () => sys.fs.exists(sys.fs.home() + '/Downloads/test.com')), false);
    assert.equal((await S(page, () => sys.fs.quarantine())).length, 1);
  });
  await step('Terminal: pipes, scripts and sdk', async () => {
    await S(page, () => sys.apps.launch('terminal'));
    await page.waitForSelector('.win.focused .term-input');
    const out = await term(page, 'printf "b\\na\\nb\\n" | sort | uniq -c | wc -l; sdk new Проба', 800);
    assert.ok(/\b2\b/.test(out) && out.includes('Developer/Проба'), out.slice(-300));
  });
  await step('App Store: install an app and run it through the SDK', async () => {
    const inst = S(page, async () => { const c = await sys.apps.catalog(); await sys.apps.installFromStore(c.find((x) => x.id === 'tasks')); return 'ok'; });
    await adminIfAsked(page, PW);
    assert.equal(await inst, 'ok');
    await S(page, () => sys.apps.launch('tasks'));
    const f = page.frameLocator('.win.focused iframe.host-frame');
    await f.locator('#text').fill('Проверить Nimbus');
    await f.locator('#text').press('Enter');
    await page.waitForTimeout(500);
    assert.deepEqual(await f.locator('li .t').allInnerTexts(), ['Проверить Nimbus']);
    assert.equal(await f.locator('body').evaluate(() => fetch('https://example.org').then(() => 'net', () => 'blocked')), 'blocked');
    const saved = await S(page, () => sys.kv.get(`appdata.tasks.${sys.users.current.name}`, {}));
    assert.equal(saved.db.items.length, 1);
    await shot(page, 'local-store-app');
  });
  await step('Calendar event schedules a reminder', async () => {
    const n = await S(page, async () => {
      const { syncReminders } = await import('/js/apps/calendar.js');
      const ev = { id: 'e2e', title: 'Встреча', start: new Date(Date.now() + 3600e3).toISOString(), end: new Date(Date.now() + 7200e3).toISOString(), alert: 10, cal: 'home', repeat: 'none' };
      await sys.kv.set(`calendar.${sys.users.current.name}`, [ev]);
      await syncReminders();
      return sys.notify.scheduled.filter((x) => String(x.id).startsWith('cal:e2e')).length;
    });
    assert.equal(n, 1);
  });
  await step('lockout after repeated wrong passwords', async () => {
    await S(page, () => sys.shell.lock());
    await page.waitForSelector('#lock');
    if (await page.locator('.lk-user').count()) await page.click('.lk-user');
    const input = page.locator('#lock input[type=password]');
    let locked = false;
    for (let i = 0; i < 8 && !locked; i++) {
      if (await input.isDisabled()) { locked = true; break; }
      await input.fill('wrong-' + i); await input.press('Enter'); await page.waitForTimeout(450);
      locked = await input.isDisabled();
    }
    assert.ok(locked, 'input never got locked');
    await shot(page, 'local-lockout');
  });
  await step('no JavaScript errors in on-device mode', async () => assert.deepEqual(errors, [], errors.join(' | ')));
  await ctx.close();

  // iPad: touch-first. Taps, long-press context menus, the Dock.
  const ipad = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const tp = await ipad.newPage();
  const terr = [];
  watchErrors(tp, terr, 'ipad: ');
  await step('iPad: setup, Dock tap opens Finder', async () => {
    await setup(tp, BASE);
    await tp.tap('.dock-item[data-app=finder]');
    await tp.waitForSelector('.win.focused >> text=Документы');
  });
  await step('iPad: long-press on the desktop opens a context menu', async () => {
    await S(tp, () => sys.wm.visible().forEach((w) => w.minimize?.()));
    const vp = tp.viewportSize();
    const cdp = await ipad.newCDPSession(tp);
    const pt = { x: vp.width / 2, y: vp.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    await tp.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await tp.waitForSelector('.menu', { timeout: 3000 });
    await shot(tp, 'ipad-context-menu');
  });
  const W = '.win[data-app=browser]';
  await step('iPad: Browser frames what it can, opens the rest in Safari, plays YouTube inside', async () => {
    await ipad.route(/^https:\/\/(ru\.wikipedia\.org|github\.com|www\.youtube\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>site</h1>' }));
    await S(tp, () => sys.apps.launch('browser'));
    await tp.waitForSelector(`${W}.maximized`);
    const popup = ipad.waitForEvent('page');
    await tp.tap(`${W} .br-mark >> text=GitHub`);
    const pg = await popup;
    await pg.waitForLoadState();
    assert.match(pg.url(), /github\.com/);
    await pg.close();
    await tp.waitForSelector(`${W} .br-outside >> text=Открыто в Safari`);
    await tp.tap(`${W} .br-mark >> text=Википедия`);
    await tp.waitForSelector(`${W} iframe.br-frame[src^="https://ru.wikipedia.org/"]`);
    await tp.fill(`${W} .br-addr`, 'youtu.be/dQw4w9WgXcQ');
    await tp.press(`${W} .br-addr`, 'Enter');
    await tp.waitForSelector(`${W} iframe.br-frame[src="https://www.youtube.com/embed/dQw4w9WgXcQ"]`);
    await shot(tp, 'ipad-browser');
  });
  await step('iPad: long-press on a bookmark opens its menu without picking an item', async () => {
    const before = await tp.inputValue(`${W} .br-addr`);
    const r = await tp.locator(`${W} .br-mark >> text=GitHub`).boundingBox();
    const cdp = await ipad.newCDPSession(tp);
    const pt = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    await tp.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await tp.waitForTimeout(300);
    assert.equal(await tp.locator('.menu').count(), 1);
    assert.equal(await tp.inputValue(`${W} .br-addr`), before);
    await tp.keyboard.press('Escape');
  });
  await step('iPad: with a browser server, a site that refuses frames opens inside; taps, typing and downloads work', async () => {
    // A site that forbids frames, with a text field and a download link at known places.
    const strict = http.createServer((req, res) => {
      if (req.url === '/file') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="report.txt"' }); return res.end('downloaded through the browser server'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' });
      res.end('<title>Strict</title><body style="background:#ff0000;margin:0"><input id=q style="position:absolute;left:20px;top:20px;width:300px;height:40px;font-size:20px" oninput="document.title=\'typed:\'+this.value"><a href=/file style="position:absolute;left:20px;top:100px;font-size:30px">file</a></body>');
    });
    await new Promise((r) => strict.listen(0, '127.0.0.1', r));
    // The browser server, reached through the page's own origin (as a Vercel URL would be its own https origin).
    const key = 'e2e-browser-key-0123456789abcdef';
    const { createRelay } = await import('../server/relay.js');
    const relay = createRelay({ key });
    st.on('upgrade', (req, sock, head) => relay.server.emit('upgrade', req, sock, head));
    try {
      await tp.fill(`${W} .br-addr`, 'nimbus://start');
      await tp.press(`${W} .br-addr`, 'Enter');
      await tp.tap(`${W} .br-mode .btn`);
      await tp.fill('.alert input >> nth=0', BASE);
      await tp.fill('.alert input >> nth=1', key);
      await tp.tap('.alert .btn.primary');
      await tp.waitForSelector(`${W} .br-mode >> text=Подключить сервер браузера`, { state: 'detached' });
      await tp.fill(`${W} .br-addr`, `http://127.0.0.1:${strict.address().port}/`);
      await tp.press(`${W} .br-addr`, 'Enter');
      const red = () => { const c = document.querySelector('.win[data-app=browser] .br-screen canvas'); if (!c?.width) return false; const d = c.getContext('2d').getImageData(c.width - 5, c.height - 5, 1, 1).data; return d[0] > 200 && d[1] < 60; };
      await tp.waitForFunction(red, null, { timeout: 25000 });
      await tp.waitForTimeout(1500); // the server reports where the text fields are
      const c = await tp.locator(`${W} .br-screen canvas`).boundingBox();
      await tp.tap(`${W} .br-screen`, { position: { x: 60, y: 40 } });
      await tp.waitForFunction(() => document.activeElement?.classList.contains('br-kbd'), null, { timeout: 3000 });
      await tp.keyboard.type('привет');
      await tp.waitForFunction(() => document.querySelector('.win[data-app=browser]')?.textContent.includes('typed:привет'), null, { timeout: 5000 });
      await tp.tap(`${W} .br-screen`, { position: { x: 40, y: 120 } });
      await tp.waitForFunction(async () => (await import('/js/core/sys.js')).sys.fs.exists((await import('/js/core/sys.js')).sys.fs.home() + '/Downloads/report.txt'), null, { timeout: 10000, polling: 300 });
      assert.ok(c.width > 500);
      await shot(tp, 'ipad-browser-server');
    } finally { await relay.browser.close(); strict.close(); }
  });
  await step('iPad: no JavaScript errors', async () => assert.deepEqual(terr, [], terr.join(' | ')));
  await ipad.close();
  st.close();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  if (process.env.E2E_ONLY !== 'local') await serverMode(browser);
  await localMode(browser);
} finally { await browser.close(); site.close(); }
console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${SHOTS}`);
process.exit(failed ? 1 : 0);
