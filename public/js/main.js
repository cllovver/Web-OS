// Boot: detect backend, show the lock screen, then build the desktop.
import { api, freeName } from './api.js';
import { h, notify, contextMenu, onContext, dialog, ask, confirmBox, on, emit, esc } from './ui.js';
import { LOGO, LOGO_MONO, fileIcon, UI } from './icons.js';
import { initWM, registerApp, launch, allApps, renderDock, dockMagnify, setPinned } from './wm.js';
import { appFor, kindOf, join, basename, humanSize } from './filetypes.js';
import finder from './apps/finder.js';
import browser from './apps/browser.js';
import terminal from './apps/terminal.js';
import textedit from './apps/textedit.js';
import preview from './apps/preview.js';
import player from './apps/player.js';
import runner from './apps/runner.js';
import shield from './apps/shield.js';
import settingsApp from './apps/settings.js';

export const DEFAULTS = { theme: 'dark', accent: 'blue', wallpaper: 'aurora', iconSize: 64, dockSize: 54, magnify: true, autoLock: 15, desktopIcons: true, sounds: false };
export const settings = { ...DEFAULTS };
const $ = (s) => document.querySelector(s);

// ---------- settings ----------
export async function saveSettings(patch) {
  Object.assign(settings, patch);
  applySettings();
  await api.saveSettings(settings);
}
let wallpaperUrl = null;
async function applySettings() {
  const root = document.documentElement;
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.accent = settings.accent;
  root.style.setProperty('--icon-size', settings.iconSize + 'px');
  root.style.setProperty('--dock-size', settings.dockSize + 'px');
  const wp = $('#wallpaper');
  if (String(settings.wallpaper).startsWith('file:')) {
    try {
      const u = await api.fs.url(settings.wallpaper.slice(5));
      if (wallpaperUrl?.startsWith('blob:') && wallpaperUrl !== u) URL.revokeObjectURL(wallpaperUrl);
      wallpaperUrl = u;
      wp.className = 'wp-image';
      wp.style.backgroundImage = `url("${u}")`;
    } catch { wp.className = 'wp-aurora'; wp.style.backgroundImage = ''; }
  } else { wp.className = 'wp-' + settings.wallpaper; wp.style.backgroundImage = ''; }
  dockMagnify(settings.magnify);
  $('#desktop-icons').hidden = !settings.desktopIcons;
  emit('settings', settings);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => settings.theme === 'auto' && applySettings());

// ---------- open a file with the right app ----------
export async function openFile(entry) {
  if (entry.type === 'dir') return launch('finder', { path: entry.path });
  const app = appFor(entry.name);
  if (!app) {
    const r = await dialog({ title: `Чем открыть «${entry.name}»?`, message: 'Для этого типа файла нет программы.', buttons: [
      { label: 'Отмена', value: null }, { label: 'Как текст', value: 'textedit' }, { label: 'Скачать', value: 'dl', primary: true }] });
    if (r === 'dl') return download(entry);
    if (r) launch(r, { path: entry.path });
    return;
  }
  return launch(app, { path: entry.path, title: entry.name });
}
export async function download(entry) {
  const a = h('a', { href: await api.fs.downloadUrl(entry.path), download: entry.name });
  document.body.append(a); a.click(); a.remove();
}

// Upload files (from picker, drag & drop, or iPad Files) into a folder with scanning and progress.
export async function uploadFiles(files, dir) {
  for (const f of files) {
    const dest = await freeName(dir, f.name);
    const n = notify('Загрузка', `${f.name} · 0%`, { icon: UI.upload, timeout: 0 });
    try {
      const r = await api.fs.write(dest, f, (p) => n.set('Загрузка', `${f.name} · ${Math.round(p * 100)}%`));
      n.close();
      if (r.quarantined) {
        notify('Угроза заблокирована', `${f.name}: ${r.scan.threats.map((t) => t.name).join(', ')}. Файл в карантине.`, { icon: UI.shield, timeout: 9000 });
        emit('shield-alert');
      } else if (r.scan?.verdict === 'suspicious') {
        notify('Подозрительный файл', `${f.name}: ${r.scan.threats.map((t) => t.name).join(', ')}`, { icon: UI.shield, timeout: 8000 });
      }
    } catch (e) { n.close(); notify('Не загрузилось', `${f.name}: ${e.message}`); }
  }
  emit('fs-change', { dir });
}

