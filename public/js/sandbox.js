// Program runner inside the opaque-origin sandbox iframe. Receives {kind, name, bytes, exe} from the Runner app.
(() => {
  const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
  const JSDOS = 'https://v8.js-dos.com/latest/';
  const out = document.getElementById('out');
  const td = new TextDecoder();
  let headless = false; // Terminal mode: output goes back to the parent instead of the page
  const print = (text, cls) => {
    if (headless) { parent.postMessage({ nimbus: 'out', text, cls }, '*'); return; }
    const s = document.createElement('span');
    if (cls) s.className = cls;
    s.textContent = text;
    out.append(s);
    out.scrollTop = out.scrollHeight;
  };
  const status = (m) => parent.postMessage({ nimbus: 'status', message: m }, '*');
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Не удалось загрузить ' + src)); document.head.append(s); });
  const loadCss = (href) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.append(l); };

  async function runJs(code) {
    out.textContent = '';
    const fmt = (a) => a.map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x, null, 2); } catch { return String(x); } })())).join(' ') + '\n';
    console.log = (...a) => print(fmt(a));
    console.info = console.log;
    console.warn = (...a) => print(fmt(a), 'muted');
    console.error = (...a) => print(fmt(a), 'err');
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const r = await new AsyncFunction(code)();
      if (r !== undefined) print((headless ? '' : '← ') + fmt([r]), 'muted');
      if (!headless) print('\n[программа завершена]\n', 'ok');
      return 0;
    } catch (e) { print(String(e && e.stack || e) + '\n', 'err'); return 1; }
  }

  async function runPython(code) {
    out.textContent = '';
    print('Загружаю Python (Pyodide)… ', 'muted');
    const spin = document.createElement('span'); spin.className = 'spin muted'; spin.textContent = '◐'; out.append(spin);
    try {
      const { loadPyodide } = await import(PYODIDE + 'pyodide.mjs').catch(() => { throw new Error('не удалось загрузить Python: нужен доступ к cdn.jsdelivr.net (около 10 МБ при первом запуске, потом из кэша браузера)'); });
      const py = await loadPyodide({ indexURL: PYODIDE });
      spin.remove(); print('готово\n\n', 'muted');
      py.setStdout({ batched: (s) => print(s + '\n') });
      py.setStderr({ batched: (s) => print(s + '\n', 'err') });
      // Auto-install imported packages that Pyodide ships (numpy, pandas, …).
      try { await py.loadPackagesFromImports(code, { messageCallback: (m) => print(m + '\n', 'muted') }); } catch {}
      const r = await py.runPythonAsync(code);
      if (r !== undefined && r !== null) print((headless ? '' : '← ') + String(r) + '\n', 'muted');
      if (!headless) print('\n[программа завершена]\n', 'ok');
      return 0;
    } catch (e) { spin.remove(); print('\n' + String(e && e.message || e) + '\n', 'err'); return 1; }
  }

  function runHtml(html) {
    document.open();
    document.write(html);
    document.close();
  }

  async function runDos(name, bytes, exe) {
    out.remove();
    const box = document.createElement('div'); box.id = 'dos'; document.body.append(box);
    status('Загружаю эмулятор DOS…');
    loadCss(JSDOS + 'js-dos.css');
    await loadScript(JSDOS + 'js-dos.js');
    const opts = { pathPrefix: JSDOS + 'emulators/', autoStart: true, noCloud: true, kiosk: true, theme: 'dark' };
    const lower = name.toLowerCase();
    if (lower.endsWith('.jsdos')) {
      opts.url = URL.createObjectURL(new Blob([bytes]));
    } else {
      const run = (exe || name).toUpperCase();
      opts.dosboxConf = `[sdl]\nautolock=false\n[cpu]\ncycles=auto\n[autoexec]\nmount c .\nc:\n${run.includes('/') ? 'cd ' + run.split('/').slice(0, -1).join('\\') + '\n' : ''}${run.split('/').pop()}\n`;
      opts.initFs = lower.endsWith('.zip') ? [bytes] : [{ path: name.toUpperCase(), contents: bytes }];
    }
    window.Dos(box, opts);
    status('');
  }

  addEventListener('message', async (e) => {
    if (e.source !== parent || !e.data || e.data.nimbus !== 'run') return;
    const { kind, name, bytes, exe } = e.data;
    headless = !!e.data.headless;
    try {
      if (headless) { const code = kind === 'js' ? await runJs(td.decode(bytes)) : await runPython(td.decode(bytes)); parent.postMessage({ nimbus: 'exit', code }, '*'); return; }
      if (kind === 'js') await runJs(td.decode(bytes));
      else if (kind === 'py') await runPython(td.decode(bytes));
      else if (kind === 'html') runHtml(td.decode(bytes));
      else if (kind === 'dos') await runDos(name, new Uint8Array(bytes), exe);
    } catch (err) { status(''); print('Ошибка: ' + (err && err.message || err) + '\n', 'err'); }
  });
  out.textContent = '';
  parent.postMessage({ nimbus: 'ready' }, '*');
})();
