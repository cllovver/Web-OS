// Settings: every pane changes something real. Where a browser cannot reach the hardware, the pane says so
// and offers the closest real alternative.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, fmtDate, fill, rect } from '../ui/dom.js';
import { row, group, bind, setSetting, limitNote, tipNote, switchEl, sliderEl, segEl, selectEl, searchField, dialog, formDialog, confirmBox, prompt, menu, progressBar } from '../ui/components.js';
import { appIcon, hydrateIcons, LOGO } from '../ui/icons.js';
import { SETTINGS_PANES } from '../core/registry.js';
import { ACCENTS, WALLPAPERS } from '../core/theme.js';
import { POWER_MODES } from '../core/power.js';
import { SOUND_NAMES } from '../core/sound.js';
import { PERMS } from '../core/perms.js';
import { ACTIONS, comboOf, pretty } from '../core/shortcuts.js';
import { ROLES, passwordStrength } from '../core/users.js';
import { kv } from '../core/kv.js';
import { humanSize, countWord, debounce, join, basename, duration } from '../core/util.js';
import { kindOf } from '../filetypes.js';
import { avatarEl } from '../shell/menubar.js';

const S = () => sys.settings;
// A row bound to a setting, built from its schema type.
function srow(key, label, { desc, labels, format, control, live } = {}) {
  const d = S().def(key);
  let c = control;
  if (!c) {
    if (d.type === 'bool') c = bind.switch(key, { 'aria-label': label });
    else if (d.type === 'enum') c = d.options.length <= 3 && labels ? bind.seg(key, d.options.map((o) => [o, labels[o] ?? o])) : bind.select(key, d.options.map((o) => [o, labels?.[o] ?? o]));
    else if (d.type === 'int' || d.type === 'number') c = bind.slider(key, { format: format || ((v) => String(v)), live, label });
    else c = bind.text(key, { 'aria-label': label });
  }
  const r = row(label, c, { desc });
  if (d.admin && !sys.users.isElevated()) r.querySelector('.lbl').append(h('span', { class: 'desc row-flex', style: { color: 'var(--warn)', gap: '4px' } }, sym('lock', 'sm'), 'требует пароль администратора'));
  return r;
}
const btn = (label, fn, cls = '') => h('button', { class: 'btn ' + cls, onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(b); } catch (x) { sys.shell.toastError(x); } finally { b.disabled = false; } } }, label);
const kvRow = (k, v) => row(k, h('span', { class: 'val selectable' }, v ?? '—'));
const yes = (v) => (v ? 'Да' : 'Нет');
const minutes = (v) => (v ? `${v} мин` : 'Никогда');
const CORNERS = { none: '—', mission: 'Mission Control', desktop: 'Рабочий стол', launchpad: 'Все приложения', notifications: 'Центр уведомлений', lock: 'Заблокировать экран', screensaver: 'Заставка', spotlight: 'Spotlight' };
const download = (blob, name) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); };

