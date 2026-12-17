// Shield: Nimbus's own lightweight antivirus — status, quick / full / folder scans with progress, results with
// quarantine and delete, the quarantine itself, and real-time protection settings. The engine (scanner.js) checks
// SHA-256 signatures, disguised executables, macro documents, script tricks, phishing pages and zip bombs.
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { confirmBox, switchEl, progressBar, limitNote } from '../ui/components.js';
import { chooseFolder } from '../ui/filedialog.js';
import { setSetting } from '../ui/components.js';
import { scan, ENGINE_VERSION, KNOWN_BAD } from '../scanner.js';
import { basename, humanSize } from '../core/util.js';

const lastKey = () => `shield.last.${sys.users.current?.name}`;
const SCOPES = { quick: ['Быстрая проверка', 'Загрузки, Рабочий стол и Документы'], full: ['Полная проверка', 'Все ваши файлы'], folder: ['Проверить папку…', 'Выберите папку'] };

class Shield {
  constructor(ctx) {
    this.ctx = ctx; this.tab = 'home';
    this.win = ctx.openWindow({ title: 'Shield', width: 720, height: 540, minWidth: 340, minHeight: 360, chrome: 'unified' });
    this.seg = h('div', { class: 'seg sm' }, [['home', 'Защита'], ['quarantine', 'Карантин'], ['settings', 'Параметры']].map(([v, l]) => h('button', { dataset: { v }, onclick: () => this.show(v) }, l)));
    this.win.toolbar.append(h('span', { class: 'grow' }), this.seg, h('span', { class: 'grow' }));
    this.body = h('div', { class: 'sh' });
    this.win.body.append(this.body);
    const off = sys.bus.on('shield', () => { if (!this.body.querySelector('.sh-run')) this.show(this.tab); }); // keep scan results on screen
    this.win.onClose.push(() => { off(); this.cancel = true; });
    this.win.onBeforeClose = async () => !this.scanning || confirmBox('Остановить проверку?', 'Проверка ещё идёт.', { ok: 'Остановить', danger: true });
    this.show('home');
    if (ctx.args?.scan) this.run(ctx.args.scan);
  }
  show(tab) { this.tab = tab; for (const b of this.seg.children) b.classList.toggle('on', b.dataset.v === tab); return this[tab](); }

  async home() {
    if (this.scanning) return;
    const last = await sys.kv.get(lastKey(), null);
    const q = await sys.fs.quarantine();
    const rt = sys.fs.realtime();
    if (this.scanning) return;
    const ok = rt && (!last || !last.bad);
    fill(this.body, h('div', { class: ['sh-hero', ok ? 'ok' : 'warn'] }, h('div', { class: 'sh-badge' }, sym(ok ? 'shield-check' : 'shield-alert')),
      h('div', {}, h('h2', {}, ok ? 'Компьютер защищён' : !rt ? 'Защита в реальном времени выключена' : 'Найдены угрозы'),
        h('div', { class: 'small muted' }, last ? `Последняя проверка: ${new Date(last.t).toLocaleString('ru-RU')} — файлов ${last.files}, угроз ${last.bad}` : 'Проверка ещё не выполнялась'),
        !rt ? h('button', { class: 'btn sm primary', style: { marginTop: '8px' }, onclick: () => setSetting('security.shieldRealtime', true).then(() => this.show('home')) }, 'Включить') : null)),
    h('div', { class: 'sh-scans' }, Object.entries(SCOPES).map(([k, [t, d]]) => h('button', { class: 'sh-scan', onclick: () => this.run(k) }, sym(k === 'quick' ? 'zap' : k === 'full' ? 'hard-drive' : 'folder-search'), h('b', {}, t), h('span', { class: 'xs muted' }, d)))),
    h('div', { class: 'sh-facts' }, this.fact('Движок', `Shield ${ENGINE_VERSION}`), this.fact('Сигнатур в базе', String(KNOWN_BAD.size)), this.fact('Защита при сохранении', rt ? 'включена' : 'выключена'), this.fact('В карантине', String(q.length))),
    limitNote('Shield — лёгкий эвристический антивирус: он проверяет известные сигнатуры, файлы, выдающие себя за другие, макросы, скрытые скрипты, фишинговые страницы и архивы-бомбы. Это первая линия защиты Nimbus, а не замена коммерческому антивирусу для Windows-программ.', 'Что умеет Shield'));
  }
  fact(k, v) { return h('div', { class: 'tm-fact' }, h('span', { class: 'small muted' }, k), h('b', {}, v)); }

