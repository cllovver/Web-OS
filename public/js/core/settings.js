// Settings Engine: typed, validated, scoped (user/system), observable, persisted, exportable.
import { SCHEMA } from './schema.js';
import { kv } from './kv.js';
import { err } from './errors.js';
import { sys } from './sys.js';

export class Settings {
  constructor(bus) {
    this.bus = bus;
    this.system = {};
    this.user = {};
    this.username = null;
    this.schema = SCHEMA;
  }
  async load(username) {
    this.system = { ...(await kv.get('settings.system', {})) };
    await this.loadUser(username);
  }
  async loadUser(username) {
    const old = this.username ? { ...this.user } : null;
    this.username = username || null;
    this.user = username ? { ...(await kv.get('settings.user.' + username, {})) } : {};
    // Tell subscribers about every value that differs from what was in effect before.
    for (const s of SCHEMA.values()) if (s.scope === 'user' && JSON.stringify(old?.[s.key] ?? s.default) !== JSON.stringify(this.user[s.key] ?? s.default)) this.bus.emit('setting', { key: s.key, value: this.get(s.key) });
    this.bus.emit('settings-loaded', { username });
  }
  def(key) {
    const s = SCHEMA.get(key);
    if (!s) throw err('EINVAL', `unknown setting “${key}”`);
    return s;
  }
  get(key) {
    const s = this.def(key);
    const store = s.scope === 'system' ? this.system : this.user;
    const v = key in store ? store[key] : s.default;
    return typeof v === 'object' && v ? structuredClone(v) : v;
  }
  isDefault(key) { const s = this.def(key); return !(key in (s.scope === 'system' ? this.system : this.user)); }
  validate(key, value) {
    const s = this.def(key);
    const bad = (why) => err('EINVAL', `${key}: ${why}`);
    switch (s.type) {
      case 'bool':
        if (typeof value === 'string') { if (/^(true|on|yes|1|да|вкл)$/i.test(value)) value = true; else if (/^(false|off|no|0|нет|выкл)$/i.test(value)) value = false; }
        if (typeof value !== 'boolean') throw bad('expected true or false');
        break;
      case 'int': case 'number': {
        const n = Number(value);
        if (!Number.isFinite(n)) throw bad('expected a number');
        if (s.type === 'int' && !Number.isInteger(n)) throw bad('expected an integer');
        if (n < s.min || n > s.max) throw bad(`allowed range is ${s.min} to ${s.max}`);
        value = n;
        break;
      }
      case 'enum':
        if (s.options.map(String).includes(String(value))) value = s.options.find((o) => String(o) === String(value));
        else throw bad('options: ' + s.options.join(', '));
        break;
      case 'string':
        value = String(value);
        if (s.pattern && !s.pattern.test(value)) throw bad('invalid format');
        break;
      case 'list':
        if (typeof value === 'string') value = value.split(',').map((x) => x.trim()).filter(Boolean);
        if (!Array.isArray(value)) throw bad('expected a list');
        break;
      case 'object':
        if (typeof value === 'string') { try { value = JSON.parse(value); } catch { throw bad('expected a JSON object'); } }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad('expected an object');
        break;
    }
    return value;
  }
  canChange(key) {
    const s = this.def(key);
    return !s.admin || sys.users?.isElevated?.();
  }
  async set(key, value) {
    const s = this.def(key);
    value = this.validate(key, value);
    if (s.admin && !sys.users?.isElevated?.()) throw err('EPERM', 'administrator rights required', { needAdmin: true, key });
    const store = s.scope === 'system' ? this.system : this.user;
    if (JSON.stringify(store[key] ?? s.default) === JSON.stringify(value)) return value;
    store[key] = value;
    await this.persist(s.scope);
    sys.log?.debug('settings', `${key} = ${JSON.stringify(value)}`);
    this.bus.emit('setting', { key, value });
    return value;
  }
  async reset(prefix = '') {
    const keys = [...SCHEMA.keys()].filter((k) => k === prefix || k.startsWith(prefix ? prefix.replace(/\.?$/, '.') : ''));
    for (const key of keys) {
      const s = SCHEMA.get(key);
      if (s.admin && !sys.users?.isElevated?.()) continue;
      const store = s.scope === 'system' ? this.system : this.user;
      if (key in store) { delete store[key]; this.bus.emit('setting', { key, value: s.default }); }
    }
    await this.persist('system'); await this.persist('user');
    return keys.length;
  }
  async persist(scope) {
    if (scope === 'system') await kv.setSynced('settings.system', this.system);
    else if (this.username) await kv.setSynced('settings.user.' + this.username, this.user);
  }
  // Subscribe to a key, or a prefix ending with '.*'. Fires immediately with the current value when now=true.
  on(pattern, fn, now = false) {
    const match = pattern.endsWith('.*') ? (k) => k.startsWith(pattern.slice(0, -1)) : (k) => k === pattern;
    if (now && !pattern.endsWith('.*')) fn(this.get(pattern), pattern);
    return this.bus.on('setting', ({ key, value }) => match(key) && fn(value, key));
  }
  list(prefix = '') { return [...SCHEMA.values()].filter((s) => s.key.startsWith(prefix)).map((s) => ({ ...s, value: this.get(s.key), changed: !this.isDefault(s.key) })); }
  export() { return { format: 'nimbus-settings', version: 1, exported: new Date().toISOString(), user: this.user, system: this.system }; }
  async import(obj) {
    if (obj?.format !== 'nimbus-settings') throw err('EINVAL', 'this is not a Nimbus settings file');
    let n = 0, skipped = 0;
    for (const [k, v] of Object.entries({ ...obj.user, ...obj.system })) {
      try { await this.set(k, v); n++; } catch { skipped++; }
    }
    return { applied: n, skipped };
  }
}
