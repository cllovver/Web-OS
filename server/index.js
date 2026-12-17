// Nimbus server: password login, cloud files, antivirus, settings and the remote browser.
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Auth, checkStrength, verifyPassword } from './auth.js';
import { Storage, httpErr } from './files.js';
import { RemoteBrowser, keyOf, sameKey, sessionOf } from './browser.js';
import { normPath } from '../public/js/filetypes.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, '..', 'public');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'package.json'), 'utf8')).version;
const COOKIE = 'nimbus_sid';

export function createServer({ dataDir = process.env.NIMBUS_DATA || path.join(ROOT, '..', 'data'), trustProxy = process.env.TRUST_PROXY === '1', maxUpload = Number(process.env.NIMBUS_MAX_UPLOAD_MB || 4096) * 1048576 } = {}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const auth = new Auth(dataDir);
  if (!auth.configured && process.env.NIMBUS_PASSWORD) auth.setPassword(process.env.NIMBUS_PASSWORD);
  const store = new Storage(dataDir);
  const settingsFile = path.join(dataDir, 'settings.json');
  const browser = new RemoteBrowser(dataDir, async (name, stream) => {
    const r = await store.write(await freeName('/Downloads/' + name), stream, maxUpload);
    return { quarantined: r.quarantined, verdict: r.scan.verdict, path: r.entry?.path };
  });
  async function freeName(p) {
    let candidate = p, i = 1;
    while (await store.stat(candidate).then(() => true, () => false)) candidate = p.replace(/(\.[^./]+)?$/, ` ${++i}$1`);
    return candidate;
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  const MAIN_CSP = [
    // Same as the meta CSP in index.html (pictures, media and pages from the web are allowed; scripts are not).
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:", "connect-src 'self' https: wss:", "frame-src 'self' blob: https:", "object-src 'self' blob:", "worker-src 'self' blob:",
    "font-src 'self' data:", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  // The sandbox page runs untrusted programs inside an opaque-origin iframe, so it may load emulators from CDNs.
  const SANDBOX_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; frame-ancestors 'self'";

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'X-Frame-Options': ['/sandbox.html', '/apphost.html'].includes(req.path) ? 'SAMEORIGIN' : 'DENY',
      'Content-Security-Policy': ['/sandbox.html', '/apphost.html'].includes(req.path) ? SANDBOX_CSP : MAIN_CSP,
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  const tokenOf = (req) => {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || '');
    return m ? decodeURIComponent(m[1]) : null;
  };
  const authed = (req) => auth.check(tokenOf(req));
  const ip = (req) => req.ip || req.socket.remoteAddress || '?';

  // Every state-changing API call must carry this header. Browsers can't add it cross-site without CORS,
  // which we never grant, so this (plus SameSite=Strict cookies) blocks CSRF.
  const csrf = (req, res, next) => (['GET', 'HEAD'].includes(req.method) || req.get('x-nimbus') === '1' ? next() : res.status(403).json({ error: 'CSRF' }));
  const guard = (req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Sign-in required' }));
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const qpath = (req) => normPath(String(req.query.path ?? req.body?.path ?? '/'));

  app.use('/api', csrf, express.json({ limit: '1mb' }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.get('/api/status', (req, res) => res.json({ mode: 'server', version: VERSION, authed: authed(req), configured: auth.configured, lockedMs: auth.lockRemaining(ip(req)) }));

  app.post('/api/login', wrap(async (req, res) => {
    if (!auth.configured) return res.status(503).json({ error: "The password isn't set on the server yet (npm run set-password)" });
    const r = await auth.login(req.body?.password, ip(req));
    if (!r.ok) return res.status(r.lockedMs ? 429 : 401).json({ error: r.lockedMs ? 'Too many attempts' : 'Wrong password', lockedMs: r.lockedMs, attemptsLeft: r.attemptsLeft });
    const secure = req.secure ? '; Secure' : '';
    res.set('Set-Cookie', `${COOKIE}=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${7 * 86400}${secure}`);
    res.json({ ok: true });
  }));

  app.post('/api/logout', (req, res) => {
    auth.logout(tokenOf(req));
    res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  app.use('/api', guard);

  app.post('/api/password', (req, res) => {
    const { current, next } = req.body || {};
    if (!verifyPassword(current, auth.state.hash)) { auth.log('password-change-denied', ip(req)); return res.status(403).json({ error: 'The current password is wrong' }); }
    const err = checkStrength(next);
    if (err) return res.status(400).json({ error: err });
    auth.setPassword(next);
    res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });
  app.post('/api/logout-all', (req, res) => { auth.logoutAll(); auth.log('logout-all', ip(req)); res.json({ ok: true }); });
  app.get('/api/security/log', (req, res) => res.json(auth.readLog()));

  app.get('/api/settings', (req, res) => res.json(fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {}));
  app.put('/api/settings', (req, res) => {
    const json = JSON.stringify(req.body && typeof req.body === 'object' ? req.body : {});
    if (json.length > 900000) return res.status(413).json({ error: 'The settings are too large' });
    fs.writeFileSync(settingsFile, json, { mode: 0o600 });
    res.json({ ok: true });
  });

  app.get('/api/fs/list', wrap(async (req, res) => res.json(await store.list(qpath(req)))));
  app.get('/api/fs/stat', wrap(async (req, res) => res.json(await store.stat(qpath(req)))));
  app.get('/api/fs/search', wrap(async (req, res) => res.json(await store.search(req.query.q))));
  app.get('/api/fs/usage', wrap(async (req, res) => res.json(await store.usage())));
  app.get('/api/fs/raw', wrap(async (req, res) => {
    const p = qpath(req);
    const st = await store.stat(p);
    if (st.type !== 'file') throw httpErr(400, 'This is a folder');
    // Raw files are never allowed to run as pages on our origin (stored XSS protection). PDF needs the viewer.
    if (st.mime !== 'application/pdf') res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
    res.set('Cache-Control', 'private, no-cache');
    const type = /^(text\/html|image\/svg)/.test(st.mime) ? 'text/plain; charset=utf-8' : st.mime.startsWith('text/') ? st.mime + '; charset=utf-8' : st.mime;
    res.type(type);
    if (req.query.download) res.attachment(st.name);
    res.sendFile(store.real(p), { dotfiles: 'allow', headers: { 'Content-Type': type } });
  }));
  app.put('/api/fs/file', wrap(async (req, res) => {
    const p = qpath(req);
    if (p === '/' || !req.query.path) throw httpErr(400, 'No file name');
    const r = await store.write(p, req, maxUpload);
    if (r.quarantined) auth.log('virus-blocked', ip(req), `${p}: ${r.scan.threats.map((t) => t.name).join(', ')}`);
    res.status(r.quarantined ? 409 : 200).json(r);
  }));
  app.post('/api/fs/mkdir', wrap(async (req, res) => res.json(await store.mkdir(qpath(req)))));
  app.post('/api/fs/move', wrap(async (req, res) => res.json(await store.move(normPath(req.body.from), normPath(req.body.to)))));
  app.post('/api/fs/copy', wrap(async (req, res) => res.json(await store.copy(normPath(req.body.from), normPath(req.body.to)))));
  app.delete('/api/fs', wrap(async (req, res) => { await store.remove(qpath(req)); res.json({ ok: true }); }));

  app.post('/api/av/scan', wrap(async (req, res) => {
    if (req.body?.path) {
      const p = normPath(req.body.path);
      const r = await store.scanFile(store.real(p), path.basename(p));
      return res.json(r);
    }
    const report = await store.scanAll();
    if (report.malicious.length) auth.log('virus-quarantined', ip(req), report.malicious.map((m) => m.path).join(', '));
    res.json(report);
  }));
  app.get('/api/av/quarantine', wrap(async (req, res) => res.json(await store.quarantineList())));
  app.post('/api/av/restore', wrap(async (req, res) => { const p = await store.restore(String(req.body.id)); auth.log('quarantine-restore', ip(req), p); res.json({ path: p }); }));
  app.delete('/api/av/quarantine', wrap(async (req, res) => { await store.purge(String(req.query.id)); res.json({ ok: true }); }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'No such method' }));
  app.use(express.static(PUBLIC, { index: 'index.html', extensions: ['html'], setHeaders: (res, p) => { if (/\.(js|css|html)$/.test(p)) res.set('Cache-Control', 'no-cache'); } }));

  app.use((err, req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Server error' : err.message });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const host = req.headers.host;
    let originOk = false;
    try { originOk = new URL(req.headers.origin).host === host; } catch {}
    const fake = { headers: req.headers };
    // Nimbus from this server signs in with its cookie; Nimbus elsewhere (GitHub Pages) with NIMBUS_BROWSER_KEY.
    const key = process.env.NIMBUS_BROWSER_KEY;
    const ok = (originOk && auth.check(tokenOf(fake))) || (key && sameKey(keyOf(req), key));
    if (!req.url.startsWith('/api/browser') || !ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => browser.attach(ws, sessionOf(req)));
  });
  server.on('close', () => browser.close());
  return { server, app, auth, store, browser };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const { server, auth } = createServer();
  server.listen(port, () => {
    console.log(`Nimbus is running: http://localhost:${port}`);
    if (!auth.configured) console.log("The password isn't set. Run: npm run set-password (or set NIMBUS_PASSWORD)");
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