// ---------------------------------------------------------------- panes
const PANES = {
  async accounts(ctx) {
    const me = sys.users.current, admin = sys.users.isAdmin();
    const raw = sys.users.raw(me.name);
    const head = h('div', { class: 'st-user' }, avatarEl(me, 'lg'), h('div', { class: 'col-flex', style: { gap: '2px' } }, h('b', { class: 'st-big' }, me.fullName), h('span', { class: 'muted' }, `${me.name} · ${ROLES[me.role]}${raw.server ? ' · учётная запись сервера' : ''}`)));
    const colors = ['#6366f1', '#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#40c8e0', '#8e8e93'];
    const avatar = h('div', { class: 'swatches' }, colors.map((c) => h('button', { class: ['swatch', me.avatar?.color === c && 'on'], style: { '--c': c }, 'aria-label': c, onclick: () => sys.users.update(me.name, { avatar: { ...me.avatar, color: c } }).then(ctx.rerender) })),
      h('button', { class: 'btn sm', onclick: async () => { const v = await prompt('Эмодзи для аватара', { value: me.avatar?.emoji || '', placeholder: '🙂' }); if (v != null) { await sys.users.update(me.name, { avatar: { ...me.avatar, emoji: [...v.trim()].slice(0, 2).join('') || undefined } }); ctx.rerender(); } } }, 'Эмодзи…'),
      h('button', { class: 'btn sm', onclick: async () => { const p = await pickImage(); if (p) { await sys.users.update(me.name, { avatar: { ...me.avatar, image: p } }); ctx.rerender(); } } }, 'Фото…'),
      me.avatar?.image ? h('button', { class: 'btn sm plain', onclick: async () => { await sys.users.update(me.name, { avatar: { ...me.avatar, image: undefined } }); ctx.rerender(); } }, 'Убрать фото') : null);
    const users = sys.users.accounts;
    const history = (await kv.get('auth.history', [])).filter((x) => admin || x.user === me.name).slice(0, 12);
    return [
      head,
      group('Профиль', [
        row('Полное имя', (() => { const i = h('input', { class: 'field', value: me.fullName }); i.addEventListener('change', () => sys.users.update(me.name, { fullName: i.value.trim() || me.name }).then(ctx.rerender).catch(sys.shell.toastError)); return i; })()),
        row('Аватар', avatar, { stack: true }),
        row('Пароль', btn('Изменить пароль…', () => changePassword(me.name, true)), { desc: raw.server ? 'Пароль сервера Nimbus: после смены все сеансы завершатся.' : 'Хранится только хеш PBKDF2-SHA256 (310 000 итераций).' }),
        !raw.server ? row('Подсказка к паролю', (() => { const i = h('input', { class: 'field', value: raw.hint || '', placeholder: 'Необязательно' }); i.addEventListener('change', () => sys.users.update(me.name, { hint: i.value })); return i; })(), { desc: 'Показывается после трёх неудачных попыток, если это разрешено.' }) : null,
      ]),
      group('Пользователи этого компьютера', [
        ...users.map((a) => row(h('span', { class: 'row-flex' }, avatarEl(sys.users.public(a), 'sm'), h('span', {}, a.fullName || a.name), a.disabled ? h('span', { class: 'badge warn' }, 'отключён') : null, a.name === me.name ? h('span', { class: 'badge accent' }, 'вы') : null),
          h('div', { class: 'btn-row' }, h('span', { class: 'small muted' }, ROLES[a.role]), admin || sys.users.isElevated() ? h('button', { class: 'tb', 'aria-label': 'Действия', html: svgSym('ellipsis'), onclick: (e) => menu(userMenu(a, ctx), below(e.currentTarget)) }) : null),
          { desc: `${a.name}${a.lastLogin ? ' · последний вход ' + fmtDate(a.lastLogin) : ''}` })),
        row('', btn('Добавить пользователя…', () => addUser(ctx), 'primary')),
      ], 'Администраторы могут устанавливать программы и менять системные параметры. Обычные пользователи — только свои. Гость входит без пароля, его файлы удаляются при выходе.'),
      history.length ? group('История входов', history.map((x) => row(`${x.user}`, h('span', { class: ['badge', x.ok ? 'ok' : 'danger'] }, x.ok ? 'успешно' : 'неверный пароль'), { desc: fmtDate(x.t) }))) : null,
    ];
  },

  async network(ctx) {
    const st = sys.net.state();
    const hosts = await sys.fs.readText('/etc/hosts', { sys: true }).catch(() => '');
    const hostsEl = h('textarea', { class: 'field mono', rows: 6, spellcheck: 'false' }, hosts);
    const dnsOut = h('pre', { class: 'st-out' });
    const pingOut = h('pre', { class: 'st-out' });
    const dnsIn = h('input', { class: 'field', placeholder: 'example.com', value: 'example.com' });
    const pingIn = h('input', { class: 'field', placeholder: 'example.com', value: 'example.com' });
    const speed = h('div', { class: 'small muted' }, 'Измеряет задержку и скорость до сервера, с которого загружен Nimbus.');
    return [
      group('Состояние', [
        row('Подключение', h('span', { class: ['badge', st.online ? 'ok' : 'danger'] }, st.airplane ? 'Авиарежим Nimbus' : st.online ? 'Подключено' : 'Нет сети'), { icon: 'wifi', color: '#0a84ff' }),
        kvRow('Тип соединения (оценка браузера)', st.type || st.effectiveType?.toUpperCase()),
        kvRow('Пропускная способность (оценка)', st.downlink != null ? st.downlink + ' Мбит/с' : null),
        kvRow('Задержка (оценка)', st.rtt != null ? st.rtt + ' мс' : null),
        row('Проверка скорости', btn('Запустить', async () => { speed.textContent = 'Измеряю…'; const r = await sys.net.speedTest(); speed.textContent = `Задержка ${r.latency.toFixed(0)} мс, разброс ${r.jitter.toFixed(0)} мс, загрузка ${r.mbps.toFixed(1)} Мбит/с (${humanSize(r.bytes)} с ${r.server})`; }), { desc: speed }),
      ]),
      limitNote('Браузер не может искать сети Wi-Fi, подключаться к ним или менять IP-адрес — это делается в настройках устройства. Здесь — сетевые функции самого Nimbus: авиарежим, сетевой экран, прокси, DNS и hosts.'),
      group('Доступ в интернет', [
        srow('net.offline', 'Авиарежим Nimbus', { desc: 'Запрещает все сетевые запросы Браузера, App Store, Терминала и приложений.' }),
        srow('net.firewall', 'Сетевой экран', { desc: 'Сторонние приложения получают доступ в сеть только с вашего разрешения.' }),
        srow('net.proxyEnabled', 'Прокси для запросов', { desc: 'Адрес, к которому дописывается URL запроса (например, ваш CORS-прокси).' }),
        srow('net.proxy', 'Адрес прокси'),
        srow('net.doh', 'DNS через HTTPS', { labels: { cloudflare: 'Cloudflare', google: 'Google' } }),
      ]),
      group('Разрешения приложений на сеть', sys.perms.table('network').filter((x) => !x.app.builtin).map((x) => row(x.app.name, selectEl([['granted', 'Разрешено'], ['denied', 'Запрещено'], ['ask', 'Спрашивать']], x.state, (v) => sys.perms.set(x.app.id, 'network', v)))).concat(sys.perms.table('network').some((x) => !x.app.builtin) ? [] : [row('Сторонних приложений с доступом к сети нет', null)])),
      group('Файл hosts (/etc/hosts)', [row('', h('div', { class: 'col-flex', style: { width: '100%' } }, hostsEl, h('div', { class: 'btn-row' }, btn('Сохранить', () => sys.users.withAdmin(() => sys.fs.writeText('/etc/hosts', hostsEl.value), 'Изменение /etc/hosts').then(() => sys.notify.post({ app: 'settings', title: 'Файл hosts сохранён', transient: true, sound: false }))), h('span', { class: 'xs muted' }, 'Короткие имена для адресной строки Браузера и curl.'))), { stack: true })]),
      group('Диагностика', [
        row('DNS-запрос', h('div', { class: 'row-flex' }, dnsIn, btn('Найти', async () => { dnsOut.textContent = '…'; const r = await sys.net.dns(dnsIn.value.trim()); dnsOut.textContent = (r.Answer || []).map((a) => `${a.name}  ${a.TTL}с  ${a.data}`).join('\n') || 'Нет записей (код ' + r.Status + ')'; }))),
        row('', dnsOut, { stack: true }),
        row('Ping (HTTP)', h('div', { class: 'row-flex' }, pingIn, btn('Проверить', async () => { pingOut.textContent = ''; await sys.net.ping(pingIn.value.trim(), 4, (i, ms) => { pingOut.textContent += ms == null ? `#${i + 1}: нет ответа\n` : `#${i + 1}: ${ms.toFixed(0)} мс\n`; }); })), { desc: 'ICMP недоступен в браузере; измеряется время HTTP-запроса.' }),
        row('', pingOut, { stack: true }),
      ]),
      group('Последние запросы', sys.net.log.slice(0, 10).map((x) => row(h('span', { class: 'ellipsis', style: { maxWidth: '360px', display: 'block' } }, x.url), h('span', { class: ['badge', x.status && x.status < 400 ? 'ok' : 'danger'] }, x.status || 'ошибка'), { desc: `${x.app} · ${x.ms.toFixed(0)} мс` })).concat(sys.net.log.length ? [] : [row('Запросов пока не было', null)])),
    ];
  },

  async bluetooth(ctx) {
    const sup = sys.devices.support();
    const media = await sys.devices.media().catch(() => []);
    const inp = sys.devices.input();
    const label = { audioinput: 'Микрофон', audiooutput: 'Динамики', videoinput: 'Камера' };
    const pair = (kind, name) => row(name, sup[kind] ? btn('Подключить…', async () => { const d = await sys.devices.pair(kind); if (d) sys.notify.post({ app: 'settings', title: 'Устройство подключено', body: d.name, transient: true }); ctx.rerender(); }) : h('span', { class: 'badge' }, 'Недоступно'));
    return [
      group('Подключение устройств', [pair('bluetooth', 'Bluetooth'), pair('hid', 'Устройства ввода (HID)'), pair('usb', 'USB'), pair('serial', 'Последовательный порт')]),
      !sup.bluetooth ? limitNote('Этот браузер не даёт сайтам доступа к Bluetooth, USB и HID (Safari на iPad их не поддерживает). Наушники, клавиатуры и мыши подключаются в настройках устройства — после этого Nimbus сразу начинает ими пользоваться.') : tipNote('Подключение через браузер даёт доступ к устройству только Nimbus и только пока открыта страница.'),
      sys.devices.paired.length ? group('Подключено в этом сеансе', sys.devices.paired.map((d) => row(d.name, h('span', { class: 'badge accent' }, d.kind)))) : null,
      group('Камеры, микрофоны и динамики', (media.length ? media.map((d) => row(d.label || `${label[d.kind] || d.kind} (название скрыто)`, h('span', { class: 'small muted' }, label[d.kind] || d.kind))) : [row('Устройств не найдено или браузер их не показывает', null)])
        .concat([row('Названия устройств', btn('Показать', () => sys.devices.unlockLabels('audio').then(ctx.rerender)), { desc: 'Браузер показывает названия только после разрешения на микрофон.' })])),
      group('Ввод', [kvRow('Сенсорный экран', inp.touch ? `да, до ${inp.touch} касаний` : 'нет'), kvRow('Точный указатель (мышь/трекпад)', yes(inp.fine)), kvRow('Клавиатура', inp.keyboardSeen ? 'используется' : 'не обнаружена (нажмите любую клавишу)'), kvRow('Типы указателей в этом сеансе', inp.pointerTypes.join(', ') || '—')]),
      group('Игровые контроллеры', sys.devices.pads().length ? sys.devices.pads().map((p) => row(p.id, h('span', { class: 'small muted' }, `${p.buttons} кнопок, ${p.axes} осей`))) : [row('Подключите контроллер и нажмите на нём кнопку', null)]),
    ];
  },

  async notifications(ctx) {
    const apps = sys.apps.all().filter((a) => a.id !== 'controlcenter');
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    return [
      group('', [
        srow('notify.dnd', 'Не беспокоить', { desc: 'Баннеры и звуки отключены, уведомления копятся в Центре уведомлений. Будильники звучат всегда.' }),
        srow('notify.previews', 'Показывать текст', { labels: { always: 'Всегда', unlocked: 'Без блокировки', never: 'Никогда' } }),
        srow('notify.bannerSeconds', 'Длительность баннера', { format: (v) => v + ' с' }),
        srow('notify.sound', 'Звук уведомлений'),
        row('Уведомления устройства', perm === 'granted' ? h('span', { class: 'badge ok' }, 'Разрешены') : perm === 'unsupported' ? h('span', { class: 'badge' }, 'Не поддерживаются') : btn('Разрешить…', () => sys.notify.requestDevicePermission().then(ctx.rerender)), { desc: 'Когда вкладка Nimbus в фоне, уведомления придут как системные. На iPad — только для Nimbus, добавленного на экран «Домой».' }),
        row('Проверка', btn('Отправить тестовое', () => sys.notify.post({ app: 'settings', title: 'Тестовое уведомление', body: 'Так выглядят уведомления Nimbus.', icon: 'bell' }))),
      ]),
      group('Уведомления приложений', apps.map((a) => { const r = sys.notify.rules(a.id); return row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(a.icon) }), a.name), h('div', { class: 'row-flex' },
        h('label', { class: 'row-flex xs muted' }, 'баннеры', switchEl(r.banner, (v) => sys.notify.setRule(a.id, { banner: v }))), h('label', { class: 'row-flex xs muted' }, 'звук', switchEl(r.sound, (v) => sys.notify.setRule(a.id, { sound: v }))), switchEl(r.allow, (v) => sys.notify.setRule(a.id, { allow: v }), { 'aria-label': 'Разрешить уведомления ' + a.name }))); })),
    ];
  },

  async sound(ctx) {
    const sup = sys.devices.support();
    const media = await sys.devices.media().catch(() => []);
    const outs = media.filter((d) => d.kind === 'audiooutput'), ins = media.filter((d) => d.kind === 'audioinput');
    const meter = progressBar(0);
    let stream = null, raf = 0;
    ctx.cleanup.push(() => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); });
    const test = async (b) => {
      if (stream) { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); stream = null; meter.set(0); b.textContent = 'Проверить микрофон'; return; }
      if (!(await sys.perms.request('settings', 'microphone'))) return;
      const dev = S().get('sound.input');
      stream = await navigator.mediaDevices.getUserMedia({ audio: dev !== 'default' ? { deviceId: { exact: dev } } : true });
      const ac = sys.sound.audio(), an = ac.createAnalyser(); an.fftSize = 512;
      ac.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const loop = () => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); meter.set(Math.min(1, m / 90)); raf = requestAnimationFrame(loop); };
      loop(); b.textContent = 'Остановить';
    };
    return [
      group('Вывод', [
        row('Громкость', sliderEl({ min: 0, max: 100, value: S().get('sound.volume'), iconL: 'volume-1', iconR: 'volume-2', label: 'Громкость', onInput: (v) => { S().set('sound.volume', v); sys.sound.apply(); }, onChange: () => S().get('sound.feedback') && sys.sound.play('volume') })),
        srow('sound.muted', 'Без звука'),
        row('Баланс', bind.slider('sound.balance', { live: true, format: (v) => (v === 0 ? 'центр' : v < 0 ? 'Л ' + Math.round(-v * 100) + '%' : 'П ' + Math.round(v * 100) + '%') })),
        row('Устройство вывода', sup.sinkId ? selectEl([['default', 'По умолчанию'], ...outs.filter((d) => d.id !== 'default').map((d) => [d.id, d.label || 'Устройство'])], S().get('sound.output'), (v) => sys.sound.setOutput(v)) : h('span', { class: 'small muted' }, 'Системное'), { desc: sup.sinkId ? null : 'Этот браузер не умеет выбирать устройство вывода — звук идёт туда, куда направляет система.' }),
      ]),
      limitNote('Громкость устройства браузеру недоступна. Ползунок управляет общей громкостью Nimbus: системными звуками, Плеером, Браузером и приложениями.'),
      group('Сигналы', [
        row('Звук предупреждения', h('div', { class: 'row-flex' }, bind.select('sound.alert', Object.entries(SOUND_NAMES)), h('button', { class: 'tb', 'aria-label': 'Прослушать', html: svgSym('play'), onclick: () => sys.sound.preview(S().get('sound.alert')) }))),
        srow('sound.alertVolume', 'Громкость сигналов', { format: (v) => v + ' %' }),
        srow('sound.systemSounds', 'Звуки интерфейса', { desc: 'Корзина, снимок экрана, блокировка.' }),
        srow('sound.startup', 'Звук при входе'),
        srow('sound.feedback', 'Щелчок при изменении громкости'),
      ]),
      group('Ввод', [
        row('Микрофон', selectEl([['default', 'По умолчанию'], ...ins.filter((d) => d.id !== 'default').map((d) => [d.id, d.label || 'Микрофон'])], S().get('sound.input'), (v) => setSetting('sound.input', v))),
        row('Уровень сигнала', h('div', { class: 'row-flex', style: { minWidth: '260px' } }, meter, btn('Проверить микрофон', test))),
      ]),
    ];
  },

  async focus(ctx) {
    const f = sys.notify.focus;
    return [
      group('Фокусирование', [
        row('Сейчас', h('span', { class: ['badge', sys.notify.dndActive() ? 'accent' : ''] }, sys.notify.dndActive() ? (f?.until ? 'до ' + fmtDate(f.until, { timeOnly: true }) : 'включено') : 'выключено')),
        row('Включить на время', h('div', { class: 'btn-row' }, [30, 60, 120].map((m) => h('button', { class: 'btn sm', onclick: () => { sys.notify.setFocus(m); ctx.rerender(); } }, m < 60 ? m + ' мин' : m / 60 + ' ч')), h('button', { class: 'btn sm plain', onclick: () => { sys.notify.setFocus(null); setSetting('notify.dnd', false).then(ctx.rerender); } }, 'Выключить'))),
      ]),
      group('По расписанию', [
        srow('notify.dndSchedule', 'Включать автоматически'),
        row('С', bind.text('notify.dndFrom', { type: 'time' })), row('До', bind.text('notify.dndTo', { type: 'time' })),
      ], 'Например, с 22:00 до 07:00 — уведомления будут приходить молча.'),
    ];
  },

  async personalization(ctx) {
    const cur = S().get('appearance.wallpaper');
    const wps = Object.entries(WALLPAPERS).map(([id, w]) => h('button', { class: ['st-wp', cur === id && 'on'], 'aria-label': w.name, 'data-tip': w.name, onclick: () => setSetting('appearance.wallpaper', id).then(ctx.rerender) }, h('div', { class: 'st-wp-img', style: { background: id === 'dynamic' ? sys.theme.wallpaperCss('dynamic') : (sys.theme.dark ? w.dark : w.light) } }), h('span', { class: 'xs' }, w.name)));
    const custom = h('input', { type: 'color', value: S().get('appearance.accent').startsWith('#') ? S().get('appearance.accent') : sys.theme.accentColor(), 'aria-label': 'Свой цвет' });
    custom.addEventListener('change', () => setSetting('appearance.accent', custom.value).then(ctx.rerender));
    return [
      group('Тема', [
        row('Оформление', h('div', { class: 'st-themes' }, [['light', 'Светлое', 'linear-gradient(135deg,#f5f5f7,#dcdce2)'], ['dark', 'Тёмное', 'linear-gradient(135deg,#3a3a3c,#0b0b0f)'], ['auto', 'Авто', 'linear-gradient(135deg,#f5f5f7 50%,#1c1c1e 50%)']].map(([v, l, bg]) => h('button', { class: S().get('appearance.theme') === v && 'on', onclick: () => setSetting('appearance.theme', v).then(ctx.rerender) }, h('i', { style: { background: bg } }), l))), { stack: true }),
        row('Цвет акцента', h('div', { class: 'swatches' }, Object.entries(ACCENTS).map(([k, [c, n]]) => h('button', { class: ['swatch', S().get('appearance.accent') === k && 'on'], style: { '--c': c }, 'aria-label': n, 'data-tip': n, onclick: () => setSetting('appearance.accent', k).then(ctx.rerender) })), h('label', { class: 'swatch custom', 'data-tip': 'Свой цвет' }, custom)), { stack: true }),
        srow('appearance.transparency', 'Прозрачность и размытие', { desc: 'Выключите, чтобы снизить нагрузку на графику.' }),
        srow('appearance.cornerRadius', 'Скругление окон', { format: (v) => v + ' пт', live: true }),
      ]),
      group('Обои', [
        row('', h('div', { class: 'st-wps' }, wps, h('button', { class: ['st-wp', cur.startsWith('file:') && 'on'], onclick: async () => { const p = await pickImage(); if (p) setSetting('appearance.wallpaper', 'file:' + p).then(ctx.rerender); } }, h('div', { class: 'st-wp-img st-wp-add', html: svgSym('image-plus') }), h('span', { class: 'xs' }, cur.startsWith('file:') ? basename(cur) : 'Своё изображение…'))), { stack: true }),
        srow('appearance.wallpaperFit', 'Размещение', { labels: { cover: 'Заполнить', contain: 'Вписать', center: 'По центру', tile: 'Мозаика' } }),
      ]),
      group('Значки на рабочем столе', [
        srow('appearance.desktopIcons', 'Показывать значки'),
        srow('appearance.iconSize', 'Размер значков', { format: (v) => v + ' пт' }),
        srow('appearance.iconLabels', 'Подписи', { labels: { bottom: 'Снизу', right: 'Справа' } }),
        srow('appearance.iconGrid', 'Выравнивать по сетке'),
      ]),
    ];
  },

  async desktop(ctx) {
    const hc = S().get('wm.hotCorners');
    const corner = (k, label) => row(label, selectEl(Object.entries(CORNERS), hc[k] || 'none', (v) => { const o = S().get('wm.hotCorners'); o[k] = v; setSetting('wm.hotCorners', o); }));
    return [
      group('Dock', [
        srow('dock.size', 'Размер', { format: (v) => v + ' пт', live: true }),
        srow('dock.magnify', 'Увеличение при наведении'),
        srow('dock.magnifySize', 'Размер при увеличении', { format: (v) => v + ' пт' }),
        srow('dock.position', 'Положение', { labels: { bottom: 'Снизу', left: 'Слева', right: 'Справа' } }),
        srow('dock.autohide', 'Автоматически скрывать'),
        srow('dock.showRecents', 'Недавние приложения в Dock'),
        srow('dock.indicators', 'Точки у открытых приложений'),
        srow('dock.bounce', 'Анимация запуска'),
        srow('dock.minimizeEffect', 'Эффект сворачивания', { labels: { genie: 'Джинн', scale: 'Масштаб' } }),
      ]),
      group('Строка меню', [srow('appearance.menubarAutohide', 'Автоматически скрывать строку меню')]),
      group('Активные углы', [corner('tl', 'Левый верхний'), corner('tr', 'Правый верхний'), corner('bl', 'Левый нижний'), corner('br', 'Правый нижний')], 'Подведите указатель мыши в угол экрана — выполнится действие. На сенсорном экране используйте жесты и Dock.'),
    ];
  },

  async multitasking(ctx) {
    return [
      group('Окна', [
        srow('wm.snap', 'Прилипание окон к краям', { desc: 'Перетащите окно к краю или в угол экрана.' }),
        srow('wm.snapLayouts', 'Макеты прикрепления', { desc: 'Наведите на зелёную кнопку окна (или удерживайте её на iPad).' }),
        srow('wm.doubleClickTitle', 'Двойной щелчок по заголовку', { labels: { zoom: 'Развернуть', minimize: 'Свернуть', none: 'Ничего' } }),
        srow('wm.confirmQuit', 'Спрашивать о несохранённых изменениях'),
        srow('wm.restoreSession', 'Восстанавливать окна при входе'),
      ]),
      group('Рабочие столы', [
        srow('wm.switchSpaceOnActivate', 'Переходить на стол приложения при его выборе'),
        row(`Сейчас столов: ${sys.wm.spaces.length}`, h('div', { class: 'btn-row' }, btn('Добавить', () => { sys.wm.addSpace(); ctx.rerender(); }), btn('Удалить последний', () => { sys.wm.removeSpace(sys.wm.spaces.length - 1); ctx.rerender(); }))),
        row('Mission Control', btn('Открыть', () => sys.wm.mission()), { desc: 'F3 или Ctrl+↑. Перетащите окно на миниатюру стола, чтобы перенести его.' }),
      ]),
    ];
  },

  async display(ctx) {
    const d = sys.devices.display();
    const screens = h('div', { class: 'small muted' });
    return [
      group('Масштаб и яркость', [
        row('Масштаб интерфейса', bind.slider('display.scale', { format: (v) => Math.round(v * 100) + ' %' }), { desc: `Логическое разрешение сейчас: ${sys.theme.logicalSize().w} × ${sys.theme.logicalSize().h}` }),
        row('Яркость', bind.slider('display.brightness', { live: true, format: (v) => v + ' %', iconL: 'sun-dim', iconR: 'sun' })),
      ]),
      limitNote('Физическое разрешение, частоту обновления и подсветку экрана браузер менять не может. «Масштаб» меняет размер интерфейса Nimbus (как «Масштабирование» в macOS), а «Яркость» затемняет изображение поверх всего.'),
      group('Night Shift', [
        srow('display.nightShift', 'Режим', { labels: { off: 'Выкл.', on: 'Вкл.', schedule: 'По расписанию' } }),
        srow('display.nightWarmth', 'Теплота цвета', { format: (v) => v + ' %', live: true }),
        row('С', bind.text('display.nightFrom', { type: 'time' })), row('До', bind.text('display.nightTo', { type: 'time' })),
      ]),
      group('Этот дисплей', [
        kvRow('Разрешение экрана', `${d.width} × ${d.height} (×${d.dpr} → ${Math.round(d.width * d.dpr)} × ${Math.round(d.height * d.dpr)} пикселей)`),
        kvRow('Окно браузера', `${d.viewport.w} × ${d.viewport.h}`), kvRow('Глубина цвета', d.depth + ' бит'), kvRow('Широкий цветовой охват (P3)', yes(d.p3)), kvRow('HDR', yes(d.hdr)), kvRow('Ориентация', d.orientation),
        row('Несколько мониторов', 'getScreenDetails' in window ? btn('Найти мониторы', async () => { const s = await sys.devices.screens(); screens.textContent = s.map((x) => `${x.label || 'Монитор'}: ${x.width}×${x.height}${x.primary ? ' (основной)' : ''}`).join('; '); }) : h('span', { class: 'small muted' }, 'Браузер не сообщает'), { desc: screens }),
        srow('display.showFps', 'Счётчик кадров и памяти'),
      ]),
    ];
  },

  async accessibility(ctx) {
    const voices = sys.speech.voices().filter((v) => /ru|en/i.test(v.lang));
    return [
      group('Зрение', [
        srow('a11y.textScale', 'Размер текста', { format: (v) => Math.round(v * 100) + ' %' }),
        srow('a11y.bold', 'Жирный текст'),
        srow('a11y.contrast', 'Повышенная контрастность'),
        srow('a11y.reduceTransparency', 'Уменьшить прозрачность'),
        srow('a11y.colorFilter', 'Цветовой фильтр', { labels: { none: 'Нет', grayscale: 'Оттенки серого', invert: 'Инверсия', protanopia: 'Красный/зелёный (протанопия)', deuteranopia: 'Зелёный/красный (дейтеранопия)', tritanopia: 'Синий/жёлтый (тританопия)' } }),
        srow('a11y.cursorSize', 'Размер указателя', { format: (v) => '×' + v }),
        srow('a11y.focusRing', 'Всегда показывать рамку фокуса'),
      ]),
      group('Движение', [srow('a11y.reduceMotion', 'Уменьшить движение', { labels: { auto: 'Как в системе', on: 'Да', off: 'Нет' } })]),
      group('Слух', [srow('a11y.flashAlerts', 'Вспышка экрана при уведомлении')]),
      group('Речь', [
        srow('a11y.speakNotifications', 'Озвучивать уведомления'),
        row('Голос', selectEl([['', 'По умолчанию'], ...voices.map((v) => [v.name, `${v.name} (${v.lang})`])], S().get('a11y.voice'), (v) => setSetting('a11y.voice', v))),
        srow('a11y.speechRate', 'Скорость речи', { format: (v) => '×' + v }),
        row('Проверка', btn('Произнести пример', () => sys.speech.say('Привет! Это голос Nimbus.')), { desc: 'Выделите текст и нажмите Alt+Esc, чтобы его прослушать.' }),
      ]),
    ];
  },

  async privacy(ctx) {
    const perms = Object.entries(PERMS).map(([k, p]) => {
      const t = sys.perms.table(k);
      return row(p.name, h('span', { class: 'small muted' }, t.length ? countWord(t.length, 'приложение', 'приложения', 'приложений') : 'нет запросов'), { icon: p.icon, color: p.color, onclick: () => permDialog(k) });
    });
    const q = await sys.fs.quarantine();
    return [
      group('Разрешения', perms, 'Встроенные приложения имеют доступ по умолчанию; отозвать его можно здесь. Сторонние приложения спрашивают разрешение при первом обращении.'),
      group('Вход и блокировка', [
        srow('power.lockAfter', 'Блокировать после простоя', { format: minutes }),
        srow('security.requirePasswordWake', 'Пароль после заставки'),
        srow('security.lockoutAttempts', 'Попыток ввода пароля до блокировки', { format: (v) => String(v) }),
        srow('security.lockoutSeconds', 'Начальное время блокировки', { format: (v) => duration(v * 1000), desc: 'Каждая следующая неудача удваивает время (до часа).' }),
        srow('security.passwordHint', 'Показывать подсказку к паролю'),
        srow('security.sudoMinutes', 'Права администратора после ввода пароля', { format: (v) => (v ? v + ' мин' : 'на одно действие') }),
      ]),
      group('Shield', [
        srow('security.shieldRealtime', 'Защита в реальном времени', { desc: 'Каждый сохраняемый файл проверяется; угрозы помещаются в карантин.' }),
        srow('security.shieldStrict', 'Строгий режим', { desc: 'Блокировать и подозрительные файлы (макросы, скрипты в архивах).' }),
        row('Карантин', h('span', { class: 'small muted' }, countWord(q.length, 'объект', 'объекта', 'объектов')), { onclick: () => sys.apps.launch('shield') }),
      ]),
      group('История и данные', [
        srow('privacy.recentItems', 'Запоминать недавние объекты'),
        srow('privacy.clipboardHistory', 'История буфера обмена'),
        srow('privacy.browserHistory', 'История Браузера'),
        srow('privacy.terminalHistory', 'История команд Терминала'),
        srow('privacy.location', 'Службы геолокации', { desc: 'Если выключено, приложения не получат координаты даже с разрешением.' }),
        row('Очистить', h('div', { class: 'btn-row' }, btn('Недавние', () => kv.set('recent.' + sys.users.current.name, [])), btn('Буфер обмена', () => sys.clipboard.clearHistory()), btn('Историю Браузера', () => kv.set('browser.history.' + sys.users.current.name, [])), btn('Историю команд', () => kv.set('terminal.history.' + sys.users.current.name, [])))),
      ]),
    ];
  },

  async power(ctx) {
    const b = sys.power.batteryInfo();
    return [
      group('Режим питания', [
        row('', h('div', { class: 'st-modes' }, Object.entries(POWER_MODES).map(([k, m]) => h('button', { class: S().get('power.mode') === k && 'on', onclick: () => setSetting('power.mode', k).then(ctx.rerender) }, h('b', {}, m.name), h('span', { class: 'xs muted' }, m.desc)))), { stack: true }),
        srow('power.autoSaver', 'Энергосбережение при заряде ниже 20 %'),
      ], sys.power.autoSaver ? 'Сейчас включено автоматическое энергосбережение.' : null),
      group('Экран', [
        srow('power.displayOff', 'Заставка после простоя', { format: minutes }),
        srow('power.lockAfter', 'Блокировка после простоя', { format: minutes }),
        srow('power.keepAwake', 'Не гасить экран', { desc: sys.power.wakeSupported ? 'Использует Screen Wake Lock: экран устройства не погаснет, пока Nimbus открыт.' : 'Браузер не поддерживает Screen Wake Lock.' }),
      ]),
      group('Аккумулятор', b ? [kvRow('Заряд', Math.round(b.level * 100) + ' %'), kvRow('Состояние', b.charging ? 'Заряжается' : 'От батареи'), kvRow(b.charging ? 'До полной зарядки' : 'Осталось', (b.charging ? b.chargingTime : b.dischargingTime) === Infinity ? 'вычисляется' : duration((b.charging ? b.chargingTime : b.dischargingTime) * 1000))]
        : [row('Браузер не сообщает данные об аккумуляторе', null, { desc: 'Safari и Firefox скрывают уровень заряда от сайтов. Смотрите заряд в строке состояния устройства.' })]),
    ];
  },

  async apps(ctx) {
    const all = sys.apps.all({ hidden: true });
    const defaults = S().get('apps.defaults');
    const startup = S().get('apps.startup');
    const extIn = h('input', { class: 'field', placeholder: 'md', style: { width: '80px' } });
    const appSel = selectEl(sys.apps.all().map((a) => [a.id, a.name]), 'textedit', () => {});
    return [
      group('Установленные приложения', all.map((a) => row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(a.icon) }), h('span', {}, a.name), a.builtin ? null : h('span', { class: 'badge' }, 'стороннее'), sys.apps.isHidden(a.id) ? h('span', { class: 'badge warn' }, 'удалено') : null),
        h('div', { class: 'btn-row' }, h('span', { class: 'xs muted' }, 'v' + a.version), h('button', { class: 'tb', 'aria-label': 'Действия', html: svgSym('ellipsis'), onclick: (e) => menu([
          { label: 'Открыть', disabled: sys.apps.isHidden(a.id), action: () => sys.apps.launch(a.id) },
          { label: 'Страница в App Store', action: () => sys.apps.launch('appstore', { app: a.id }) },
          { label: 'Разрешения…', action: () => appPerms(a) },
          { divider: true },
          { label: sys.apps.isHidden(a.id) ? 'Установить снова' : 'Удалить…', danger: !sys.apps.isHidden(a.id), disabled: a.builtin && !a.removable, action: () => (sys.apps.isHidden(a.id) ? sys.apps.install(a) : sys.apps.uninstall(a.id)).then(ctx.rerender).catch(sys.shell.toastError) },
        ], below(e.currentTarget)) })), { desc: a.desc }))),
      group('Программы по умолчанию', [
        ...Object.entries(defaults).map(([e, id]) => row('.' + e, h('div', { class: 'row-flex' }, h('span', { class: 'small' }, sys.apps.get(id)?.name || id), h('button', { class: 'tb', 'aria-label': 'Сбросить', html: svgSym('x'), onclick: () => sys.apps.setDefault(e, null).then(ctx.rerender) })))),
        row('Добавить', h('div', { class: 'row-flex' }, extIn, appSel, btn('Назначить', () => { const e = extIn.value.trim().replace(/^\./, ''); if (e) return sys.apps.setDefault(e, appSel.value).then(ctx.rerender); })), { desc: 'Файлы с этим расширением будут открываться в выбранной программе.' }),
      ]),
      group('Автозагрузка', sys.apps.all().filter((a) => a.id !== 'controlcenter').map((a) => row(a.name, switchEl(startup.includes(a.id), (v) => setSetting('apps.startup', v ? [...S().get('apps.startup'), a.id] : S().get('apps.startup').filter((x) => x !== a.id))))), 'Эти приложения откроются сразу после входа.'),
      group('Установка', [srow('apps.autoUpdate', 'Обновлять приложения автоматически'), srow('apps.allowUnsigned', 'Разрешить приложения не из App Store', { desc: 'Установка папок с manifest.json из Finder.' })]),
    ];
  },

  async datetime(ctx) {
    const zones = Intl.supportedValuesOf?.('timeZone') || [];
    const clocks = S().get('time.worldClocks');
    const add = selectEl(zones.map((z) => [z, z.replace(/_/g, ' ')]), 'Europe/Paris', () => {});
    const now = h('b', { class: 'num' });
    const tick = () => { now.textContent = fmtDate(Date.now()); };
    tick(); const t = setInterval(tick, 1000); ctx.cleanup.push(() => clearInterval(t));
    return [
      group('', [
        row('Сейчас', now, { desc: `Часовой пояс устройства: ${Intl.DateTimeFormat().resolvedOptions().timeZone}` }),
        row('Часовой пояс', selectEl([['auto', 'Автоматически (как на устройстве)'], ...zones.map((z) => [z, z.replace(/_/g, ' ')])], S().get('time.zone'), (v) => setSetting('time.zone', v))),
        srow('time.hour24', '24-часовой формат'),
        srow('time.seconds', 'Секунды в строке меню'),
        srow('time.showDate', 'Дата в строке меню'),
        srow('time.showWeekday', 'День недели в строке меню'),
        srow('time.dateFormat', 'Формат даты', { labels: { short: '17.12.2026', medium: '17 дек. 2026', iso: '2026-12-17' } }),
        row('Первый день недели', segEl([[1, 'Понедельник'], [0, 'Воскресенье']], S().get('time.firstDay'), (v) => setSetting('time.firstDay', Number(v)))),
      ]),
      limitNote('Системные часы устройства браузер изменить не может — Nimbus берёт время у устройства и показывает его в выбранном часовом поясе.'),
      group('Мировые часы', [...clocks.map((z) => row(z.replace(/_/g, ' '), h('div', { class: 'row-flex' }, h('span', { class: 'small muted num' }, new Date().toLocaleTimeString('ru-RU', { timeZone: z, hour: '2-digit', minute: '2-digit' })), h('button', { class: 'tb', 'aria-label': 'Удалить', html: svgSym('x'), onclick: () => setSetting('time.worldClocks', clocks.filter((x) => x !== z)).then(ctx.rerender) })))),
        row('Добавить город', h('div', { class: 'row-flex' }, add, btn('Добавить', () => setSetting('time.worldClocks', [...new Set([...clocks, add.value])]).then(ctx.rerender))))], 'Показываются в Центре уведомлений и в приложении Часы.'),
    ];
  },

  async keyboard(ctx) {
    let clicks = 0;
    const testArea = h('button', { class: 'btn', ondblclick: () => { clicks++; testArea.textContent = `Двойной щелчок распознан (${clicks})`; } }, 'Дважды щёлкните здесь');
    const ov = S().get('input.shortcuts');
    return [
      group('Мышь, трекпад и касания', [
        srow('input.doubleClick', 'Интервал двойного щелчка', { format: (v) => v + ' мс' }),
        row('Проверка', testArea),
        srow('input.longPress', 'Долгое нажатие (контекстное меню)', { format: (v) => v + ' мс' }),
        srow('input.dragThreshold', 'Порог начала перетаскивания', { format: (v) => v + ' пт' }),
        srow('input.invertScroll', 'Обратная прокрутка в приложениях Nimbus'),
        srow('input.leftHanded', 'Для левши (поменять кнопки мыши)'),
      ]),
      limitNote('Скорость указателя и прокрутки задаёт система. Nimbus управляет тем, что зависит от него: интервалами, порогами и кнопками.'),
      group('Клавиатура', [
        srow('input.ctrlAsCmd', 'Ctrl работает как ⌘', { desc: 'Сочетания с ⌘ на Mac и iPad срабатывают и с Ctrl на обычной клавиатуре.' }),
        srow('input.spellcheck', 'Проверка орфографии'),
      ]),
      group('Сочетания клавиш', Object.entries(ACTIONS).map(([id, a]) => {
        const keys = sys.shortcuts.keysFor(id);
        return row(a.name, h('div', { class: 'row-flex' }, h('span', { class: ['kbd-list', ov[id] && 'changed'] }, keys.map((k) => h('kbd', {}, pretty(k)))), h('button', { class: 'tb', 'aria-label': 'Изменить', html: svgSym('pencil'), onclick: () => recordShortcut(id).then(ctx.rerender) }), ov[id] ? h('button', { class: 'tb', 'aria-label': 'Сбросить', html: svgSym('undo-2'), onclick: () => sys.shortcuts.set(id, null).then(ctx.rerender) }) : null));
      })),
    ];
  },

  async storage(ctx) {
    const mounts = await sys.fs.usage();
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    const kinds = h('div', { class: 'st-bars' }, h('div', { class: 'spinner' }));
    (async () => {
      const all = await sys.fs.walk(sys.fs.home(), { hidden: true }).catch(() => []);
      const by = {};
      for (const e of all) if (e.type === 'file') { const k = kindOf(e.name); by[k] = (by[k] || 0) + (e.size || 0); }
      const total = Object.values(by).reduce((a, b) => a + b, 0) || 1;
      const names = { image: 'Изображения', video: 'Видео', audio: 'Музыка', text: 'Документы', code: 'Код', archive: 'Архивы', pdf: 'PDF', web: 'Веб-страницы', other: 'Другое', dos: 'Программы DOS', font: 'Шрифты', app: 'Приложения' };
      const colors = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#40c8e0', '#ffd60a', '#8e8e93', '#ac8e68'];
      const list = Object.entries(by).sort((a, b) => b[1] - a[1]);
      fill(kinds, h('div', { class: 'st-stack' }, list.map(([k, v], i) => h('i', { style: { width: (v / total * 100) + '%', background: colors[i % colors.length] }, 'data-tip': names[k] || k }))),
        h('div', { class: 'st-legend' }, list.map(([k, v], i) => h('span', {}, h('i', { style: { background: colors[i % colors.length] } }), `${names[k] || k}: ${humanSize(v)}`))), list.length ? null : h('span', { class: 'small muted' }, 'Папка пуста'));
    })();
    return [
      group('Тома', mounts.map((m) => row(m.name, m.quota ? h('div', { class: 'col-flex', style: { minWidth: '240px', gap: '4px' } }, progressBar(m.used / m.quota), h('span', { class: 'xs muted' }, `Занято ${humanSize(m.used)} из ${humanSize(m.quota)}`)) : h('span', { class: 'small muted' }, m.used != null ? humanSize(m.used) : '—'), { desc: m.point }))),
      group('Ваша папка по типам', [row('', kinds, { stack: true })]),
      group('Хранилище браузера', [
        row('Постоянное хранение', persisted ? h('span', { class: 'badge ok' }, 'Включено') : btn('Запросить', async () => { const ok = await navigator.storage?.persist?.(); sys.notify.post({ app: 'settings', title: ok ? 'Хранилище защищено' : 'Браузер отказал', body: ok ? 'Браузер не будет удалять данные Nimbus при нехватке места.' : 'Добавьте Nimbus на экран «Домой» или в закладки и попробуйте снова.', transient: true }); ctx.rerender(); }), { desc: 'Без него браузер может очистить данные при нехватке места (особенно Safari после 7 дней без посещений).' }),
      ]),
      group('Освободить место', [
        row('Корзина', btn('Очистить…', () => import('../shell/fileops.js').then((m) => m.emptyTrash()).then(ctx.rerender))),
        row('Временные файлы (/tmp)', btn('Удалить', async () => { for (const e of await sys.fs.list('/tmp', { hidden: true })) await sys.fs.remove(e.path).catch(() => {}); ctx.rerender(); })),
        row('Карантин Shield', btn('Открыть Shield', () => sys.apps.launch('shield'))),
      ]),
    ];
  },

  async system(ctx) {
    const ua = navigator.userAgent;
    return [
      h('div', { class: 'st-about' }, h('div', { class: 'st-logo', html: LOGO }), h('div', {}, h('b', { class: 'st-big' }, 'Nimbus ' + sys.version), h('div', { class: 'muted small' }, `Сборка ${sys.build} · ${sys.mode === 'server' ? 'серверный режим' : 'локальный режим (данные в браузере)'}`))),
      group('Компьютер', [srow('system.hostname', 'Имя компьютера', { desc: 'Показывается в Терминале и сведениях о системе.' }), kvRow('Браузер', ua.match(/(Firefox|Edg|OPR|Chrome|Version)\/[\d.]+/g)?.join(' ') || ua), kvRow('Платформа', navigator.userAgentData?.platform || navigator.platform), kvRow('Ядер процессора', navigator.hardwareConcurrency), kvRow('Память (оценка браузера)', navigator.deviceMemory ? navigator.deviceMemory + ' ГБ' : null), row('Подробнее', null, { onclick: () => sys.apps.launch('sysinfo') })]),
      group('Резервное копирование', [
        row('Экспорт настроек', btn('Скачать файл', () => download(new Blob([JSON.stringify(S().export(), null, 2)], { type: 'application/json' }), `nimbus-settings-${new Date().toISOString().slice(0, 10)}.json`))),
        row('Импорт настроек', btn('Выбрать файл…', async () => { const [f] = await (await import('../shell/dnd.js')).pickFiles({ multiple: false, accept: '.json' }); if (!f) return; const r = await S().import(JSON.parse(await f.text())); sys.notify.post({ app: 'settings', title: 'Настройки импортированы', body: `Применено: ${r.applied}, пропущено: ${r.skipped}`, transient: true }); ctx.rerender(); })),
        row('Архив домашней папки', btn('Создать ZIP…', async (b) => { b.textContent = 'Упаковываю…'; const m = await import('../shell/fileops.js'); const zip = await m.compress([sys.fs.home()]); const blob = await sys.fs.read(zip); await sys.fs.remove(zip); download(blob, `nimbus-${sys.users.current.name}-${new Date().toISOString().slice(0, 10)}.zip`); b.textContent = 'Создать ZIP…'; }), { desc: 'Все ваши файлы одним архивом — его можно сохранить в «Файлы» на iPad или в облако.' }),
      ]),
      group('Сброс', [
        row('Сбросить мои настройки', btn('Сбросить…', async () => { if (await confirmBox('Сбросить настройки?', 'Все ваши параметры вернутся к исходным. Файлы не изменятся.', { ok: 'Сбросить', danger: true })) { await S().reset(); ctx.rerender(); } })),
        row('Стереть Nimbus', btn('Стереть всё…', () => eraseAll(), 'danger'), { desc: 'Удаляет все учётные записи, файлы и настройки в этом браузере. Требуется пароль администратора.' }),
      ]),
    ];
  },

  async updates(ctx) {
    const st = sys.update.status();
    return [
      group('', [
        row('Установлено', h('b', {}, `Nimbus ${st.current} (${st.build})`)),
        row('Последняя проверка', h('span', { class: 'small muted' }, st.lastCheck ? fmtDate(st.lastCheck) : 'не проводилась')),
        row(st.available ? `Доступна версия ${st.available.version}` : st.latest ? 'Установлена последняя версия' : 'Проверить обновления', st.available ? btn('Установить и перезапустить', () => sys.update.install(), 'primary') : btn(st.checking ? 'Проверяю…' : 'Проверить', () => sys.update.check({ quiet: true }).then(ctx.rerender)), { desc: st.available?.notes?.join(' · ') || null }),
      ]),
      group('Автоматически', [srow('update.auto', 'Проверять обновления'), srow('update.everyHours', 'Интервал проверки', { format: (v) => v + ' ч' }), srow('update.autoInstall', 'Устанавливать автоматически'), srow('apps.autoUpdate', 'Обновлять приложения из App Store')]),
      group('Работа без сети', [row('Service Worker', h('span', { class: ['badge', st.sw ? 'ok' : ''] }, st.sw ? 'активен' : 'недоступен'), { desc: 'Nimbus открывается без интернета в последней загруженной версии.' })]),
      group('История', st.history.map((x) => kvRow('Nimbus ' + x.version, fmtDate(x.t)))),
    ];
  },

  async advanced(ctx) {
    const q = h('input', { class: 'field', type: 'search', placeholder: 'Фильтр параметров', value: ctx.state.q || '' });
    const table = h('div', { class: 'group' });
    const render = () => {
      ctx.state.q = q.value;
      const list = S().list().filter((s) => !q.value || s.key.includes(q.value.toLowerCase()));
      fill(table, list.slice(0, 200).map((s) => {
        const val = typeof s.value === 'object' ? JSON.stringify(s.value) : String(s.value);
        const input = s.type === 'bool' ? switchEl(s.value, (v) => setSetting(s.key, v).catch(() => {})) : s.type === 'enum' ? selectEl(s.options.map((o) => [o, o]), s.value, (v) => setSetting(s.key, v).catch(() => {})) : (() => { const i = h('input', { class: 'field mono sm', value: val }); i.addEventListener('change', () => setSetting(s.key, s.type === 'int' || s.type === 'number' ? Number(i.value) : i.value).then(() => i.classList.remove('invalid')).catch(() => i.classList.add('invalid'))); return i; })();
        return row(h('span', { class: 'mono small' }, s.key, s.changed ? h('b', { style: { color: 'var(--accent)' } }, ' •') : null), h('div', { class: 'row-flex' }, input, s.changed ? h('button', { class: 'tb', 'aria-label': 'По умолчанию', html: svgSym('undo-2'), onclick: () => S().reset(s.key).then(render) }) : null), { desc: `${s.type}${s.scope === 'system' ? ' · система' : ''}${s.admin ? ' · админ' : ''}` });
      }));
    };
    q.addEventListener('input', debounce(render, 150));
    render();
    return [
      group('', [srow('system.developer', 'Режим разработчика', { desc: 'Показывает отладочные пункты меню и подробные ошибки; включает SDK-справку в Терминале.' }), srow('system.logLevel', 'Уровень журнала', { labels: { debug: 'Отладка', info: 'Инфо', warn: 'Предупреждения', error: 'Ошибки' } }), srow('display.showFps', 'Счётчик кадров'),
        row('Системный журнал', h('div', { class: 'btn-row' }, btn('Открыть в Терминале', () => sys.apps.launch('terminal', { run: 'journalctl -n 50' })), btn('Скачать', () => download(new Blob([sys.log.entries.map((e) => `${new Date(e.t).toISOString()} ${e.level.toUpperCase()} [${e.source}] ${e.message}`).join('\n')], { type: 'text/plain' }), 'nimbus-journal.log'))))]),
      h('div', { class: 'group-title' }, 'Все параметры (' + S().list().length + ')'), q, table,
    ];
  },
};