export function pickFiles(dir) {
  const input = h('input', { type: 'file', multiple: true, style: { display: 'none' } });
  input.addEventListener('change', () => { uploadFiles([...input.files], dir); input.remove(); });
  document.body.append(input);
  input.click();
}

export async function moveToTrash(entries) {
  for (const e of entries) {
    if (e.path.startsWith('/Trash/')) await api.fs.remove(e.path);
    else await api.fs.move(e.path, await freeName('/Trash', e.name));
  }
  emit('fs-change', {});
}

// ---------- lock screen ----------
function clockText(d = new Date()) {
  return { time: d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), date: d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) };
}

function showLock(status) {
  const lock = $('#lock');
  lock.hidden = false;
  lock.classList.add('in');
  $('#os').classList.add('locked');
  document.body.classList.add('is-locked');
  const setup = !status.configured && api.mode === 'local';
  const form = lock.querySelector('form');
  const input = form.querySelector('input[name=password]');
  const confirmInput = form.querySelector('input[name=confirm]');
  const msg = lock.querySelector('.lock-msg');
  const hint = lock.querySelector('.lock-hint');
  confirmInput.hidden = !setup;
  input.placeholder = setup ? 'Придумай пароль (от 8 символов)' : 'Пароль';
  hint.textContent = setup ? 'Первый запуск: задай пароль для входа' : api.mode === 'local' ? 'Демо-режим: данные хранятся только на этом устройстве' : '';
  if (api.mode === 'server' && !status.configured) msg.textContent = 'Пароль не задан на сервере: выполни npm run set-password';
  const tick = () => { const c = clockText(); lock.querySelector('.lock-time').textContent = c.time; lock.querySelector('.lock-date').textContent = c.date; };
  tick();
  const timer = setInterval(tick, 1000 * 10);
  let lockTimer = null;
  const countdown = (ms) => {
    clearInterval(lockTimer);
    const end = Date.now() + ms;
    input.disabled = true;
    const upd = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) { clearInterval(lockTimer); input.disabled = false; msg.textContent = ''; input.focus(); return; }
      msg.textContent = `Слишком много попыток. Подожди ${left >= 60 ? Math.ceil(left / 60) + ' мин' : left + ' с'}`;
    };
    upd(); lockTimer = setInterval(upd, 1000);
  };
  if (status.lockedMs) countdown(status.lockedMs);
  setTimeout(() => input.focus(), 300);

  return new Promise((resolve) => {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const pw = input.value;
      if (!pw) return;
      msg.textContent = '';
      if (setup) {
        if (pw.length < 8) { msg.textContent = 'Минимум 8 символов'; return; }
        if (pw !== confirmInput.value) { msg.textContent = 'Пароли не совпадают'; return; }
        await api.setup(pw);
      }
      form.classList.add('busy');
      const r = await api.login(pw).catch(() => ({ ok: false, error: 'Нет связи с сервером' }));
      form.classList.remove('busy');
      if (r.ok) {
        input.value = ''; confirmInput.value = '';
        clearInterval(timer); clearInterval(lockTimer);
        lock.classList.remove('in');
        $('#os').classList.remove('locked');
        document.body.classList.remove('is-locked');
        setTimeout(() => { lock.hidden = true; }, 400);
        resolve();
        return;
      }
      form.classList.add('shake'); setTimeout(() => form.classList.remove('shake'), 500);
      input.value = '';
      if (r.lockedMs) countdown(r.lockedMs);
      else msg.textContent = (r.error || 'Неверный пароль') + (r.attemptsLeft != null && r.attemptsLeft <= 3 ? ` · осталось попыток: ${r.attemptsLeft}` : '');
    };
  });
}

