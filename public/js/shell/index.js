// Desktop Environment: boot screen, first-run setup, login and lock screen, sessions (start, save, restore,
// log out, restart), system dialogs (admin password, app permissions, "open with"), global shortcuts and hot corners.
import { sys } from '../core/sys.js';
import { boot, attachServer } from '../core/kernel.js';
import { kv } from '../core/kv.js';
import { h, svgSym, sym, esc, $, vw, vh, fill } from '../ui/dom.js';
import { dialog, confirmBox, formDialog, prompt, initTooltips, closeMenus } from '../ui/components.js';
import { appIcon, hydrateIcons, LOGO } from '../ui/icons.js';
import { passwordStrength, ROLES, eraseAllData } from '../core/users.js';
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
      h('b', {}, "Nimbus couldn't start"), h('div', { style: { opacity: 0.75, marginTop: '6px' } }, e.message),
      h('div', { style: { opacity: 0.6, marginTop: '10px', fontSize: '12px' } }, "A common cause is the browser's private mode, where IndexedDB storage is unavailable."),
      h('button', { style: { marginTop: '14px' }, class: 'btn', onclick: () => location.reload() }, 'Try Again')));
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
  sys.log.notice('auth', `Sign-in (server): ${owner.name}`);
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
    sys.notify.post({ app: 'help', title: 'Welcome to Nimbus 2', body: 'Tap to open the quick guide. Search: ⌘ Space or the magnifier icon.', icon: 'sparkles' });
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
    const ok = await confirmBox('There are unsaved changes', `Windows with unsaved changes: ${dirty.map((w) => '“' + w.title + '”').join(', ')}. Close them without saving?`, { ok: 'Close All', danger: true, icon: 'triangle-alert' });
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
  if (!(await confirmBox('Restart Nimbus?', 'Open windows will be restored after you sign in, if that is turned on in Settings.', { ok: 'Restart', icon: 'refresh-cw' }))) return;
  shell.saveSession();
  document.body.append(h('div', { id: 'boot' }, h('div', { class: 'boot-logo', html: LOGO })));
  setTimeout(() => location.reload(), 300);
};
shell.shutdown = async () => {
  if (!(await endSession())) return;
  sys.users.logout();
  document.body.replaceChildren(h('div', { id: 'boot', style: { cursor: 'pointer' }, onclick: () => location.reload() }, h('div', { class: 'boot-logo', html: LOGO, style: { opacity: 0.35 } }),
    h('div', { style: { color: '#888', font: '14px system-ui', textAlign: 'center', lineHeight: 1.6 } }, 'Nimbus has shut down.', h('br'), 'You can close the browser tab. Tap to start again.')));
};
shell.toggleFullscreen = () => {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const el = d.documentElement; const f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) f.call(el).catch?.(() => shell.toastError(new Error("The browser did not allow full screen. It isn't available on iPhone; on iPad, add Nimbus to the Home Screen."))); else shell.toastError(new Error("This browser doesn't support full screen. Add Nimbus to the Home Screen and it will open without Safari's bars.")); }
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
  sys.log.info('auth', `Screen locked (${mode})`);
  showLock(mode === 'switch' ? 'switch' : 'lock');
};

