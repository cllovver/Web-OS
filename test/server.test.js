import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/index.js';

const PW = 'correct horse battery';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nimbus-'));
  process.env.NIMBUS_PASSWORD = PW;
  const s = createServer({ dataDir: dir });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.server.address().port}`;
  let cookie = '';
  const req = async (method, url, { body, headers = {}, raw } = {}) => {
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { 'x-nimbus': '1', ...(cookie ? { cookie } : {}), ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return res;
  };
  return { ...s, dir, base, req, setCookie: (c) => { cookie = c; }, getCookie: () => cookie, close: () => new Promise((r) => s.server.close(r)) };
}

test('auth: login, session cookie flags, logout', async () => {
  const s = await start();
  try {
    assert.equal((await s.req('GET', '/api/fs/list?path=/')).status, 401);
    const bad = await s.req('POST', '/api/login', { body: { password: 'nope' } });
    assert.equal(bad.status, 401);
    const ok = await s.req('POST', '/api/login', { body: { password: PW } });
    assert.equal(ok.status, 200);
    const sc = ok.headers.get('set-cookie');
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
    assert.equal((await s.req('GET', '/api/status').then((r) => r.json())).authed, true);
    const list = await (await s.req('GET', '/api/fs/list?path=/')).json();
    assert.ok(list.some((e) => e.name === 'Desktop'));
    await s.req('POST', '/api/logout');
    assert.equal((await s.req('GET', '/api/fs/list?path=/')).status, 401);
    assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(s.dir, 'auth.json'), 'utf8'))).includes(PW), 'password is never stored in plain text');
  } finally { await s.close(); }
});

test('auth: brute force lockout per IP', async () => {
  const s = await start();
  try {
    let last;
    for (let i = 0; i < 5; i++) last = await s.req('POST', '/api/login', { body: { password: 'wrong' + i } });
    assert.equal(last.status, 429);
    const locked = await s.req('POST', '/api/login', { body: { password: PW } });
    assert.equal(locked.status, 429, 'even the right password is refused while locked');
    assert.ok((await locked.json()).lockedMs > 0);
    assert.ok(s.auth.readLog().some((l) => l.event === 'login-failed'));
  } finally { await s.close(); }
});

test('csrf: state-changing requests need the custom header', async () => {
  const s = await start();
  try {
    await s.req('POST', '/api/login', { body: { password: PW } });
    const res = await fetch(s.base + '/api/fs/mkdir', { method: 'POST', headers: { cookie: s.getCookie(), 'content-type': 'application/json' }, body: JSON.stringify({ path: '/x' }) });
    assert.equal(res.status, 403);
  } finally { await s.close(); }
});

test('files: write, list, move, copy, delete, path traversal blocked', async () => {
  const s = await start();
  try {
    await s.req('POST', '/api/login', { body: { password: PW } });
    let r = await s.req('PUT', '/api/fs/file?path=' + encodeURIComponent('/Documents/Привет.txt'), { raw: 'hello world' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).scan.verdict, 'clean');
    r = await s.req('GET', '/api/fs/raw?path=' + encodeURIComponent('/Documents/Привет.txt'));
    assert.equal(await r.text(), 'hello world');
    assert.match(r.headers.get('content-security-policy'), /sandbox/);
    // Range requests are needed for video playback on iPad Safari
    r = await s.req('GET', '/api/fs/raw?path=' + encodeURIComponent('/Documents/Привет.txt'), { headers: { range: 'bytes=0-4' } });
    assert.equal(r.status, 206); assert.equal(await r.text(), 'hello');
    assert.equal((await s.req('POST', '/api/fs/move', { body: { from: '/Documents/Привет.txt', to: '/Desktop/a.txt' } })).status, 200);
    assert.equal((await s.req('POST', '/api/fs/copy', { body: { from: '/Desktop/a.txt', to: '/Desktop/b.txt' } })).status, 200);
    assert.deepEqual((await (await s.req('GET', '/api/fs/list?path=/Desktop')).json()).map((e) => e.name).sort(), ['a.txt', 'b.txt', 'Добро пожаловать.txt'].sort());
    assert.equal((await s.req('DELETE', '/api/fs?path=/Desktop/b.txt')).status, 200);
    assert.equal((await s.req('DELETE', '/api/fs?path=/Desktop')).status, 400, 'system folders are protected');
    // traversal: normalised to stay inside the store
    r = await s.req('GET', '/api/fs/raw?path=' + encodeURIComponent('/../../auth.json'));
    assert.equal(r.status, 404);
    fs.symlinkSync(path.join(s.dir, 'auth.json'), path.join(s.dir, 'files', 'Desktop', 'link'));
    r = await s.req('GET', '/api/fs/raw?path=/Desktop/link');
    assert.equal(r.status, 400, 'symlinks are refused');
    // HTML is served as text so it can never run on the OS origin
    await s.req('PUT', '/api/fs/file?path=/Desktop/x.html', { raw: '<script>alert(1)</script>' });
    r = await s.req('GET', '/api/fs/raw?path=/Desktop/x.html');
    assert.match(r.headers.get('content-type'), /text\/plain/);
  } finally { await s.close(); }
});

test('antivirus: uploads of malware go to quarantine, restore and purge work', async () => {
  const s = await start();
  try {
    await s.req('POST', '/api/login', { body: { password: PW } });
    const r = await s.req('PUT', '/api/fs/file?path=/Downloads/eicar.com', { raw: EICAR });
    assert.equal(r.status, 409);
    const body = await r.json();
    assert.equal(body.quarantined, true);
    assert.equal((await s.req('GET', '/api/fs/stat?path=/Downloads/eicar.com')).status, 404);
    const q = await (await s.req('GET', '/api/av/quarantine')).json();
    assert.equal(q.length, 1);
    assert.equal((await s.req('POST', '/api/av/restore', { body: { id: q[0].id } })).status, 200);
    assert.equal((await s.req('GET', '/api/fs/stat?path=/Downloads/eicar.com')).status, 200);
    // full scan finds it again (written directly to disk, bypassing upload scanning)
    fs.writeFileSync(path.join(s.dir, 'files', 'Documents', 'sneaky.pdf.exe'), 'MZ');
    const rep = await (await s.req('POST', '/api/av/scan', { body: {} })).json();
    assert.equal(rep.malicious.length, 2);
    const q2 = await (await s.req('GET', '/api/av/quarantine')).json();
    for (const item of q2) assert.equal((await s.req('DELETE', '/api/av/quarantine?id=' + item.id)).status, 200);
    assert.equal((await (await s.req('GET', '/api/av/quarantine')).json()).length, 0);
    assert.equal((await s.req('DELETE', '/api/av/quarantine?id=../../auth.json')).status, 400);
  } finally { await s.close(); }
});

test('password change signs everyone out', async () => {
  const s = await start();
  try {
    await s.req('POST', '/api/login', { body: { password: PW } });
    assert.equal((await s.req('POST', '/api/password', { body: { current: 'bad', next: 'new-password-1' } })).status, 403);
    assert.equal((await s.req('POST', '/api/password', { body: { current: PW, next: 'short' } })).status, 400);
    assert.equal((await s.req('POST', '/api/password', { body: { current: PW, next: 'new-password-1' } })).status, 200);
    assert.equal((await s.req('GET', '/api/fs/list?path=/')).status, 401);
    assert.equal((await s.req('POST', '/api/login', { body: { password: 'new-password-1' } })).status, 200);
  } finally { await s.close(); }
});

test('security headers and websocket auth', async () => {
  const s = await start();
  try {
    const r = await fetch(s.base + '/');
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const sb = await fetch(s.base + '/sandbox.html');
    assert.match(sb.headers.get('content-security-policy'), /unsafe-eval/);
    const { WebSocket } = await import('ws');
    const code = await new Promise((resolve) => {
      const ws = new WebSocket(s.base.replace('http', 'ws') + '/api/browser', { headers: { origin: s.base } });
      ws.on('unexpected-response', (_q, res) => resolve(res.statusCode));
      ws.on('open', () => resolve('open'));
      ws.on('error', () => {});
    });
    assert.equal(code, 401, 'browser stream refuses anonymous clients');
  } finally { await s.close(); }
});

test('browser relay: lets in only the right key and explains its state', async () => {
  const { createRelay } = await import('../server/relay.js');
  const { WebSocket } = await import('ws');
  const listen = async (o) => { const r = createRelay(o); await new Promise((ok) => r.server.listen(0, '127.0.0.1', ok)); return { ...r, base: `http://127.0.0.1:${r.server.address().port}` }; };
  const connect = (base, protocols) => new Promise((resolve) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/api/browser?s=t1', protocols);
    ws.on('unexpected-response', (_q, res) => resolve({ code: res.statusCode }));
    ws.on('message', (d) => { resolve({ msg: JSON.parse(d) }); ws.close(); });
    ws.on('error', () => {});
  });

  const bare = await listen({ key: '' });
  try {
    const r = await fetch(bare.base + '/api/browser');
    assert.equal(r.status, 500);
    assert.match((await r.json()).error, /NIMBUS_BROWSER_KEY/);
    assert.equal((await connect(bare.base, ['nimbus', 'x'.repeat(32)])).code, 401, 'no key set: nobody gets in');
  } finally { bare.server.close(); }

  const key = 'k'.repeat(32);
  // A Chromium that cannot start: enough to see the connection get past the key check.
  const engine = { chromium: { launchPersistentContext: async () => { throw new Error('нет Chromium в тесте'); } } };
  const s = await listen({ key, engine });
  try {
    const r = await fetch(s.base + '/api/browser');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(await r.json(), { nimbus: 'browser-relay', ok: true });
    assert.equal((await connect(s.base)).code, 401, 'no key');
    assert.equal((await connect(s.base, ['nimbus', 'w'.repeat(32)])).code, 401, 'wrong key');
    const ok = await connect(s.base, ['nimbus', key]);
    assert.equal(ok.msg?.t, 'error', 'right key reaches the browser');
    assert.match(ok.msg.message, /нет Chromium в тесте/);
  } finally { s.server.close(); }
});
