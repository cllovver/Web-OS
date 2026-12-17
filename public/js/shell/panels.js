// Shell panels: Spotlight, Control Center, Notification Center and banners, Launchpad, clipboard history,
// the HUD and the screensaver. Each panel is a single overlay; opening one closes the others.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, esc, $, vw, vh, fmtDate, fill } from '../ui/dom.js';
import { menu, closeMenus, sliderEl, setSetting, contextMenu } from '../ui/components.js';
import { appIcon, hydrateIcons, fileIcon } from '../ui/icons.js';
import { SETTINGS_PANES } from '../core/registry.js';
import { evaluate, format, looksMath } from '../core/expr.js';
import { debounce, basename, dirname, humanSize } from '../core/util.js';
import { kv } from '../core/kv.js';

let current = null; // { id, el, close }
export function closePanel() { if (current) { const c = current; current = null; c.close(); } }
function openPanel(id, el, { onClose, outside = true } = {}) {
  closePanel(); closeMenus();
  document.getElementById('os').append(el);
  const away = (e) => { if (outside && !el.contains(e.target) && !e.target.closest('.mb-item, .menu, .modal-back')) closePanel(); };
  const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); closePanel(); } };
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  document.addEventListener('keydown', esc, true);
  current = { id, el, close: () => { el.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); onClose?.(); } };
  return current;
}
const toggle = (id, fn) => () => (current?.id === id ? closePanel() : fn());
const iconFor = (n) => { const a = sys.apps.get(n.app); return a && (!n.icon || n.icon === a.icon) ? appIcon(a.icon) : svgSym(n.icon || 'bell'); };

