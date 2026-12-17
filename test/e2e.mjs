// End-to-end check of the whole OS in headless Chromium: server mode + demo (GitHub Pages) mode.
// Run: CHROMIUM_PATH=/path/to/chrome node test/e2e.mjs
// Optional: E2E_VENDOR=<dir with node_modules/{pyodide,js-dos}> serves the CDNs locally (offline CI).
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PW = 'e2e-password-42';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const SHOTS = process.env.E2E_SHOTS || path.join(os.tmpdir(), 'nimbus-shots');
const VENDOR = process.env.E2E_VENDOR;
fs.mkdirSync(SHOTS, { recursive: true });
process.env.NIMBUS_BROWSER_ALLOW_PRIVATE = '1';
process.env.CHROMIUM_PATH ||= '';

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✔', name); }
  catch (e) { failed++; console.log('  ✖', name, '\n     ', e.message.split('\n')[0]); }
}

// A small "internet" site for the remote browser test.
const site = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (req.url === '/file.txt') { res.setHeader('content-disposition', 'attachment; filename="from-web.txt"'); return res.end('downloaded!'); }
  res.end(`<title>Test Site</title><body style="background:#ff0000;margin:0"><input id="q" style="font-size:40px" autofocus oninput="document.title='typed:'+this.value"><a id="dl" href="/file.txt" style="display:block;font-size:60px">download</a></body>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}`;

async function vendorRoutes(ctx) {
  if (!VENDOR) return;
  const serve = (base, dir) => ctx.route(base + '**', async (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname).replace(new URL(base).pathname, '');
    const file = path.join(VENDOR, dir, rel);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'nf' });
    const type = file.endsWith('.js') || file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'content-type': type, 'access-control-allow-origin': '*' } });
  });
  await serve('https://cdn.jsdelivr.net/pyodide/v314.0.8/full/', 'pyodide');
  await serve('https://v8.js-dos.com/latest/', 'js-dos/dist');
}

const frameText = async (page) => {
  const f = page.frames().find((x) => x.url().includes('sandbox.html'));
  return f ? f.evaluate(() => document.body.innerText).catch(() => '') : '';
};