  async run(scope) {
    if (this.scanning) return;
    const home = sys.fs.home();
    let roots = scope === 'full' ? [home] : scope === 'quick' ? ['Downloads', 'Desktop', 'Documents'].map((d) => `${home}/${d}`) : [];
    if (scope === 'folder') { const d = await chooseFolder({ title: 'Какую папку проверить?' }); if (!d) return; roots = [d]; }
    this.scanning = true; this.cancel = false; this.show('home');
    const bar = progressBar(0), cur = h('div', { class: 'small muted ellipsis sh-cur' }), stat = h('div', { class: 'small' }), found = h('div', { class: 'sh-found' });
    fill(this.body, h('div', { class: 'sh-run' }, h('h3', {}, SCOPES[scope][0]), bar, cur, stat, h('button', { class: 'btn sm', onclick: () => { this.cancel = true; } }, 'Остановить')), found);
    cur.textContent = 'Составляю список файлов…';
    const files = [];
    for (const r of roots) for (const e of await sys.fs.walk(r, { hidden: true }).catch(() => [])) if (e.type === 'file') files.push(e);
    const hits = [];
    let n = 0, bytes = 0;
    const t0 = Date.now();
    for (const e of files) {
      if (this.cancel) break;
      cur.textContent = e.path.replace(home, '~');
      try {
        const blob = await sys.fs.read(e.path);
        const part = blob.size > 32 << 20 ? new Blob([blob.slice(0, 16 << 20), blob.slice(-16 << 20)]) : blob;
        const r = await scan(new Uint8Array(await part.arrayBuffer()), e.name, { size: blob.size });
        if (r.verdict !== 'clean') { hits.push({ e, r }); this.renderHits(found, hits); }
        bytes += blob.size;
      } catch { /* unreadable files are skipped */ }
      n++;
      if (n % 5 === 0 || n === files.length) { bar.set(n / Math.max(1, files.length)); stat.textContent = `Проверено ${n} из ${files.length} (${humanSize(bytes)}) · угроз: ${hits.length}`; await new Promise((r) => setTimeout(r)); }
    }
    this.scanning = false;
    const res = { t: Date.now(), scope, files: n, bad: hits.filter((x) => x.r.verdict === 'malicious').length, suspicious: hits.filter((x) => x.r.verdict === 'suspicious').length, ms: Date.now() - t0, cancelled: this.cancel };
    await sys.kv.set(lastKey(), res);
    sys.log?.notice('shield', `${SCOPES[scope][0]}: ${n} файлов, угроз ${res.bad}, подозрительных ${res.suspicious}${this.cancel ? ' (остановлена)' : ''}`);
    if (!this.win.el.isConnected) return;
    bar.set(1); cur.textContent = this.cancel ? 'Проверка остановлена' : `Готово за ${Math.max(1, Math.round(res.ms / 1000))} с`;
    stat.textContent = `Проверено файлов: ${n} · угроз: ${res.bad} · подозрительных: ${res.suspicious}`;
    this.body.querySelector('.sh-run .btn').replaceWith(h('button', { class: 'btn sm', onclick: () => this.show('home') }, 'Готово'));
    if (!hits.length) found.replaceChildren(h('div', { class: 'empty small' }, sym('shield-check'), 'Угроз не найдено'));
    sys.notify.post({ app: 'shield', title: hits.length ? `Shield: найдено ${hits.length}` : 'Shield: угроз не найдено', body: `${SCOPES[scope][0]}, файлов: ${n}`, icon: hits.length ? 'shield-alert' : 'shield-check', transient: !hits.length });
  }
  renderHits(el, hits) {
    fill(el, hits.map((x) => h('div', { class: ['sh-hit', x.r.verdict], dataset: { p: x.e.path } },
      sym(x.r.verdict === 'malicious' ? 'shield-x' : 'shield-alert'),
      h('div', { class: 'grow' }, h('b', { class: 'ellipsis' }, x.e.name), h('div', { class: 'xs muted ellipsis' }, x.e.path), x.r.threats.map((t) => h('div', { class: 'small' }, `${t.name}: ${t.detail}`))),
      x.done ? h('span', { class: 'small muted' }, x.done) : h('div', { class: 'col-flex', style: { gap: '4px' } },
        h('button', { class: 'btn sm', onclick: async () => { try { await sys.fs.quarantineFile(x.e.path, x.r.threats); x.done = 'в карантине'; this.renderHits(el, hits); } catch (e) { sys.shell?.toastError?.(e); } } }, 'В карантин'),
        h('button', { class: 'btn sm danger', onclick: async () => { if (!(await confirmBox(`Удалить «${x.e.name}» навсегда?`, '', { ok: 'Удалить', danger: true }))) return; try { await sys.fs.remove(x.e.path); x.done = 'удалён'; this.renderHits(el, hits); } catch (e) { sys.shell?.toastError?.(e); } } }, 'Удалить')))));
  }