// ---------------------------------------------------------------- helpers & dialogs
const below = (el) => { const r = rect(el); return { x: r.left, y: r.bottom + 4 }; };
async function pickImage() {
  const pics = join(sys.fs.home(), 'Pictures');
  const imgs = (await sys.fs.search('', { root: sys.fs.home(), kind: 'image', limit: 60 }).catch(() => []));
  const list = h('div', { class: 'st-pick' }, imgs.map((e) => { const b = h('button', { class: 'st-pick-item', 'data-tip': e.name, onclick: () => { list.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); b.classList.add('on'); chosen = e.path; } }); import('../ui/icons.js').then((m) => m.thumbnail(e, 120)).then((u) => u && b.append(h('img', { src: u, alt: '' }))); return b; }));
  let chosen = null;
  const up = h('button', { class: 'btn', onclick: async () => { const { pickFiles, importFiles } = await import('../shell/dnd.js'); const fs = await pickFiles({ multiple: false, accept: 'image/*' }); if (!fs.length) return; await sys.fs.mkdirp(pics); const [p] = await importFiles(fs, pics); chosen = p; up.closest('.alert')?.querySelector('.btn.primary')?.click(); } }, 'Загрузить с устройства…');
  return dialog({ title: 'Выберите изображение', wide: true, body: h('div', { class: 'col-flex' }, imgs.length ? list : h('div', { class: 'small muted' }, 'В вашей папке нет изображений.'), up), buttons: [{ label: 'Отмена', value: null }, { label: 'Выбрать', value: () => chosen, primary: true }] });
}
async function changePassword(name, self) {
  const raw = sys.users.raw(name);
  const fields = [...(self && (raw.hash || raw.server) ? [{ name: 'cur', label: 'Текущий пароль', type: 'password', autocomplete: 'current-password' }] : []), { name: 'next', label: 'Новый пароль', type: 'password', autocomplete: 'new-password' }, { name: 'again', label: 'Повторите', type: 'password', autocomplete: 'new-password' }];
  const r = await formDialog('Изменить пароль' + (self ? '' : ` для ${name}`), fields, { ok: 'Изменить', validate: async (v) => {
    if (v.next.length < (raw.server ? 10 : 4)) return `Пароль должен быть не короче ${raw.server ? 10 : 4} символов`;
    if (v.next !== v.again) return 'Пароли не совпадают';
    try { await sys.users.setPassword(name, v.next, v.cur); } catch (e) { return e.message; }
  } });
  if (r) sys.notify.post({ app: 'settings', title: 'Пароль изменён', body: `Пароль ${self ? 'вашей учётной записи' : name} изменён. Надёжность: ${passwordStrength(r.next).label}.`, transient: true });
}
async function addUser(ctx) {
  const r = await formDialog('Новый пользователь', [
    { name: 'fullName', label: 'Полное имя' }, { name: 'name', label: 'Имя входа (латиницей)', placeholder: 'anna' },
    { name: 'role', label: 'Тип', type: 'select', value: 'standard', options: Object.entries(ROLES) },
    { name: 'password', label: 'Пароль (для гостя не нужен)', type: 'password', autocomplete: 'new-password' },
  ], { ok: 'Создать', validate: async (v) => { try { await sys.users.withAdmin(() => sys.users.create({ name: v.name.trim(), fullName: v.fullName.trim(), role: v.role, password: v.password }), 'Создание учётной записи'); } catch (e) { return e.code === 'ECANCELED' ? 'Нужны права администратора' : e.message; } } });
  if (r) ctx.rerender();
}
function userMenu(a, ctx) {
  const me = sys.users.current;
  const act = (fn, why) => () => sys.users.withAdmin(fn, why).then(ctx.rerender).catch(sys.shell.toastError);
  return [
    { head: `${a.fullName} (${a.name})` },
    { label: 'Тип учётной записи', items: Object.entries(ROLES).map(([k, l]) => ({ label: l, checked: a.role === k, action: act(() => sys.users.update(a.name, { role: k }), 'Изменение типа учётной записи') })) },
    { label: 'Сменить пароль…', hidden: a.server, action: () => sys.users.withAdmin(() => changePassword(a.name, a.name === me.name), 'Смена пароля').catch(sys.shell.toastError) },
    { label: 'Входить автоматически', checked: !!a.autoLogin, hidden: !(a.role === 'guest' || !a.hash) || a.server, action: act(() => sys.users.update(a.name, { autoLogin: !a.autoLogin }), 'Автоматический вход') },
    { label: a.disabled ? 'Включить' : 'Отключить', hidden: a.name === me.name, action: act(() => sys.users.update(a.name, { disabled: !a.disabled }), 'Отключение учётной записи') },
    { label: 'Сбросить блокировку входа', action: () => kv.set('auth.fails.' + a.name, { fails: 0, until: 0 }) },
    { divider: true },
    { label: 'Удалить…', danger: true, hidden: a.name === me.name || a.server, action: async () => { if (await confirmBox(`Удалить «${a.fullName}»?`, `Будут удалены учётная запись и папка /Users/${a.name} со всеми файлами.`, { ok: 'Удалить', danger: true })) act(() => sys.users.remove(a.name), 'Удаление учётной записи')(); } },
  ];
}
function permDialog(perm) {
  const p = PERMS[perm];
  const rows = sys.perms.table(perm);
  return dialog({ title: p.name, message: p.desc, icon: p.icon, wide: true, body: h('div', { class: 'group' }, rows.length ? rows.map((x) => row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(x.app.icon) }), x.app.name), selectEl([['granted', 'Разрешено'], ['denied', 'Запрещено'], ...(x.app.builtin ? [] : [['ask', 'Спрашивать']])], x.state, (v) => sys.perms.set(x.app.id, perm, v)))) : [row('Ни одно приложение не запрашивало это разрешение', null)]) });
}
function appPerms(a) {
  return dialog({ title: `Разрешения «${a.name}»`, wide: true, body: h('div', { class: 'group' }, Object.entries(PERMS).map(([k, p]) => row(p.name, selectEl([['granted', 'Разрешено'], ['denied', 'Запрещено'], ['ask', 'Спрашивать']], sys.perms.status(a.id, k), (v) => sys.perms.set(a.id, k, v)), { icon: p.icon, color: p.color }))) });
}
function recordShortcut(id) {
  return new Promise((resolve) => {
    let combo = null;
    const out = h('div', { class: 'st-rec' }, 'Нажмите новое сочетание…');
    const warn = h('div', { class: 'small', style: { color: 'var(--warn)', minHeight: '18px' } });
    const key = (e) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) return;
      combo = comboOf(e).replace(/^Meta\+/, 'Mod+');
      out.textContent = pretty(combo);
      const c = sys.shortcuts.conflicts(combo, id);
      warn.textContent = c.length ? 'Уже используется: ' + c.map((x) => ACTIONS[x].name).join(', ') : '';
    };
    addEventListener('keydown', key, true);
    dialog({ title: ACTIONS[id].name, body: h('div', { class: 'col-flex' }, out, warn), buttons: [{ label: 'Отмена', value: null }, { label: 'Сохранить', value: () => combo, primary: true }] }).then(async (v) => {
      removeEventListener('keydown', key, true);
      if (v) await sys.shortcuts.set(id, [v]);
      resolve(v);
    });
  });
}
async function eraseAll() {
  if (!(await confirmBox('Стереть Nimbus?', 'Все учётные записи, файлы, настройки и приложения в этом браузере будут удалены без возможности восстановления.', { ok: 'Стереть', danger: true, icon: 'triangle-alert' }))) return;
  await sys.users.withAdmin(async () => {
    await kv.wipe();
    for (const db of ['nimbus-fs', 'nimbus-sys', 'nimbus']) await new Promise((r) => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = () => r(); });
    localStorage.clear();
    if (globalThis.caches) for (const k of await caches.keys()) await caches.delete(k);
    location.reload();
  }, 'Стирание всех данных');
}

