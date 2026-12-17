// User Manager: accounts, roles, password hashing (PBKDF2), brute-force lockout, privilege elevation (sudo).
import { kv } from './kv.js';
import { err } from './errors.js';
import { sys } from './sys.js';

const ITER = 310000;
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function pbkdf2(pw, salt, iter = ITER) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256)));
}
const safeEq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const KEY_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const normKey = (k) => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '');
// 24 characters from a 32-letter alphabet = 120 random bits, grouped XXXX-XXXX-… for writing down.
export function recoveryKey() { return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => KEY_ABC[b & 31]).join('').match(/.{4}/g).join('-'); }
// Deletes every account, file, setting and app in this browser.
export async function eraseAllData() {
  await kv.wipe();
  for (const db of ['nimbus-fs', 'nimbus-sys', 'nimbus']) await new Promise((r) => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = () => r(); });
  localStorage.clear();
  if (globalThis.caches) for (const k of await caches.keys()) await caches.delete(k);
}
export const ROLES = { admin: 'Administrator', standard: 'Standard', guest: 'Guest' };
const COLORS = ['#6366f1', '#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#40c8e0', '#8e8e93'];

export function passwordStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-zа-я]/.test(pw) && /[A-ZА-Я]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^\p{L}\d]/u.test(pw)) score++;
  if (/^(.)\1+$/.test(pw) || /^(12345|qwerty|password|пароль|йцукен)/i.test(pw)) score = 0;
  return { score: Math.min(4, score), label: ['very weak', 'weak', 'fair', 'good', 'strong'][Math.min(4, score)] };
}

export class Users {
  constructor(bus) { this.bus = bus; this.accounts = []; this.current = null; this.elevatedUntil = 0; this.remoteOwner = null; }
  async load() { this.accounts = await kv.get('accounts', []); }
  save() { return kv.setSynced('accounts', this.accounts); }
  list() { return this.accounts.filter((a) => !a.disabled || this.isAdmin()).map((a) => this.public(a)); }
  public(a) { const { hash, salt, iter, rk, rkSalt, ...rest } = a; return { ...rest, hasPassword: !!hash || !!a.server, hasRecoveryKey: !!rk }; }
  get(name) { const a = this.accounts.find((x) => x.name === name); return a ? this.public(a) : null; }
  raw(name) { return this.accounts.find((x) => x.name === name); }
  isAdmin(name = this.current?.name) { return this.raw(name)?.role === 'admin'; }
  isElevated() { return !this.current || this.current.name === 'root' || Date.now() < this.elevatedUntil; }
  get needsSetup() { return this.accounts.length === 0; }