// ---------------------------------------------------------------- Spotlight
export const spotlight = toggle('spotlight', (initial = '') => {
  const input = h('input', { type: 'text', placeholder: 'Поиск в Nimbus', 'aria-label': 'Поиск', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const results = h('div', { class: 'sp-results', role: 'listbox' });
  const el = h('div', { id: 'spotlight', class: 'panel', role: 'dialog', 'aria-label': 'Spotlight' }, h('div', { class: 'sp-input' }, sym('search'), input), results);
  openPanel('spotlight', el);
  let rows = [], sel = 0, seq = 0;
  const row = (icon, title, sub, run, { alt } = {}) => ({ icon, title, sub, run, alt });
  const render = (sections) => {
    rows = []; results.replaceChildren();
    for (const [name, items] of sections) {
      if (!items.length) continue;
      results.append(h('div', { class: 'sp-sec' }, name));
      for (const it of items) {
        const i = rows.length;
        const r = h('div', { class: 'sp-row', role: 'option', onclick: () => { sel = i; go(); }, onpointermove: () => { if (sel !== i) { sel = i; mark(); } } },
          h('div', { class: 'sp-ico', html: it.icon }),
          h('div', { class: 'sp-main' }, h('div', { class: ['ellipsis', it.big && 'sp-calc'] }, it.title), it.sub ? h('div', { class: 'sp-sub faint ellipsis' }, it.sub) : null));
        if (it.ctx) r.addEventListener('contextmenu', (e) => contextMenu(e, it.ctx()));
        it.el = r; rows.push(it); results.append(r);
      }
    }
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    mark(); hydrateIcons(results);
  };
  const mark = () => rows.forEach((r, i) => { r.el.classList.toggle('on', i === sel); if (i === sel) r.el.scrollIntoView({ block: 'nearest' }); });
  const go = (alt) => { const r = rows[sel]; if (!r) return; closePanel(); (alt && r.alt ? r.alt : r.run)(); };
  const search = async () => {
    const q = input.value.trim(), ql = q.toLowerCase(), my = ++seq;
    if (!q) {
      const recent = (kv.peek('recentApps', []) || []).map((id) => sys.apps.get(id)).filter(Boolean).slice(0, 6);
      return render([['Недавние приложения', recent.map((a) => row(appIcon(a.icon), a.name, a.desc, () => sys.apps.launch(a.id)))]]);
    }
    const out = [];
    if (looksMath(q) || /^=/.test(q)) {
      try { const v = evaluate(q.replace(/^=/, '')); out.push(['Калькулятор', [{ ...row(svgSym('calculator'), '= ' + format(v), 'Enter — скопировать результат', () => sys.clipboard.copyText(format(v))), big: true }]]); } catch {}
    }
    const apps = sys.apps.all().filter((a) => a.name.toLowerCase().includes(ql) || a.id.includes(ql) || (a.desc || '').toLowerCase().includes(ql))
      .sort((a, b) => (b.name.toLowerCase().startsWith(ql) - a.name.toLowerCase().startsWith(ql)));
    out.push(['Приложения', apps.slice(0, 6).map((a) => row(appIcon(a.icon), a.name, a.desc, () => sys.apps.launch(a.id)))]);
    const panes = SETTINGS_PANES.filter((p) => p.name.toLowerCase().includes(ql) || p.keywords.includes(ql));
    out.push(['Настройки', panes.slice(0, 4).map((p) => row(svgSym(p.icon), p.name, 'Настройки', () => sys.apps.launch('settings', { pane: p.id })))]);
    const cmds = [
      ['заблокировать lock', 'Заблокировать экран', 'lock', () => sys.shell.lock()],
      ['перезагрузить restart', 'Перезагрузить Nimbus', 'refresh-cw', () => sys.shell.restart()],
      ['выйти завершить сеанс logout', 'Завершить сеанс', 'log-out', () => sys.shell.logout()],
      ['корзина trash', 'Открыть Корзину', 'trash-2', () => sys.apps.launch('finder', { path: '~/.Trash' })],
      ['тёмная тема dark', 'Переключить тёмную тему', 'moon', () => setSetting('appearance.theme', sys.theme.dark ? 'light' : 'dark')],
      ['не беспокоить dnd', 'Не беспокоить: вкл/выкл', 'bell-off', () => setSetting('notify.dnd', !sys.settings.get('notify.dnd'))],
      ['mission control окна', 'Mission Control', 'layout-dashboard', () => sys.wm.mission()],
      ['рабочий стол новый', 'Новый рабочий стол', 'plus', () => sys.wm.addSpace(true)],
      ['снимок экрана screenshot', 'Снимок экрана', 'camera', () => sys.apps.launch('screenshot')],
      ['проверка вирусов shield сканировать', 'Проверить файлы (Shield)', 'shield-check', () => sys.apps.launch('shield', { scan: 'quick' })],
    ].filter(([k, t]) => k.includes(ql) || t.toLowerCase().includes(ql));
    out.push(['Действия', cmds.slice(0, 4).map(([, t, i, f]) => row(svgSym(i), t, 'Команда', f))]);
    if (q.startsWith('>')) out.unshift(['Терминал', [row(svgSym('square-terminal'), q.slice(1).trim() || 'Терминал', 'Выполнить в Терминале', () => sys.apps.launch('terminal', { run: q.slice(1).trim() }))]]);
    const web = row(svgSym('globe'), `Искать в интернете «${q}»`, 'Браузер', () => sys.apps.launch('browser', { url: q }));
    const isUrl = /^(https?:\/\/|www\.)\S+$|^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(q);
    render([...out, ['Интернет', [isUrl ? row(svgSym('external-link'), q, 'Открыть сайт', () => sys.apps.launch('browser', { url: q })) : web]]]);
    // Files come last and asynchronously.
    const files = await sys.fs.search(q, { limit: 10, content: q.length > 2 }).catch(() => []);
    if (my !== seq) return;
    const home = sys.fs.home();
    const fr = files.slice(0, 10).map((e) => ({ ...row(fileIcon(e), e.name, (e.contentHit ? 'Найдено в тексте · ' : '') + dirname(e.path).replace(home, '~'), () => sys.apps.open(e.path).catch((x) => sys.shell.toastError(x)), { alt: () => sys.apps.launch('finder', { path: dirname(e.path), select: e.name }) }), ctx: () => [{ label: 'Открыть', action: () => sys.apps.open(e.path) }, { label: 'Показать в Finder', action: () => { closePanel(); sys.apps.launch('finder', { path: dirname(e.path), select: e.name }); } }, { label: 'Скопировать путь', action: () => sys.clipboard.copyText(e.path) }] }));
    const secs = [...out];
    secs.splice(secs.findIndex((s) => s[0] === 'Приложения') + 1, 0, ['Файлы и папки', fr]);
    render([...secs, ['Интернет', [isUrl ? row(svgSym('external-link'), q, 'Открыть сайт', () => sys.apps.launch('browser', { url: q })) : web]]]);
  };
  const deb = debounce(search, 120);
  input.addEventListener('input', () => { sel = 0; deb(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; mark(); } }
    else if (e.key === 'Enter') { e.preventDefault(); go(e.metaKey || e.ctrlKey); }
  });
  input.value = typeof initial === 'string' ? initial : '';
  search();
  setTimeout(() => input.focus(), 10);
});

// ---------------------------------------------------------------- Control Center
export const controlCenter = toggle('cc', () => {
  const s = sys.settings;
  const tog = (icon, title, sub, on, fn, attrs = {}) => {
    const b = h('button', { class: ['cc-tog', on && 'on'], 'aria-pressed': String(!!on), ...attrs }, h('span', { class: 'cc-circ', html: svgSym(icon) }), h('span', { class: 'cc-l' }, h('b', {}, title), sub ? h('span', {}, sub) : null));
    b.addEventListener('click', async () => { try { await fn(b); } catch (x) { sys.shell.toastError(x); } render(); });
    return b;
  };
  const el = h('div', { id: 'cc', class: 'panel', role: 'dialog', 'aria-label': 'Пункт управления' });
  const render = () => {
    const net = sys.net.state(), dnd = sys.notify.dndActive();
    const night = s.get('display.nightShift');
    const media = [...sys.sound.media].find((m) => m.isConnected && !m.paused) || [...sys.sound.media].find((m) => m.isConnected && m.currentSrc);
    fill(el,
      h('div', { class: 'cc-tile' },
        tog(net.airplane ? 'plug-zap' : 'wifi', 'Сеть', net.airplane ? 'Авиарежим' : net.online ? 'Подключено' : 'Нет связи', !net.airplane && net.online, () => setSetting('net.offline', !net.airplane)),
        tog('bluetooth', 'Bluetooth', navigator.bluetooth ? 'Устройства' : 'Недоступно', false, () => { closePanel(); sys.apps.launch('settings', { pane: 'bluetooth' }); }),
        tog('airplay', 'Общий доступ', 'Ссылка на файл', false, () => { closePanel(); sys.apps.launch('finder'); })),
      h('div', { class: 'cc-tile' },
        tog('moon', 'Не беспокоить', dnd ? (sys.notify.focus?.until ? 'до ' + new Date(sys.notify.focus.until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : 'Включено') : 'Выключено', dnd, (b) => {
          if (dnd) { sys.notify.setFocus(null); return setSetting('notify.dnd', false); }
          menu([
            { label: 'На 1 час', action: () => { sys.notify.setFocus(60); render(); } },
            { label: 'До вечера (20:00)', action: () => { const d = new Date(); d.setHours(20, 0, 0, 0); sys.notify.setFocus(Math.max(1, (d - Date.now()) / 60e3)); render(); } },
            { label: 'Пока не выключу', action: () => setSetting('notify.dnd', true).then(render) },
            { divider: true },
            { label: 'Настройки фокусирования…', action: () => { closePanel(); sys.apps.launch('settings', { pane: 'focus' }); } },
          ], (() => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; })());
        }),
        tog(sys.theme.dark ? 'moon-star' : 'sun', 'Тёмная тема', s.get('appearance.theme') === 'auto' ? 'Авто' : sys.theme.dark ? 'Вкл.' : 'Выкл.', sys.theme.dark, () => setSetting('appearance.theme', sys.theme.dark ? 'light' : 'dark')),
        tog('sunset', 'Night Shift', night === 'schedule' ? 'По расписанию' : night === 'on' ? 'Вкл.' : 'Выкл.', night !== 'off' && sys.theme.nightActive?.(), () => setSetting('display.nightShift', night === 'off' ? 'on' : 'off'))),
      h('div', { class: 'cc-tile wide' }, h('span', { class: 'cc-label' }, 'Дисплей'),
        sliderEl({ min: 30, max: 100, value: s.get('display.brightness'), iconL: 'sun-dim', iconR: 'sun', label: 'Яркость', onInput: (v) => s.set('display.brightness', v) })),
      h('div', { class: 'cc-tile wide' }, h('span', { class: 'cc-label' }, 'Звук'),
        sliderEl({ min: 0, max: 100, value: s.get('sound.muted') ? 0 : s.get('sound.volume'), iconL: 'volume-1', iconR: 'volume-2', label: 'Громкость', onInput: (v) => { s.set('sound.volume', v); if (s.get('sound.muted')) s.set('sound.muted', false); sys.sound.apply(); }, onChange: () => s.get('sound.feedback') && sys.sound.play('volume') })),
      media ? h('div', { class: 'cc-tile wide cc-np' }, h('div', { class: 'np-art', html: svgSym('music') }), h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', { class: 'ellipsis', style: { display: 'block' } }, media.dataset.title || decodeURIComponent(basename(media.currentSrc || '')) || 'Медиа'), h('span', { class: 'small muted' }, media.paused ? 'Пауза' : 'Воспроизводится')),
        h('button', { class: 'tb', 'aria-label': media.paused ? 'Играть' : 'Пауза', html: svgSym(media.paused ? 'play' : 'pause'), onclick: () => { media.paused ? media.play() : media.pause(); setTimeout(render, 50); } })) : null,
      h('div', { class: 'cc-quick' },
        quick('keep', sys.power.wake ? 'coffee' : 'coffee', sys.power.wake ? 'Не гаснет' : 'Не гасить', () => setSetting('power.keepAwake', !s.get('power.keepAwake')).then(() => setTimeout(render, 200)), sys.power.wake),
        quick('shot', 'camera', 'Снимок', () => { closePanel(); sys.apps.launch('screenshot'); }),
        quick('lock', 'lock', 'Блокировка', () => { closePanel(); sys.shell.lock(); }),
        quick('fs', document.fullscreenElement ? 'minimize' : 'maximize', document.fullscreenElement ? 'Выйти' : 'Весь экран', () => { closePanel(); sys.shell.toggleFullscreen(); }),
        quick('calc', 'calculator', 'Калькулятор', () => { closePanel(); sys.apps.launch('calculator'); }),
        quick('timer', 'timer', 'Таймер', () => { closePanel(); sys.apps.launch('clock', { tab: 'timer' }); }),
        quick('saver', 'leaf', sys.power.mode === 'saver' ? 'Экономия вкл.' : 'Экономия', () => setSetting('power.mode', s.get('power.mode') === 'saver' ? 'balanced' : 'saver').then(render), sys.power.mode === 'saver'),
        quick('more', 'settings', 'Настройки', () => { closePanel(); sys.apps.launch('settings'); })),
    );
  };
  const quick = (id, icon, label, fn, on) => h('button', { class: 'cc-q', style: on ? { background: 'var(--accent)', color: 'var(--accent-fg)' } : null, onclick: fn }, sym(icon), h('span', {}, label));
  render();
  const offs = ['setting', 'dnd', 'wakelock', 'power', 'net'].map((t) => sys.bus.on(t, () => current?.id === 'cc' && !el.querySelector(':active') && render()));
  openPanel('cc', el, { onClose: () => offs.forEach((f) => f()) });
});

// ---------------------------------------------------------------- Notification Center & banners
export function noteEl(n, { onClose, compact } = {}) {
  const time = fmtDate(n.t, { relative: true });
  const el = h('div', { class: ['note', !n.read && compact && 'unread'], role: 'status' },
    h('div', { class: 'n-ico', html: iconFor(n) }),
    h('div', { class: 'n-main' },
      h('div', { class: 'n-top' }, h('span', { class: 'n-title' }, n.title || sys.apps.get(n.app)?.name || 'Nimbus'), h('span', { class: 'n-time' }, time)),
      n.body ? h('div', { class: 'n-body' }, n.body) : null,
      n.actions?.length ? h('div', { class: 'n-actions' }, n.actions.map((a) => h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); a.run?.(); sys.bus.emit('notify:action', { id: n.id, action: a.id }); onClose?.(); } }, a.label))) : null),
    h('button', { class: 'n-x', 'aria-label': 'Закрыть', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); onClose?.(); } }));
  el.addEventListener('click', () => { onClose?.(true); if (n.onClick) n.onClick(); else if (n.open) sys.apps.open(n.open).catch(() => {}); else if (sys.apps.get(n.app) && n.app !== 'system') sys.apps.launch(n.app, n.args || {}).catch(() => {}); });
  hydrateIcons(el);
  return el;
}

