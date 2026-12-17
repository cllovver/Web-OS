// Usage: npm run set-password   (asks twice, input hidden). Changing it signs out all devices.
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Auth } from './auth.js';

const dataDir = process.env.NIMBUS_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}
const a = process.env.NIMBUS_PASSWORD || await ask('New password: ');
const b = process.env.NIMBUS_PASSWORD || await ask('Again: ');
if (a !== b) { console.error("The passwords don't match"); process.exit(1); }
try { new Auth(dataDir).setPassword(a); console.log('Password saved.'); } catch (e) { console.error(e.message); process.exit(1); }
