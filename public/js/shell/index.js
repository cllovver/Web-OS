// Desktop Environment: boot screen, first-run setup, login and lock screen, sessions (start, save, restore,
// log out, restart), system dialogs (admin password, app permissions, "open with"), global shortcuts and hot corners.
import { sys } from '../core/sys.js';
import { boot, attachServer } from '../core/kernel.js';
import { kv } from '../core/kv.js';
import { h, svgSym, sym, esc, $, vw, vh, fill } from '../ui/dom.js';
import { dialog, confirmBox, initTooltips, closeMenus } from '../ui/components.js';
import { appIcon, hydrateIcons, LOGO } from '../ui/icons.js';
import { passwordStrength, ROLES } from '../core/users.js';
import { PERMS } from '../core/perms.js';
import { errText } from '../core/errors.js';
import { ACCENTS } from '../core/theme.js';
import { basename, ext, sleep } from '../core/util.js';
import { WM } from './wm.js';
import { Desktop } from './desktop.js';
import { Dock } from './dock.js';
import { MenuBar, avatarEl } from './menubar.js';
import * as P from './panels.js';

const shell = {
  locked: true,
  desktop: null, dock: null, menubar: null,
  spotlight: P.spotlight, controlCenter: P.controlCenter, notificationCenter: P.notificationCenter,
  launchpad: P.launchpad, clipboardHistory: P.clipboardHistory, hud: P.hud, closePanel: P.closePanel,
};

// ------------------------------------------------------------------ boot
export async function start() {
  const bootEl = $('#boot');
  const bar = bootEl.querySelector('.boot-bar i');
  const step = (f) => { bar.style.width = Math.round(f * 100) + '%'; };
  sys.shell = shell;
  try {
    await boot(step);
  } catch (e) {
    console.error(e);
    bootEl.querySelector('.boot-bar').replaceWith(h('div', { style: { color: '#fff', maxWidth: '420px', textAlign: 'center', font: '14px/1.5 system-ui', padding: '0 20px' } },
      h('b', {}, 'Nimbus не смог загрузиться'), h('div', { style: { opacity: 0.75, marginTop: '6px' } }, e.message),
      h('div', { style: { opacity: 0.6, marginTop: '10px', fontSize: '12px' } }, 'Частая причина — приватный режим браузера, в котором недоступно хранилище IndexedDB.'),
      h('button', { style: { marginTop: '14px' }, class: 'btn', onclick: () => location.reload() }, 'Повторить')));
    return;
  }
  const os = $('#os');
  sys.wm = new WM(sys.bus, $('#windows'));
  shell.menubar = new MenuBar(os);
  shell.desktop = new Desktop($('#desktop'));
  shell.dock = new Dock(os);
  sys.dock = shell.dock;
  sys.wm.dockTarget = (w) => shell.dock.targetRect(w);
  P.initBanners();
  P.initScreensaver();
  initTooltips();
  sys.bus.on('session', ({ user }) => kv.set('lastUser', user));
  sys.bus.on('unlock', () => { shell.dock.render(); shell.menubar.renderStatus(); });
  bindShortcuts();
  bindHotCorners();
  initPerf();
  sys.theme.applyWallpaper();
  step(1);
  await sleep(150);
  bootEl.classList.add('done');
  setTimeout(() => bootEl.remove(), 600);

  if (sys.mode === 'server') {
    if (sys.server.authed) return enterServer();
    return showLock('server');
  }
  if (sys.users.needsSetup) return setupAssistant();
  const auto = sys.users.accounts.find((a) => a.autoLogin && !a.disabled && (a.role === 'guest' || !a.hash));
  if (auto) { const r = await sys.users.login(auto.name, ''); if (r.ok) return startSession(); }
  showLock('login');
}

async function enterServer() {
  const owner = await attachServer();
  sys.users.current = sys.users.get(owner.name);
  sys.log.notice('auth', `Вход (сервер): ${owner.name}`);
  return startSession();
}