export async function lockNow() {
  await api.logout();
  location.reload(); // drop every in-memory secret, blob URL and open window
}

// Auto-lock after inactivity.
let lastActivity = Date.now();
['pointerdown', 'keydown', 'wheel'].forEach((t) => addEventListener(t, () => { lastActivity = Date.now(); }, { passive: true, capture: true }));
setInterval(() => { if (settings.autoLock > 0 && unlocked && Date.now() - lastActivity > settings.autoLock * 60e3) lockNow(); }, 15e3);
let unlocked = false;

// ---------- desktop icons ----------
let selected = new Set();
async function renderDesktop() {
  const box = $('#desktop-icons');
  let list = [];
  try { list = await api.fs.list('/Desktop'); } catch {}
  list.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  box.replaceChildren(...list.map((e) => {
    const icon = h('div', { class: 'dicon', tabindex: 0, dataset: { path: e.path } },
      h('div', { class: 'dicon-img', html: fileIcon(e) }), h('div', { class: 'dicon-name' }, e.name));
    if (kindOf(e.name) === 'image') thumb(icon.querySelector('.dicon-img'), e);
    icon.addEventListener('pointerdown', (ev) => { icon.dataset.touch = ev.pointerType === 'mouse' ? '' : '1'; });
    icon.addEventListener('click', (ev) => {
      if (icon.dataset.longpressed) return;
      if (icon.dataset.touch) return openFile(e); // one tap opens on iPad
      if (!ev.metaKey && !ev.shiftKey) { selected.clear(); box.querySelectorAll('.sel').forEach((x) => x.classList.remove('sel')); }
      selected.add(e.path); icon.classList.add('sel');
    });
    icon.addEventListener('dblclick', () => openFile(e));
    icon.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') openFile(e); });
    onContext(icon, (x, y) => contextMenu(x, y, [
      { label: 'Открыть', action: () => openFile(e) },
      { label: 'Переименовать', action: async () => { const n = await ask('Новое имя', e.name); if (n && n !== e.name) { await api.fs.move(e.path, join('/Desktop', n)).catch((er) => notify('Ошибка', er.message)); emit('fs-change', {}); } } },
      { label: 'Скачать', action: () => download(e), hidden: e.type === 'dir' },
      { label: 'Проверить на вирусы', action: () => launch('shield', { scanPath: e.path }), hidden: e.type === 'dir' },
      '-',
      { label: 'В корзину', danger: true, action: () => moveToTrash([e]) },
    ]));
    return icon;
  }));
}
export async function thumb(container, e) {
  if (e.size > 15 * 1048576) return;
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
  img.onload = () => { container.replaceChildren(img); container.classList.add('thumb'); };
  img.src = await api.fs.url(e.path);
}

