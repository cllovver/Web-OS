// Calendar: day, week, month and year views, several calendars with colours, repeating events,
// reminders delivered by the system notification service (also while the app is closed), search,
// drag to move or resize events, and .ics import / export.
import { sys } from '../core/sys.js';
import { kv } from '../core/kv.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { contextMenu, prompt, confirmBox, dialog, searchField, sheet } from '../ui/components.js';
import { openFile, saveFile } from '../ui/filedialog.js';
import { IS_MAC } from '../core/shortcuts.js';

const DAY = 86400e3;
const HOUR_PX = 44;
const user = () => sys.users.current?.name;
const evKey = () => `calendar.${user()}`;
const calKey = () => `calendar.cals.${user()}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLORS = ['#0a84ff', '#ff9f0a', '#30d158', '#ff375f', '#bf5af2', '#40c8e0', '#ffd60a', '#8e8e93'];
const DEFAULT_CALS = [
  { id: 'home', name: 'Личное', color: '#0a84ff', on: true },
  { id: 'work', name: 'Работа', color: '#ff9f0a', on: true },
  { id: 'holidays', name: 'Праздники', color: '#30d158', on: true, builtin: true },
];
const REPEAT = [['none', 'Не повторять'], ['daily', 'Каждый день'], ['weekdays', 'По будням'], ['weekly', 'Каждую неделю'], ['biweekly', 'Каждые 2 недели'], ['monthly', 'Каждый месяц'], ['yearly', 'Каждый год']];
const ALERTS = [['', 'Нет'], ['0', 'В момент события'], ['5', 'За 5 минут'], ['15', 'За 15 минут'], ['30', 'За 30 минут'], ['60', 'За 1 час'], ['1440', 'За 1 день'], ['10080', 'За неделю']];
const VIEWS = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['year', 'Год']];
// Public holidays of the Russian Federation with fixed dates (labour code, art. 112). Moved days off are not included.
const HOLIDAYS = [[0, 1, 'Новый год'], [0, 2, 'Новогодние каникулы'], [0, 3, 'Новогодние каникулы'], [0, 4, 'Новогодние каникулы'], [0, 5, 'Новогодние каникулы'], [0, 6, 'Новогодние каникулы'], [0, 7, 'Рождество Христово'], [0, 8, 'Новогодние каникулы'],
  [1, 23, 'День защитника Отечества'], [2, 8, 'Международный женский день'], [4, 1, 'Праздник Весны и Труда'], [4, 9, 'День Победы'], [5, 12, 'День России'], [10, 4, 'День народного единства']];

// ---------------------------------------------------------------- date helpers
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const firstDay = () => sys.settings.get('time.firstDay') ?? 1;
const startOfWeek = (d) => { const s = startOfDay(d); return addDays(s, -((s.getDay() - firstDay() + 7) % 7)); };
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (d) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: !sys.settings.get('time.hour24') });
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isoLocal = (d) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const weekdayNames = () => { const base = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']; return [...base.slice(firstDay()), ...base.slice(0, firstDay())]; };
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

// Every occurrence of an event that overlaps [from, to).
export function occurrences(ev, from, to) {
  const s0 = new Date(ev.start), e0 = new Date(ev.end);
  const len = Math.max(0, e0 - s0);
  const until = ev.until ? new Date(ev.until).getTime() + DAY : Infinity;
  const ex = new Set(ev.exdates || []);
  const out = [];
  const push = (s) => { if (s.getTime() < to.getTime() && s.getTime() + Math.max(len, 1) > from.getTime() && !ex.has(isoDate(s))) out.push({ ev, start: s, end: new Date(s.getTime() + len) }); };
  const r = ev.repeat || 'none';
  if (r === 'none') { push(s0); return out; }
  const step = { daily: 1, weekdays: 1, weekly: 7, biweekly: 14 }[r];
  if (step) {
    // jump close to the window instead of walking from the first occurrence
    let k = Math.max(0, Math.floor((from - s0 - len) / (step * DAY)) - 1);
    for (let n = 0; n < 1500; n++, k++) {
      const s = addDays(s0, k * step);
      if (s.getTime() >= to.getTime() || s.getTime() > until) break;
      if (r === 'weekdays' && (s.getDay() === 0 || s.getDay() === 6)) continue;
      push(s);
    }
    return out;
  }
  const months = r === 'monthly' ? 1 : 12;
  let k = Math.max(0, Math.floor(((from.getFullYear() - s0.getFullYear()) * 12 + from.getMonth() - s0.getMonth()) / months) - 1);
  for (let n = 0; n < 400; n++, k++) {
    const s = new Date(s0.getFullYear(), s0.getMonth() + k * months, s0.getDate(), s0.getHours(), s0.getMinutes());
    if (s.getTime() >= to.getTime() || s.getTime() > until) break;
    if (s.getDate() !== s0.getDate()) continue; // 31st in a 30-day month: skipped, as in iCalendar
    push(s);
  }
  return out;
}

function holidayOccurrences(from, to) {
  const out = [];
  for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
    for (const [m, d, title] of HOLIDAYS) {
      const s = new Date(y, m, d);
      if (s >= to || addDays(s, 1) <= from) continue;
      out.push({ ev: { id: `hol-${y}-${m}-${d}`, title, cal: 'holidays', allDay: true, readOnly: true }, start: s, end: addDays(s, 1) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- iCalendar
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
const icsUnesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
const icsDate = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
const icsDay = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const FREQ = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' };

export function toICS(events, cals = []) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nimbus//Calendar//RU', 'CALSCALE:GREGORIAN'];
  for (const e of events) {
    const s = new Date(e.start), en = new Date(e.end);
    L.push('BEGIN:VEVENT', `UID:${e.id}@nimbus`, `DTSTAMP:${icsDate(new Date())}`,
      e.allDay ? `DTSTART;VALUE=DATE:${icsDay(s)}` : `DTSTART:${icsDate(s)}`, e.allDay ? `DTEND;VALUE=DATE:${icsDay(en)}` : `DTEND:${icsDate(en)}`,
      `SUMMARY:${icsEsc(e.title)}`);
    if (e.location) L.push(`LOCATION:${icsEsc(e.location)}`);
    if (e.notes) L.push(`DESCRIPTION:${icsEsc(e.notes)}`);
    const cal = cals.find((c) => c.id === e.cal); if (cal) L.push(`CATEGORIES:${icsEsc(cal.name)}`);
    if (FREQ[e.repeat]) L.push(`RRULE:${FREQ[e.repeat]}${e.until ? ';UNTIL=' + e.until.replace(/-/g, '') : ''}`);
    for (const x of e.exdates || []) L.push(`EXDATE;VALUE=DATE:${x.replace(/-/g, '')}`);
    if (e.alert != null && e.alert !== '') L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(e.title)}`, `TRIGGER:-PT${e.alert}M`, 'END:VALARM');
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}