export function initBanners() {
  const box = h('div', { id: 'banners', 'aria-live': 'polite' });
  document.getElementById('os').append(box);
  sys.bus.on('notify:show', (n) => {
    if (sys.shell.locked && sys.settings.get('notify.previews') !== 'always') n = { ...n, body: '' };
    if (sys.shell.locked && sys.settings.get('notify.previews') === 'never') return;
    let timer;
    const close = () => { clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    const el = noteEl(n, { onClose: close });
    box.prepend(el);
    while (box.children.length > 4) box.lastChild.remove();
    const arm = () => { if (n.timeout > 0 && !n.urgent) timer = setTimeout(close, n.timeout); };
    el.addEventListener('pointerenter', () => clearTimeout(timer));
    el.addEventListener('pointerleave', arm);
    // swipe right to dismiss (touch)
    let x0 = null;
    el.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    el.addEventListener('pointermove', (e) => { if (x0 != null && e.clientX - x0 > 10) el.style.transform = `translateX(${e.clientX - x0}px)`; });
    el.addEventListener('pointerup', (e) => { if (x0 != null && e.clientX - x0 > 80) { el.addEventListener('click', (x) => x.stopImmediatePropagation(), { capture: true, once: true }); close(); } else el.style.transform = ''; x0 = null; });
    arm();
  });
  sys.bus.on('flash', () => { const f = document.getElementById('flash'); if (!f) return; f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); });
}

