// Single-user password auth: scrypt hash, server-side sessions, brute-force lockout, audit log.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const IDLE_MS = Number(process.env.NIMBUS_IDLE_HOURS || 12) * 3600e3;
const MAX_AGE_MS = Number(process.env.NIMBUS_SESSION_DAYS || 7) * 86400e3;
const PER_IP_FREE = 5;          // attempts before lockout starts
const GLOBAL_LIMIT = 20;        // failed attempts per hour from all IPs before a global lock
const GLOBAL_LOCK_MS = 15 * 60e3;

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, n, salt, key] = String(stored || '').split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(key, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { ...SCRYPT, N: Number(n) });
  return crypto.timingSafeEqual(got, want);
}

export function checkStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'The password must be at least 8 characters';
  if (pw.length > 256) return 'The password is too long';
  return null;
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export class Auth {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'auth.json');
    this.logFile = path.join(dataDir, 'security.log');
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { hash: null, sessions: {} };
    this.state.sessions ||= {};
    this.ipFails = new Map();    // ip -> { count, until }
    this.globalFails = [];       // timestamps
    this.globalLockUntil = 0;
  }

  save() {
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  get configured() { return !!this.state.hash; }

  setPassword(pw) {
    const err = checkStrength(pw);
    if (err) throw new Error(err);
    this.state.hash = hashPassword(pw);
    this.state.sessions = {}; // changing the password signs out every device
    this.save();
    this.log('password-changed', '-');
  }

  log(event, ip, extra = '') {
    const line = JSON.stringify({ t: new Date().toISOString(), event, ip, extra }) + '\n';
    fs.appendFile(this.logFile, line, { mode: 0o600 }, () => {});
  }

  readLog(limit = 200) {
    if (!fs.existsSync(this.logFile)) return [];
    const lines = fs.readFileSync(this.logFile, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }

  // Milliseconds this IP (or everyone) must still wait before trying again.
  lockRemaining(ip) {
    const now = Date.now();
    const g = Math.max(0, this.globalLockUntil - now);
    const rec = this.ipFails.get(ip);
    return Math.max(g, rec ? Math.max(0, rec.until - now) : 0);
  }

  async login(pw, ip) {
    const wait = this.lockRemaining(ip);
    if (wait > 0) return { ok: false, lockedMs: wait };
    const ok = this.configured && typeof pw === 'string' && pw.length <= 256 && verifyPassword(pw, this.state.hash);
    // Same response time for right and wrong answers makes guessing slower and timing useless.
    await new Promise((r) => setTimeout(r, 350 + Math.random() * 150));
    if (!ok) {
      const rec = this.ipFails.get(ip) || { count: 0, until: 0 };
      rec.count++;
      if (rec.count >= PER_IP_FREE) rec.until = Date.now() + Math.min(3600e3, 30e3 * 2 ** (rec.count - PER_IP_FREE));
      this.ipFails.set(ip, rec);
      const now = Date.now();
      this.globalFails = this.globalFails.filter((t) => now - t < 3600e3);
      this.globalFails.push(now);
      if (this.globalFails.length >= GLOBAL_LIMIT) { this.globalLockUntil = now + GLOBAL_LOCK_MS; this.globalFails = []; this.log('global-lock', ip); }
      this.log('login-failed', ip, `attempt ${rec.count}`);
      return { ok: false, lockedMs: this.lockRemaining(ip), attemptsLeft: Math.max(0, PER_IP_FREE - rec.count) };
    }
    this.ipFails.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    this.prune();
    this.state.sessions[sha(token)] = { created: Date.now(), seen: Date.now(), ip };
    this.save();
    this.log('login-ok', ip);
    return { ok: true, token };
  }

  prune() {
    const now = Date.now();
    for (const [k, s] of Object.entries(this.state.sessions)) {
      if (now - s.seen > IDLE_MS || now - s.created > MAX_AGE_MS) delete this.state.sessions[k];
    }
  }

  check(token) {
    if (!token) return false;
    const s = this.state.sessions[sha(token)];
    if (!s) return false;
    const now = Date.now();
    if (now - s.seen > IDLE_MS || now - s.created > MAX_AGE_MS) { delete this.state.sessions[sha(token)]; this.save(); return false; }
    if (now - s.seen > 60e3) { s.seen = now; this.save(); }
    return true;
  }

  logout(token) {
    if (token && this.state.sessions[sha(token)]) { delete this.state.sessions[sha(token)]; this.save(); }
  }

  logoutAll() { this.state.sessions = {}; this.save(); }
}