function parseIcsDate(v, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss, z] = m;
  if (!hh) return { date: new Date(+y, mo - 1, +d), allDay: true };
  // TZID other than ours is read as local time: shortcut: no timezone database in the browser for arbitrary TZIDs, fine for most exports
  void params;
  return { date: z ? new Date(Date.UTC(+y, mo - 1, +d, +hh, +mm, +(ss || 0))) : new Date(+y, mo - 1, +d, +hh, +mm, +(ss || 0)), allDay: false };
}

export function parseICS(text) {
  const lines = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let cur = null, inAlarm = false;
  for (const line of lines) {
    const i = line.indexOf(':'); if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const val = line.slice(i + 1);
    const N = name.toUpperCase();
    if (N === 'BEGIN' && val === 'VEVENT') { cur = { exdates: [] }; continue; }
    if (!cur) continue;
    if (N === 'BEGIN' && val === 'VALARM') { inAlarm = true; continue; }
    if (N === 'END' && val === 'VALARM') { inAlarm = false; continue; }
    if (N === 'END' && val === 'VEVENT') {
      if (cur.start) {
        const end = cur.end || (cur.allDay ? addDays(cur.start, 1) : new Date(cur.start.getTime() + 3600e3));
        out.push({ id: uid(), title: cur.title || 'Без названия', start: cur.start.toISOString(), end: end.toISOString(), allDay: !!cur.allDay, location: cur.location || '', notes: cur.notes || '', repeat: cur.repeat || 'none', until: cur.until, exdates: cur.exdates, alert: cur.alert ?? null, cal: 'home' });
      }
      cur = null; continue;
    }
    if (inAlarm) {
      if (N === 'TRIGGER') { const m = /-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(val); if (m) cur.alert = String((+m[1] || 0) * 10080 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0)); }
      continue;
    }
    if (N === 'SUMMARY') cur.title = icsUnesc(val);
    else if (N === 'LOCATION') cur.location = icsUnesc(val);
    else if (N === 'DESCRIPTION') cur.notes = icsUnesc(val);
    else if (N === 'DTSTART') { const d = parseIcsDate(val, params); if (d) { cur.start = d.date; cur.allDay = d.allDay; } }
    else if (N === 'DTEND') { const d = parseIcsDate(val, params); if (d) cur.end = d.date; }
    else if (N === 'EXDATE') for (const v of val.split(',')) { const d = parseIcsDate(v, params); if (d) cur.exdates.push(isoDate(d.date)); }
    else if (N === 'RRULE') {
      const r = Object.fromEntries(val.split(';').map((p) => p.split('=')));
      const iv = +(r.INTERVAL || 1);
      cur.repeat = r.FREQ === 'DAILY' && iv === 1 ? 'daily' : r.FREQ === 'WEEKLY' && r.BYDAY === 'MO,TU,WE,TH,FR' ? 'weekdays' : r.FREQ === 'WEEKLY' && iv === 2 ? 'biweekly' : r.FREQ === 'WEEKLY' && iv === 1 ? 'weekly' : r.FREQ === 'MONTHLY' && iv === 1 ? 'monthly' : r.FREQ === 'YEARLY' && iv === 1 ? 'yearly' : 'none';
      if (r.UNTIL) { const d = parseIcsDate(r.UNTIL); if (d) cur.until = isoDate(d.date); }
    }
  }
  return out;
}

// ---------------------------------------------------------------- reminders
// Upcoming alerts go to the system scheduler, so they fire while Calendar is closed.
export async function syncReminders() {
  if (!user()) return;
  const events = await kv.get(evKey(), []);
  const cals = await kv.get(calKey(), DEFAULT_CALS);
  const now = new Date(), to = new Date(Date.now() + 14 * DAY);
  await sys.notify.unschedule((x) => String(x.id).startsWith('cal:'));
  const list = [];
  for (const ev of events) {
    if (ev.alert == null || ev.alert === '' || cals.find((c) => c.id === ev.cal)?.on === false) continue;
    const lead = +ev.alert * 60e3;
    for (const o of occurrences(ev, new Date(now.getTime() + lead), new Date(to.getTime() + lead))) {
      const at = o.start.getTime() - lead;
      if (at > now.getTime()) list.push({ ev, o, at });
    }
  }
  list.sort((a, b) => a.at - b.at);
  for (const { ev, o, at } of list.slice(0, 60)) {
    await sys.notify.schedule({ id: `cal:${ev.id}:${o.start.getTime()}`, app: 'calendar', icon: 'calendar', at, title: ev.title,
      body: (ev.allDay ? o.start.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + ', весь день' : `${sameDay(o.start, new Date(at)) ? 'Сегодня' : o.start.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${fmtTime(o.start)}`) + (ev.location ? ` · ${ev.location}` : '') });
  }
}
sys.bus?.on('scheduled-fired', (d) => { if (String(d.id).startsWith('cal:')) syncReminders(); });

// ---------------------------------------------------------------- the app
class Calendar {
  constructor(ctx) {
    this.ctx = ctx;
    this.view = 'month';
    this.date = startOfDay(new Date());
    this.events = []; this.cals = DEFAULT_CALS; this.query = '';
    this.win = ctx.openWindow({ title: 'Календарь', width: 1000, height: 680, minWidth: 360, minHeight: 380, chrome: 'unified' });
    this.win.menus = () => this.menus();
    this.build();
    this.load().then(() => { if (ctx.args?.path) this.importFile(ctx.args.path); if (ctx.args?.date) this.go(new Date(ctx.args.date), 'day'); });
    this.win.onResize.push(() => this.layout());
    this.off = sys.bus.on('setting', (e) => { if (/^time\./.test(e?.key || '')) this.render(); });
    this.tick = setInterval(() => this.updateNow(), 30e3);
    this.win.onClose.push(() => { clearInterval(this.tick); this.off?.(); });
  }
  async load() {
    this.events = await kv.get(evKey(), []);
    this.cals = await kv.get(calKey(), DEFAULT_CALS);
    this.render();
    syncReminders();
  }
  async save() {
    for (const e of this.events) e.color = this.cal(e.cal)?.color; // the notification centre widget reads it
    await kv.set(evKey(), this.events);
    await kv.set(calKey(), this.cals);
    syncReminders();
    this.render();
  }
  cal(id) { return this.cals.find((c) => c.id === id) || this.cals[0]; }