// ---------------------------------------------------------------- app shell
class SettingsApp {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Настройки', width: 860, height: 600, chrome: 'overlay', minWidth: 420, minHeight: 320 });
    this.win.sessionArgs = () => ({ pane: this.pane });
    this.pane = null; this.state = {}; this.cleanup = [];
    const q = searchField('Поиск', () => this.renderNav());
    this.q = q.input;
    this.nav = h('div', { class: 'st-nav' });
    this.me = h('button', { class: 'st-me', onclick: () => this.open('accounts') });
    this.side = h('nav', { class: 'sidebar st-side drag-region' }, h('div', { class: 'fd-side-pad' }), q, this.me, this.nav);
    this.title = h('div', { class: 'at-title grow' });
    this.backBtn = h('button', { class: 'tb st-back', 'aria-label': 'Назад', html: svgSym('chevron-left'), onclick: () => this.main.classList.remove('show') });
    this.body = h('div', { class: 'st-pane' });
    this.main = h('div', { class: 'main' }, h('div', { class: 'app-toolbar drag-region' }, this.backBtn, this.title), h('div', { class: 'st-scroll' }, this.body));
    this.split = h('div', { class: 'split st' }, this.side, this.main);
    this.win.body.append(this.split);
    const narrow = () => this.split.classList.toggle('narrow', this.win.w < 620);
    this.win.onResize.push(narrow); narrow();
    const rr = debounce(() => { if (!this.body.contains(document.activeElement) || document.activeElement === document.body) this.render(); }, 250);
    for (const t of ['setting', 'accounts', 'perms', 'apps', 'update', 'elevation', 'devices', 'battery', 'power']) ctx.proc.on(sys.bus.on(t, rr));
    this.renderNav();
    this.open(ctx.args?.pane || 'personalization', !ctx.args?.pane && this.win.w < 620);
  }
  renderNav() {
    const u = sys.users.current;
    fill(this.me, avatarEl(u, 'md'), h('div', { class: 'col-flex', style: { gap: '0', minWidth: 0 } }, h('b', { class: 'ellipsis' }, u.fullName), h('span', { class: 'xs muted' }, 'Учётная запись Nimbus')));
    const q = this.q.value.trim().toLowerCase();
    const list = SETTINGS_PANES.filter((p) => !q || p.name.toLowerCase().includes(q) || p.keywords.includes(q));
    fill(this.nav, list.map((p) => h('button', { class: ['side-item', this.pane === p.id && 'on'], onclick: () => this.open(p.id) }, h('span', { class: 'ico', style: { '--c': p.color }, html: svgSym(p.icon) }), h('span', { class: 'ellipsis' }, p.name))), list.length ? null : h('div', { class: 'small muted', style: { padding: '8px' } }, 'Ничего не найдено'));
  }
  open(id, keepNav) {
    if (!PANES[id]) id = 'personalization';
    if (this.pane !== id) this.body.parentElement.scrollTop = 0;
    this.pane = id; this.state = {};
    this.renderNav();
    if (!keepNav) this.main.classList.add('show');
    this.render();
  }
  async render() {
    const id = this.pane, p = SETTINGS_PANES.find((x) => x.id === id);
    this.title.textContent = p.name;
    this.win.setTitle('Настройки — ' + p.name);
    for (const f of this.cleanup.splice(0)) try { f(); } catch {}
    const ctx = { rerender: () => this.render(), state: this.state, cleanup: this.cleanup };
    const scroll = this.body.parentElement.scrollTop;
    try {
      const nodes = await PANES[id](ctx);
      if (this.pane !== id) return;
      fill(this.body, nodes);
      hydrateIcons(this.body);
      this.body.parentElement.scrollTop = scroll;
    } catch (e) { console.error(e); fill(this.body, h('div', { class: 'empty' }, sym('circle-alert'), h('b', {}, 'Не удалось открыть раздел'), h('span', { class: 'small' }, e.message))); }
  }
}

export default {
  window: {},
  async main(ctx) { ctx.settings = new SettingsApp(ctx); ctx.proc.atExit(() => ctx.settings.cleanup.forEach((f) => f())); },
  onArgs(ctx, args) { if (args.pane) ctx.settings.open(args.pane); },
  reopen(ctx) { ctx.settings = new SettingsApp(ctx); },
};