// ------------------------------------------------------------------ session
async function startSession() {
  const u = sys.users.current;
  await sys.settings.loadUser(u.name);
  await Promise.all([sys.perms.load(), sys.notify.load()]);
  await sys.fs.createHome(u.name).catch(() => {});
  shell.locked = false;
  const spaces = await kv.get('spaces.' + u.name, 1);
  while (sys.wm.spaces.length < spaces) sys.wm.addSpace();
  $('#os').classList.remove('logged-out');
  await shell.desktop.start();
  shell.dock.render();
  shell.menubar.start();
  sys.bus.emit('session', { user: u.name });
  if (sys.settings.get('sound.startup')) sys.sound.play('startup');
  if (sys.settings.get('wm.restoreSession')) await restoreSession();
  await sys.apps.startupItems();
  import('../apps/calendar.js').then((m) => m.syncReminders()).catch(() => {}); // event reminders for the next two weeks
  import('../apps/clock.js').then((m) => m.syncAlarms()).catch(() => {}); // alarms keep their next ring time current
  if (!(await kv.get('welcomed.' + u.name))) {
    kv.set('welcomed.' + u.name, true);
    sys.notify.post({ app: 'help', title: 'Добро пожаловать в Nimbus 2', body: 'Нажмите, чтобы открыть краткое руководство. Поиск — ⌘ Пробел или значок лупы.', icon: 'sparkles' });
  }
}
shell.saveSession = () => { const u = sys.users.current; if (u && !shell.locked && sys.wm) kv.set('session.' + u.name, sys.wm.snapshot()); };
async function restoreSession() {
  const list = await kv.get('session.' + sys.users.current.name, []);
  for (const s of list) {
    if (!sys.apps.get(s.app)) continue;
    try {
      const before = new Set(sys.wm.wins);
      await sys.apps.launch(s.app, s.args || {}, { silent: true });
      const w = sys.wm.wins.find((x) => !before.has(x) && x.app?.id === s.app);
      if (!w) continue;
      if (s.g) w.setGeometry(s.g, false);
      if (s.state === 'maximized') w.snap('top');
      if (s.space && s.space < sys.wm.spaces.length) sys.wm.moveToSpace(w, s.space);
      if (s.min) w.minimize();
    } catch {}
  }
}
addEventListener('pagehide', () => shell.saveSession());
document.addEventListener('visibilitychange', () => { if (document.hidden) shell.saveSession(); });

async function endSession({ force = false } = {}) {
  const dirty = sys.wm.wins.filter((w) => w.dirty);
  if (!force && dirty.length && sys.settings.get('wm.confirmQuit')) {
    const ok = await confirmBox('Есть несохранённые изменения', `Окна с несохранёнными изменениями: ${dirty.map((w) => '«' + w.title + '»').join(', ')}. Закрыть их без сохранения?`, { ok: 'Закрыть всё', danger: true, icon: 'triangle-alert' });
    if (!ok) return false;
  }
  shell.saveSession();
  P.closePanel(); closeMenus();
  for (const p of sys.proc.list()) if (p.appId) await sys.proc.kill(p.pid, 'KILL').catch(() => {});
  for (const w of [...sys.wm.wins]) w.destroy?.();
  shell.desktop.stop();
  while (sys.wm.spaces.length > 1) sys.wm.removeSpace(sys.wm.spaces.length - 1);
  return true;
}
shell.logout = async () => {
  if (!(await endSession())) return;
  const u = sys.users.logout();
  if (u && sys.users.raw(u.name)?.server) await fetch('api/logout', { method: 'POST', headers: { 'x-nimbus': '1' } }).catch(() => {});
  await sys.settings.loadUser(null);
  $('#os').classList.add('logged-out');
  shell.locked = true;
  showLock(sys.mode === 'server' && u && sys.users.raw(u.name)?.server ? 'server' : 'login');
};
shell.restart = async () => {
  if (!(await confirmBox('Перезагрузить Nimbus?', 'Открытые окна будут восстановлены после входа, если это включено в настройках.', { ok: 'Перезагрузить', icon: 'refresh-cw' }))) return;
  shell.saveSession();
  document.body.append(h('div', { id: 'boot' }, h('div', { class: 'boot-logo', html: LOGO })));
  setTimeout(() => location.reload(), 300);
};
shell.shutdown = async () => {
  if (!(await endSession())) return;
  sys.users.logout();
  document.body.replaceChildren(h('div', { id: 'boot', style: { cursor: 'pointer' }, onclick: () => location.reload() }, h('div', { class: 'boot-logo', html: LOGO, style: { opacity: 0.35 } }),
    h('div', { style: { color: '#888', font: '14px system-ui', textAlign: 'center', lineHeight: 1.6 } }, 'Nimbus завершил работу.', h('br'), 'Вкладку браузера можно закрыть. Нажмите, чтобы включить снова.')));
};
shell.toggleFullscreen = () => {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const el = d.documentElement; const f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) f.call(el).catch?.(() => shell.toastError(new Error('Браузер не разрешил полноэкранный режим. На iPhone он недоступен; на iPad добавьте Nimbus на экран «Домой».'))); else shell.toastError(new Error('Этот браузер не поддерживает полноэкранный режим. Добавьте Nimbus на экран «Домой» — он откроется без панелей Safari.')); }
};