  validName(name) {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) throw err('EINVAL', 'login name: lowercase Latin letters, digits, “-” and “_”, up to 32 characters');
    if (['root', 'nobody', 'system', 'shared'].includes(name)) throw err('EINVAL', `the name “${name}” is reserved`);
    if (this.raw(name)) throw err('EEXIST', `user ${name}`);
  }
  async create({ name, fullName, password, role = 'standard', hint = '', avatar, server = false }) {
    if (this.accounts.length && !this.isElevated()) throw err('EPERM', 'only an administrator can create accounts', { needAdmin: true });
    this.validName(name);
    if (role !== 'guest' && !server && (!password || password.length < (this.accounts.length ? 4 : 8))) throw err('EINVAL', `the password must be at least ${this.accounts.length ? 4 : 8} characters`);
    const acc = { name, fullName: fullName || name, role: this.accounts.length ? role : 'admin', hint, created: Date.now(), avatar: avatar || { color: COLORS[this.accounts.length % COLORS.length] } };
    if (server) acc.server = true;
    if (password && !server) Object.assign(acc, await this.hash(password));
    this.accounts.push(acc);
    await this.save();
    await sys.fs?.createHome?.(name);
    sys.log?.notice('accounts', `Created user ${name} (${ROLES[acc.role]})`);
    this.bus.emit('accounts', { op: 'create', name });
    return this.public(acc);
  }
  async hash(pw) { const salt = crypto.getRandomValues(new Uint8Array(16)); return { hash: await pbkdf2(pw, salt), salt: b64(salt), iter: ITER }; }
  async remove(name, { deleteHome = true } = {}) {
    if (!this.isElevated()) throw err('EPERM', 'administrator rights required', { needAdmin: true });
    if (name === this.current?.name) throw err('EBUSY', 'you can\'t delete the user who is signed in');
    const a = this.raw(name);
    if (!a) throw err('EINVAL', `no such user: ${name}`);
    if (a.role === 'admin' && this.accounts.filter((x) => x.role === 'admin').length === 1) throw err('EPERM', 'you can\'t delete the last administrator');
    this.accounts = this.accounts.filter((x) => x.name !== name);
    await this.save();
    if (deleteHome) await sys.fs.remove(`/Users/${name}`, { sys: true }).catch(() => {});
    for (const k of await kv.keys()) if (k.endsWith('.' + name)) await kv.del(k);
    sys.log?.notice('accounts', `Deleted user ${name}`);
    this.bus.emit('accounts', { op: 'remove', name });
  }
  async update(name, patch) {
    const a = this.raw(name);
    if (!a) throw err('EINVAL', `no such user: ${name}`);
    if (name !== this.current?.name && !this.isElevated()) throw err('EPERM', 'administrator rights required', { needAdmin: true });
    if ('role' in patch) {
      if (!this.isElevated()) throw err('EPERM', 'administrator rights required', { needAdmin: true });
      if (!ROLES[patch.role]) throw err('EINVAL', 'role: admin, standard or guest');
      if (a.role === 'admin' && patch.role !== 'admin' && this.accounts.filter((x) => x.role === 'admin').length === 1) throw err('EPERM', 'at least one administrator must remain');
    }
    for (const k of ['fullName', 'hint', 'avatar', 'role', 'disabled', 'autoLogin']) if (k in patch) a[k] = patch[k];
    await this.save();
    if (this.current?.name === name) this.current = this.public(a);
    this.bus.emit('accounts', { op: 'update', name });
    return this.public(a);
  }
  async setPassword(name, next, current) {
    const a = this.raw(name);
    if (!a) throw err('EINVAL', `no such user: ${name}`);
    if (a.server) {
      const r = await fetch('api/password', { method: 'POST', headers: { 'x-nimbus': '1', 'content-type': 'application/json' }, body: JSON.stringify({ current, next }) });
      if (!r.ok) throw err('EAUTH', (await r.json().catch(() => ({}))).error);
      return;
    }
    const self = name === this.current?.name;
    if (self && a.hash && !(await this.check(a, current || ''))) throw err('EAUTH', 'the current password is wrong');
    if (!self && !this.isElevated()) throw err('EPERM', 'administrator rights required', { needAdmin: true });
    if (!next || next.length < 4) throw err('EINVAL', 'the password must be at least 4 characters');
    Object.assign(a, await this.hash(next));
    await this.save();
    sys.log?.notice('accounts', `Changed the password of ${name}`);
  }
  // Recovery key: shown once, only its PBKDF2 hash is kept. It lets the owner set a new password without the old one.
  async newRecoveryKey(name) {
    const a = this.raw(name);
    if (!a || a.server) throw err('EINVAL', `no such local user: ${name}`);
    if (name !== this.current?.name && !this.isElevated()) throw err('EPERM', 'administrator rights required', { needAdmin: true });
    const key = recoveryKey();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    Object.assign(a, { rk: await pbkdf2(normKey(key), salt), rkSalt: b64(salt) });
    await this.save();
    sys.log?.notice('accounts', `New recovery key for ${name}`);
    return key;
  }
  // Same lockout as sign-in, so the key can't be guessed by brute force either.
  async recover(name, key, next) {
    const a = this.raw(name);
    if (!a?.rk) return { ok: false, error: 'This account has no recovery key' };
    const st = await this.lockState(name);
    if (st.until > Date.now()) return { ok: false, lockedMs: st.until - Date.now() };
    if (!safeEq(await pbkdf2(normKey(key), unb64(a.rkSalt)), a.rk)) {
      const max = sys.settings.get('security.lockoutAttempts');
      const fails = st.fails + 1;
      const until = fails >= max ? Date.now() + Math.min(3600e3, sys.settings.get('security.lockoutSeconds') * 1000 * 2 ** (fails - max)) : 0;
      await kv.set('auth.fails.' + name, { fails, until });
      sys.log?.warn('auth', `Wrong recovery key: ${name} (${fails})`);
      return { ok: false, error: 'Wrong recovery key', lockedMs: until ? until - Date.now() : 0 };
    }
    if (!next || next.length < 8) return { ok: false, error: 'The new password must be at least 8 characters' };
    Object.assign(a, await this.hash(next));
    await this.save();
    await kv.set('auth.fails.' + name, { fails: 0, until: 0 });
    sys.log?.notice('auth', `Password reset with the recovery key: ${name}`);
    return { ok: true };
  }
  async check(a, pw) {
    if (a.server) {
      const r = await fetch('api/login', { method: 'POST', headers: { 'x-nimbus': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      return r.ok;
    }
    if (!a.hash) return pw === '';
    return safeEq(await pbkdf2(pw, unb64(a.salt), a.iter || ITER), a.hash);
  }
  async lockState(name) { return kv.get('auth.fails.' + name, { fails: 0, until: 0 }); }
  async login(name, pw) {
    const a = this.raw(name);
    if (!a || a.disabled) return { ok: false, error: 'No such user' };
    const st = await this.lockState(name);
    if (st.until > Date.now()) return { ok: false, lockedMs: st.until - Date.now() };
    const ok = a.role === 'guest' ? true : await this.check(a, pw);
    const history = await kv.get('auth.history', []);
    history.unshift({ user: name, t: Date.now(), ok });
    await kv.set('auth.history', history.slice(0, 100));
    if (!ok) {
      const max = sys.settings.get('security.lockoutAttempts');
      const fails = st.fails + 1;
      const until = fails >= max ? Date.now() + Math.min(3600e3, sys.settings.get('security.lockoutSeconds') * 1000 * 2 ** (fails - max)) : 0;
      await kv.set('auth.fails.' + name, { fails, until });
      sys.log?.warn('auth', `Failed sign-in: ${name} (${fails})`);
      return { ok: false, attemptsLeft: Math.max(0, max - fails), lockedMs: until ? until - Date.now() : 0, hint: fails >= 3 && sys.settings.get('security.passwordHint') ? a.hint : '' };
    }
    await kv.set('auth.fails.' + name, { fails: 0, until: 0 });
    a.lastLogin = Date.now();
    await this.save();
    this.current = this.public(a);
    this.elevatedUntil = 0;
    sys.log?.notice('auth', `Signed in: ${name}`);
    return { ok: true };
  }
  logout() { const u = this.current; this.current = null; this.elevatedUntil = 0; if (u) sys.log?.notice('auth', `Signed out: ${u.name}`); return u; }
  // sudo: an administrator re-enters a password and gets admin rights for a few minutes. A standard user may
  // authorise one action with an administrator's credentials (like UAC); that grant lasts a few seconds.
  async elevate(pw, name = this.current?.name) {
    const a = this.raw(name);
    if (!a || a.role !== 'admin' || a.disabled) throw err('EPERM', `${name || '?'} is not an administrator`);
    if (!(await this.check(a, pw))) { sys.log?.warn('auth', `Failed attempt to gain admin rights: ${name}`); throw err('EAUTH'); }
    const self = a.name === this.current?.name;
    this.elevatedUntil = Date.now() + (self ? Math.max(sys.settings.get('security.sudoMinutes'), 0.1) * 60e3 : 4000);
    sys.log?.notice('auth', `Admin rights: ${this.current?.name}${self ? '' : ' (approved by ' + a.name + ')'}`);
    this.bus.emit('elevation', { until: this.elevatedUntil });
    return true;
  }
  dropElevation() { this.elevatedUntil = 0; this.bus.emit('elevation', { until: 0 }); }
  admins() { return this.accounts.filter((a) => a.role === 'admin' && !a.disabled).map((a) => this.public(a)); }
  // Run fn with admin rights; asks for a password via the shell when needed.
  async withAdmin(fn, reason) {
    if (!this.isElevated()) {
      const ok = await sys.shell?.askAdmin?.(reason);
      if (!ok) throw err('ECANCELED');
    }
    return fn();
  }
}
