// Browser relay: only the remote browser, for Nimbus running without its own server (GitHub Pages).
// The page's Browser connects here with the key from NIMBUS_BROWSER_KEY; files stay on the device, so
// downloads are sent to it. Run: NIMBUS_BROWSER_KEY=... node server/relay.js  (api/browser.js on Vercel)
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RemoteBrowser, keyOf, sameKey, sessionOf } from './browser.js';

export function createRelay({ key = process.env.NIMBUS_BROWSER_KEY, dataDir = path.join(os.tmpdir(), 'nimbus-relay'), engine } = {}) {
  const error = !key || key.length < 24 ? 'NIMBUS_BROWSER_KEY is not set (a random key of at least 24 characters)' : '';
  const browser = new RemoteBrowser(dataDir, null, engine);
  // Readable from Nimbus on another site, so it can tell "server down" from "wrong key" from "not set up".
  const server = http.createServer((req, res) => {
    res.writeHead(error ? 500 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ nimbus: 'browser-relay', ok: !error, error: error || undefined }));
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    if (error || !new URL(req.url, 'http://x').pathname.startsWith('/api/browser') || !sameKey(keyOf(req), key)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => browser.attach(ws, sessionOf(req)));
  });
  server.on('close', () => browser.close());
  return { server, browser, error };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const { server, error } = createRelay();
  if (error) { console.error('Browser server: ' + error); process.exit(1); }
  server.listen(port, () => console.log(`Nimbus browser server: port ${port}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
