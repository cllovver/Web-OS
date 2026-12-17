// Clock: world clocks, alarms, a stopwatch with laps and a timer. Alarms and the timer are handed to the
// system notification scheduler, so they ring while the app is closed (as long as Nimbus is open in a tab).
import { sys } from '../core/sys.js';
import { kv } from '../core/kv.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { contextMenu, confirmBox, sheet, switchEl, searchField, limitNote } from '../ui/components.js';
import { IS_MAC } from '../core/shortcuts.js';

const TABS = [['world', 'Мировое время', 'globe'], ['alarm', 'Будильник', 'alarm-clock'], ['stopwatch', 'Секундомер', 'timer'], ['timer', 'Таймер', 'hourglass']];
const DAYS = [[1, 'Пн'], [2, 'Вт'], [3, 'Ср'], [4, 'Чт'], [5, 'Пт'], [6, 'Сб'], [0, 'Вс']];
const alarmsKey = () => `clock.alarms.${sys.users.current?.name}`;
const pad = (n) => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// Russian names for the common time zones; the rest show their IANA city name.
const CITY = { 'Europe/Moscow': 'Москва', 'Europe/Kaliningrad': 'Калининград', 'Europe/Samara': 'Самара', 'Asia/Yekaterinburg': 'Екатеринбург', 'Asia/Omsk': 'Омск', 'Asia/Novosibirsk': 'Новосибирск', 'Asia/Krasnoyarsk': 'Красноярск', 'Asia/Irkutsk': 'Иркутск', 'Asia/Yakutsk': 'Якутск', 'Asia/Vladivostok': 'Владивосток', 'Asia/Magadan': 'Магадан', 'Asia/Kamchatka': 'Петропавловск-Камчатский',
  'Europe/London': 'Лондон', 'Europe/Paris': 'Париж', 'Europe/Berlin': 'Берлин', 'Europe/Rome': 'Рим', 'Europe/Madrid': 'Мадрид', 'Europe/Amsterdam': 'Амстердам', 'Europe/Istanbul': 'Стамбул', 'Europe/Kiev': 'Киев', 'Europe/Kyiv': 'Киев', 'Europe/Minsk': 'Минск', 'Europe/Warsaw': 'Варшава', 'Europe/Prague': 'Прага', 'Europe/Vienna': 'Вена', 'Europe/Helsinki': 'Хельсинки', 'Europe/Athens': 'Афины', 'Europe/Lisbon': 'Лиссабон', 'Europe/Riga': 'Рига', 'Europe/Vilnius': 'Вильнюс', 'Europe/Tallinn': 'Таллин', 'Europe/Belgrade': 'Белград',
  'Asia/Tbilisi': 'Тбилиси', 'Asia/Yerevan': 'Ереван', 'Asia/Baku': 'Баку', 'Asia/Almaty': 'Алматы', 'Asia/Tashkent': 'Ташкент', 'Asia/Bishkek': 'Бишкек', 'Asia/Dubai': 'Дубай', 'Asia/Tokyo': 'Токио', 'Asia/Seoul': 'Сеул', 'Asia/Shanghai': 'Шанхай', 'Asia/Hong_Kong': 'Гонконг', 'Asia/Singapore': 'Сингапур', 'Asia/Bangkok': 'Бангкок', 'Asia/Kolkata': 'Дели', 'Asia/Jerusalem': 'Иерусалим',
  'America/New_York': 'Нью-Йорк', 'America/Chicago': 'Чикаго', 'America/Denver': 'Денвер', 'America/Los_Angeles': 'Лос-Анджелес', 'America/Toronto': 'Торонто', 'America/Mexico_City': 'Мехико', 'America/Sao_Paulo': 'Сан-Паулу', 'America/Argentina/Buenos_Aires': 'Буэнос-Айрес', 'Africa/Cairo': 'Каир', 'Africa/Johannesburg': 'Йоханнесбург', 'Australia/Sydney': 'Сидней', 'Pacific/Auckland': 'Окленд', 'Pacific/Honolulu': 'Гонолулу', UTC: 'UTC' };