// ------------------------------------------------------------------ lock / login screen
// mode: 'login' (nobody signed in), 'lock' (current user), 'switch' (pick another user), 'server', 'idle', 'wake'
shell.lock = (mode = 'lock') => {
  if (!sys.users.current) return;
  if (sys.users.current.role === 'guest' && mode !== 'switch') return shell.logout();
  shell.saveSession();
  P.closePanel(); closeMenus();
  sys.users.dropElevation();
  shell.locked = true;
  sys.log.info('auth', `Экран заблокирован (${mode})`);
  showLock(mode === 'switch' ? 'switch' : 'lock');
};

function showLock(mode) {
  $('#lock')?.remove();
  const time = h('div', { class: 'lk-time' }), date = h('div', { class: 'lk-date' });
  const tick = () => { const d = new Date(); time.textContent = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: sys.settings.get('time.hour24') === false }); date.textContent = d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }); };
  tick();
  const timer = setInterval(tick, 1000);
  const bottom = h('div', { class: 'lk-bottom' });
  const status = h('div', { class: 'lk-status' });
  const b = sys.power.batteryInfo();
  if (b) status.append(h('span', { class: 'num' }, Math.round(b.level * 100) + ' %'), sym(b.charging ? 'battery-charging' : 'battery-medium'));
  status.append(sym(navigator.onLine ? 'wifi' : 'wifi-off'));
  const el = h('div', { id: 'lock', class: 'in', role: 'dialog', 'aria-label': 'Экран входа' }, h('div', { class: 'wallpaper' }), status, h('div', { class: 'lk-top' }, date, time), bottom);
  document.body.append(el);
  sys.theme.applyWallpaper();
  const done = () => { clearInterval(timer); el.classList.add('out'); setTimeout(() => el.remove(), 460); };

  const links = (...items) => h('div', { class: 'lk-links' }, items.filter(Boolean).map(([icon, label, fn]) => h('button', { onclick: fn }, h('span', { class: 'lk-circ', html: svgSym(icon) }), label)));
  const power = [
    ['moon', 'Сон', () => sys.power.sleep()],
    ['refresh-cw', 'Перезагрузка', () => location.reload()],
    ['power', 'Выключить', () => shell.shutdown()],
  ];
  const userList = () => {
    el.classList.remove('auth');
    const users = sys.users.accounts.filter((a) => !a.disabled);
    bottom.replaceChildren(
      h('div', { class: 'lk-users' }, users.map((a) => h('button', { class: 'lk-user', onclick: () => form(a) }, avatarEl(sys.users.public(a), 'lg'), h('span', {}, a.fullName || a.name)))),
      links(...power));
  };
  const form = (acc) => {
    el.classList.add('auth');
    const guest = acc.role === 'guest' || (!acc.hash && !acc.server);
    const input = h('input', { type: 'password', placeholder: 'Пароль', 'aria-label': 'Пароль', autocomplete: 'current-password', enterkeyhint: 'go', autocapitalize: 'off' });
    const go = h('button', { class: 'lk-go', type: 'submit', 'aria-label': 'Войти', html: svgSym('arrow-right') });
    const msg = h('div', { class: 'lk-msg', role: 'alert' });
    const f = h('form', { class: 'lk-form', autocomplete: 'off' },
      avatarEl(sys.users.public(acc), 'lg'),
      h('div', { class: 'lk-name' }, acc.fullName || acc.name),
      h('input', { type: 'text', name: 'username', value: acc.name, autocomplete: 'username', hidden: true, readonly: true }),
      guest ? h('button', { class: 'btn primary', type: 'submit', style: { minWidth: '160px' } }, 'Войти') : h('div', { class: 'lk-field' }, input, go),
      msg);
    let lockTimer = null;
    const showLocked = (ms) => {
      input.disabled = go.disabled = true;
      const until = Date.now() + ms;
      clearInterval(lockTimer);
      const upd = () => { const s = Math.ceil((until - Date.now()) / 1000); if (s <= 0) { clearInterval(lockTimer); input.disabled = go.disabled = false; msg.textContent = ''; input.focus(); } else msg.textContent = `Слишком много попыток. Повторите через ${s >= 60 ? Math.ceil(s / 60) + ' мин' : s + ' с'}.`; };
      upd(); lockTimer = setInterval(upd, 1000);
    };
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (go.disabled && !guest) return;
      go.disabled = true; msg.textContent = '';
      let r;
      try {
        if (mode === 'server' && !sys.users.current) {
          const res = await fetch('api/login', { method: 'POST', headers: { 'x-nimbus': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: input.value }) });
          const j = await res.json().catch(() => ({}));
          r = res.ok ? { ok: true, server: true } : { ok: false, lockedMs: j.lockedMs, attemptsLeft: j.attemptsLeft, error: j.error };
        } else r = await sys.users.login(acc.name, input.value);
      } catch (x) { r = { ok: false, error: x.message }; }
      go.disabled = false;
      if (r.ok) {
        input.value = '';
        clearInterval(lockTimer);
        done();
        if (r.server) return enterServer();
        if (mode === 'lock' || mode === 'switch') { shell.locked = false; sys.log.info('auth', 'Экран разблокирован'); sys.bus.emit('unlock'); return; }
        return startSession();
      }
      f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
      input.select();
      if (r.lockedMs) return showLocked(r.lockedMs);
      msg.textContent = r.error || (r.attemptsLeft != null && r.attemptsLeft <= 2 ? `Неверный пароль. Осталось попыток: ${r.attemptsLeft}` : 'Неверный пароль');
      if (r.hint) msg.append(h('div', { class: 'small', style: { opacity: 0.85 } }, 'Подсказка: ' + r.hint));
    });
    const others = sys.users.accounts.filter((a) => !a.disabled).length > 1;
    bottom.replaceChildren(f, links(
      mode === 'lock' ? ['users', 'Сменить пользователя', () => { mode = 'switch'; userList(); }] : others ? ['arrow-left', 'Другой пользователь', userList] : null,
      ...power));
    sys.users.lockState(acc.name).then((st) => { if (st.until > Date.now()) showLocked(st.until - Date.now()); });
    if (mode === 'server' && sys.server?.lockedMs) showLocked(sys.server.lockedMs);
    setTimeout(() => (guest ? f.querySelector('button') : input).focus({ preventScroll: true }), 60);
  };
  // Switching to another user ends the current session first (each user gets their own desktop).
  if (mode === 'switch') {
    const orig = form;
    const cur = sys.users.current?.name;
    userList();
    for (const btn of bottom.querySelectorAll('.lk-user')) {
      const name = sys.users.accounts.filter((a) => !a.disabled)[[...bottom.querySelectorAll('.lk-user')].indexOf(btn)].name;
      btn.onclick = async () => {
        if (name !== cur) { if (!(await endSession())) return; sys.users.logout(); $('#os').classList.add('logged-out'); mode = 'login'; }
        orig(sys.users.raw(name));
      };
    }
    return;
  }
  if (mode === 'server' && !sys.users.current) return form({ name: 'admin', fullName: 'Владелец', server: true, avatar: { color: '#6366f1' } });
  if (mode === 'lock' || mode === 'idle' || mode === 'wake') { mode = 'lock'; return form(sys.users.raw(sys.users.current.name)); }
  const users = sys.users.accounts.filter((a) => !a.disabled);
  const last = kv.peek('lastUser') && users.find((a) => a.name === kv.peek('lastUser'));
  if (users.length === 1 || last) form(last || users[0]); else userList();
}