  build() {
    this.titleEl = h('div', { class: 'cal-title' });
    this.viewSeg = h('div', { class: 'seg sm' }, VIEWS.map(([v, l]) => h('button', { dataset: { v }, onclick: () => this.setView(v) }, l)));
    this.search = searchField('Поиск', (q) => { this.query = q.trim().toLowerCase(); this.render(); });
    this.search.classList.add('cal-search');
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.win.toolbar.append(
      tb('panel-left', 'Боковая панель', () => this.root.classList.toggle('noside')),
      tb('plus', 'Новое событие', () => this.newEvent()),
      h('span', { class: 'grow' }), this.viewSeg, h('span', { class: 'grow' }),
      this.search);
    this.mini = h('div', { class: 'cal-mini' });
    this.calList = h('div', { class: 'cal-cals' });
    this.side = h('nav', { class: 'sidebar cal-side', 'aria-label': 'Календари' }, this.mini, h('div', { class: 'side-sec row-flex' }, h('span', { class: 'grow' }, 'Календари'),
      h('button', { class: 'tb', 'aria-label': 'Новый календарь', 'data-tip': 'Новый календарь', html: svgSym('plus'), onclick: () => this.addCal() })), this.calList,
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', onclick: () => this.importDialog() }, 'Импорт .ics…'));
    this.head = h('div', { class: 'cal-head' }, this.titleEl, h('span', { class: 'grow' }),
      h('div', { class: 'tb-group' }, tb('chevron-left', 'Назад', () => this.step(-1)), h('button', { class: 'tb cal-today', onclick: () => this.go(new Date()) }, 'Сегодня'), tb('chevron-right', 'Вперёд', () => this.step(1))));
    this.main = h('div', { class: 'cal-main' });
    this.root = h('div', { class: 'cal', tabindex: -1 }, this.side, h('div', { class: 'cal-body' }, this.head, this.main));
    this.win.body.append(this.root);
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.root.focus({ preventScroll: true });
  }
  layout() { this.root.classList.toggle('narrow', this.win.w < 720); }

  // ---------------------------------------------------------------- navigation
  setView(v) { this.view = v; this.render(); }
  go(d, view) { this.date = startOfDay(d); if (view) this.view = view; this.render(); }
  step(n) {
    const d = this.date;
    this.date = this.view === 'day' ? addDays(d, n) : this.view === 'week' ? addDays(d, 7 * n) : this.view === 'month' ? addMonths(d, n) : new Date(d.getFullYear() + n, 0, 1);
    this.render();
  }
  key(e) {
    if (e.target.closest('input, textarea, select')) return;
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (mod && e.key === 'n') { e.preventDefault(); return this.newEvent(); }
    if (mod && /^[1-4]$/.test(e.key)) { e.preventDefault(); return this.setView(VIEWS[e.key - 1][0]); }
    if (mod && e.key === 'f') { e.preventDefault(); return this.search.querySelector('input')?.focus(); }
    if (mod || e.altKey) return;
    if (e.key === 'Escape' && this.info?.isConnected) { this.info.remove(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1); } else if (e.key === 't' || e.key === 'е') this.go(new Date());
    else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) { e.preventDefault(); this.remove(this.selected.ev, this.selected.start); }
  }

  // ---------------------------------------------------------------- data in a range
  range(from, to) {
    const on = new Set(this.cals.filter((c) => c.on !== false).map((c) => c.id));
    const list = this.events.filter((e) => on.has(e.cal) || !this.cals.some((c) => c.id === e.cal)).flatMap((e) => occurrences(e, from, to));
    if (on.has('holidays')) list.push(...holidayOccurrences(from, to));
    return list.sort((a, b) => (b.ev.allDay ? 1 : 0) - (a.ev.allDay ? 1 : 0) || a.start - b.start || (b.end - b.start) - (a.end - a.start));
  }
  color(o) { return this.cal(o.ev.cal)?.color || COLORS[0]; }