export const cityName = (tz) => CITY[tz] || tz.split('/').pop().replace(/_/g, ' ');
const localTz = () => { const z = sys.settings.get('time.zone'); return z && z !== 'auto' ? z : Intl.DateTimeFormat().resolvedOptions().timeZone; };
// minutes east of UTC for a zone at a moment
export function tzOffset(tz, at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(at.getTime() / 60e3) * 60e3) / 60e3);
}
const fmtHM = (d, tz) => d.toLocaleTimeString('ru-RU', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: !sys.settings.get('time.hour24') });
const fmtDur = (ms, cs = true) => { const t = Math.max(0, ms); const hh = Math.floor(t / 3600e3), mm = Math.floor(t / 60e3) % 60, ss = Math.floor(t / 1e3) % 60, c = Math.floor(t / 10) % 100; return (hh ? hh + ':' + pad(mm) : pad(mm)) + ':' + pad(ss) + (cs ? ',' + pad(c) : ''); };

// Stopwatch and timer state lives at module level, so closing the window does not lose a running stopwatch.
const sw = { running: false, base: 0, startedAt: 0, laps: [] };
const swElapsed = () => sw.base + (sw.running ? performance.now() - sw.startedAt : 0);
const tm = { total: 0, endsAt: 0, left: 0, running: false, label: '' };

// ---------------------------------------------------------------- alarms ↔ system scheduler
function nextAt(hh, mm, day) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm);
  if (day == null) { if (d <= now) d.setDate(d.getDate() + 1); return d.getTime(); }
  let add = (day - d.getDay() + 7) % 7; if (add === 0 && d <= now) add = 7;
  d.setDate(d.getDate() + add); return d.getTime();
}
export async function syncAlarms(list) {
  const alarms = list || (await kv.get(alarmsKey(), []));
  await sys.notify.unschedule((x) => String(x.id).startsWith('alarm:') && !String(x.id).endsWith(':snooze'));
  for (const a of alarms) {
    if (!a.on) continue;
    const base = { app: 'clock', alarm: true, icon: 'alarm-clock', title: a.label || 'Будильник', body: `${pad(a.hh)}:${pad(a.mm)}` };
    if (!a.days?.length) await sys.notify.schedule({ ...base, id: `alarm:${a.id}`, at: nextAt(a.hh, a.mm) });
    else if (a.days.length === 7) await sys.notify.schedule({ ...base, id: `alarm:${a.id}`, at: nextAt(a.hh, a.mm), repeat: 'daily' });
    else for (const d of a.days) await sys.notify.schedule({ ...base, id: `alarm:${a.id}:${d}`, at: nextAt(a.hh, a.mm, d), repeat: 'weekly' });
  }
}
// A one-time alarm switches itself off once it has rung.
sys.bus?.on('scheduled-fired', async (d) => {
  const m = /^alarm:([^:]+)$/.exec(String(d.id));
  if (!m || d.repeat) return;
  const list = await kv.get(alarmsKey(), []);
  const a = list.find((x) => x.id === m[1]);
  if (a) { a.on = false; await kv.set(alarmsKey(), list); sys.bus.emit('clock:alarms'); }
});

