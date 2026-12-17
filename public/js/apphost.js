// Runs inside apphost.html in an opaque-origin sandboxed iframe. Receives an installed app's files from Nimbus,
// turns them into blob: URLs, injects the SDK and a Content-Security-Policy (no network unless the user allowed
// it), and writes the app's page into this document.
(function () {
  'use strict';
  var started = false;
  addEventListener('message', function (e) {
    var m = e.data || {};
    if (e.source !== parent || m.nimbusHost !== 'load' || started) return;
    started = true;
    var urls = {};
    var types = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', woff2: 'font/woff2' };
    var rel = function (u) { return u && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u) ? u.replace(/^\.\//, '').split(/[?#]/)[0] : null; };
    var blobOf = function (name, b) { var ext = name.split('.').pop().toLowerCase(); return b.type || !types[ext] ? b : new Blob([b], { type: types[ext] }); };
    var cssFix = function (text) { return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (all, q, u) { var r = rel(u); return r && urls[r] ? 'url(' + urls[r] + ')' : all; }); };
    var names = Object.keys(m.files);
    // CSS first needs the other URLs, so make the non-CSS URLs, then CSS with fixed url() references.
    var work = names.filter(function (n) { return !/\.css$/i.test(n); }).map(function (n) { urls[n] = URL.createObjectURL(blobOf(n, m.files[n])); return Promise.resolve(); });
    Promise.all(work).then(function () {
      return Promise.all(names.filter(function (n) { return /\.css$/i.test(n); }).map(function (n) {
        return m.files[n].text().then(function (t) { urls[n] = URL.createObjectURL(new Blob([cssFix(t)], { type: 'text/css' })); });
      }));
    }).then(function () { return m.files[m.entry].text(); }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('[src],[href],[poster]').forEach(function (el) {
        ['src', 'href', 'poster'].forEach(function (a) { var r = rel(el.getAttribute(a)); if (r && urls[r]) el.setAttribute(a, urls[r]); });
      });
      doc.querySelectorAll('style').forEach(function (s) { s.textContent = cssFix(s.textContent); });
      var head = doc.head;
      var boot = doc.createElement('script');
      boot.textContent = 'window.__NIMBUS_BOOT__=' + JSON.stringify(m.boot).replace(/</g, '\\u003c') + ';\n' + m.sdk;
      head.insertBefore(boot, head.firstChild);
      var base = doc.createElement('style');
      base.textContent = m.baseCss;
      head.insertBefore(base, boot.nextSibling);
      var meta = doc.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy'; meta.content = m.csp;
      head.insertBefore(meta, head.firstChild);
      document.open();
      document.write('<!DOCTYPE html>' + doc.documentElement.outerHTML);
      document.close();
    }).catch(function (err) {
      document.body.textContent = 'Не удалось запустить приложение: ' + (err && err.message || err);
    });
  });
  parent.postMessage({ nimbusHost: 'ready' }, '*');
})();