// ---------------------------------------------------------------- server mode
async function serverMode(browser) {
  console.log('Server mode');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-e2e-'));
  process.env.NIMBUS_PASSWORD = PW;
  const { createServer } = await import('../server/index.js');
  const s = createServer({ dataDir });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${s.server.address().port}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  await vendorRoutes(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Errors printed by programs inside the sandbox are theirs, not the OS's.
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && !/sandbox|js-dos|pyodide/.test(m.location()?.url || '') && !/from origin 'null'|StorageManager|context is sandboxed/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE);

  await step('lock screen rejects a wrong password', async () => {
    await page.waitForSelector('#lock.in');
    await page.fill('#lock input[name=password]', 'wrong-password');
    await page.press('#lock input[name=password]', 'Enter');
    await page.waitForFunction(() => document.querySelector('.lock-msg').textContent.includes('Неверный'));
  });
  await step('correct password opens the desktop', async () => {
    await page.fill('#lock input[name=password]', PW);
    await page.press('#lock input[name=password]', 'Enter');
    await page.waitForSelector('#lock', { state: 'hidden' });
    await page.waitForSelector('.dock-item[data-app=finder]');
    await page.waitForSelector('.dicon >> text=Добро пожаловать.txt');
    await page.screenshot({ path: path.join(SHOTS, 'server-desktop.png') });
  });
  await step('Finder lists folders and opens Apps', async () => {
    await page.click('.dock-item[data-app=finder]');
    await page.click('.window[data-app=finder] .side-item[data-path="/Apps"]');
    await page.waitForSelector('.window[data-app=finder] .fi >> text=HELLO.COM');
  });
  await step('upload through Finder works and is scanned', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.window[data-app=finder] .tb[aria-label="Загрузить"]')]);
    await chooser.setFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'public/icons/icon-180.png')) }]);
    await page.waitForSelector('.window[data-app=finder] .fi >> text=photo.png');
  });
  await step('virus upload is blocked and quarantined', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.window[data-app=finder] .tb[aria-label="Загрузить"]')]);
    await chooser.setFiles([{ name: 'eicar.com', mimeType: 'application/octet-stream', buffer: Buffer.from(EICAR) }]);
    await page.waitForSelector('.notification >> text=Угроза заблокирована');
    assert.equal(await page.locator('.window[data-app=finder] .fi >> text=eicar.com').count(), 0);
  });
  await step('image opens in Preview', async () => {
    await page.dblclick('.window[data-app=finder] .fi >> text=photo.png');
    await page.waitForSelector('.window[data-app=preview] .stage img');
    await page.waitForFunction(() => document.querySelector('.window[data-app=preview] .stage img').naturalWidth > 0);
    await page.click('.window[data-app=preview] .light.close');
  });
  await step('Terminal: mkdir, echo > file, cat, ls', async () => {
    await page.click('.dock-item[data-app=terminal]');
    const input = page.locator('.window[data-app=terminal] .term-line input');
    for (const c of ['mkdir Проект', 'echo привет из терминала > /Documents/t.txt', 'cat /Documents/t.txt', 'ls']) { await input.fill(c); await input.press('Enter'); await page.waitForTimeout(250); }
    const txt = await page.locator('.window[data-app=terminal] .term').innerText();
    assert.ok(txt.includes('привет из терминала'), 'cat output');
    assert.ok(txt.includes('Проект/'), 'ls shows new folder');
  });
  await step('Notes: edit and save with ⌘S', async () => {
    const input = page.locator('.window[data-app=terminal] .term-line input');
    await input.fill('open /Documents/t.txt'); await input.press('Enter');
    const ta = page.locator('.window[data-app=textedit] textarea');
    await ta.waitFor();
    await ta.fill('изменено в Заметках');
    await ta.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.window[data-app=textedit] .w-title').classList.contains('dirty-dot'));
    await page.waitForTimeout(300);
    assert.equal(fs.readFileSync(path.join(dataDir, 'files/Documents/t.txt'), 'utf8'), 'изменено в Заметках');
    await page.click('.window[data-app=textedit] .light.close');
    await page.click('.window[data-app=terminal] .light.close');
  });
  await step('window minimize, restore, maximize', async () => {
    const w = page.locator('.window[data-app=finder]');
    await w.locator('.light.min').click();
    await page.waitForTimeout(400);
    assert.equal(await w.isHidden(), true);
    await page.click('.dock-item[data-app=finder]');
    await w.waitFor({ state: 'visible' });
    await w.locator('.light.max').click();
    await page.waitForTimeout(350);
    const box = await w.boundingBox();
    assert.ok(box.width >= 1270, 'maximized width ' + box.width);
    await w.locator('.light.close').click();
  });
  await step('Spotlight: calculator and launching an app', async () => {
    await page.keyboard.press('Control+Space');
    await page.fill('#spotlight input', '2+2*2');
    await page.waitForSelector('.sp-row:has-text("= 6")');
    await page.fill('#spotlight input', 'терм');
    await page.waitForSelector('.sp-row >> text=Терминал');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
    await page.locator('.sp-row >> text=Терминал').click();
    await page.waitForSelector('.window[data-app=terminal]');
    await page.click('.window[data-app=terminal] .light.close');
  });
  await step('Settings: accent and theme persist on the server', async () => {
    await page.click('.dock-item[data-app=settings]');
    await page.click('.window[data-app=settings] .swatch[aria-label=green]');
    await page.click('.window[data-app=settings] .seg button >> text=Светлая');
    assert.equal(await page.getAttribute('html', 'data-accent'), 'green');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
    await page.screenshot({ path: path.join(SHOTS, 'server-settings-light.png') });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).accent, 'green');
    await page.click('.window[data-app=settings] .seg button >> text=Тёмная');
    await page.click('.window[data-app=settings] .light.close');
  });
  await step('Runner: JavaScript program prints output in the sandbox', async () => {
    await page.evaluate(() => import('./js/wm.js').then((m) => m.launch('runner', { path: '/Apps/привет.js' })));
    await page.waitForFunction(() => document.querySelector('.window[data-app=runner] iframe'));
    let t = '';
    for (let i = 0; i < 40 && !t.includes('Фибоначчи'); i++) { await page.waitForTimeout(150); t = await frameText(page); }
    assert.ok(t.includes('0, 1, 1, 2, 3, 5, 8'), 'js output: ' + t.slice(0, 80));
    // the sandbox must not reach the OS API (opaque origin => no cookie)
    const f = page.frames().find((x) => x.url().includes('sandbox.html'));
    const leaked = await f.evaluate(() => fetch('/api/fs/list?path=/', { credentials: 'include' }).then((r) => r.status).catch(() => 'blocked'));
    assert.notEqual(leaked, 200, 'sandbox could read files!');
    const origin = await f.evaluate(() => origin);
    assert.equal(origin, 'null', 'sandbox has an opaque origin');
    await page.click('.window[data-app=runner] .light.close');
  });
  await step('Runner: HTML app runs', async () => {
    await page.evaluate(() => import('./js/wm.js').then((m) => m.launch('runner', { path: '/Apps/Рисовалка.html' })));
    await page.waitForTimeout(1500);
    const f = page.frames().find((x) => x.url().includes('sandbox.html'));
    assert.ok(await f.evaluate(() => !!document.querySelector('canvas') && document.querySelectorAll('.bar button').length >= 6));
    await page.click('.window[data-app=runner] .light.close');
  });
  if (VENDOR) {
    await step('Runner: Python via Pyodide', async () => {
      await page.evaluate(() => import('./js/wm.js').then((m) => m.launch('runner', { path: '/Apps/привет.py' })));
      let t = '';
      for (let i = 0; i < 120 && !t.includes('программа завершена'); i++) { await page.waitForTimeout(500); t = await frameText(page); }
      assert.ok(/Python 3\.\d+/.test(t) && t.includes('π ≈ 3.141593'), 'python output: ' + t.slice(0, 200));
      await page.screenshot({ path: path.join(SHOTS, 'server-python.png') });
      await page.click('.window[data-app=runner] .light.close');
    });
    await step('Runner: DOS program starts in js-dos', async () => {
      await page.evaluate(() => import('./js/wm.js').then((m) => m.launch('runner', { path: '/Apps/HELLO.COM' })));
      let ok = false;
      for (let i = 0; i < 60 && !ok; i++) {
        await page.waitForTimeout(500);
        const f = page.frames().find((x) => x.url().includes('sandbox.html'));
        ok = f ? await f.evaluate(() => !!document.querySelector('#dos canvas')).catch(() => false) : false;
      }
      assert.ok(ok, 'js-dos canvas did not appear');
      await page.waitForTimeout(2500);
      await page.screenshot({ path: path.join(SHOTS, 'server-dos.png') });
      await page.click('.window[data-app=runner] .light.close');
    });
  } else console.log('  – Python/DOS skipped (set E2E_VENDOR to test them offline)');
  await step('Shield: full scan and quarantine list', async () => {
    await page.click('.dock-item[data-app=shield]');
    await page.waitForSelector('.window[data-app=shield] >> text=Карантин (1)');
    await page.click('.window[data-app=shield] .btn.primary');
    await page.waitForSelector('.window[data-app=shield] >> text=Проверено файлов');
    await page.waitForSelector('.window[data-app=shield] >> text=Неверный пароль'); // security log shows the failed login
    await page.screenshot({ path: path.join(SHOTS, 'server-shield.png') });
    await page.click('.window[data-app=shield] .light.close');
  });
  await step('Remote browser: page streams, typing and downloads work', async () => {
    await page.evaluate((u) => import('./js/wm.js').then((m) => m.launch('browser', { url: u })), SITE);
    const w = page.locator('.window[data-app=browser]');
    await w.locator('canvas').waitFor();
    // wait for a red frame from the server
    await page.waitForFunction(() => { const c = document.querySelector('.window[data-app=browser] canvas'); if (!c || !c.width) return false; const d = c.getContext('2d').getImageData(c.width - 5, c.height - 5, 1, 1).data; return d[0] > 200 && d[1] < 50; }, null, { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('.window[data-app=browser] .w-title').textContent === 'Test Site', null, { timeout: 10000 });
    const box = await w.locator('.bscreen').boundingBox();
    await page.mouse.click(box.x + 60, box.y + 25); // focus the remote input
    await page.keyboard.type('nimbus');
    await page.waitForFunction(() => document.querySelector('.window[data-app=browser] .w-title').textContent === 'typed:nimbus', null, { timeout: 10000 });
    await page.mouse.click(box.x + 60, box.y + 90); // download link
    await page.waitForSelector('.notification >> text=Загрузка завершена', { timeout: 15000 });
    assert.equal(fs.readFileSync(path.join(dataDir, 'files/Downloads/from-web.txt'), 'utf8'), 'downloaded!');
    await page.screenshot({ path: path.join(SHOTS, 'server-browser.png') });
    await w.locator('.light.close').click();
  });
  await step('lock (⌃⌘Q) signs out', async () => {
    await page.keyboard.press('Control+Meta+q');
    await page.waitForSelector('#lock.in');
    const st = await page.evaluate(() => fetch('/api/status').then((r) => r.json()));
    assert.equal(st.authed, false);
  });

  // iPad: touch, one tap opens files in Finder.
  const ipad = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const tp = await ipad.newPage();
  tp.on('pageerror', (e) => errors.push('ipad: ' + e.message));
  await step('iPad: login and tap-to-open in Finder', async () => {
    await tp.goto(BASE);
    await tp.waitForSelector('#lock.in');
    await tp.fill('#lock input[name=password]', PW);
    await tp.tap('#lock button[type=submit]');
    await tp.waitForSelector('.dock-item[data-app=finder]');
    await tp.tap('.dock-item[data-app=finder]');
    await tp.tap('.window[data-app=finder] .side-item[data-path="/Apps"]').catch(async () => { await tp.tap('.window[data-app=finder] .tb[aria-label="Боковая панель"]'); await tp.tap('.window[data-app=finder] .side-item[data-path="/Apps"]'); });
    await tp.tap('.window[data-app=finder] .fi >> text=привет.js');
    await tp.waitForSelector('.window[data-app=runner]');
    await tp.waitForTimeout(800);
    await tp.screenshot({ path: path.join(SHOTS, 'ipad-runner.png') });
  });
  await step('no JavaScript errors in server mode', async () => assert.deepEqual(errors, [], errors.join(' | ')));
  await ctx.close(); await ipad.close();
  await new Promise((r) => s.server.close(r));
}