// ------------------------------------------------------------------ first-run setup
function translit(s) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  return s.toLowerCase().split('').map((c) => map[c] ?? c).join('').replace(/[^a-z0-9]+/g, '').replace(/^[^a-z_]+/, '').slice(0, 32);
}
function setupAssistant() {
  const el = h('div', { id: 'lock', class: 'in auth', role: 'dialog', 'aria-label': 'Настройка Nimbus' }, h('div', { class: 'wallpaper' }));
  document.body.append(el);
  sys.theme.applyWallpaper();
  const data = { fullName: '', name: '', password: '', hint: '', theme: 'auto', accent: 'nimbus' };
  const card = h('div', { class: 'setup' });
  el.append(card);
  const steps = (i) => h('div', { class: 'steps' }, [0, 1, 2, 3].map((k) => h('i', { class: k === i ? 'on' : '' })));
  const show = (i) => {
    if (i === 0) card.replaceChildren(
      h('div', { class: 'logo', html: LOGO }), h('h1', {}, 'Добро пожаловать в Nimbus'),
      h('p', {}, 'Личная операционная система в браузере: файлы, приложения, терминал, App Store и встроенный антивирус Shield.'),
      h('p', { class: 'small' }, sys.mode === 'server' ? 'Файлы хранятся на вашем сервере.' : 'Сейчас Nimbus работает без сервера: всё хранится в этом браузере (IndexedDB) и никуда не отправляется. Очистка данных сайта в браузере удалит и файлы Nimbus.'),
      steps(0), h('button', { class: 'btn primary lg', onclick: () => show(1) }, 'Продолжить'));
    if (i === 1) {
      const f = (label, attrs) => { const inp = h('input', { class: 'field', autocapitalize: 'off', spellcheck: 'false', ...attrs }); return [h('label', {}, label, inp), inp]; };
      const [l1, full] = f('Полное имя', { value: data.fullName, placeholder: 'Например, Алекс', autocomplete: 'name' });
      const [l2, login] = f('Имя входа (латиницей)', { value: data.name, placeholder: 'alex', autocomplete: 'username' });
      const [l3, pw] = f('Пароль (не короче 8 символов)', { type: 'password', autocomplete: 'new-password' });
      const [l4, pw2] = f('Повторите пароль', { type: 'password', autocomplete: 'new-password' });
      const [l5, hint] = f('Подсказка (необязательно)', { value: data.hint, placeholder: 'Видна после трёх неудачных попыток' });
      const meter = h('i', { style: { width: '0' } }), label = h('span', { class: 'xs muted' });
      const msg = h('div', { class: 'small', style: { color: 'var(--danger)', minHeight: '18px' } });
      let touched = !!data.name;
      full.addEventListener('input', () => { if (!touched) login.value = translit(full.value); });
      login.addEventListener('input', () => { touched = true; });
      pw.addEventListener('input', () => { const s = passwordStrength(pw.value); meter.style.width = (s.score + 1) * 20 + '%'; meter.style.background = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#16a34a'][s.score]; label.textContent = pw.value ? 'Надёжность: ' + s.label : ''; });
      card.replaceChildren(h('h1', {}, 'Учётная запись администратора'), h('p', { class: 'small' }, 'Пароль защищает вход и действия, требующие прав администратора. Его хеш (PBKDF2, 310 000 итераций) хранится только на этом устройстве; после нескольких неверных попыток вход блокируется.'),
        h('div', { class: 'fields' }, l1, l2, l3, h('div', { class: 'strength' }, meter), label, l4, l5), msg, steps(1),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => show(0) }, 'Назад'), h('button', { class: 'btn primary', onclick: () => {
          try { sys.users.validName(login.value.trim()); } catch (x) { msg.textContent = x.message; return login.focus(); }
          if (!full.value.trim()) { msg.textContent = 'Введите имя'; return full.focus(); }
          if (pw.value.length < 8) { msg.textContent = 'Пароль должен быть не короче 8 символов'; return pw.focus(); }
          if (passwordStrength(pw.value).score < 1) { msg.textContent = 'Пароль слишком простой'; return pw.focus(); }
          if (pw.value !== pw2.value) { msg.textContent = 'Пароли не совпадают'; return pw2.focus(); }
          Object.assign(data, { fullName: full.value.trim(), name: login.value.trim(), password: pw.value, hint: hint.value.trim() });
          show(2);
        } }, 'Продолжить')));
      setTimeout(() => full.focus(), 50);
    }
    if (i === 2) {
      const choice = h('div', { class: 'choice' });
      const swatches = h('div', { class: 'swatches', style: { justifyContent: 'center' } });
      const render = () => {
        choice.replaceChildren(...[['light', 'Светлая', 'linear-gradient(135deg,#f5f5f7,#dcdce2)'], ['dark', 'Тёмная', 'linear-gradient(135deg,#2c2c2e,#0b0b0f)'], ['auto', 'Авто', 'linear-gradient(135deg,#f5f5f7 50%,#1c1c1e 50%)']].map(([v, l, bg]) => h('button', { class: data.theme === v && 'on', onclick: () => { data.theme = v; render(); } }, h('div', { class: 'prev', style: { background: bg } }), l)));
        swatches.replaceChildren(...Object.entries(ACCENTS).map(([k, [c, n]]) => h('button', { class: ['swatch', data.accent === k && 'on'], style: { '--c': c }, 'aria-label': n, 'data-tip': n, onclick: () => { data.accent = k; render(); } })));
      };
      render();
      card.replaceChildren(h('h1', {}, 'Оформление'), h('p', {}, 'Выберите тему и цвет акцента. Всё можно изменить в Настройках → Оформление.'), choice, swatches, steps(2),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => show(1) }, 'Назад'), h('button', { class: 'btn primary', onclick: () => show(3) }, 'Продолжить')));
    }
    if (i === 3) {
      const btn = h('button', { class: 'btn primary lg' }, 'Начать работу');
      const msg = h('div', { class: 'small', style: { color: 'var(--danger)' } });
      btn.onclick = async () => {
        btn.disabled = true; btn.textContent = 'Создаю учётную запись…';
        try {
          await sys.users.create({ name: data.name, fullName: data.fullName, password: data.password, hint: data.hint, role: 'admin' });
          const r = await sys.users.login(data.name, data.password);
          if (!r.ok) throw new Error('не удалось войти');
          await sys.settings.loadUser(data.name);
          await sys.settings.set('appearance.theme', data.theme);
          await sys.settings.set('appearance.accent', data.accent);
          el.classList.add('out'); setTimeout(() => el.remove(), 460);
          startSession();
        } catch (x) { msg.textContent = x.message; btn.disabled = false; btn.textContent = 'Начать работу'; }
      };
      card.replaceChildren(h('div', { class: 'logo', html: LOGO }), h('h1', {}, `Всё готово, ${data.fullName}`),
        h('p', {}, 'Ваша домашняя папка — /Users/' + data.name + '. Подсказки: ⌘ Пробел — поиск, F3 — Mission Control, Ctrl+Alt+T — Терминал. На iPad: долгое нажатие — контекстное меню.'), msg, steps(3), btn);
    }
  };
  show(0);
}

