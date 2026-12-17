// Task Manager: processes (end, force quit, suspend), live performance graphs, startup apps and system services.
// CPU here is main-thread time measured per process (timers and window handlers are timed); the browser does not
// expose real CPU cores or per-tab memory on iPad, and the views say so instead of inventing numbers.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { appIcon } from '../ui/icons.js';
import { sortableTable, searchField, switchEl, confirmBox, limitNote, dialog } from '../ui/components.js';
import { humanSize, duration } from '../core/util.js';
import { IS_MAC } from '../core/shortcuts.js';

const TABS = [['procs', 'Процессы', 'list'], ['perf', 'Производительность', 'activity'], ['startup', 'Автозагрузка', 'rocket'], ['services', 'Службы', 'cog']];
const KIND = { app: 'Приложение', service: 'Служба', system: 'Система', task: 'Команда', worker: 'Фоновый' };
const STATE = { running: 'Работает', suspended: 'Приостановлен', zombie: 'Завершается' };
const uptime = (t) => duration(Date.now() - t);

// ---------------------------------------------------------------- graphs (shared with System Monitor)
export function graph({ label, unit = '%', max = 100, color = 'var(--accent)', value, fmt = (v) => `${Math.round(v)} ${unit}`.trim() }) {
  const cv = h('canvas', { class: 'tm-cv' });
  const val = h('b', { class: 'tm-gv num' });
  const el = h('div', { class: 'tm-graph' }, h('div', { class: 'row-flex tm-gh' }, h('span', { class: 'grow small muted' }, label), val), cv);
  el.draw = (samples) => {
    const vals = samples.map(value).map((v) => (v == null || Number.isNaN(v) ? null : v));
    const last = [...vals].reverse().find((v) => v != null);
    val.textContent = last == null ? '—' : fmt(last);
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight;
    if (!w || !hh) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    const css = getComputedStyle(el);
    g.strokeStyle = css.getPropertyValue('--line').trim() || 'rgba(0,0,0,.1)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, Math.round(hh * i / 4) + .5); g.lineTo(w, Math.round(hh * i / 4) + .5); g.stroke(); }
    const top = typeof max === 'function' ? max(vals) : max;
    const N = 60, step = w / (N - 1), pts = vals.slice(-N);
    const c = color.startsWith('var(') ? css.getPropertyValue(color.slice(4, -1)).trim() : color;
    g.beginPath();
    let started = false;
    pts.forEach((v, i) => { if (v == null) return; const x = w - (pts.length - 1 - i) * step, y = hh - Math.min(1, v / (top || 1)) * (hh - 2) - 1; if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y); });
    if (!started) return;
    g.strokeStyle = c; g.lineWidth = 1.5; g.stroke();
    g.lineTo(w, hh); g.lineTo(w - (pts.length - 1) * step, hh); g.closePath();
    g.globalAlpha = .15; g.fillStyle = c; g.fill(); g.globalAlpha = 1;
  };
  return el;
}

export function perfView({ compact = false } = {}) {
  const mem = !!performance.memory;
  const graphs = [
    graph({ label: 'Загрузка основного потока', value: (s) => s.cpu, color: 'var(--accent)' }),
    graph({ label: 'Кадров в секунду', unit: 'к/с', max: 60, value: (s) => s.fps || null, color: 'var(--green)', fmt: (v) => `${Math.round(v)} к/с` }),
    graph({ label: mem ? 'Память JavaScript' : 'Элементов интерфейса', unit: '', max: (v) => Math.max(1, ...v.filter((x) => x != null)) * 1.2, value: (s) => (mem ? s.mem : s.dom), color: 'var(--purple)', fmt: (v) => (mem ? humanSize(v) : v.toLocaleString('ru-RU')) }),
    graph({ label: 'Процессов', unit: '', max: (v) => Math.max(10, ...v.filter((x) => x != null)) * 1.2, value: (s) => s.procs, color: 'var(--orange)', fmt: (v) => String(v) }),
  ];
  const facts = h('div', { class: 'tm-facts' });
  const el = h('div', { class: ['tm-perf', compact && 'compact'] }, h('div', { class: 'tm-graphs' }, graphs), compact ? null : facts,
    compact ? null : limitNote(`Браузер не сообщает загрузку процессора и памяти устройства. Здесь показано, насколько занят основной поток Nimbus (время в длинных задачах и в обработчиках приложений) и плавность анимации.${mem ? '' : ' Объём памяти JavaScript Safari тоже не сообщает — вместо него показано число элементов интерфейса.'}`, 'Что здесь измеряется'));
  let storage = null;
  const loadStorage = async () => { const u = (await sys.fs.usage().catch(() => []))[0]; let est = null; try { est = await navigator.storage?.estimate?.(); } catch {} storage = { u, est, persisted: await navigator.storage?.persisted?.().catch(() => null) }; };
  loadStorage();
  const draw = () => {
    const s = sys.proc.samples;
    for (const g of graphs) g.draw(s);
    if (compact) return;
    const b = sys.power.batteryInfo(), n = sys.net.stats, c = navigator.connection;
    const row = (k, v) => h('div', { class: 'tm-fact' }, h('span', { class: 'small muted' }, k), h('b', {}, v));
    fill(facts,
      row('Логических ядер', navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : 'не сообщается'),
      row('Память устройства', navigator.deviceMemory ? `≈ ${navigator.deviceMemory} ГБ` : 'не сообщается'),
      row('Хранилище Nimbus', storage?.est?.usage != null ? `${humanSize(storage.est.usage)} из ${humanSize(storage.est.quota)}` : '…'),
      row('Хранилище защищено', storage?.persisted == null ? '—' : storage.persisted ? 'да' : 'нет (браузер может очистить)'),
      row('Сеть', navigator.onLine ? (c?.effectiveType ? `в сети, ${c.effectiveType}${c.downlink ? `, ≈${c.downlink} Мбит/с` : ''}` : 'в сети') : 'нет сети'),
      row('Запросов / получено', `${n.requests} / ${humanSize(n.bytes)}`),
      row('Аккумулятор', b ? `${Math.round(b.level * 100)} %${b.charging ? ', заряжается' : ''}` : 'не сообщается'),
      row('Время работы сеанса', uptime(performance.timeOrigin)));
  };
  el.draw = draw;
  return el;
}

