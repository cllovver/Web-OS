// Nimbus SDK for third-party apps. Injected into every installed app, which runs in an isolated, opaque-origin
// iframe: it cannot touch Nimbus storage or other apps. Everything goes through `nimbus.*`, and each call is
// checked against the permissions the user granted. All methods return Promises.
(function () {
  'use strict';
  var boot = window.__NIMBUS_BOOT__ || {}; delete window.__NIMBUS_BOOT__;
  var seq = 0, pending = {}, handlers = {}, queued = {};
  function call(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (resolve, reject) {
      var id = ++seq; pending[id] = { resolve: resolve, reject: reject };
      parent.postMessage({ nimbusRpc: id, method: method, args: args }, '*');
    });
  }
  function on(ev, fn) {
    (handlers[ev] = handlers[ev] || []).push(fn);
    if (queued[ev]) { var q = queued[ev]; delete queued[ev]; q.forEach(function (d) { fn(d); }); }
    return function () { handlers[ev] = (handlers[ev] || []).filter(function (f) { return f !== fn; }); };
  }
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data || {};
    if (m.nimbusReply) {
      var p = pending[m.nimbusReply]; if (!p) return; delete pending[m.nimbusReply];
      if (m.error) { var err = new Error(m.error); err.code = m.code; p.reject(err); } else p.resolve(m.result);
    } else if (m.nimbusEvent) {
      if (m.nimbusEvent === 'theme') applyTheme(m.data);
      var hs = handlers[m.nimbusEvent];
      if (hs && hs.length) hs.forEach(function (f) { try { f(m.data); } catch (x) { console.error(x); } });
      else (queued[m.nimbusEvent] = queued[m.nimbusEvent] || []).push(m.data);
    }
  });
  function applyTheme(t) {
    if (!t) return;
    nimbus.theme = t;
    var r = document.documentElement;
    r.classList.toggle('dark', !!t.dark);
    r.style.colorScheme = t.dark ? 'dark' : 'light';
    r.style.setProperty('--accent', t.accent);
  }
  // Catch errors so the developer sees them in Nimbus's log (journalctl -u app).
  window.addEventListener('error', function (e) { call('log', 'error', String(e.message || e)).catch(function () {}); });

  var nimbus = window.nimbus = {
    version: '1.0',
    app: boot.app || {},
    user: boot.user || {},
    theme: boot.theme || {},
    on: on,
    /** Called with { name, path, data: Blob } when the user opens a file with this app. */
    onOpen: function (fn) { return on('open', fn); },
    onTheme: function (fn) { return on('theme', fn); },
    storage: {
      get: function (key, def) { return call('storage.get', key).then(function (v) { return v === undefined ? def : v; }); },
      set: function (key, value) { return call('storage.set', key, value); },
      remove: function (key) { return call('storage.remove', key); },
      keys: function () { return call('storage.keys'); },
    },
    files: {
      /** Ask the user to pick files. Resolves to [{ name, path, type, size, data: Blob }] or [] if cancelled. */
      open: function (opts) { return call('files.open', opts || {}); },
      /** Ask the user where to save. data: string | Blob. Resolves to the saved path or null. */
      save: function (name, data) { return call('files.save', name, data); },
      // These need the "files" permission:
      read: function (path) { return call('files.read', path); },
      readText: function (path) { return call('files.read', path).then(function (b) { return b.text(); }); },
      write: function (path, data) { return call('files.write', path, data); },
      list: function (path) { return call('files.list', path); },
    },
    notify: function (title, body) { return call('notify', title, body || ''); },
    toast: function (text) { return call('toast', String(text)); },
    clipboard: {
      writeText: function (t) { return call('clipboard.write', String(t)); },
      readText: function () { return call('clipboard.read'); },
    },
    window: {
      setTitle: function (t) { return call('window.title', String(t)); },
      resize: function (w, h) { return call('window.resize', w, h); },
      close: function () { return call('window.close'); },
    },
    permissions: {
      status: function (perm) { return call('perm.status', perm); },
      request: function (perm, reason) { return call('perm.request', perm, reason || ''); },
    },
    openUrl: function (url) { return call('openUrl', String(url)); },
  };
  applyTheme(nimbus.theme);
})();