function showLock(mode) {
  $('#lock')?.remove();
  const time = h('div', { class: 'lk-time' }), date = h('div', { class: 'lk-date' });
  const tick = () => { const d = new Date(); time.textContent = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: sys.settings.get('time.hour24') === false }); date.textContent = d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' }); };
  tick();
  const timer = setInterval(tick, 1000);
  const bottom = h('div', { class: 'lk-bottom' });
  const status = h('div', { class: 'lk-status' });
  const b = sys.power.batteryInfo();
  if (b) status.append(h('span', { class: 'num' }, Math.round(b.level * 100) + ' %'), sym(b.charging ? 'battery-charging' : 'battery-medium'));
  status.append(sym(navigator.onLine ? 'wifi' : 'wifi-off'));
  const el = h('div', { id: 'lock', class: 'in', role: 'dialog', 'aria-label': 'Sign-in screen' }, h('div', { class: 'wallpaper' }), status, h('div', { class: 'lk-top' }, date, time), bottom);
  document.body.append(el);
  sys.theme.applyWallpaper();
  const done = () => { clearInterval(timer); el.classList.add('out'); setTimeout(() => el.remove(), 460); };

  const links = (...items) => h('div', { class: 'lk-links' }, items.filter(Boolean).map(([icon, label, fn]) => h('button', { onclick: fn }, h('span', { class: 'lk-circ', html: svgSym(icon) }), label)));
  const power = [
    ['moon', 'Sleep', () => sys.power.sleep()],
    ['refresh-cw', 'Restart', () => location.reload()],
    ['power', 'Shut Down', () => shell.shutdown()],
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
    const input = h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password', autocomplete: 'current-password', enterkeyhint: 'go', autocapitalize: 'off' });
    const go = h('button', { class: 'lk-go', type: 'submit', 'aria-label': 'Sign In', html: svgSym('arrow-right') });
    const msg = h('div', { class: 'lk-msg', role: 'alert' });
    const f = h('form', { class: 'lk-form', autocomplete: 'off' },
      avatarEl(sys.users.public(acc), 'lg'),
      h('div', { class: 'lk-name' }, acc.fullName || acc.name),
      h('input', { type: 'text', name: 'username', value: acc.name, autocomplete: 'username', hidden: true, readonly: true }),
      guest ? h('button', { class: 'btn primary', type: 'submit', style: { minWidth: '160px' } }, 'Sign In') : h('div', { class: 'lk-field' }, input, go),
      msg,
      !guest && !acc.server && mode === 'login' ? h('button', { type: 'button', class: 'lk-forgot', onclick: () => forgotPassword(acc) }, 'Forgot password?') : null);
    let lockTimer = null;
    const showLocked = (ms) => {
      input.disabled = go.disabled = true;
      const until = Date.now() + ms;
      clearInterval(lockTimer);
      const upd = () => { const s = Math.ceil((until - Date.now()) / 1000); if (s <= 0) { clearInterval(lockTimer); input.disabled = go.disabled = false; msg.textContent = ''; input.focus(); } else msg.textContent = `Too many attempts. Try again in ${s >= 60 ? Math.ceil(s / 60) + ' min' : s + ' s'}.`; };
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
        if (mode === 'lock' || mode === 'switch') { shell.locked = false; sys.log.info('auth', 'Screen unlocked'); sys.bus.emit('unlock'); return; }
        return startSession();
      }
      f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
      input.select();
      if (r.lockedMs) return showLocked(r.lockedMs);
      msg.textContent = r.error || (r.attemptsLeft != null && r.attemptsLeft <= 2 ? `Wrong password. Attempts left: ${r.attemptsLeft}` : 'Wrong password');
      if (r.hint) msg.append(h('div', { class: 'small', style: { opacity: 0.85 } }, 'Hint: ' + r.hint));
    });
    const others = sys.users.accounts.filter((a) => !a.disabled).length > 1;
    bottom.replaceChildren(f, links(
      mode === 'lock' ? ['users', 'Switch User', () => { mode = 'switch'; userList(); }] : others ? ['arrow-left', 'Other User', userList] : null,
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
  if (mode === 'server' && !sys.users.current) return form({ name: 'admin', fullName: 'Owner', server: true, avatar: { color: '#6366f1' } });
  if (mode === 'lock' || mode === 'idle' || mode === 'wake') { mode = 'lock'; return form(sys.users.raw(sys.users.current.name)); }
  const users = sys.users.accounts.filter((a) => !a.disabled);
  const last = kv.peek('lastUser') && users.find((a) => a.name === kv.peek('lastUser'));
  if (users.length === 1 || last) form(last || users[0]); else userList();
}

// ------------------------------------------------------------------ forgotten password
// The password can't be bypassed: either the recovery key proves ownership, or everything is erased.
async function forgotPassword(acc) {
  const how = await dialog({ title: 'Forgot your password?', icon: 'key-round', message: acc.rk
    ? 'Enter the recovery key you saved when you set up Nimbus (or created in Settings) to choose a new password. Your files stay as they are.'
    : "This account has no recovery key, so the password can't be reset. The only way back in is to erase Nimbus in this browser and set it up again: all accounts, files and settings will be deleted.",
  buttons: [{ label: 'Cancel', value: null }, { label: 'Erase Nimbus…', value: 'erase', danger: true }, acc.rk && { label: 'Use Recovery Key', value: 'key', primary: true }].filter(Boolean), wide: true });
  if (how === 'key') {
    const r = await formDialog('Reset Password', [
      { name: 'key', label: 'Recovery key', placeholder: 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' },
      { name: 'next', label: 'New password (at least 8 characters)', type: 'password', autocomplete: 'new-password' },
      { name: 'again', label: 'Repeat', type: 'password', autocomplete: 'new-password' },
    ], { ok: 'Reset', validate: async (v) => {
      if (v.next.length < 8) return 'The password must be at least 8 characters';
      if (v.next !== v.again) return "The passwords don't match";
      const res = await sys.users.recover(acc.name, v.key, v.next);
      if (res.ok) return null;
      return res.lockedMs ? `Too many attempts. Try again in ${Math.ceil(res.lockedMs / 60e3)} min.` : res.error;
    } });
    if (r) { await dialog({ title: 'Password changed', message: 'Sign in with your new password.', icon: 'check' }); showLock('login'); }
  }
  if (how === 'erase') {
    const typed = await prompt('Erase everything?', { message: 'All accounts, files, settings and apps in this browser will be deleted permanently. Type ERASE to confirm.', placeholder: 'ERASE', ok: 'Erase', validate: (v) => (v.trim().toUpperCase() === 'ERASE' ? null : 'Type ERASE to confirm') });
    if (typed == null) return;
    await eraseAllData();
    location.reload();
  }
}
shell.showRecoveryKey = (key) => dialog({ title: 'Your recovery key', icon: 'key-round', wide: true,
  message: "Write it down or save it in your password manager. If you forget your password, this key lets you set a new one on the sign-in screen. It won't be shown again.",
  body: h('div', { class: 'col-flex', style: { gap: '8px', alignItems: 'center' } },
    h('code', { class: 'recovery-key', style: { fontSize: '17px', letterSpacing: '1px', userSelect: 'all', padding: '10px 12px', borderRadius: '8px', background: 'var(--fill, rgba(127,127,127,.15))' } }, key),
    h('button', { class: 'btn sm', onclick: (e) => navigator.clipboard?.writeText(key).then(() => { e.target.textContent = 'Copied'; }, () => {}) }, 'Copy')),
  buttons: [{ label: "I've Saved It", value: true, primary: true }] });

// ------------------------------------------------------------------ first-run setup
function translit(s) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  return s.toLowerCase().split('').map((c) => map[c] ?? c).join('').replace(/[^a-z0-9]+/g, '').replace(/^[^a-z_]+/, '').slice(0, 32);
}
function setupAssistant() {
  const el = h('div', { id: 'lock', class: 'in auth', role: 'dialog', 'aria-label': 'Nimbus Setup' }, h('div', { class: 'wallpaper' }));
  document.body.append(el);
  sys.theme.applyWallpaper();
  const data = { fullName: '', name: '', password: '', hint: '', theme: 'auto', accent: 'nimbus' };
  const card = h('div', { class: 'setup' });
  el.append(card);
  const steps = (i) => h('div', { class: 'steps' }, [0, 1, 2, 3].map((k) => h('i', { class: k === i ? 'on' : '' })));
  const show = (i) => {
    if (i === 0) card.replaceChildren(
      h('div', { class: 'logo', html: LOGO }), h('h1', {}, 'Welcome to Nimbus'),
      h('p', {}, 'A personal operating system in your browser: files, apps, a terminal, an App Store and the built-in Shield antivirus.'),
      h('p', { class: 'small' }, sys.mode === 'server' ? 'Your files are stored on your server.' : "Nimbus is running without a server right now: everything is stored in this browser (IndexedDB) and sent nowhere. Clearing the site's data in the browser also deletes your Nimbus files."),
      steps(0), h('button', { class: 'btn primary lg', onclick: () => show(1) }, 'Continue'));
    if (i === 1) {
      const f = (label, attrs) => { const inp = h('input', { class: 'field', autocapitalize: 'off', spellcheck: 'false', ...attrs }); return [h('label', {}, label, inp), inp]; };
      const [l1, full] = f('Full name', { value: data.fullName, placeholder: 'For example, Alex', autocomplete: 'name' });
      const [l2, login] = f('Login name (Latin letters)', { value: data.name, placeholder: 'alex', autocomplete: 'username' });
      const [l3, pw] = f('Password (at least 8 characters)', { type: 'password', autocomplete: 'new-password' });
      const [l4, pw2] = f('Repeat the password', { type: 'password', autocomplete: 'new-password' });
      const [l5, hint] = f('Hint (optional)', { value: data.hint, placeholder: 'Shown after three failed attempts' });
      const meter = h('i', { style: { width: '0' } }), label = h('span', { class: 'xs muted' });
      const msg = h('div', { class: 'small', style: { color: 'var(--danger)', minHeight: '18px' } });
      let touched = !!data.name;
      full.addEventListener('input', () => { if (!touched) login.value = translit(full.value); });
      login.addEventListener('input', () => { touched = true; });
      pw.addEventListener('input', () => { const s = passwordStrength(pw.value); meter.style.width = (s.score + 1) * 20 + '%'; meter.style.background = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#16a34a'][s.score]; label.textContent = pw.value ? 'Strength: ' + s.label : ''; });
      card.replaceChildren(h('h1', {}, 'Administrator account'), h('p', { class: 'small' }, 'The password protects sign-in and actions that need administrator rights. Its hash (PBKDF2, 310,000 iterations) is stored only on this device; sign-in locks after several wrong attempts.'),
        h('div', { class: 'fields' }, l1, l2, l3, h('div', { class: 'strength' }, meter), label, l4, l5), msg, steps(1),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => show(0) }, 'Back'), h('button', { class: 'btn primary', onclick: () => {
          try { sys.users.validName(login.value.trim()); } catch (x) { msg.textContent = x.message; return login.focus(); }
          if (!full.value.trim()) { msg.textContent = 'Enter a name'; return full.focus(); }
          if (pw.value.length < 8) { msg.textContent = 'The password must be at least 8 characters'; return pw.focus(); }
          if (passwordStrength(pw.value).score < 1) { msg.textContent = 'The password is too simple'; return pw.focus(); }
          if (pw.value !== pw2.value) { msg.textContent = "The passwords don't match"; return pw2.focus(); }
          Object.assign(data, { fullName: full.value.trim(), name: login.value.trim(), password: pw.value, hint: hint.value.trim() });
          show(2);
        } }, 'Continue')));
      // Don't steal focus from a field the user already went to.
      setTimeout(() => { if (!card.contains(document.activeElement)) full.focus(); }, 50);
    }
    if (i === 2) {
      const choice = h('div', { class: 'choice' });
      const swatches = h('div', { class: 'swatches', style: { justifyContent: 'center' } });
      const render = () => {
        choice.replaceChildren(...[['light', 'Light', 'linear-gradient(135deg,#f5f5f7,#dcdce2)'], ['dark', 'Dark', 'linear-gradient(135deg,#2c2c2e,#0b0b0f)'], ['auto', 'Auto', 'linear-gradient(135deg,#f5f5f7 50%,#1c1c1e 50%)']].map(([v, l, bg]) => h('button', { class: data.theme === v && 'on', onclick: () => { data.theme = v; render(); } }, h('div', { class: 'prev', style: { background: bg } }), l)));
        swatches.replaceChildren(...Object.entries(ACCENTS).map(([k, [c, n]]) => h('button', { class: ['swatch', data.accent === k && 'on'], style: { '--c': c }, 'aria-label': n, 'data-tip': n, onclick: () => { data.accent = k; render(); } })));
      };
      render();
      card.replaceChildren(h('h1', {}, 'Appearance'), h('p', {}, 'Choose a theme and an accent color. You can change everything in Settings → Appearance.'), choice, swatches, steps(2),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => show(1) }, 'Back'), h('button', { class: 'btn primary', onclick: () => show(3) }, 'Continue')));
    }
    if (i === 3) {
      const btn = h('button', { class: 'btn primary lg' }, 'Get Started');
      const msg = h('div', { class: 'small', style: { color: 'var(--danger)' } });
      btn.onclick = async () => {
        btn.disabled = true; btn.textContent = 'Creating your account…';
        try {
          await sys.users.create({ name: data.name, fullName: data.fullName, password: data.password, hint: data.hint, role: 'admin' });
          const r = await sys.users.login(data.name, data.password);
          if (!r.ok) throw new Error("couldn't sign in");
          await shell.showRecoveryKey(await sys.users.newRecoveryKey(data.name));
          await sys.settings.loadUser(data.name);
          await sys.settings.set('appearance.theme', data.theme);
          await sys.settings.set('appearance.accent', data.accent);
          el.classList.add('out'); setTimeout(() => el.remove(), 460);
          startSession();
        } catch (x) { msg.textContent = x.message; btn.disabled = false; btn.textContent = 'Get Started'; }
      };
      card.replaceChildren(h('div', { class: 'logo', html: LOGO }), h('h1', {}, `All set, ${data.fullName}`),
        h('p', {}, 'Your home folder is /Users/' + data.name + '. Tips: ⌘ Space for search, F3 for Mission Control, Ctrl+Alt+T for Terminal. On iPad, a long press opens the context menu.'), msg, steps(3), btn);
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
  const pw = h('input', { class: 'field', type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const ok = await dialog({
    title: 'Administrator rights required', icon: 'shield',
    message: `${reason ? reason + '. ' : ''}${self ? 'Enter your password to allow this.' : 'An administrator can allow this: enter their name and password.'}`,
    body: h('div', { class: 'col-flex', style: { gap: '8px' } }, who, pw),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Allow', value: true, primary: true }],
    validate: async () => { try { await sys.users.elevate(pw.value, self ? cur.name : who.value); return null; } catch (e) { pw.select(); return e.code === 'EAUTH' ? 'Wrong password' : e.message; } },
  });
  return !!ok;
};
shell.askPermission = async (app, perm, reason) => {
  const p = PERMS[perm];
  const ok = await dialog({
    icon: appIcon(app.icon), title: `“${app.name}” wants access: ${p.name.toLowerCase()}`,
    message: (reason ? reason + '\n\n' : '') + p.desc + '. You can change this in Settings → Privacy.',
    buttons: [{ label: 'Deny', value: false }, { label: 'Allow', value: true, primary: true }],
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
    fill(list, ...[[rec.length ? 'Recommended' : null, rec], ['Other Apps', all || !rec.length ? rest : []]].flatMap(([t, apps]) => apps.length ? [t ? h('div', { class: 'menu-head' }, t) : null, ...apps.map((a) => h('button', { class: ['list-row', pick === a.id && 'sel'], style: { border: 0, background: pick === a.id ? null : 'none', width: '100%', textAlign: 'left' }, onclick: () => { pick = a.id; render(); }, ondblclick: () => { pick = a.id; list.closest('.alert').querySelector('.btn.primary').click(); } }, h('span', { class: 'fd-ico sm', style: { width: '24px', height: '24px' }, html: appIcon(a.icon) }), h('span', { class: 'grow' }, a.name)))] : []));
    hydrateIcons(list);
  };
  render();
  const r = await dialog({
    title: `Open “${basename(path)}” with…`, wide: true,
    body: h('div', { class: 'col-flex', style: { gap: '10px' } }, list, e ? h('label', { class: 'row-flex' }, always, h('span', {}, `Always open .${e} files with this app`)) : null,
      !all && rec.length ? h('button', { class: 'btn sm plain', onclick: (ev) => { all = true; render(); ev.target.remove(); } }, 'Show All Apps') : null),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Open', value: () => pick, primary: true }],
  });
  if (r && always.checked && e) await sys.apps.setDefault(e, r).catch(() => {});
  return r || null;
};
shell.toastError = (e) => {
  if (!e || e.code === 'ECANCELED') return;
  console.warn(e);
  sys.notify.post({ app: 'system', title: e.code ? errText(e.code) : 'Error', body: e.code ? (e.detail || '') : (e.message || String(e)), icon: 'circle-alert', transient: true, sound: false });
};

shell.toast = (body, { title = 'Done', icon = 'circle-check' } = {}) => sys.notify.post({ app: 'system', title, body, icon, transient: true, sound: false });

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
  desktop: { name: 'Desktop', run: () => sys.wm.showDesktop() },
  launchpad: { name: 'All Apps', run: () => P.launchpad() },
  notifications: { name: 'Notification Center', run: () => P.notificationCenter() },
  lock: { name: 'Lock Screen', run: () => shell.lock() },
  screensaver: { name: 'Screensaver', run: () => sys.power.sleep() },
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
        el.textContent = `FPS ${Math.round(frames * 1000 / (t - last))}\nWindows ${sys.wm.wins.length} · Processes ${sys.proc.list().length}${m ? `\nJS ${(m.usedJSHeapSize / 1048576).toFixed(0)} MB` : ''}\nDOM ${document.getElementsByTagName('*').length}`;
        frames = 0; last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }, true);
}

export { shell };