// ---------- spotlight ----------
// Safe arithmetic for Spotlight (no eval: the page's CSP forbids it anyway).
export function calc(src) {
  const t = src.replace(/,/g, '.').match(/\d*\.?\d+|[-+*/()%]/g) || [];
  let i = 0;
  const num = () => {
    const x = t[i++];
    if (x === '(') { const v = add(); if (t[i++] !== ')') throw 0; return v; }
    if (x === '-') return -num();
    if (x === '+') return num();
    const v = parseFloat(x); if (Number.isNaN(v)) throw 0;
    if (t[i] === '%') { i++; return v / 100; }
    return v;
  };
  const mul = () => { let v = num(); while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * num() : v / num(); return v; };
  const add = () => { let v = mul(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + mul() : v - mul(); return v; };
  const v = add();
  if (i !== t.length) throw 0;
  return v;
}

function spotlight() {
  const sp = $('#spotlight');
  if (!sp.hidden) return closeSpot();
  sp.hidden = false;
  const input = sp.querySelector('input'), res = sp.querySelector('.sp-results');
  input.value = ''; res.replaceChildren();
  requestAnimationFrame(() => { sp.classList.add('in'); input.focus(); });
  let items = [], idx = 0, seq = 0;
  const draw = () => res.replaceChildren(...items.map((it, i) => {
    const row = h('button', { class: 'sp-row' + (i === idx ? ' on' : '') }, h('span', { class: 'sp-ic', html: it.icon }), h('span', { class: 'sp-name' }, it.name), h('span', { class: 'sp-sub' }, it.sub || ''));
    row.addEventListener('click', () => { closeSpot(); it.run(); });
    return row;
  }));
  input.oninput = async () => {
    const q = input.value.trim().toLowerCase();
    const my = ++seq;
    idx = 0;
    if (!q) { items = []; return draw(); }
    const appsHit = allApps().filter((a) => a.name.toLowerCase().includes(q) || a.id.includes(q)).map((a) => ({ icon: a.icon, name: a.name, sub: 'Программа', run: () => launch(a.id) }));
    const calcHit = /^[\d\s+\-*/().,%]+$/.test(q) && /\d/.test(q) ? (() => { try { const v = calc(q); return Number.isFinite(v) ? [{ icon: UI.search, name: '= ' + +v.toFixed(10), sub: 'Калькулятор', run: () => navigator.clipboard?.writeText(String(v)) }] : []; } catch { return []; } })() : [];
    items = [...calcHit, ...appsHit, { icon: browser.icon, name: `Искать «${input.value.trim()}» в интернете`, sub: 'Браузер', run: () => launch('browser', { url: input.value.trim() }) }];
    draw();
    const files = await api.fs.search(q).catch(() => []);
    if (my !== seq) return;
    items.splice(items.length - 1, 0, ...files.slice(0, 12).map((f) => ({ icon: fileIcon(f), name: f.name, sub: f.path.replace(/\/[^/]+$/, '') || '/', run: () => openFile(f) })));
    draw();
  };
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); }
    if (e.key === 'Enter' && items[idx]) { const it = items[idx]; closeSpot(); it.run(); }
    if (e.key === 'Escape') closeSpot();
  };
}
function closeSpot() { const sp = $('#spotlight'); sp.classList.remove('in'); setTimeout(() => { sp.hidden = true; }, 150); }

// ---------- menu bar ----------
function initMenubar() {
  $('#mb-logo').innerHTML = LOGO_MONO;
  $('#mb-logo').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, [
      { label: 'Об этой системе', action: about },
      { label: 'Настройки…', shortcut: '⌘,', action: () => launch('settings') },
      { label: 'Защита (Shield)', action: () => launch('shield') },
      '-',
      { label: 'Заблокировать экран', shortcut: '⌃⌘Q', action: lockNow },
    ]);
  };
  $('#mb-search').innerHTML = UI.search;
  $('#mb-search').onclick = spotlight;
  $('#mb-shield').innerHTML = UI.shield;
  $('#mb-shield').onclick = () => launch('shield');
  $('#mb-mode').innerHTML = api.mode === 'server' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 18.5a4.5 4.5 0 0 1 .4-9A6 6 0 0 1 18.8 9 4.8 4.8 0 0 1 18 18.5z"/></svg>' : '<span class="demo-badge">ДЕМО</span>';
  $('#mb-mode').title = api.mode === 'server' ? 'Облако подключено' : 'Демо-режим: файлы только на этом устройстве';
  const tick = () => { const d = new Date(); $('#mb-clock').textContent = d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' }) + '  ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
  tick(); setInterval(tick, 5000);
  addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.code === 'Space' || e.key === 'k')) { e.preventDefault(); spotlight(); }
    if (mod && e.key === ',') { e.preventDefault(); launch('settings'); }
    if (mod && e.ctrlKey && e.metaKey && e.key.toLowerCase() === 'q') { e.preventDefault(); lockNow(); }
  });
  on('shield-alert', () => { $('#mb-shield').classList.add('alert'); setTimeout(() => $('#mb-shield').classList.remove('alert'), 6000); });
}