export const notificationCenter = toggle('nc', () => {
  const list = h('div', { class: 'nc-list' });
  const el = h('div', { id: 'nc', class: 'panel', role: 'dialog', 'aria-label': 'Центр уведомлений' });
  const d = new Date();
  const widgets = h('div', { class: 'nc-widgets' });
  const renderWidgets = async () => {
    const events = (await kv.get('calendar.' + sys.users.current.name, [])).filter((e) => new Date(e.start).toDateString() === d.toDateString()).sort((a, b) => new Date(a.start) - new Date(b.start));
    const clocks = sys.settings.get('time.worldClocks').slice(0, 2);
    const usage = (await sys.fs.usage().catch(() => []))[0];
    const b = sys.power.batteryInfo();
    const alarms = sys.notify.scheduled.filter((x) => x.alarm).sort((a, z) => a.at - z.at)[0];
    fill(widgets,
      h('div', { class: 'nc-w', style: { gridColumn: '1 / -1', cursor: 'pointer' }, onclick: () => { closePanel(); sys.apps.launch('calendar'); } }, h('span', { class: 'xs muted' }, 'СЕГОДНЯ'),
        events.length ? events.slice(0, 3).map((e) => h('div', { class: 'row-flex', style: { gap: '6px', marginTop: '4px' } }, h('i', { style: { width: '3px', alignSelf: 'stretch', borderRadius: '2px', background: e.color || 'var(--accent)' } }), h('span', { class: 'grow ellipsis' }, e.title), h('span', { class: 'xs muted num' }, e.allDay ? 'весь день' : new Date(e.start).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })))) : h('div', { class: 'small muted', style: { marginTop: '4px' } }, 'Событий нет')),
      ...clocks.map((tz) => h('div', { class: 'nc-w' }, h('span', { class: 'xs muted ellipsis', style: { display: 'block' } }, tz.split('/').pop().replace(/_/g, ' ')), h('b', { class: 'num' }, new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: tz })))),
      usage?.quota ? h('div', { class: 'nc-w' }, h('span', { class: 'xs muted' }, 'Хранилище'), h('b', {}, humanSize(usage.quota - usage.used)), h('span', { class: 'xs muted' }, 'свободно')) : null,
      b ? h('div', { class: 'nc-w' }, h('span', { class: 'xs muted' }, 'Аккумулятор'), h('b', {}, Math.round(b.level * 100) + ' %'), h('span', { class: 'xs muted' }, b.charging ? 'заряжается' : 'от батареи')) : null,
      alarms ? h('div', { class: 'nc-w' }, h('span', { class: 'xs muted' }, 'Будильник'), h('b', { class: 'num' }, new Date(alarms.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })), h('span', { class: 'xs muted ellipsis' }, alarms.title)) : null);
  };
  const render = () => {
    const items = sys.notify.history;
    const groups = new Map();
    for (const n of items) { if (!groups.has(n.app)) groups.set(n.app, []); groups.get(n.app).push(n); }
    fill(list, ...(items.length ? [...groups].flatMap(([app, ns]) => [
      h('div', { class: 'row-flex', style: { padding: '6px 4px 0' } }, h('b', { class: 'small grow' }, sys.apps.get(app)?.name || (app === 'system' ? 'Система' : app)), h('button', { class: 'btn sm plain', onclick: () => sys.notify.clear(app) }, 'Очистить')),
      ...ns.slice(0, 20).map((n) => noteEl(n, { compact: true, onClose: (opened) => { if (opened) closePanel(); else sys.notify.dismiss(n.id); } })),
    ]) : [h('div', { class: 'empty', style: { padding: '30px 0' } }, sym('bell-off', 'xl'), h('div', {}, 'Нет уведомлений'))]));
  };
  el.append(
    h('div', { class: 'nc-head' }, h('h3', {}, 'Уведомления'),
      h('button', { class: ['tb', sys.notify.dndActive() && 'on'], 'data-tip': 'Не беспокоить', html: svgSym('moon'), onclick: (e) => { const on = !sys.notify.dndActive(); if (!on) sys.notify.setFocus(null); setSetting('notify.dnd', on); e.currentTarget.classList.toggle('on', on); } }),
      h('button', { class: 'tb', 'data-tip': 'Настройки уведомлений', html: svgSym('settings'), onclick: () => { closePanel(); sys.apps.launch('settings', { pane: 'notifications' }); } }),
      h('button', { class: 'btn sm', onclick: () => sys.notify.clear() }, 'Очистить всё')),
    h('div', { class: 'nc-date' }, h('span', { class: 'muted' }, d.toLocaleDateString('ru-RU', { weekday: 'long' })), h('b', {}, d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }))),
    widgets, list);
  render(); renderWidgets();
  const off = sys.bus.on('notify', () => render());
  openPanel('nc', el, { onClose: () => { off(); sys.notify.markRead(); } });
});