// ------------------------------------------------------------------ system dialogs
shell.askAdmin = async (reason = '') => {
  const cur = sys.users.current;
  const admins = sys.users.admins();
  if (!admins.length) return false;
  const self = cur && sys.users.isAdmin(cur.name);
  const who = self ? null : h('select', { class: 'select', style: { width: '100%' } }, admins.map((a) => h('option', { value: a.name }, `${a.fullName} (${a.name})`)));
  const pw = h('input', { class: 'field', type: 'password', placeholder: 'Пароль', autocomplete: 'current-password' });
  const ok = await dialog({
    title: 'Требуются права администратора', icon: 'shield',
    message: `${reason ? reason + '. ' : ''}${self ? 'Введите свой пароль, чтобы разрешить это действие.' : 'Это действие может разрешить администратор — введите его имя и пароль.'}`,
    body: h('div', { class: 'col-flex', style: { gap: '8px' } }, who, pw),
    buttons: [{ label: 'Отмена', value: false }, { label: 'Разрешить', value: true, primary: true }],
    validate: async () => { try { await sys.users.elevate(pw.value, self ? cur.name : who.value); return null; } catch (e) { pw.select(); return e.code === 'EAUTH' ? 'Неверный пароль' : e.message; } },
  });
  return !!ok;
};
shell.askPermission = async (app, perm, reason) => {
  const p = PERMS[perm];
  const ok = await dialog({
    icon: appIcon(app.icon), title: `«${app.name}» запрашивает доступ: ${p.name.toLowerCase()}`,
    message: (reason ? reason + '\n\n' : '') + p.desc + '. Решение можно изменить в Настройках → Конфиденциальность.',
    buttons: [{ label: 'Запретить', value: false }, { label: 'Разрешить', value: true, primary: true }],
  });
  return !!ok;
};
shell.chooseApp = async (path, all = false) => {
  const e = ext(path);
  const rec = sys.apps.handlers(path, false);
  const rest = sys.apps.all().filter((a) => !rec.includes(a) && a.id !== 'controlcenter');
  let pick = rec[0]?.id || null;
  const list = h('div', { class: 'list', style: { maxHeight: '300px', overflow: 'auto' } });
  const always = h('input', { type: 'checkbox', class: 'switch' });
  const render = () => {
    fill(list, ...[[rec.length ? 'Рекомендуемые' : null, rec], ['Другие программы', all || !rec.length ? rest : []]].flatMap(([t, apps]) => apps.length ? [t ? h('div', { class: 'menu-head' }, t) : null, ...apps.map((a) => h('button', { class: ['list-row', pick === a.id && 'sel'], style: { border: 0, background: pick === a.id ? null : 'none', width: '100%', textAlign: 'left' }, onclick: () => { pick = a.id; render(); }, ondblclick: () => { pick = a.id; list.closest('.alert').querySelector('.btn.primary').click(); } }, h('span', { class: 'fd-ico sm', style: { width: '24px', height: '24px' }, html: appIcon(a.icon) }), h('span', { class: 'grow' }, a.name)))] : []));
    hydrateIcons(list);
  };
  render();
  const r = await dialog({
    title: `Открыть «${basename(path)}» с помощью…`, wide: true,
    body: h('div', { class: 'col-flex', style: { gap: '10px' } }, list, e ? h('label', { class: 'row-flex' }, always, h('span', {}, `Всегда открывать файлы .${e} в этой программе`)) : null,
      !all && rec.length ? h('button', { class: 'btn sm plain', onclick: (ev) => { all = true; render(); ev.target.remove(); } }, 'Показать все программы') : null),
    buttons: [{ label: 'Отмена', value: null }, { label: 'Открыть', value: () => pick, primary: true }],
  });
  if (r && always.checked && e) await sys.apps.setDefault(e, r).catch(() => {});
  return r || null;
};
shell.toastError = (e) => {
  if (!e || e.code === 'ECANCELED') return;
  console.warn(e);
  sys.notify.post({ app: 'system', title: e.code ? errText(e.code) : 'Ошибка', body: e.code ? (e.detail || '') : (e.message || String(e)), icon: 'circle-alert', transient: true, sound: false });
};