// ---------------------------------------------------------------- the app
class TaskManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.tab = ctx.args?.tab || 'procs';
    this.query = ''; this.sel = null;
    this.win = ctx.openWindow({ title: 'Диспетчер задач', width: 820, height: 560, minWidth: 380, minHeight: 360, chrome: 'unified' });
    this.win.menus = () => this.menus();
    this.seg = h('div', { class: 'seg sm' }, TABS.map(([v, l, icon]) => h('button', { dataset: { v }, 'aria-label': l, onclick: () => this.show(v) }, sym(icon), h('span', { class: 'tm-tl' }, l))));
    this.search = searchField('Поиск процесса', (q) => { this.query = q.trim().toLowerCase(); this.refresh(); });
    this.search.classList.add('tm-search');
    this.win.toolbar.append(this.seg, h('span', { class: 'grow' }), this.search);
    this.body = h('div', { class: 'tm', tabindex: -1 });
    this.win.body.append(this.body);
    this.body.addEventListener('keydown', (e) => this.key(e));
    const fit = () => this.seg.classList.toggle('icons', this.win.w < 900); fit(); this.win.onResize.push(fit);
    const offs = [sys.bus.on('load', () => this.refresh()), sys.bus.on('proc', () => this.tab === 'procs' && this.refresh()), sys.bus.on('service', () => this.tab === 'services' && this.show('services'))];
    this.win.onClose.push(() => offs.forEach((f) => f()));
    this.show(this.tab);
  }
  show(tab) {
    this.tab = tab;
    for (const b of this.seg.children) b.classList.toggle('on', b.dataset.v === tab);
    this.search.hidden = tab !== 'procs';
    this[tab]();
    if (!this.body.contains(document.activeElement)) this.body.focus({ preventScroll: true });
  }
  refresh() {
    if (this.tab === 'procs') this.table?.update(this.rows());
    else if (this.tab === 'perf') this.perfEl?.draw();
    if (this.tab === 'procs') this.updateBar();
  }
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (mod && /^[1-4]$/.test(e.key)) { e.preventDefault(); return this.show(TABS[e.key - 1][0]); }
    if (this.tab !== 'procs' || e.target.closest('input')) return;
    if ((e.key === 'Delete' || (mod && e.key === 'Backspace')) && this.sel) { e.preventDefault(); this.end(this.sel, e.shiftKey ? 'KILL' : 'TERM'); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const rows = [...this.body.querySelectorAll('tbody tr')];
      const i = rows.findIndex((r) => r.classList.contains('sel'));
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.click();
    }
  }

  // ---------------------------------------------------------------- processes
  rows() {
    const q = this.query;
    return sys.proc.list().filter((p) => p.state !== 'zombie' && (!q || p.name.toLowerCase().includes(q) || String(p.pid) === q || (p.appId || '').includes(q)))
      .map((p) => ({ p, pid: p.pid, name: p.name, kind: KIND[p.kind] || p.kind, user: p.user, cpu: p.cpuPct || 0, cpuTotal: p.cpu, mem: p.memory, wins: p.windows.size, started: p.started, state: STATE[p.state] || p.state }));
  }
  procs() {
    const cols = [
      { key: 'name', label: 'Имя', w: '34%', render: (r) => h('span', { class: 'row-flex tm-name' }, h('span', { class: 'tm-ico', html: r.p.appId ? appIcon(r.p.appId) : svgSym(r.p.kind === 'service' ? 'cog' : r.p.kind === 'task' ? 'terminal' : 'cpu') }), h('span', { class: 'ellipsis' }, r.name), r.p.state === 'suspended' ? h('span', { class: 'tm-badge' }, 'пауза') : null) },
      { key: 'pid', label: 'PID', r: true, w: '64px' },
      { key: 'kind', label: 'Тип', w: '96px' },
      { key: 'cpu', label: 'Поток, %', r: true, w: '78px', descFirst: true, render: (r) => r.cpu.toFixed(1).replace('.', ',') },
      { key: 'cpuTotal', label: 'Время', r: true, w: '78px', descFirst: true, render: (r) => (r.cpuTotal < 1000 ? `${Math.round(r.cpuTotal)} мс` : `${(r.cpuTotal / 1000).toFixed(1).replace('.', ',')} с`) },
      { key: 'mem', label: 'Элементов', r: true, w: '84px', descFirst: true, render: (r) => (r.mem ? r.mem.toLocaleString('ru-RU') : '—') },
      { key: 'wins', label: 'Окон', r: true, w: '56px' },
      { key: 'started', label: 'Работает', r: true, w: '90px', sortValue: (r) => -r.started, render: (r) => uptime(r.started) },
    ];
    this.table = sortableTable(cols, this.rows(), {
      sort: { key: 'cpu', desc: true }, selected: (r) => r.pid === this.sel?.pid,
      onRow: (r) => { this.sel = r.p; this.table.update(this.rows()); this.updateBar(); },
      onDbl: (r) => this.focusProc(r.p),
      onContext: (r) => this.procMenu(r.p),
    });
    this.bar = h('div', { class: 'tm-bar' });
    fill(this.body, h('div', { class: 'tm-tablewrap' }, this.table), this.bar);
    this.updateBar();
  }
  updateBar() {
    if (!this.bar?.isConnected) return;
    const p = this.sel && sys.proc.get(this.sel.pid);
    if (!p) this.sel = null;
    const all = sys.proc.list();
    fill(this.bar, h('span', { class: 'small muted grow' }, `Процессов: ${all.length} · приложений: ${all.filter((x) => x.kind === 'app').length} · служб: ${all.filter((x) => x.kind === 'service').length} · загрузка потока ${Math.round(sys.proc.load.cpu)} %`),
      p ? h('button', { class: 'btn sm', disabled: p.critical, onclick: () => this.end(p, p.state === 'suspended' ? 'CONT' : 'STOP') }, p.state === 'suspended' ? 'Продолжить' : 'Приостановить') : null,
      h('button', { class: 'btn sm danger', disabled: !p || p.critical, onclick: () => this.end(p, 'TERM') }, 'Завершить'));
  }
  focusProc(p) { const w = [...p.windows].pop(); if (w) { w.minimized ? w.restore() : w.focus(); } }
  procMenu(p) {
    return [
      { label: 'Показать окно', disabled: !p.windows.size, action: () => this.focusProc(p) },
      { label: p.state === 'suspended' ? 'Продолжить' : 'Приостановить', disabled: p.critical, action: () => this.end(p, p.state === 'suspended' ? 'CONT' : 'STOP') },
      { divider: true },
      { label: 'Сведения', action: () => this.info(p) },
      p.appId ? { label: 'Открыть в App Store', action: () => sys.apps.launch('appstore', { app: p.appId }) } : null,
      { divider: true },
      { label: 'Завершить', disabled: p.critical, action: () => this.end(p, 'TERM') },
      { label: 'Завершить принудительно', danger: true, disabled: p.critical, action: () => this.end(p, 'KILL') },
    ].filter(Boolean);
  }
  async end(p, sig) {
    if (!p) return;
    if (sig === 'KILL' && !(await confirmBox(`Завершить «${p.name}» принудительно?`, 'Несохранённые изменения будут потеряны.', { ok: 'Завершить', danger: true }))) return;
    try {
      const ok = await sys.proc.kill(p.pid, sig);
      if (ok === false) sys.shell?.toast?.(`«${p.name}» отменил завершение (например, есть несохранённые изменения)`, { title: 'Не завершено', icon: 'circle-alert' });
    } catch (e) { sys.shell?.toastError?.(e); }
    this.refresh();
  }
  info(p) {
    const row = (k, v) => h('div', { class: 'tm-fact' }, h('span', { class: 'small muted' }, k), h('b', {}, v));
    dialog({ title: p.name, icon: 'info', wide: true, body: h('div', { class: 'tm-info' },
      row('PID', String(p.pid)), row('Тип', KIND[p.kind] || p.kind), row('Пользователь', p.user), row('Приложение', p.appId || '—'), row('Состояние', STATE[p.state] || p.state),
      row('Запущен', new Date(p.started).toLocaleString('ru-RU')), row('Время потока', `${Math.round(p.cpu)} мс, пробуждений ${p.wakeups}`), row('Таймеров', String(p.timers.size)), row('Окон', String(p.windows.size)),
      p.args?.path ? row('Файл', p.args.path) : null) });
  }

  // ---------------------------------------------------------------- performance
  perf() {
    this.perfEl = perfView();
    fill(this.body, h('div', { class: 'tm-scroll' }, this.perfEl));
    requestAnimationFrame(() => this.perfEl.draw());
  }

  // ---------------------------------------------------------------- startup
  startup() {
    const on = new Set(sys.settings.get('apps.startup'));
    const apps = sys.apps.all().sort((a, b) => (on.has(b.id) - on.has(a.id)) || a.name.localeCompare(b.name, 'ru'));
    fill(this.body, h('div', { class: 'tm-scroll' },
      h('p', { class: 'small muted tm-intro' }, 'Эти приложения открываются сами после входа в систему. Чем меньше их, тем быстрее начинается работа.'),
      h('div', { class: 'tm-list' }, apps.map((a) => h('label', { class: 'tm-li' }, h('span', { class: 'tm-ico lg', html: appIcon(a.id) }), h('div', { class: 'grow' }, h('b', {}, a.name), h('div', { class: 'small muted ellipsis' }, a.desc || '')),
        h('span', { class: 'small muted' }, on.has(a.id) ? 'включено' : ''),
        switchEl(on.has(a.id), async (v) => { const cur = new Set(sys.settings.get('apps.startup')); v ? cur.add(a.id) : cur.delete(a.id); await sys.settings.set('apps.startup', [...cur]); this.show('startup'); }, { 'aria-label': `Открывать ${a.name} при входе` }))))));
  }

  // ---------------------------------------------------------------- services
  services() {
    const list = [...sys.proc.services.values()].sort((a, b) => a.name.localeCompare(b.name));
    const act = async (fn, s) => { try { await fn(s.name); } catch (e) { sys.shell?.toastError?.(e); } this.show('services'); };
    fill(this.body, h('div', { class: 'tm-scroll' }, h('div', { class: 'tm-list' }, list.map((s) => h('div', { class: 'tm-li' },
      h('i', { class: ['tm-dot', s.state] }),
      h('div', { class: 'grow' }, h('b', { class: 'mono' }, s.name), h('div', { class: 'small muted' }, s.desc || ''),
        h('div', { class: 'xs muted' }, s.state === 'running' ? `работает${s.proc ? `, PID ${s.proc.pid}, ${uptime(s.since || s.proc.started)}` : ''}` : s.state === 'failed' ? 'ошибка запуска' : 'остановлена', s.critical ? ' · системная' : '')),
      s.state === 'running' ? h('button', { class: 'btn sm', onclick: () => act((n) => sys.proc.restart(n), s) }, 'Перезапустить') : null,
      s.state === 'running' ? h('button', { class: 'btn sm', disabled: s.critical && !sys.users.isElevated(), onclick: () => act((n) => sys.proc.stop(n), s) }, 'Остановить')
        : h('button', { class: 'btn sm primary', onclick: () => act((n) => sys.proc.start(n), s) }, 'Запустить')))),
    h('p', { class: 'xs muted tm-intro' }, 'Системные службы нельзя остановить: на них держатся уведомления, питание и файловая система. Те же действия доступны в терминале: systemctl status|start|stop|restart <имя>.')));
  }

  menus() {
    return [
      { label: 'Вид', items: TABS.map(([v, l], i) => ({ label: l, shortcut: `Mod+${i + 1}`, checked: this.tab === v, action: () => this.show(v) })) },
      { label: 'Процесс', items: [
        { label: 'Завершить', shortcut: 'Delete', disabled: !this.sel, action: () => this.end(this.sel, 'TERM') },
        { label: 'Завершить принудительно', shortcut: 'Shift+Delete', disabled: !this.sel, action: () => this.end(this.sel, 'KILL') },
        { label: 'Сведения', disabled: !this.sel, action: () => this.info(this.sel) },
        { divider: true }, { label: 'Монитор системы', action: () => sys.apps.launch('monitor') }] },
    ];
  }
}

export default {
  window: {},
  async main(ctx) { ctx.tm = new TaskManager(ctx); },
  onArgs(ctx, args) { if (args?.tab) ctx.tm?.show(args.tab); },
};