// ---------------------------------------------------------------- Launchpad
const CATS = { all: 'Все', system: 'Система', productivity: 'Работа', internet: 'Интернет', media: 'Медиа', utilities: 'Утилиты', developer: 'Разработка', games: 'Игры', education: 'Обучение', other: 'Другие' };
export const launchpad = toggle('launchpad', () => {
  let cat = 'all', q = '';
  const grid = h('div', { class: 'lp-grid' });
  const input = h('input', { class: 'field', type: 'search', placeholder: 'Поиск приложений', 'aria-label': 'Поиск приложений', autocomplete: 'off' });
  const cats = h('div', { class: 'lp-cats' });
  const el = h('div', { id: 'launchpad', role: 'dialog', 'aria-label': 'Все приложения' }, h('label', { class: 'search' }, sym('search'), input), cats, grid);
  const render = () => {
    const all = sys.apps.all();
    const present = new Set(all.map((a) => a.category || 'other'));
    cats.replaceChildren(...Object.entries(CATS).filter(([k]) => k === 'all' || present.has(k)).map(([k, v]) => h('button', { class: cat === k && 'on', onclick: () => { cat = k; render(); } }, v)));
    const list = all.filter((a) => (cat === 'all' || (a.category || 'other') === cat) && (!q || a.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    grid.replaceChildren(...list.map((a) => {
      const b = h('button', { class: 'lp-app', dataset: { app: a.id }, onclick: () => { closePanel(); sys.apps.launch(a.id).catch((x) => sys.shell.toastError(x)); } }, h('div', { class: 'lp-ico', html: appIcon(a.icon) }), h('span', {}, a.name));
      b.addEventListener('contextmenu', (e) => {
        const pinned = sys.settings.get('dock.pinned');
        contextMenu(e, [
          { label: 'Открыть', action: () => { closePanel(); sys.apps.launch(a.id); } },
          { label: pinned.includes(a.id) ? 'Убрать из Dock' : 'Оставить в Dock', action: () => setSetting('dock.pinned', pinned.includes(a.id) ? pinned.filter((x) => x !== a.id) : [...pinned, a.id]) },
          { label: 'О приложении', action: () => { closePanel(); sys.apps.launch('appstore', { app: a.id }); } },
          { divider: true },
          { label: 'Удалить…', danger: true, hidden: a.builtin && !a.removable, action: async () => { try { await sys.apps.uninstall(a.id); render(); } catch (x) { sys.shell.toastError(x); } } },
        ]);
      });
      return b;
    }));
    if (!list.length) grid.append(h('div', { style: { color: '#fff', gridColumn: '1/-1', textAlign: 'center', opacity: 0.8 } }, 'Ничего не найдено'));
    hydrateIcons(grid);
  };
  input.addEventListener('input', () => { q = input.value.trim().toLowerCase(); render(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') grid.querySelector('.lp-app')?.click(); });
  el.addEventListener('click', (e) => { if (e.target === el || e.target === grid) closePanel(); });
  render();
  openPanel('launchpad', el, { outside: false });
  if (matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 30);
});

// ---------------------------------------------------------------- clipboard history
export const clipboardHistory = toggle('cliphist', () => {
  const target = document.activeElement;
  const list = h('div', { class: 'ch-list' });
  const el = h('div', { id: 'cliphist', class: 'panel', role: 'dialog', 'aria-label': 'История буфера обмена' },
    h('div', { class: 'row-flex' }, h('b', { class: 'grow' }, 'Буфер обмена'), h('button', { class: 'btn sm plain', onclick: () => { sys.clipboard.clearHistory(); render(); } }, 'Очистить')), list);
  const render = () => {
    const items = sys.clipboard.history;
    if (!sys.settings.get('privacy.clipboardHistory')) return list.replaceChildren(h('div', { class: 'small muted' }, 'История буфера обмена выключена в настройках конфиденциальности.'));
    list.replaceChildren(...(items.length ? items.map((it) => h('button', { class: 'ch-item', onclick: async () => {
      closePanel();
      if (it.type === 'files') { sys.clipboard.setFiles(it.paths, 'copy'); return; }
      await sys.clipboard.copyText(it.text);
      if (target && (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && /text|search|url|email/.test(target.type)) || target.isContentEditable)) {
        target.focus();
        if (!document.execCommand?.('insertText', false, it.text)) { const s = target.selectionStart ?? target.value.length; target.setRangeText?.(it.text, s, target.selectionEnd ?? s, 'end'); target.dispatchEvent(new Event('input', { bubbles: true })); }
      }
    } }, it.type === 'files' ? `📁 ${it.paths.map(basename).join(', ')}` : it.text.slice(0, 400))) : [h('div', { class: 'small muted' }, 'Скопируйте что-нибудь — оно появится здесь.')]));
  };
  render();
  openPanel('cliphist', el);
});

// ---------------------------------------------------------------- HUD and screensaver
let hudT;
export function hud(icon, frac, label) {
  let el = document.getElementById('hud');
  if (!el) { el = h('div', { id: 'hud', role: 'status' }); document.body.append(el); }
  fill(el, sym(icon), frac != null ? h('div', { class: 'progress' }, h('i', { style: { width: Math.round(frac * 100) + '%' } })) : null, label ? h('span', { class: 'small' }, label) : null);
  el.classList.add('on');
  clearTimeout(hudT); hudT = setTimeout(() => el.classList.remove('on'), 1300);
}

export function initScreensaver() {
  let el = null, t = null;
  const stop = () => {
    if (!el) return;
    clearInterval(t); el.remove(); el = null; sys.power.screensaver = false;
    if (sys.settings.get('security.requirePasswordWake') && sys.users.current && !sys.shell.locked) sys.shell.lock('wake');
  };
  sys.bus.on('screensaver', (on) => {
    if (!on || el) return;
    const time = h('div', { class: 'ss-time' }), date = h('div', { class: 'ss-date' });
    el = h('div', { id: 'screensaver', 'aria-hidden': 'true' }, h('div', { class: 'ss-drift' }, time, date));
    const tick = () => { const d = new Date(); time.textContent = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); date.textContent = d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }); };
    tick(); t = setInterval(tick, 5000);
    document.body.append(el);
    setTimeout(() => { el?.addEventListener('pointerdown', stop, { once: true }); }, 400);
  });
  sys.bus.on('wake', stop);
}

export const isOpen = (id) => current?.id === id;