shell.toast = (body, { title = 'Готово', icon = 'circle-check' } = {}) => sys.notify.post({ app: 'system', title, body, icon, transient: true, sound: false });

// ------------------------------------------------------------------ shortcuts and hot corners
function bindShortcuts() {
  const S = sys.shortcuts;
  const guard = (fn) => (e) => { if (shell.locked) return false; return fn(e); };
  S.handle('spotlight', guard(() => P.spotlight()));
  S.handle('launchpad', guard(() => P.launchpad()));
  S.handle('terminal', guard(() => sys.apps.launch('terminal')));
  S.handle('finder', guard(() => sys.apps.launch('finder')));
  S.handle('taskmgr', guard(() => sys.apps.launch('taskmgr')));
  S.handle('settings', guard(() => sys.apps.launch('settings')));
  S.handle('lock', guard(() => shell.lock()));
  S.handle('screenshot', guard(() => sys.apps.launch('screenshot')));
  S.handle('clipboard', guard(() => P.clipboardHistory()));
  S.handle('notifications', guard(() => P.notificationCenter()));
  S.handle('controlcenter', guard(() => P.controlCenter()));
  S.handle('help', guard(() => sys.apps.launch('help')));
  S.handle('speak', () => { const t = String(getSelection()); if (t.trim()) sys.speech.say(t); else sys.speech.stop(); });
  // Escape leaves the active panel; Mission Control and menus handle their own.
}
const CORNER_ACTIONS = {
  mission: { name: 'Mission Control', run: () => sys.wm.mission() },
  desktop: { name: 'Рабочий стол', run: () => sys.wm.showDesktop() },
  launchpad: { name: 'Все приложения', run: () => P.launchpad() },
  notifications: { name: 'Центр уведомлений', run: () => P.notificationCenter() },
  lock: { name: 'Заблокировать экран', run: () => shell.lock() },
  screensaver: { name: 'Заставка', run: () => sys.power.sleep() },
  spotlight: { name: 'Spotlight', run: () => P.spotlight() },
};
export { CORNER_ACTIONS };
function bindHotCorners() {
  let corner = null, t = null;
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || shell.locked || e.buttons) return;
    const x = e.clientX, y = e.clientY, W = innerWidth, H = innerHeight, d = 3;
    const c = x <= d && y <= d ? 'tl' : x >= W - d && y <= d ? 'tr' : x <= d && y >= H - d ? 'bl' : x >= W - d && y >= H - d ? 'br' : null;
    if (c === corner) return;
    corner = c; clearTimeout(t);
    const act = c && CORNER_ACTIONS[sys.settings.get('wm.hotCorners')[c]];
    if (act) t = setTimeout(() => act.run(), 250);
  }, { passive: true });
}
function initPerf() {
  let el = null, raf = 0;
  sys.settings.on('display.showFps', (on) => {
    cancelAnimationFrame(raf); el?.remove(); el = null;
    if (!on) return;
    el = h('div', { id: 'perf' }); document.body.append(el);
    let frames = 0, last = performance.now();
    const loop = (t) => {
      frames++;
      if (t - last >= 1000) {
        const m = performance.memory;
        el.textContent = `FPS ${Math.round(frames * 1000 / (t - last))}\nОкна ${sys.wm.wins.length} · Процессы ${sys.proc.list().length}${m ? `\nJS ${(m.usedJSHeapSize / 1048576).toFixed(0)} МБ` : ''}\nDOM ${document.getElementsByTagName('*').length}`;
        frames = 0; last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }, true);
}

export { shell };