// ---------------------------------------------------------------- demo / GitHub Pages mode
async function localMode(browser) {
  console.log('Demo mode (static hosting, like GitHub Pages)');
  const PUB = path.join(ROOT, 'public');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
  const stat = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/Web-OS/, '');
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(PUB, p);
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('404'); }
    res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
  await new Promise((r) => stat.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${stat.address().port}/Web-OS/`;
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  await vendorRoutes(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await step('first run asks to create a password', async () => {
    await page.waitForSelector('#lock.in input[name=confirm]:not([hidden])');
    await page.fill('#lock input[name=password]', 'demo-pass-1');
    await page.fill('#lock input[name=confirm]', 'demo-pass-2');
    await page.press('#lock input[name=confirm]', 'Enter');
    await page.waitForSelector('.lock-msg >> text=не совпадают');
    await page.fill('#lock input[name=confirm]', 'demo-pass-1');
    await page.press('#lock input[name=confirm]', 'Enter');
    await page.waitForSelector('.dock-item[data-app=finder]', { timeout: 20000 });
  });
  await step('demo seeds files into on-device storage', async () => {
    await page.waitForSelector('.dicon >> text=Добро пожаловать.txt');
    await page.waitForSelector('.demo-badge');
    await page.click('.dock-item[data-app=finder]');
    await page.click('.window[data-app=finder] .side-item[data-path="/Apps"]');
    await page.waitForSelector('.window[data-app=finder] .fi >> text=Рисовалка.html');
  });
  await step('demo: upload, virus blocked locally, trash', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.window[data-app=finder] .tb[aria-label="Загрузить"]')]);
    await chooser.setFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('demo') }, { name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from(EICAR) }]);
    await page.waitForSelector('.window[data-app=finder] .fi >> text=a.txt');
    await page.waitForSelector('.notification >> text=Угроза заблокирована');
    await page.click('.window[data-app=finder] .fi >> text=a.txt', { button: 'right' });
    await page.click('.menu .item >> text=Переместить в корзину');
    await page.waitForSelector('.window[data-app=finder] .fi >> text=a.txt', { state: 'detached' });
    await page.click('.window[data-app=finder] .side-item[data-path="/Trash"]');
    await page.waitForSelector('.window[data-app=finder] .fi >> text=a.txt');
  });
  await step('demo: browser explains that it needs the server', async () => {
    await page.click('.dock-item[data-app=browser]');
    await page.waitForSelector('.window[data-app=browser] >> text=Браузеру нужен сервер Nimbus');
    await page.click('.window[data-app=browser] .light.close');
  });
  await step('demo: runner works without a server', async () => {
    await page.evaluate(() => import('./js/wm.js').then((m) => m.launch('runner', { path: '/Apps/привет.js' })));
    let t = '';
    for (let i = 0; i < 40 && !t.includes('Фибоначчи'); i++) { await page.waitForTimeout(150); t = await frameText(page); }
    assert.ok(t.includes('Фибоначчи'));
    await page.screenshot({ path: path.join(SHOTS, 'demo-runner.png') });
  });
  await step('demo: lockout after 5 wrong passwords', async () => {
    await page.keyboard.press('Control+Meta+q');
    await page.waitForSelector('#lock.in');
    for (let i = 0; i < 5; i++) {
      await page.fill('#lock input[name=password]', 'bad-' + i);
      await page.press('#lock input[name=password]', 'Enter');
      await page.waitForFunction(() => document.querySelector('.lock-msg').textContent !== '' && !document.querySelector('.lock-form').classList.contains('busy'));
      await page.waitForTimeout(100);
    }
    await page.waitForSelector('.lock-msg >> text=Слишком много попыток');
  });
  await step('no JavaScript errors in demo mode', async () => assert.deepEqual(errors, []));
  await ctx.close();
  stat.close();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try { await serverMode(browser); await localMode(browser); }
finally { await browser.close(); site.close(); }
console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${SHOTS}`);
process.exit(failed ? 1 : 0);