  // ---------------------------------------------------------------- rendering
  render() {
    this.info?.remove();
    for (const b of this.viewSeg.children) b.classList.toggle('on', b.dataset.v === this.view);
    this.renderSide();
    this.layout();
    const d = this.date;
    if (this.query) { this.renderSearch(); return this.keepFocus(); }
    if (this.view === 'month') { this.titleEl.innerHTML = `<b>${MONTHS[d.getMonth()]}</b> ${d.getFullYear()}`; this.renderMonth(); }
    else if (this.view === 'year') { this.titleEl.innerHTML = `<b>${d.getFullYear()}</b>`; this.renderYear(); }
    else if (this.view === 'week') {
      const s = startOfWeek(d), e = addDays(s, 6);
      this.titleEl.innerHTML = `<b>${MONTHS[s.getMonth()]}</b> ${s.getFullYear()}${s.getMonth() !== e.getMonth() ? ' – ' + MONTHS[e.getMonth()].toLowerCase() : ''}`;
      this.renderTimeGrid(s, 7);
    } else {
      this.titleEl.innerHTML = `<b>${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</b> ${d.getFullYear()} <span class="muted">${d.toLocaleDateString('ru-RU', { weekday: 'long' })}</span>`;
      this.renderTimeGrid(d, 1);
    }
    this.keepFocus();
  }
  // re-rendering removes the focused event; keep the keyboard on the calendar
  keepFocus() { const a = document.activeElement; if (sys.wm?.active === this.win && (!a || a === document.body || !a.isConnected)) this.root.focus({ preventScroll: true }); }
  renderSide() {
    const d = this.date, m0 = new Date(d.getFullYear(), d.getMonth(), 1);
    const busy = new Set(this.range(startOfWeek(m0), addDays(startOfWeek(m0), 42)).map((o) => isoDate(o.start)));
    fill(this.mini, h('div', { class: 'row-flex cal-mini-head' }, h('b', { class: 'grow' }, `${MONTHS[d.getMonth()]} ${d.getFullYear()}`),
      h('button', { class: 'tb', 'aria-label': 'Предыдущий месяц', html: svgSym('chevron-left'), onclick: () => { this.date = addMonths(d, -1); this.render(); } }),
      h('button', { class: 'tb', 'aria-label': 'Следующий месяц', html: svgSym('chevron-right'), onclick: () => { this.date = addMonths(d, 1); this.render(); } })),
    this.monthGrid(m0, (day) => h('button', { class: ['cal-mini-day', day.getMonth() !== m0.getMonth() && 'out', sameDay(day, new Date()) && 'today', sameDay(day, this.date) && 'sel', busy.has(isoDate(day)) && 'busy'], onclick: () => this.go(day, this.view === 'year' || this.view === 'month' ? 'day' : this.view) }, day.getDate())));
    fill(this.calList, this.cals.map((c) => h('label', { class: 'side-item cal-calitem', oncontextmenu: (e) => this.calMenu(e, c) },
      h('input', { type: 'checkbox', checked: c.on !== false, style: { accentColor: c.color }, onchange: (e) => { c.on = e.target.checked; this.save(); } }),
      h('span', { class: 'grow ellipsis' }, c.name),
      h('button', { class: 'tb cal-calmore', 'aria-label': 'Параметры календаря', html: svgSym('ellipsis'), onclick: (e) => { e.preventDefault(); this.calMenu(e, c); } }))));
  }
  monthGrid(m0, cell) {
    const s = startOfWeek(m0);
    return h('div', { class: 'cal-mgrid' }, weekdayNames().map((n) => h('span', { class: 'cal-wd' }, n)), Array.from({ length: 42 }, (_, i) => cell(addDays(s, i))));
  }
  renderMonth() {
    const m0 = new Date(this.date.getFullYear(), this.date.getMonth(), 1);
    const s = startOfWeek(m0), occ = this.range(s, addDays(s, 42));
    const max = Math.max(1, Math.floor((this.main.clientHeight / 6 - 28) / 20));
    const grid = h('div', { class: 'cal-month' }, h('div', { class: 'cal-mhead' }, weekdayNames().map((n) => h('span', {}, n))),
      h('div', { class: 'cal-mbody' }, Array.from({ length: 42 }, (_, i) => {
        const day = addDays(s, i), next = addDays(day, 1);
        const items = occ.filter((o) => o.start < next && o.end > day && !(o.end.getTime() === day.getTime() && o.end > o.start));
        const cellEl = h('div', { class: ['cal-cell', day.getMonth() !== m0.getMonth() && 'out', sameDay(day, new Date()) && 'today', (day.getDay() === 0 || day.getDay() === 6) && 'wkend'],
          ondblclick: (e) => { if (!e.target.closest('.cal-chip')) this.newEvent(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9)); },
          oncontextmenu: (e) => contextMenu(e, [{ label: 'Новое событие', action: () => this.newEvent(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9)) }, { label: 'Открыть день', action: () => this.go(day, 'day') }]) },
        h('button', { class: 'cal-dnum', onclick: () => this.go(day, 'day') }, day.getDate() === 1 ? `${day.getDate()} ${MONTHS[day.getMonth()].slice(0, 3).toLowerCase()}` : day.getDate()),
        items.slice(0, items.length > max ? max - 1 : max).map((o) => this.chip(o)),
        items.length > max ? h('button', { class: 'cal-more small', onclick: () => this.go(day, 'day') }, `ещё ${items.length - max + 1}`) : null);
        this.dropTarget(cellEl, day, true);
        return cellEl;
      })));
    fill(this.main, grid);
    if (!this.main.clientHeight) requestAnimationFrame(() => this.main.clientHeight && this.view === 'month' && this.renderMonth());
  }
  chip(o) {
    const el = h('button', { class: ['cal-chip', o.ev.allDay && 'allday', this.isSel(o) && 'sel'], style: { '--c': this.color(o) }, draggable: !o.ev.readOnly,
      onclick: (e) => { e.stopPropagation(); this.select(o, el); }, ondblclick: (e) => { e.stopPropagation(); this.edit(o); },
      oncontextmenu: (e) => { e.stopPropagation(); this.eventMenu(e, o); } },
    o.ev.allDay ? null : h('span', { class: 'cal-chip-t' }, fmtTime(o.start)), h('span', { class: 'ellipsis' }, o.ev.title || 'Без названия'));
    el.addEventListener('dragstart', (e) => { this.dragging = o; e.dataTransfer.setData('text/plain', o.ev.title); e.dataTransfer.effectAllowed = 'move'; });
    return el;
  }
  dropTarget(el, day, keepTime) {
    el.addEventListener('dragover', (e) => { if (this.dragging) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => {
      e.preventDefault(); el.classList.remove('drop');
      const o = this.dragging; this.dragging = null;
      if (!o) return;
      const delta = startOfDay(day) - startOfDay(o.start);
      if (keepTime) this.shift(o, delta, delta);
    });
  }
  isSel(o) { return this.selected && this.selected.ev.id === o.ev.id && this.selected.start.getTime() === o.start.getTime(); }
  select(o, el) {
    this.selected = o;
    for (const x of this.main.querySelectorAll('.sel')) x.classList.remove('sel');
    el?.classList.add('sel');
    this.showInfo(o, el);
  }
  showInfo(o, anchor) {
    if (o.ev.readOnly) return;
    // a compact card next to the event (the full editor opens on double-click or "Изменить")
    this.info?.remove();
    const ev = o.ev;
    const when = ev.allDay ? o.start.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) + (o.end - o.start > DAY ? ' – ' + addDays(o.end, -1).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '')
      : `${o.start.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}, ${fmtTime(o.start)} – ${fmtTime(o.end)}`;
    const card = h('div', { class: 'cal-info', style: { '--c': this.color(o) } },
      h('div', { class: 'row-flex' }, h('i', { class: 'cal-dot' }), h('b', { class: 'grow' }, ev.title || 'Без названия'), h('button', { class: 'tb', 'aria-label': 'Закрыть', html: svgSym('x'), onclick: () => card.remove() })),
      h('div', { class: 'small' }, when),
      ev.repeat && ev.repeat !== 'none' ? h('div', { class: 'small muted row-flex' }, sym('repeat'), REPEAT.find((r) => r[0] === ev.repeat)?.[1]) : null,
      ev.location ? h('div', { class: 'small row-flex' }, sym('map-pin'), ev.location) : null,
      ev.alert != null && ev.alert !== '' ? h('div', { class: 'small muted row-flex' }, sym('bell'), ALERTS.find((a) => a[0] === String(ev.alert))?.[1]) : null,
      ev.notes ? h('div', { class: 'small cal-notes' }, ev.notes) : null,
      h('div', { class: 'row-flex', style: { justifyContent: 'flex-end', gap: '6px', marginTop: '6px' } },
        h('button', { class: 'btn sm', onclick: () => { card.remove(); this.remove(ev, o.start); } }, 'Удалить'),
        h('button', { class: 'btn sm primary', onclick: () => { card.remove(); this.edit(o); } }, 'Изменить')));
    this.win.body.append(card);
    const r = anchor.getBoundingClientRect(), b = this.win.body.getBoundingClientRect(), z = sys.theme?.zoom || 1;
    let x = (r.right - b.left) / z + 6, y = (r.top - b.top) / z;
    if (x + 280 > b.width / z) x = Math.max(6, (r.left - b.left) / z - 286);
    y = Math.max(6, Math.min(y, b.height / z - card.offsetHeight - 6));
    Object.assign(card.style, { left: x + 'px', top: y + 'px' });
    this.info = card;
    const off = (e) => { if (!card.contains(e.target) && !anchor.contains(e.target)) { card.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
  }

  renderTimeGrid(start, days) {
    const end = addDays(start, days), occ = this.range(start, end);
    const allDay = occ.filter((o) => o.ev.allDay || o.end - o.start >= DAY);
    const timed = occ.filter((o) => !allDay.includes(o));
    const today = new Date();
    const cols = Array.from({ length: days }, (_, i) => addDays(start, i));
    const head = h('div', { class: 'cal-tg-head', style: { '--n': days } }, h('span'), cols.map((d) => h('button', { class: ['cal-tg-day', sameDay(d, today) && 'today'], onclick: () => this.go(d, 'day') },
      h('span', { class: 'small muted' }, d.toLocaleDateString('ru-RU', { weekday: 'short' })), h('b', { class: 'cal-tg-num' }, d.getDate()))));
    const adRow = h('div', { class: 'cal-tg-allday', style: { '--n': days } }, h('span', { class: 'xs muted cal-tg-adl' }, 'весь день'), cols.map((d) => {
      const cell = h('div', { class: 'cal-tg-adcell', ondblclick: () => this.newEvent(d, true) }, allDay.filter((o) => o.start < addDays(d, 1) && o.end > d).map((o) => this.chip(o)));
      this.dropTarget(cell, d, true);
      return cell;
    }));
    const hours = h('div', { class: 'cal-tg-hours' }, Array.from({ length: 24 }, (_, i) => h('div', { class: 'cal-tg-h' }, i ? h('span', {}, sys.settings.get('time.hour24') ? `${pad(i)}:00` : `${i % 12 || 12} ${i < 12 ? 'AM' : 'PM'}`) : null)));
    const colEls = cols.map((d) => {
      const col = h('div', { class: ['cal-tg-col', sameDay(d, today) && 'today'], dataset: { day: d.getTime() } });
      const dayEnd = addDays(d, 1);
      const items = timed.filter((o) => o.start < dayEnd && o.end > d).map((o) => ({ o, s: Math.max(0, (o.start - d) / 60e3), e: Math.min(1440, Math.max((o.end - d) / 60e3, (o.start - d) / 60e3 + 20)) }));
      layoutColumns(items);
      for (const it of items) col.append(this.block(it, d));
      col.addEventListener('pointerdown', (e) => this.gridPointer(e, col, d));
      return col;
    });
    this.nowLine = h('div', { class: 'cal-now' });
    const body = h('div', { class: 'cal-tg-body', style: { '--n': days, '--hp': HOUR_PX + 'px' } }, hours, colEls);
    const scroll = h('div', { class: 'cal-tg-scroll' }, body);
    fill(this.main, h('div', { class: 'cal-tg' }, head, adRow, scroll));
    this.tg = { start, days, body, colEls };
    this.updateNow();
    const keep = this.scrollTop;
    requestAnimationFrame(() => { scroll.scrollTop = keep ?? (Math.min(today.getHours(), 8) - 0.5) * HOUR_PX; });
    scroll.addEventListener('scroll', () => { this.scrollTop = scroll.scrollTop; }, { passive: true });
  }
  updateNow() {
    if (!this.tg || !this.nowLine) return;
    const now = new Date();
    const i = Math.floor((startOfDay(now) - this.tg.start) / DAY);
    const col = this.tg.colEls[i];
    if (!col || !this.main.contains(col)) { this.nowLine.remove(); return; }
    this.nowLine.style.top = ((now.getHours() * 60 + now.getMinutes()) / 60 * HOUR_PX) + 'px';
    col.append(this.nowLine);
  }
  block(it, day) {
    const { o } = it;
    const el = h('div', { class: ['cal-ev', this.isSel(o) && 'sel', it.e - it.s < 40 && 'short'], style: { '--c': this.color(o), top: (it.s / 60 * HOUR_PX) + 'px', height: Math.max(18, (it.e - it.s) / 60 * HOUR_PX - 2) + 'px', left: `calc(${it.col / it.cols * 100}% + 1px)`, width: `calc(${100 / it.cols}% - 3px)` },
      tabindex: 0, role: 'button', 'aria-label': `${o.ev.title}, ${fmtTime(o.start)}`,
      ondblclick: (e) => { e.stopPropagation(); this.edit(o); }, oncontextmenu: (e) => { e.stopPropagation(); this.eventMenu(e, o); } },
    h('b', { class: 'ellipsis' }, o.ev.title || 'Без названия'), h('span', { class: 'cal-ev-t' }, `${fmtTime(o.start)}${it.e - it.s >= 40 ? ' – ' + fmtTime(o.end) : ''}`),
    o.ev.location && it.e - it.s >= 60 ? h('span', { class: 'cal-ev-t ellipsis' }, o.ev.location) : null,
    o.ev.readOnly ? null : h('div', { class: 'cal-ev-resize' }));
    el.addEventListener('pointerdown', (e) => this.eventPointer(e, el, o, day));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.edit(o); });
    return el;
  }
  minutesAt(e, col) { const r = col.getBoundingClientRect(); return Math.max(0, Math.min(1440, ((e.clientY - r.top) / r.height) * 1440)); }
  colAt(e) { return this.tg.colEls.find((c) => { const r = c.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; }); }
  // mouse: drag on an empty part of the grid draws a new event, double-click makes a one-hour one;
  // touch: press and hold (a swipe scrolls the day as usual)
  gridPointer(e, col, day) {
    if (e.button !== 0 || e.target !== col) return;
    const m0 = Math.floor(this.minutesAt(e, col) / 30) * 30;
    const at = (m) => new Date(day.getTime() + m * 60e3);
    if (e.pointerType !== 'mouse') {
      const mv = (ev) => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 8) stop(); };
      const stop = () => { clearTimeout(t); col.removeEventListener('pointermove', mv); col.removeEventListener('pointerup', stop); col.removeEventListener('pointercancel', stop); };
      const t = setTimeout(() => { stop(); navigator.vibrate?.(10); this.newEvent(at(m0)); }, 450);
      col.addEventListener('pointermove', mv); col.addEventListener('pointerup', stop); col.addEventListener('pointercancel', stop);
      return;
    }
    if (e.detail === 2) return this.newEvent(at(m0));
    const ghost = h('div', { class: 'cal-ev ghost', style: { '--c': this.cal(this.lastCal || 'home').color, top: (m0 / 60 * HOUR_PX) + 'px', height: HOUR_PX + 'px', left: '1px', width: 'calc(100% - 3px)' } });
    let m1 = m0 + 60, moved = false;
    col.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
      if (!moved) { moved = true; col.append(ghost); }
      m1 = Math.max(m0 + 15, Math.round(this.minutesAt(ev, col) / 15) * 15);
      ghost.style.height = ((m1 - m0) / 60 * HOUR_PX - 2) + 'px';
    };
    const up = (ev) => {
      col.removeEventListener('pointermove', move); col.removeEventListener('pointerup', up); col.removeEventListener('pointercancel', up);
      ghost.remove();
      if (moved && ev.type === 'pointerup') this.newEvent(at(m0), false, at(m1));
    };
    col.addEventListener('pointermove', move); col.addEventListener('pointerup', up); col.addEventListener('pointercancel', up);
  }
  // drag an event to move it (also to another day), drag its bottom edge to change the duration
  eventPointer(e, el, o, day) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const resize = e.target.classList.contains('cal-ev-resize');
    const x0 = e.clientX, y0 = e.clientY, top0 = parseFloat(el.style.top), h0 = parseFloat(el.style.height);
    let moved = false, dMin = 0, dDay = 0;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (o.ev.readOnly) return;
      moved = true; el.classList.add('dragging');
      const z = sys.theme?.zoom || 1;
      dMin = Math.round(((ev.clientY - y0) / z) / HOUR_PX * 60 / 15) * 15;
      if (resize) { el.style.height = Math.max(HOUR_PX / 4, h0 + dMin / 60 * HOUR_PX) + 'px'; return; }
      el.style.top = (top0 + dMin / 60 * HOUR_PX) + 'px';
      const col = this.colAt(ev);
      if (col && col !== el.parentNode) { col.append(el); }
      dDay = col ? Math.round((+col.dataset.day - day.getTime()) / DAY) : dDay;
    };
    const up = (ev) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      if (ev.type === 'pointercancel') return this.render();
      if (!moved) return this.select(o, el);
      const ds = resize ? 0 : dMin * 60e3 + dDay * DAY;
      const de = resize ? Math.max(dMin * 60e3, -(o.end - o.start) + 15 * 60e3) : ds;
      this.shift(o, ds, de);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  // move an occurrence; for a repeating event the whole series moves by the same amount
  async shift(o, ds, de) {
    const ev = o.ev;
    if (ev.readOnly || (!ds && !de)) return this.render();
    if (ev.repeat && ev.repeat !== 'none') {
      const which = await this.askSeries('Изменить повторяющееся событие?');
      if (!which) return this.render();
      if (which === 'one') {
        ev.exdates = [...(ev.exdates || []), isoDate(o.start)];
        this.events.push({ ...ev, id: uid(), repeat: 'none', until: undefined, exdates: [], start: new Date(o.start.getTime() + ds).toISOString(), end: new Date(o.end.getTime() + de).toISOString() });
        return this.save();
      }
    }
    ev.start = new Date(new Date(ev.start).getTime() + ds).toISOString();
    ev.end = new Date(new Date(ev.end).getTime() + de).toISOString();
    this.save();
  }
  askSeries(title) {
    return dialog({ title, message: 'Это событие повторяется.', icon: 'repeat', buttons: [{ label: 'Отмена', value: null }, { label: 'Только это', value: 'one' }, { label: 'Все события', value: 'all', primary: true }] });
  }

  renderYear() {
    const y = this.date.getFullYear();
    const occ = this.range(new Date(y, 0, 1), new Date(y + 1, 0, 1));
    const busy = new Set(occ.map((o) => isoDate(o.start)));
    fill(this.main, h('div', { class: 'cal-year' }, MONTHS.map((name, m) => h('div', { class: 'cal-ym' },
      h('button', { class: 'cal-ym-name', onclick: () => this.go(new Date(y, m, 1), 'month') }, name),
      this.monthGrid(new Date(y, m, 1), (day) => day.getMonth() !== m ? h('span') : h('button', { class: ['cal-mini-day', sameDay(day, new Date()) && 'today', busy.has(isoDate(day)) && 'busy'], onclick: () => this.go(day, 'day') }, day.getDate()))))));
  }
  renderSearch() {
    this.titleEl.innerHTML = '<b>Результаты поиска</b>';
    const q = this.query;
    const now = new Date();
    const hits = this.events.filter((e) => [e.title, e.location, e.notes].some((x) => String(x || '').toLowerCase().includes(q)))
      .map((e) => occurrences(e, now, new Date(now.getTime() + 366 * DAY))[0] || { ev: e, start: new Date(e.start), end: new Date(e.end) })
      .sort((a, b) => a.start - b.start);
    fill(this.main, hits.length ? h('div', { class: 'cal-results' }, hits.map((o) => h('button', { class: 'cal-result', style: { '--c': this.color(o) }, onclick: () => { this.search.querySelector('input').value = ''; this.query = ''; this.go(o.start, 'day'); }, ondblclick: () => this.edit(o) },
      h('i', { class: 'cal-dot' }), h('div', { class: 'grow' }, h('b', {}, o.ev.title), h('div', { class: 'small muted' }, [o.start.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }), o.ev.allDay ? 'весь день' : fmtTime(o.start), o.ev.location].filter(Boolean).join(' · ')))))) : h('div', { class: 'empty' }, sym('search'), 'Ничего не найдено'));
  }

  // ---------------------------------------------------------------- editing
  newEvent(start, allDay = false, end) {
    if (!start) { const n = new Date(); start = sameDay(this.date, n) || this.view === 'month' || this.view === 'year' ? new Date(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours() + 1) : new Date(this.date.getFullYear(), this.date.getMonth(), this.date.getDate(), 9); if (this.view === 'month' && !sameDay(this.date, n)) start = new Date(this.date.getFullYear(), this.date.getMonth(), this.date.getDate(), 9); }
    if (allDay) start = startOfDay(start);
    const ev = { id: uid(), title: '', start: start.toISOString(), end: (end || (allDay ? addDays(start, 1) : new Date(start.getTime() + 3600e3))).toISOString(), allDay, cal: this.lastCal || 'home', repeat: 'none', alert: allDay ? null : '15', location: '', notes: '' };
    return this.edit({ ev, start: new Date(ev.start), end: new Date(ev.end) }, true);
  }
  async edit(o, isNew = false) {
    const ev = o.ev;
    if (ev.readOnly) return;
    this.info?.remove();
    const series = ev.repeat && ev.repeat !== 'none';
    const s = series ? new Date(ev.start) : o.start, e = series ? new Date(ev.end) : o.end;
    const F = {};
    const field = (label, el) => h('label', { class: 'cal-f' }, h('span', { class: 'small muted' }, label), el);
    F.title = h('input', { class: 'field cal-f-title', placeholder: 'Новое событие', value: ev.title });
    F.allDay = h('input', { type: 'checkbox', class: 'switch', checked: !!ev.allDay });
    const mk = (d, allDay) => h('input', { class: 'field', type: allDay ? 'date' : 'datetime-local', value: allDay ? isoDate(d) : isoLocal(d) });
    const endShown = ev.allDay ? addDays(e, -1) : e;
    F.start = mk(s, ev.allDay); F.end = mk(endShown, ev.allDay);
    F.allDay.onchange = () => {
      const a = F.allDay.checked;
      const sv = new Date(F.start.value), ev2 = new Date(F.end.value);
      const ns = mk(isNaN(sv) ? s : sv, a), ne = mk(isNaN(ev2) ? endShown : ev2, a);
      F.start.replaceWith(ns); F.end.replaceWith(ne); F.start = ns; F.end = ne;
    };
    F.cal = h('select', { class: 'select' }, this.cals.filter((c) => !c.builtin).map((c) => h('option', { value: c.id, selected: c.id === ev.cal }, c.name)));
    F.repeat = h('select', { class: 'select' }, REPEAT.map(([v, l]) => h('option', { value: v, selected: v === (ev.repeat || 'none') }, l)));
    F.until = h('input', { class: 'field', type: 'date', value: ev.until || '' });
    F.alert = h('select', { class: 'select' }, ALERTS.map(([v, l]) => h('option', { value: v, selected: v === String(ev.alert ?? '') }, l)));
    F.location = h('input', { class: 'field', placeholder: 'Место', value: ev.location || '' });
    F.notes = h('textarea', { class: 'field', rows: 3, placeholder: 'Заметки' }, ev.notes || '');
    const err = h('div', { class: 'small', style: { color: 'var(--danger)' } });
    const untilRow = field('Повторять до (необязательно)', F.until);
    const syncUntil = () => { untilRow.hidden = F.repeat.value === 'none'; };
    F.repeat.onchange = syncUntil; syncUntil();
    const res = await sheet(this.win, (done) => {
      const form = h('form', { class: 'cal-editor', onsubmit: (x) => {
        x.preventDefault();
        const a = F.allDay.checked;
        let ns = a ? new Date(F.start.value + 'T00:00') : new Date(F.start.value), ne = a ? addDays(new Date(F.end.value + 'T00:00'), 1) : new Date(F.end.value);
        if (isNaN(ns)) { err.textContent = 'Укажите начало'; return; }
        if (isNaN(ne)) ne = a ? addDays(ns, 1) : new Date(ns.getTime() + 3600e3);
        if (ne <= ns) { err.textContent = 'Конец должен быть позже начала'; return; }
        done({ title: F.title.value.trim() || 'Новое событие', allDay: a, start: ns.toISOString(), end: ne.toISOString(), cal: F.cal.value, repeat: F.repeat.value, until: F.repeat.value === 'none' ? undefined : F.until.value || undefined, alert: F.alert.value === '' ? null : F.alert.value, location: F.location.value.trim(), notes: F.notes.value });
      } },
      h('h3', {}, isNew ? 'Новое событие' : 'Событие'),
      F.title,
      h('label', { class: 'row-flex cal-f-row' }, h('span', { class: 'grow' }, 'Весь день'), F.allDay),
      h('div', { class: 'cal-f2' }, field('Начало', F.start), field('Конец', F.end)),
      h('div', { class: 'cal-f2' }, field('Повтор', F.repeat), field('Напоминание', F.alert)),
      untilRow,
      h('div', { class: 'cal-f2' }, field('Календарь', F.cal), field('Место', F.location)),
      field('Заметки', F.notes),
      err,
      h('div', { class: 'row-flex cal-f-btns' },
        isNew ? null : h('button', { type: 'button', class: 'btn danger', onclick: () => done('delete') }, 'Удалить'),
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Отмена'),
        h('button', { type: 'submit', class: 'btn primary' }, isNew ? 'Добавить' : 'Сохранить')));
      setTimeout(() => F.title.focus(), 60);
      return form;
    });
    this.root.focus({ preventScroll: true });
    if (!res) return;
    if (res === 'delete') return this.remove(ev, o.start);
    this.lastCal = res.cal;
    if (isNew) { this.events.push({ ...ev, ...res }); this.date = startOfDay(new Date(res.start)); }
    else if (series && !isNew && (res.start !== ev.start || res.end !== ev.end) && res.repeat === ev.repeat) Object.assign(ev, res);
    else Object.assign(ev, res);
    await this.save();
  }
  async remove(ev, at) {
    if (ev.readOnly) return;
    this.info?.remove();
    if (ev.repeat && ev.repeat !== 'none' && at) {
      const which = await this.askSeries('Удалить повторяющееся событие?');
      if (!which) return;
      if (which === 'one') { ev.exdates = [...(ev.exdates || []), isoDate(at)]; this.selected = null; return this.save(); }
    } else if (!(await confirmBox(`Удалить «${ev.title}»?`, 'Событие и его напоминания будут удалены.', { ok: 'Удалить', danger: true }))) return;
    this.events = this.events.filter((x) => x.id !== ev.id);
    this.selected = null;
    this.save();
  }
  eventMenu(e, o) {
    if (o.ev.readOnly) return contextMenu(e, [{ label: o.ev.title, disabled: true }]);
    contextMenu(e, [
      { label: 'Изменить…', action: () => this.edit(o) },
      { label: 'Дублировать', action: () => { this.events.push({ ...o.ev, id: uid(), exdates: [], repeat: 'none', start: new Date(o.start.getTime() + DAY).toISOString(), end: new Date(o.end.getTime() + DAY).toISOString() }); this.save(); } },
      { label: 'Календарь', items: this.cals.filter((c) => !c.builtin).map((c) => ({ label: c.name, checked: c.id === o.ev.cal, action: () => { o.ev.cal = c.id; this.save(); } })) },
      { label: 'Экспорт в .ics…', action: () => this.exportICS([o.ev], `${o.ev.title || 'Событие'}.ics`) },
      { divider: true },
      { label: 'Удалить', danger: true, action: () => this.remove(o.ev, o.start) },
    ]);
  }
  calMenu(e, c) {
    e.preventDefault?.();
    contextMenu(e, [
      { label: 'Показывать только этот', action: () => { for (const x of this.cals) x.on = x === c; this.save(); } },
      { label: 'Показать все', action: () => { for (const x of this.cals) x.on = true; this.save(); } },
      { divider: true },
      { label: 'Переименовать…', disabled: c.builtin, action: async () => { const n = await prompt('Название календаря', { value: c.name }); if (n?.trim()) { c.name = n.trim(); this.save(); } } },
      { label: 'Цвет', items: COLORS.map((col) => ({ label: h('span', { class: 'row-flex', style: { gap: '8px' } }, h('i', { class: 'cal-dot', style: { '--c': col } }), col), checked: c.color === col, action: () => { c.color = col; this.save(); } })) },
      { label: 'Экспорт в .ics…', disabled: c.builtin, action: () => this.exportICS(this.events.filter((x) => x.cal === c.id), `${c.name}.ics`) },
      { divider: true },
      { label: 'Удалить календарь…', danger: true, disabled: c.builtin || this.cals.filter((x) => !x.builtin).length < 2, action: async () => {
        const n = this.events.filter((x) => x.cal === c.id).length;
        if (!(await confirmBox(`Удалить календарь «${c.name}»?`, n ? `Вместе с ним будут удалены события: ${n}.` : 'В нём нет событий.', { ok: 'Удалить', danger: true }))) return;
        this.cals = this.cals.filter((x) => x !== c); this.events = this.events.filter((x) => x.cal !== c.id); this.save();
      } },
    ]);
  }
  async addCal() {
    const n = await prompt('Новый календарь', { placeholder: 'Например, Спорт' });
    if (!n?.trim()) return;
    this.cals.splice(this.cals.findIndex((c) => c.builtin) >>> 0, 0, { id: uid(), name: n.trim(), color: COLORS[this.cals.length % COLORS.length], on: true });
    this.save();
  }

  // ---------------------------------------------------------------- .ics
  async importDialog() { const [p] = (await openFile({ title: 'Импорт календаря', accept: ['ics'] })) || []; if (p) this.importFile(p); }
  async importFile(path) {
    try {
      const list = parseICS(await sys.fs.readText(path));
      if (!list.length) return sys.shell?.toastError?.('В файле нет событий');
      const target = this.cals.filter((c) => !c.builtin);
      const cal = target.length > 1 ? await dialog({ title: `Импортировать события: ${list.length}`, message: path.split('/').pop(), icon: 'calendar', buttons: [{ label: 'Отмена', value: null }, ...target.map((c, i) => ({ label: `В «${c.name}»`, value: c.id, primary: i === 0 }))] }) : target[0].id;
      if (!cal) return;
      const known = new Set(this.events.map((e) => `${e.title}|${e.start}`));
      const fresh = list.filter((e) => !known.has(`${e.title}|${e.start}`)).map((e) => ({ ...e, cal }));
      this.events.push(...fresh);
      await this.save();
      if (fresh[0]) this.go(new Date(fresh[0].start), this.view);
      sys.shell?.toast?.(`Добавлено: ${fresh.length}${list.length > fresh.length ? `, уже были: ${list.length - fresh.length}` : ''}`, { title: 'Импорт завершён', icon: 'calendar' });
    } catch (e) { sys.shell?.toastError?.(e); }
  }
  async exportICS(events = this.events, name = 'Календарь.ics') {
    const path = await saveFile({ title: 'Экспорт календаря', name });
    if (!path) return;
    try { await sys.fs.write(path, toICS(events, this.cals)); sys.shell?.toast?.(`${events.length} событий → ${path.split('/').pop()}`, { title: 'Экспорт завершён', icon: 'calendar' }); } catch (e) { sys.shell?.toastError?.(e); }
  }

  menus() {
    return [
      { label: 'Файл', items: [{ label: 'Новое событие', shortcut: 'Mod+N', action: () => this.newEvent() }, { label: 'Новый календарь…', action: () => this.addCal() }, { divider: true },
        { label: 'Импорт .ics…', action: () => this.importDialog() }, { label: 'Экспорт всех событий…', action: () => this.exportICS() }] },
      { label: 'Вид', items: [...VIEWS.map(([v, l], i) => ({ label: l, shortcut: `Mod+${i + 1}`, checked: this.view === v, action: () => this.setView(v) })), { divider: true },
        { label: 'Сегодня', shortcut: 'T', action: () => this.go(new Date()) }, { label: 'Назад', shortcut: '←', action: () => this.step(-1) }, { label: 'Вперёд', shortcut: '→', action: () => this.step(1) }, { divider: true },
        { label: 'Боковая панель', checked: !this.root.classList.contains('noside'), action: () => this.root.classList.toggle('noside') },
        { label: 'Неделя с понедельника', checked: firstDay() === 1, action: () => sys.settings.set('time.firstDay', firstDay() === 1 ? 0 : 1) }] },
    ];
  }
}

// Overlapping timed events share the column width side by side.
function layoutColumns(items) {
  items.sort((a, b) => a.s - b.s || b.e - a.e);
  let group = [], end = -1;
  const flush = () => { const n = Math.max(...group.map((x) => x.col)) + 1; for (const x of group) x.cols = n; group = []; };
  for (const it of items) {
    if (it.s >= end && group.length) flush();
    const used = new Set(group.filter((x) => x.e > it.s).map((x) => x.col));
    let c = 0; while (used.has(c)) c++;
    it.col = c; group.push(it); end = Math.max(end, it.e);
  }
  if (group.length) flush();
}

export default {
  window: {},
  async main(ctx) { const c = new Calendar(ctx); ctx.calendar = c; },
  onArgs(ctx, args) { const c = ctx.calendar; if (!c) return; if (args?.path) c.importFile(args.path); if (args?.date) c.go(new Date(args.date), 'day'); },
};