class Clock {
  constructor(ctx) {
    this.ctx = ctx;
    this.tab = ctx.args?.tab || 'world';
    this.win = ctx.openWindow({ title: 'Часы', width: 720, height: 560, minWidth: 340, minHeight: 420, chrome: 'unified' });
    this.win.menus = () => this.menus();
    this.seg = h('div', { class: 'seg sm clk-tabs' }, TABS.map(([v, l, icon]) => h('button', { dataset: { v }, 'aria-label': l, onclick: () => this.show(v) }, sym(icon), h('span', { class: 'clk-tl' }, l))));
    this.actions = h('div', { class: 'row-flex' });
    this.win.toolbar.append(h('span', { class: 'grow' }), this.seg, h('span', { class: 'grow' }), this.actions);
    this.body = h('div', { class: 'clk', tabindex: -1 });
    this.win.body.append(this.body);
    this.body.addEventListener('keydown', (e) => this.key(e));
    this.offs = [sys.bus.on('clock:alarms', () => this.tab === 'alarm' && this.show('alarm')), sys.bus.on('setting', (e) => { if (/^time\./.test(e?.key || '') && this.tab === 'world') this.show('world'); })];
    this.win.onClose.push(() => { cancelAnimationFrame(this.raf); clearInterval(this.iv); this.offs.forEach((f) => f()); });
    this.iv = setInterval(() => this.tick(), 1000);
    const fit = () => this.seg.classList.toggle('icons', this.win.w < 600); fit(); this.win.onResize.push(fit);
    this.show(this.tab);
    this.body.focus({ preventScroll: true });
  }
  show(tab) {
    this.tab = tab;
    for (const b of this.seg.children) b.classList.toggle('on', b.dataset.v === tab);
    cancelAnimationFrame(this.raf);
    fill(this.actions);
    this.win.setTitle?.(TABS.find((t) => t[0] === tab)[1]);
    this[tab]();
    if (!this.body.contains(document.activeElement)) this.body.focus({ preventScroll: true });
  }
  key(e) {
    if (e.target.closest('input, select, textarea')) return;
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (mod && /^[1-4]$/.test(e.key)) { e.preventDefault(); return this.show(TABS[e.key - 1][0]); }
    if (e.key === ' ' && this.tab === 'stopwatch') { e.preventDefault(); this.swToggle(); }
    else if ((e.key === 'l' || e.key === 'д') && this.tab === 'stopwatch') this.swLap();
    else if (e.key === ' ' && this.tab === 'timer') { e.preventDefault(); this.tmToggle(); }
  }
  tick() { if (this.tab === 'world') this.paintWorld(); }

