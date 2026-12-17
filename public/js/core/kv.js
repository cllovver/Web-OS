// Persistent key-value store for system state (IndexedDB "nimbus-sys"). Values are structured-cloned.
// A tiny in-memory cache makes reads synchronous after boot (kv.peek).
const DB = 'nimbus-sys';
let dbp = null;
const open = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const cache = new Map();
const mem = typeof indexedDB === 'undefined';

export const kv = {
  async get(key, fallback) {
    if (cache.has(key)) return cache.get(key);
    if (mem) return fallback;
    const db = await open();
    const v = await req(db.transaction('kv').objectStore('kv').get(key));
    cache.set(key, v === undefined ? fallback : v);
    return cache.get(key);
  },
  peek(key, fallback) { return cache.has(key) ? cache.get(key) : fallback; },
  async set(key, value) {
    cache.set(key, value);
    if (mem) return;
    const db = await open();
    await req(db.transaction('kv', 'readwrite').objectStore('kv').put(value, key));
  },
  async del(key) {
    cache.delete(key);
    if (mem) return;
    const db = await open();
    await req(db.transaction('kv', 'readwrite').objectStore('kv').delete(key));
  },
  async keys(prefix = '') {
    if (mem) return [...cache.keys()].filter((k) => k.startsWith(prefix));
    const db = await open();
    return (await req(db.transaction('kv').objectStore('kv').getAllKeys())).filter((k) => String(k).startsWith(prefix));
  },
  async wipe() {
    cache.clear();
    if (mem) return;
    (await open()).close(); dbp = null;
    await new Promise((res) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => res(); });
  },
};

// Keys mirrored to the Nimbus server (settings, accounts) when it is present. kernel.js sets kv.sync.
kv.sync = null;
kv.setSynced = async (key, value) => { await kv.set(key, value); kv.sync?.(key, value); };
kv.prime = (key, value) => cache.set(key, value);
