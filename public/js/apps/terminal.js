import { api } from '../api.js';
import { h, emit, esc } from '../ui.js';
import { APP_ICONS } from '../icons.js';
import { normPath, join, basename, humanSize } from '../filetypes.js';
import { launch, allApps } from '../wm.js';
import { openFile, moveToTrash, lockNow } from '../main.js';

const HELP = `Команды:
  ls [папка]        список файлов          cd <папка>     перейти
  pwd               текущая папка          cat <файл>     показать текст
  mkdir <имя>       создать папку          touch <файл>   создать файл
  mv <из> <в>       переместить/переименовать
  cp <из> <в>       копировать             rm <файл>      в корзину
  open <файл|app>   открыть                run <файл>     запустить программу
  echo <текст> [> файл]                    find <имя>     поиск
  scan [файл]       антивирус              df             место на диске
  apps              список программ        neofetch       о системе
  date, whoami, clear, history, lock`;

export default {
  id: 'terminal', name: 'Терминал', icon: APP_ICONS.terminal, width: 680, height: 420,
  async launch(win) {
    let cwd = '/';
    const hist = JSON.parse(localStorage.getItem('nimbus.term.hist') || '[]');
    let hpos = hist.length;
    const out = h('div', { class: 'term' });
    const input = h('input', { autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Команда', enterkeyhint: 'send' });
    const promptEl = h('span', { class: 'prompt' });
    const line = h('div', { class: 'term-line' }, promptEl, input);
    out.append(line);
    win.body.append(out);
    out.addEventListener('click', () => { if (!getSelection().toString()) input.focus(); });

    const prompt = () => { promptEl.innerHTML = `<span class="prompt">nimbus</span>:<span class="dir">${esc(cwd === '/' ? '~' : '~' + cwd)}</span>$`; };
    const print = (text, cls = '') => { line.before(h('div', { class: cls, html: cls === 'html' ? text : null }, cls === 'html' ? null : text)); out.scrollTop = out.scrollHeight; };
    const resolve = (p) => normPath(!p ? cwd : p.startsWith('/') ? p : p === '~' ? '/' : p.startsWith('~/') ? p.slice(1) : join(cwd, p));
    prompt();
    print('Nimbus Terminal — введи help для списка команд', 'muted');

    // Split respecting quotes: mv "my file.txt" docs
    const parse = (s) => (s.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((x) => x.replace(/^["']|["']$/g, ''));

    const cmds = {
      help: () => print(HELP),
      clear: () => { out.querySelectorAll('div:not(.term-line)').forEach((d) => d.remove()); },
      pwd: () => print(cwd),
      whoami: () => print('owner'),
      date: () => print(new Date().toString()),
      lock: () => lockNow(),
      history: () => print(hist.map((c, i) => `${String(i + 1).padStart(4)}  ${c}`).join('\n')),
      apps: () => print(allApps().map((a) => `${a.id.padEnd(10)} ${a.name}`).join('\n')),
      async ls(a) {
        const list = await api.fs.list(resolve(a[0]));
        list.sort((x, y) => x.name.localeCompare(y.name));
        print(list.map((e) => (e.type === 'dir' ? `<span class="dir">${esc(e.name)}/</span>` : esc(e.name) + `  <span class="muted">${humanSize(e.size)}</span>`)).join('\n') || '(пусто)', 'html');
      },
      async cd(a) {
        const p = resolve(a[0] || '/');
        const st = await api.fs.stat(p).catch(() => null);
        if (p !== '/' && (!st || st.type !== 'dir')) throw new Error('нет такой папки: ' + (a[0] || ''));
        cwd = p; prompt();
      },
      async cat(a) { if (!a[0]) throw new Error('укажи файл'); print(await api.fs.readText(resolve(a[0]))); },
      async mkdir(a) { if (!a[0]) throw new Error('укажи имя'); await api.fs.mkdir(resolve(a[0])); emit('fs-change', {}); },
      async touch(a) { if (!a[0]) throw new Error('укажи имя'); const p = resolve(a[0]); if (!(await api.fs.stat(p).catch(() => null))) await api.fs.write(p, ''); emit('fs-change', {}); },
      async mv(a) { if (a.length < 2) throw new Error('mv <из> <в>'); let to = resolve(a[1]); const st = await api.fs.stat(to).catch(() => null); if (st?.type === 'dir') to = join(to, basename(resolve(a[0]))); await api.fs.move(resolve(a[0]), to); emit('fs-change', {}); },
      async cp(a) { if (a.length < 2) throw new Error('cp <из> <в>'); let to = resolve(a[1]); const st = await api.fs.stat(to).catch(() => null); if (st?.type === 'dir') to = join(to, basename(resolve(a[0]))); await api.fs.copy(resolve(a[0]), to); emit('fs-change', {}); },
      async rm(a) { if (!a[0]) throw new Error('укажи файл'); const st = await api.fs.stat(resolve(a[0])); await moveToTrash([st]); print('перемещено в корзину', 'muted'); },
      async open(a) {
        if (!a[0]) throw new Error('укажи файл или программу');
        if (allApps().some((x) => x.id === a[0])) return launch(a[0]);
        await openFile(await api.fs.stat(resolve(a[0])));
      },
      async run(a) { if (!a[0]) throw new Error('укажи файл'); await api.fs.stat(resolve(a[0])); launch('runner', { path: resolve(a[0]) }); },
      async echo(a) {
        const i = a.findIndex((x) => x === '>' || x === '>>');
        if (i < 0) return print(a.join(' '));
        const p = resolve(a[i + 1]);
        let text = a.slice(0, i).join(' ') + '\n';
        if (a[i] === '>>') text = (await api.fs.readText(p).catch(() => '')) + text;
        await api.fs.write(p, text); emit('fs-change', {});
      },
      async find(a) { const r = await api.fs.search(a.join(' ')); print(r.map((e) => e.path).join('\n') || 'ничего не найдено'); },
      async scan(a) {
        if (a[0]) {
          const r = await api.fs.scanFile(resolve(a[0]));
          print(`${r.verdict === 'clean' ? '✔ чисто' : r.verdict === 'suspicious' ? '⚠ подозрительно' : '✖ вредоносно'}${r.threats.map((t) => `\n  - ${t.name}: ${t.detail}`).join('')}`, r.verdict === 'clean' ? '' : 'err');
        } else {
          print('Проверяю все файлы…', 'muted');
          const r = await api.fs.scanAll();
          print(`Проверено: ${r.scanned}. Угроз: ${r.malicious.length}, подозрительных: ${r.suspicious.length}`);
          for (const m of r.malicious) print(`  ✖ ${m.path} → карантин`, 'err');
          for (const m of r.suspicious) print(`  ⚠ ${m.path}`);
        }
      },
      async df() { const u = await api.fs.usage(); print(`Файлов: ${u.files}\nЗанято: ${humanSize(u.bytes)}${u.free != null ? `\nСвободно: ${humanSize(u.free)} из ${humanSize(u.total)}` : ''}`); },
      neofetch: () => print(`<span class="dir">   .--.      </span> owner@nimbus
<span class="dir"> .(    ).   </span> ОС: Nimbus ${esc(api.version)}
<span class="dir">(___.__)__) </span> Режим: ${api.mode === 'server' ? 'облако' : 'демо (устройство)'}
             Экран: ${innerWidth}×${innerHeight}
             Защита: Nimbus Shield`, 'html'),
    };

    input.addEventListener('keydown', async (e) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); if (hpos > 0) input.value = hist[--hpos]; }
      if (e.key === 'ArrowDown') { e.preventDefault(); input.value = hpos < hist.length - 1 ? hist[++hpos] : ((hpos = hist.length), ''); }
      if (e.key === 'Tab') {
        e.preventDefault();
        const parts = input.value.split(' '), last = parts.pop() || '';
        const dir = last.includes('/') ? resolve(last.replace(/[^/]*$/, '') || '/') : cwd;
        const pre = last.replace(/^.*\//, '');
        const names = (await api.fs.list(dir).catch(() => [])).filter((x) => x.name.startsWith(pre));
        if (names.length === 1) { parts.push(last.replace(/[^/]*$/, '') + names[0].name + (names[0].type === 'dir' ? '/' : '')); input.value = parts.join(' '); }
        else if (names.length > 1) print(names.map((x) => x.name).join('  '), 'muted');
      }
      if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); cmds.clear(); }
      if (e.key !== 'Enter') return;
      const raw = input.value.trim();
      input.value = '';
      print(promptEl.innerText + ' ' + raw);
      if (!raw) return;
      hist.push(raw); if (hist.length > 200) hist.shift(); hpos = hist.length;
      localStorage.setItem('nimbus.term.hist', JSON.stringify(hist));
      const [cmd, ...args] = parse(raw);
      const fn = cmds[cmd];
      if (!fn) return print(`${cmd}: команда не найдена (help — список команд)`, 'err');
      try { await fn(args); } catch (err) { print(`${cmd}: ${err.message}`, 'err'); }
    });
    setTimeout(() => input.focus(), 50);
    win.onResize = () => { out.scrollTop = out.scrollHeight; };
  },
};