  async quarantine() {
    const q = await sys.fs.quarantine();
    fill(this.body, h('p', { class: 'small muted' }, 'Файлы в карантине убраны из вашей папки и хранятся отдельно: их нельзя открыть или запустить, пока вы их не восстановите. Восстанавливайте, только если уверены, что файл безопасен.'),
      q.length ? h('div', { class: 'sh-found' }, q.map((x) => h('div', { class: 'sh-hit malicious' }, sym('shield-x'),
        h('div', { class: 'grow' }, h('b', {}, x.name || basename(x.path)), h('div', { class: 'xs muted ellipsis' }, `${x.path} · ${new Date(x.date).toLocaleString('ru-RU')} · ${humanSize(x.size || 0)}`), (x.threats || []).map((t) => h('div', { class: 'small' }, `${t.name}${t.detail ? ': ' + t.detail : ''}`))),
        h('div', { class: 'col-flex', style: { gap: '4px' } },
          h('button', { class: 'btn sm', onclick: async () => { if (!(await confirmBox('Восстановить файл?', `Shield считает его опасным: ${(x.threats || []).map((t) => t.name).join(', ')}.`, { ok: 'Восстановить', danger: true }))) return; try { const p = await sys.fs.restoreQuarantined(x.id); sys.shell?.toast?.(p, { title: 'Восстановлено', icon: 'shield' }); this.show('quarantine'); } catch (e) { sys.shell?.toastError?.(e); } } }, 'Восстановить'),
          h('button', { class: 'btn sm danger', onclick: async () => { await sys.fs.purgeQuarantined(x.id); this.show('quarantine'); } }, 'Удалить'))))) : h('div', { class: 'empty' }, sym('shield-check'), 'Карантин пуст'));
  }
  settings() {
    const row = (title, desc, key) => h('div', { class: 'tm-li' }, h('div', { class: 'grow' }, h('b', {}, title), h('div', { class: 'small muted' }, desc)),
      switchEl(sys.settings.get(key), (v) => setSetting(key, v).catch(() => this.show('settings')), { 'aria-label': title }));
    fill(this.body, h('div', { class: 'tm-list' },
      row('Защита в реальном времени', 'Проверять каждый файл при сохранении, загрузке и распаковке', 'security.shieldRealtime'),
      row('Строгий режим', 'Отправлять в карантин и подозрительные файлы, а не только опасные', 'security.shieldStrict')),
    h('p', { class: 'xs muted' }, 'Эти параметры защищают всю систему, поэтому для их изменения нужен пароль администратора. Из Терминала: shield status, shield scan ~/Downloads, shield quarantine.'));
  }
}

export default { window: {}, async main(ctx) { ctx.shield = new Shield(ctx); }, onArgs(ctx, a) { if (a?.scan) ctx.shield?.run(a.scan); } };