  // ---------------------------------------------------------------- world clock
  world() {
    this.actions.append(h('button', { class: 'tb', 'aria-label': 'Добавить город', 'data-tip': 'Добавить город', html: svgSym('plus'), onclick: () => this.addCity() }));
    const zones = sys.settings.get('time.worldClocks');
    this.cards = [];
    const local = localTz();
    const big = h('div', { class: 'clk-local' }, this.analog(local, 132), h('div', {}, h('div', { class: 'clk-local-t num' }), h('div', { class: 'muted' }, `${cityName(local)} · здесь`), h('div', { class: 'small muted clk-local-d' })));
    this.localEl = big;
    fill(this.body, big, zones.length ? h('div', { class: 'clk-grid' }, zones.map((tz) => {
      const card = h('div', { class: 'clk-card', oncontextmenu: (e) => contextMenu(e, [{ label: 'Удалить', danger: true, action: () => this.removeCity(tz) }]) },
        this.analog(tz, 76), h('div', { class: 'clk-card-info' }, h('b', { class: 'ellipsis' }, cityName(tz)), h('div', { class: 'small muted clk-off' }), h('div', { class: 'clk-card-t num' })),
        h('button', { class: 'tb clk-del', 'aria-label': `Удалить ${cityName(tz)}`, html: svgSym('x'), onclick: () => this.removeCity(tz) }));
      card.tz = tz; this.cards.push(card);
      return card;
    })) : h('div', { class: 'empty small' }, 'Добавьте города кнопкой +'));
    this.paintWorld();
  }
  analog(tz, size) {
    const ticks = Array.from({ length: 12 }, (_, i) => `<line x1="50" y1="${i % 3 ? 8 : 6}" x2="50" y2="${i % 3 ? 12 : 15}" transform="rotate(${i * 30} 50 50)"/>`).join('');
    const el = h('div', { class: 'clk-analog', style: { width: size + 'px', height: size + 'px' }, html: `<svg viewBox="0 0 100 100"><circle class="clk-face" cx="50" cy="50" r="48"/><g class="clk-ticks">${ticks}</g><line class="clk-h" x1="50" y1="52" x2="50" y2="28"/><line class="clk-m" x1="50" y1="54" x2="50" y2="14"/><line class="clk-s" x1="50" y1="58" x2="50" y2="10"/><circle class="clk-pin" cx="50" cy="50" r="2.4"/></svg>` });
    el.tz = tz;
    return el;
  }
  paintAnalog(el, now) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: el.tz, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now).map((x) => [x.type, +x.value]));
    const set = (cls, deg) => el.querySelector(cls).setAttribute('transform', `rotate(${deg} 50 50)`);
    set('.clk-h', (p.hour % 12) * 30 + p.minute / 2); set('.clk-m', p.minute * 6 + p.second / 10); set('.clk-s', p.second * 6);
    el.classList.toggle('night', p.hour < 6 || p.hour >= 20);
  }
  paintWorld() {
    if (!this.localEl?.isConnected) return;
    const now = new Date(), local = localTz(), lo = tzOffset(local, now);
    this.paintAnalog(this.localEl.querySelector('.clk-analog'), now);
    this.localEl.querySelector('.clk-local-t').textContent = now.toLocaleTimeString('ru-RU', { timeZone: local, hour12: !sys.settings.get('time.hour24') });
    this.localEl.querySelector('.clk-local-d').textContent = now.toLocaleDateString('ru-RU', { timeZone: local, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    for (const c of this.cards) {
      this.paintAnalog(c.querySelector('.clk-analog'), now);
      c.querySelector('.clk-card-t').textContent = fmtHM(now, c.tz);
      const diff = tzOffset(c.tz, now) - lo;
      const dayDiff = new Date(now.toLocaleString('en-US', { timeZone: c.tz })).getDate() - new Date(now.toLocaleString('en-US', { timeZone: local })).getDate();
      const hrs = diff / 60;
      c.querySelector('.clk-off').textContent = `${dayDiff > 0 ? 'Завтра' : dayDiff < 0 ? 'Вчера' : 'Сегодня'}, ${diff === 0 ? 'то же время' : (hrs > 0 ? '+' : '−') + String(Math.abs(hrs)).replace('.', ',') + ' ч'}`;
    }
  }
  async addCity() {
    const all = (Intl.supportedValuesOf?.('timeZone') || Object.keys(CITY)).concat('UTC');
    const have = new Set(sys.settings.get('time.worldClocks'));
    const tz = await sheet(this.win, (done) => {
      const list = h('div', { class: 'clk-zones' });
      const render = (q = '') => {
        q = q.trim().toLowerCase();
        const hits = all.filter((z) => !have.has(z) && (cityName(z).toLowerCase().includes(q) || z.toLowerCase().includes(q))).sort((a, b) => cityName(a).localeCompare(cityName(b), 'ru')).slice(0, 80);
        fill(list, hits.length ? hits.map((z) => h('button', { class: 'clk-zone', onclick: () => done(z) }, h('span', { class: 'grow' }, cityName(z)), h('span', { class: 'small muted' }, z.replace(/_/g, ' ')))) : h('div', { class: 'empty small' }, 'Не найдено'));
      };
      const s = searchField('Город или часовой пояс', render);
      render();
      return [h('h3', {}, 'Добавить город'), s, list, h('div', { class: 's-btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Отмена'))];
    });
    this.body.focus({ preventScroll: true });
    if (tz) { await sys.settings.set('time.worldClocks', [...sys.settings.get('time.worldClocks'), tz]); this.show('world'); }
  }
  async removeCity(tz) { await sys.settings.set('time.worldClocks', sys.settings.get('time.worldClocks').filter((x) => x !== tz)); this.show('world'); }

  // ---------------------------------------------------------------- alarms
  async alarm() {
    this.actions.append(h('button', { class: 'tb', 'aria-label': 'Новый будильник', 'data-tip': 'Новый будильник', html: svgSym('plus'), onclick: () => this.editAlarm() }));
    const list = await kv.get(alarmsKey(), []);
    if (this.tab !== 'alarm') return;
    list.sort((a, b) => a.hh * 60 + a.mm - (b.hh * 60 + b.mm));
    const next = sys.notify.scheduled.filter((x) => String(x.id).startsWith('alarm:')).sort((a, b) => a.at - b.at)[0];
    fill(this.body,
      next ? h('div', { class: 'clk-next small muted' }, sym('bell'), `Следующий сигнал: ${new Date(next.at).toLocaleString('ru-RU', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} — через ${humanIn(next.at - Date.now())}`) : null,
      list.length ? h('div', { class: 'clk-alarms' }, list.map((a) => h('div', { class: ['clk-alarm', !a.on && 'off'], oncontextmenu: (e) => contextMenu(e, [{ label: 'Изменить…', action: () => this.editAlarm(a) }, { label: 'Удалить', danger: true, action: () => this.deleteAlarm(a) }]) },
        h('button', { class: 'clk-alarm-main', onclick: () => this.editAlarm(a) },
          h('div', { class: 'clk-alarm-t num' }, `${pad(a.hh)}:${pad(a.mm)}`),
          h('div', { class: 'small muted' }, [a.label || 'Будильник', daysText(a.days)].join(', '))),
        switchEl(a.on, async (v) => { a.on = v; await this.saveAlarms(list); }, { 'aria-label': 'Включён' })))) : h('div', { class: 'empty' }, sym('alarm-clock'), 'Будильников нет', h('button', { class: 'btn primary', onclick: () => this.editAlarm() }, 'Добавить будильник')),
      limitNote('Будильник звонит, пока Nimbus открыт во вкладке или как приложение на экране «Домой». Если вкладка закрыта или iPad заблокирован, браузер не может разбудить систему — для важного подъёма продублируйте сигнал в стандартных Часах iPad.', 'Когда звонит будильник'));
  }
  async saveAlarms(list) { await kv.set(alarmsKey(), list); await syncAlarms(list); this.show('alarm'); }
  async deleteAlarm(a) {
    const list = (await kv.get(alarmsKey(), [])).filter((x) => x.id !== a.id);
    await this.saveAlarms(list);
  }
  async editAlarm(a) {
    const isNew = !a;
    const now = new Date();
    a = a ? { ...a } : { id: uid(), hh: (now.getHours() + 1) % 24, mm: 0, label: '', days: [], on: true };
    const time = h('input', { class: 'field clk-time-in', type: 'time', value: `${pad(a.hh)}:${pad(a.mm)}`, required: true });
    const label = h('input', { class: 'field', placeholder: 'Будильник', value: a.label || '' });
    const days = new Set(a.days || []);
    const dayBtns = h('div', { class: 'clk-days' }, DAYS.map(([d, l]) => h('button', { type: 'button', class: ['clk-day', days.has(d) && 'on'], 'aria-pressed': String(days.has(d)), onclick: (e) => { days.has(d) ? days.delete(d) : days.add(d); e.currentTarget.classList.toggle('on', days.has(d)); e.currentTarget.setAttribute('aria-pressed', String(days.has(d))); } }, l)));
    const res = await sheet(this.win, (done) => h('form', { class: 'col-flex clk-form', onsubmit: (e) => { e.preventDefault(); const [hh, mm] = time.value.split(':').map(Number); if (Number.isNaN(hh)) return; done({ ...a, hh, mm, label: label.value.trim(), days: [...days].sort(), on: true }); } },
      h('h3', {}, isNew ? 'Новый будильник' : 'Будильник'), time,
      h('label', { class: 'col-flex' }, h('span', { class: 'small muted' }, 'Повтор'), dayBtns),
      h('label', { class: 'col-flex' }, h('span', { class: 'small muted' }, 'Название'), label),
      h('div', { class: 's-btns' }, isNew ? null : h('button', { type: 'button', class: 'btn danger', style: { marginRight: 'auto' }, onclick: () => done('delete') }, 'Удалить'),
        h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Отмена'), h('button', { type: 'submit', class: 'btn primary' }, 'Сохранить'))));
    this.body.focus({ preventScroll: true });
    if (!res) return;
    if (res === 'delete') return this.deleteAlarm(a);
    const list = (await kv.get(alarmsKey(), [])).filter((x) => x.id !== a.id);
    list.push(res);
    await this.saveAlarms(list);
    const at = Math.min(...(res.days.length && res.days.length < 7 ? res.days.map((d) => nextAt(res.hh, res.mm, d)) : [nextAt(res.hh, res.mm)]));
    sys.shell?.toast?.(`Сработает через ${humanIn(at - Date.now())}`, { title: 'Будильник установлен', icon: 'alarm-clock' });
  }

  // ---------------------------------------------------------------- stopwatch
  stopwatch() {
    this.swTime = h('div', { class: 'clk-sw num' });
    this.swStart = h('button', { class: 'clk-round', onclick: () => this.swToggle() });
    this.swLapBtn = h('button', { class: 'clk-round grey', onclick: () => (sw.running ? this.swLap() : this.swReset()) });
    this.lapList = h('div', { class: 'clk-laps' });
    fill(this.body, h('div', { class: 'clk-swwrap' }, this.swTime, h('div', { class: 'clk-btns' }, this.swLapBtn, this.swStart)), this.lapList);
    this.swPaint(); this.swLaps();
    const loop = () => { this.swTimeOnly(); this.raf = requestAnimationFrame(loop); };
    if (sw.running) loop();
  }
  swTimeOnly() {
    const t = swElapsed();
    this.swTime.textContent = fmtDur(t);
    const cur = this.lapList.querySelector('.cur .num'); if (cur) cur.textContent = fmtDur(t - sw.laps.reduce((a, b) => a + b, 0));
  }
  swPaint() {
    this.swStart.textContent = sw.running ? 'Стоп' : swElapsed() ? 'Дальше' : 'Старт';
    this.swStart.classList.toggle('stop', sw.running);
    this.swLapBtn.textContent = sw.running ? 'Круг' : 'Сброс';
    this.swLapBtn.disabled = !sw.running && !swElapsed();
    this.swTimeOnly();
  }
  swToggle() {
    if (sw.running) { sw.base = swElapsed(); sw.running = false; cancelAnimationFrame(this.raf); }
    else { sw.startedAt = performance.now(); sw.running = true; const loop = () => { this.swTimeOnly(); this.raf = requestAnimationFrame(loop); }; loop(); }
    this.swPaint(); this.swLaps();
  }
  swLap() { if (!sw.running) return; sw.laps.push(swElapsed() - sw.laps.reduce((a, b) => a + b, 0)); this.swLaps(); }
  swReset() { sw.base = 0; sw.laps = []; this.swPaint(); this.swLaps(); }
  swLaps() {
    const laps = sw.laps;
    const min = laps.length > 1 ? Math.min(...laps) : null, max = laps.length > 1 ? Math.max(...laps) : null;
    fill(this.lapList, swElapsed() ? h('div', { class: 'clk-lap cur' }, h('span', {}, `Круг ${laps.length + 1}`), h('span', { class: 'num' })) : null,
      laps.map((t, i) => h('div', { class: ['clk-lap', t === min && 'best', t === max && 'worst'] }, h('span', {}, `Круг ${i + 1}`), h('span', { class: 'num' }, fmtDur(t)))).reverse());
    this.swTimeOnly();
  }

  // ---------------------------------------------------------------- timer
  timer() {
    this.tmWrap = h('div', { class: 'clk-tm' });
    fill(this.body, this.tmWrap);
    this.tmRender();
  }
  tmRender() {
    if (!tm.running && !tm.left) {
      const sel = (max, val) => h('select', { class: 'select clk-pick' }, Array.from({ length: max }, (_, i) => h('option', { value: i, selected: i === val }, pad(i))));
      const last = tm.total || 5 * 60e3;
      const hh = sel(24, Math.floor(last / 3600e3)), mm = sel(60, Math.floor(last / 60e3) % 60), ss = sel(60, Math.floor(last / 1e3) % 60);
      const label = h('input', { class: 'field', placeholder: 'Таймер', value: tm.label });
      const start = (ms) => { tm.total = ms; tm.label = label.value.trim(); this.tmStart(ms); };
      fill(this.tmWrap,
        h('div', { class: 'clk-picker' }, h('label', {}, hh, h('span', { class: 'small muted' }, 'ч')), h('label', {}, mm, h('span', { class: 'small muted' }, 'мин')), h('label', {}, ss, h('span', { class: 'small muted' }, 'с'))),
        h('div', { class: 'clk-presets' }, [1, 3, 5, 10, 15, 25, 30, 60].map((m) => h('button', { class: 'btn sm', onclick: () => start(m * 60e3) }, m < 60 ? `${m} мин` : '1 ч'))),
        h('label', { class: 'col-flex clk-tlabel' }, h('span', { class: 'small muted' }, 'Название'), label),
        h('div', { class: 'clk-btns' }, h('button', { class: 'clk-round grey', disabled: true }, 'Отмена'),
          h('button', { class: 'clk-round', onclick: () => { const ms = (+hh.value * 3600 + +mm.value * 60 + +ss.value) * 1e3; if (ms > 0) start(ms); } }, 'Старт')));
      return;
    }
    const R = 120, C = 2 * Math.PI * R;
    this.tmRing = h('div', { class: 'clk-ring', html: `<svg viewBox="0 0 260 260"><circle cx="130" cy="130" r="${R}" class="bg"/><circle cx="130" cy="130" r="${R}" class="fg" stroke-dasharray="${C}" stroke-dashoffset="0" transform="rotate(-90 130 130)"/></svg>` });
    this.tmText = h('div', { class: 'clk-ring-t num' });
    this.tmEnd = h('div', { class: 'small muted clk-ring-e' });
    fill(this.tmWrap, h('div', { class: 'clk-ringwrap' }, this.tmRing, h('div', { class: 'clk-ring-in' }, tm.label ? h('div', { class: 'small muted' }, tm.label) : null, this.tmText, this.tmEnd)),
      h('div', { class: 'clk-btns' }, h('button', { class: 'clk-round grey', onclick: () => this.tmCancel() }, 'Отмена'),
        h('button', { class: ['clk-round', tm.running && 'pause'], onclick: () => this.tmToggle() }, tm.running ? 'Пауза' : 'Дальше')));
    const loop = () => {
      const left = tm.running ? tm.endsAt - Date.now() : tm.left;
      if (left <= 0 && tm.running) { tm.running = false; tm.left = 0; return this.tmRender(); }
      this.tmText.textContent = fmtDur(left + 999, false);
      this.tmRing.querySelector('.fg').setAttribute('stroke-dashoffset', String(C * (1 - left / tm.total)));
      this.tmEnd.textContent = tm.running ? '⏰ ' + fmtHM(new Date(tm.endsAt)) : 'на паузе';
      if (tm.running) this.raf = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(this.raf); loop();
  }
  async tmStart(ms) {
    tm.running = true; tm.endsAt = Date.now() + ms; tm.left = 0;
    await sys.notify.schedule({ id: 'timer', app: 'clock', alarm: true, icon: 'hourglass', at: tm.endsAt, title: tm.label || 'Таймер', body: 'Время вышло' });
    if (this.tab === 'timer') this.tmRender();
  }
  async tmToggle() {
    if (this.tab !== 'timer') return;
    if (!tm.running && !tm.left) return;
    if (tm.running) { tm.left = tm.endsAt - Date.now(); tm.running = false; await sys.notify.unschedule('timer'); this.tmRender(); }
    else this.tmStart(tm.left);
  }
  async tmCancel() { tm.running = false; tm.left = 0; await sys.notify.unschedule('timer'); this.tmRender(); }

  menus() {
    return [{ label: 'Вид', items: TABS.map(([v, l], i) => ({ label: l, shortcut: `Mod+${i + 1}`, checked: this.tab === v, action: () => this.show(v) })) }];
  }
}
// the timer finished while the window was open on another tab: reset its state
sys.bus?.on('scheduled-fired', (d) => { if (d.id === 'timer') { tm.running = false; tm.left = 0; } });

const daysText = (days = []) => !days.length ? 'однократно' : days.length === 7 ? 'каждый день' : days.length === 5 && !days.includes(0) && !days.includes(6) ? 'по будням' : days.length === 2 && days.includes(0) && days.includes(6) ? 'по выходным' : DAYS.filter(([d]) => days.includes(d)).map(([, l]) => l).join(' ');
const humanIn = (ms) => { const m = Math.round(ms / 60e3), hh = Math.floor(m / 60), mm = m % 60; return hh >= 24 ? `${Math.floor(hh / 24)} д ${hh % 24} ч` : hh ? `${hh} ч ${mm} мин` : `${Math.max(1, mm)} мин`; };

export default {
  window: {},
  async main(ctx) { ctx.clock = new Clock(ctx); },
  onArgs(ctx, args) { if (args?.tab) ctx.clock?.show(args.tab); },
  reopen(ctx) { ctx.clock = new Clock(ctx); },
};