async function about() {
  const u = await api.fs.usage().catch(() => null);
  dialog({
    icon: LOGO, title: 'Nimbus',
    message: `Версия ${api.version} · ${api.mode === 'server' ? 'облачный режим' : 'демо-режим (данные на этом устройстве)'}${u ? `\nФайлов: ${u.files}, занято ${humanSize(u.bytes)}${u.free != null ? `, свободно ${humanSize(u.free)}` : ''}` : ''}`,
  });
}

// ---------- desktop interactions ----------
function initDesktop() {
  const desk = $('#desktop');
  onContext(desk, (x, y, e) => {
    if (e.target.closest('.window,.dicon')) return;
    contextMenu(x, y, [
      { label: 'Новая папка', action: async () => { const n = await ask('Имя папки', 'Новая папка'); if (n) { await api.fs.mkdir(await freeName('/Desktop', n)); emit('fs-change', {}); } } },
      { label: 'Новый текстовый файл', action: async () => { const n = await ask('Имя файла', 'Заметка.txt'); if (n) { const p = await freeName('/Desktop', n); await api.fs.write(p, ''); emit('fs-change', {}); launch('textedit', { path: p }); } } },
      { label: 'Загрузить файлы…', action: () => pickFiles('/Desktop') },
      '-',
      { label: 'Сменить обои…', action: () => launch('settings', { section: 'appearance' }) },
    ]);
  });
  desk.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.dicon')) { selected.clear(); document.querySelectorAll('.dicon.sel').forEach((x) => x.classList.remove('sel')); }
  });
  // Drag & drop upload: onto the desktop goes to /Desktop; Finder windows handle their own drops.
  addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); desk.classList.add('drop'); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) desk.classList.remove('drop'); });
  addEventListener('drop', (e) => {
    desk.classList.remove('drop');
    if (!e.dataTransfer?.files?.length || e.defaultPrevented) return;
    e.preventDefault();
    uploadFiles([...e.dataTransfer.files], '/Desktop');
  });
  on('fs-change', () => renderDesktop());
}

// ---------- boot ----------
async function boot() {
  $('#boot-logo').innerHTML = LOGO;
  $('#lock .lock-avatar').innerHTML = LOGO;
  const status = await api.detect();
  document.documentElement.dataset.mode = api.mode;
  // Use saved look on the lock screen too (local mode keeps it on-device; server needs login first).
  if (api.mode === 'local') Object.assign(settings, DEFAULTS, await api.loadSettings());
  await applySettings();
  $('#boot').classList.add('done');
  setTimeout(() => $('#boot').remove(), 600);
  if (!status.authed) await showLock(status);
  unlocked = true;
  lastActivity = Date.now();
  if (api.mode === 'local') await api.fs.init();
  Object.assign(settings, DEFAULTS, await api.loadSettings());
  await applySettings();

  for (const a of [finder, browser, terminal, textedit, preview, player, runner, shield, settingsApp]) registerApp(a);
  initWM({ desktop: $('#windows'), dock: $('#dock'), menubarApp: $('#mb-app'), menubarMenus: $('#mb-menus') });
  initMenubar();
  initDesktop();
  renderDesktop();
  if (!localStorage.getItem('nimbus.welcomed')) {
    localStorage.setItem('nimbus.welcomed', '1');
    setTimeout(() => notify('Добро пожаловать в Nimbus', api.mode === 'server' ? 'Файлы хранятся в твоём облаке и проверяются Shield.' : 'Это демо: файлы хранятся на этом устройстве. Для облака и браузера нужен сервер.', { icon: LOGO, timeout: 7000 }), 600);
  }
}

boot().catch((e) => { console.error(e); document.body.append(h('pre', { class: 'fatal' }, 'Ошибка запуска: ' + e.message)); });

export { setPinned, renderDock, esc, confirmBox };
