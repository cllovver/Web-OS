import { api, freeName } from '../api.js';
import { h, notify, dialog, confirmBox } from '../ui.js';
import { APP_ICONS, LOGO } from '../icons.js';
import { humanSize, kindOf } from '../filetypes.js';
import { settings, saveSettings, lockNow, DEFAULTS } from '../main.js';

const ACCENTS = { blue: '#0a84ff', purple: '#bf5af2', pink: '#ff375f', red: '#ff453a', orange: '#ff9f0a', yellow: '#e6b800', green: '#30d158', graphite: '#8e8e93' };
const WALLS = { aurora: 'Аврора', sonoma: 'Закат', ocean: 'Океан', dawn: 'Рассвет', forest: 'Лес', graphite: 'Графит' };
const SECTIONS = [['appearance', 'Оформление'], ['desktop', 'Рабочий стол и Dock'], ['security', 'Безопасность'], ['storage', 'Хранилище'], ['about', 'О системе']];

export default {
  id: 'settings', name: 'Настройки', icon: APP_ICONS.settings, width: 720, height: 540, single: true,
  async launch(win, args) {
    let section = args.section || 'appearance';
    const nav = h('nav', { class: 'sidebar' });
    const pane = h('div', { class: 'pane' });
    win.body.append(h('div', { class: 'split' }, nav, h('div', { class: 'content' }, pane)));
    this.onArgs = (_w, a) => { if (a.section) { section = a.section; render(); } };

    const seg = (key, opts) => h('div', { class: 'seg' }, Object.entries(opts).map(([v, label]) => h('button', { class: settings[key] === v ? 'on' : '', onclick: () => set({ [key]: v }) }, label)));
    const toggle = (key) => { const t = h('input', { type: 'checkbox', class: 'toggle' }); t.checked = !!settings[key]; t.onchange = () => set({ [key]: t.checked }); return t; };
    const range = (key, min, max, step = 1) => { const r = h('input', { type: 'range', min, max, step, value: settings[key] }); r.oninput = () => saveSettings({ [key]: +r.value }); return r; };
    const row = (label, control, hint) => h('div', { class: 'row' }, h('div', {}, h('label', {}, label), hint ? h('small', {}, hint) : null), control);
    async function set(patch) { await saveSettings(patch); render(); }

    async function render() {
      nav.replaceChildren(...SECTIONS.map(([id, label]) => h('button', { class: 'side-item' + (id === section ? ' on' : ''), onclick: () => { section = id; render(); win.el.classList.remove('sidebar-open'); } }, label)));
      const s = settings;
      if (section === 'appearance') {
        const wps = h('div', { class: 'wps' }, Object.entries(WALLS).map(([id, label]) => h('button', { class: `wp wp-${id}${s.wallpaper === id ? ' on' : ''}`, onclick: () => set({ wallpaper: id }) }, h('span', {}, label))),
          h('button', { class: 'wp' + (String(s.wallpaper).startsWith('file:') ? ' on' : ''), style: { background: 'var(--bg3)', display: 'grid', placeItems: 'center', fontSize: '12px' }, onclick: pickWallpaper }, 'Своё фото…'));
        pane.replaceChildren(h('h2', {}, 'Оформление'),
          h('div', { class: 'group' },
            row('Тема', seg('theme', { light: 'Светлая', dark: 'Тёмная', auto: 'Авто' })),
            row('Цвет акцента', h('div', { class: 'swatches' }, Object.entries(ACCENTS).map(([id, c]) => h('button', { class: 'swatch' + (s.accent === id ? ' on' : ''), style: { background: c }, 'aria-label': id, onclick: () => set({ accent: id }) }))))),
          h('h3', {}, 'Обои'), h('div', { class: 'group' }, wps));
      }
      if (section === 'desktop') {
        pane.replaceChildren(h('h2', {}, 'Рабочий стол и Dock'), h('div', { class: 'group' },
          row('Значки на рабочем столе', toggle('desktopIcons')),
          row('Размер значков', range('iconSize', 40, 96, 4)),
          row('Размер Dock', range('dockSize', 36, 80, 2)),
          row('Увеличение Dock', toggle('magnify'), 'Работает с мышью и трекпадом')),
          h('button', { class: 'btn', onclick: async () => { if (await confirmBox('Сбросить оформление?', '', 'Сбросить')) set({ ...DEFAULTS, autoLock: s.autoLock }); } }, 'Сбросить по умолчанию'));
      }
      if (section === 'security') {
        const lockSel = h('select', { class: 'field', onchange: (e) => set({ autoLock: +e.target.value }) },
          [[0, 'Никогда'], [1, '1 минута'], [5, '5 минут'], [15, '15 минут'], [30, '30 минут'], [60, '1 час']].map(([v, l]) => h('option', { value: v, selected: s.autoLock === v }, l)));
        pane.replaceChildren(h('h2', {}, 'Безопасность'), h('div', { class: 'group' },
          row('Автоблокировка', lockSel, 'Экран блокируется при бездействии'),
          row('Сменить пароль', h('button', { class: 'btn', onclick: changePassword }, 'Сменить…'), api.mode === 'server' ? 'После смены нужно войти заново на всех устройствах' : null),
          row('Заблокировать сейчас', h('button', { class: 'btn', onclick: lockNow }, 'Заблокировать'), 'Сочетание ⌃⌘Q'),
          api.mode === 'server' ? row('Выйти на всех устройствах', h('button', { class: 'btn danger', onclick: async () => { if (await confirmBox('Выйти везде?', 'Все устройства, включая это, потребуют пароль.', 'Выйти', true)) { await api.logoutAll(); location.reload(); } } }, 'Выйти везде')) : null),
          h('h3', {}, 'Как защищён Nimbus'),
          h('div', { class: 'group' }, h('div', { class: 'row' }, h('small', { style: { whiteSpace: 'pre-line' } }, api.mode === 'server'
            ? 'Пароль хранится только в виде хеша scrypt. Сессия — в защищённой cookie (HttpOnly, SameSite=Strict). После 5 ошибок вход блокируется с растущей паузой, при массовом подборе блокируется для всех. Строгая политика CSP, защита от CSRF, запрет встраивания в чужие сайты. Программы и сайты работают в изолированной песочнице, загрузки и файлы проверяет Shield.'
            : 'Демо-режим: пароль хранится в виде хеша PBKDF2 на этом устройстве, файлы — в хранилище браузера. Для настоящей защиты и облака запусти сервер Nimbus.'))));
      }
      if (section === 'storage') {
        pane.replaceChildren(h('h2', {}, 'Хранилище'), h('div', { class: 'empty' }, 'Считаю…'));
        const u = await api.fs.usage().catch(() => null);
        const pct = u?.total ? Math.min(100, ((u.total - u.free) / u.total) * 100) : null;
        pane.replaceChildren(h('h2', {}, 'Хранилище'), h('div', { class: 'group' },
          row('Режим', h('span', {}, api.mode === 'server' ? 'Облако (сервер Nimbus)' : 'Это устройство (демо)')),
          row('Файлов', h('span', {}, String(u?.files ?? '—'))),
          row('Занято файлами', h('span', {}, humanSize(u?.bytes))),
          u?.free != null ? row('Свободно', h('span', {}, `${humanSize(u.free)} из ${humanSize(u.total)}`)) : null,
          pct != null ? h('div', { class: 'row' }, h('div', { class: 'progress', style: { flex: 1 } }, h('i', { style: { width: pct + '%', animation: 'none' } }))) : null));
      }
      if (section === 'about') {
        pane.replaceChildren(h('div', { style: { textAlign: 'center', padding: '20px 0' } },
          h('div', { html: LOGO, style: { width: '96px', height: '96px', margin: '0 auto 10px' } }),
          h('h2', { style: { margin: 0 } }, 'Nimbus'), h('p', { style: { color: 'var(--fg2)' } }, `Версия ${api.version} · ${api.mode === 'server' ? 'облачный режим' : 'демо-режим'}`)),
          h('div', { class: 'group' },
            row('Как на iPad', h('span', {}), 'Safari → «Поделиться» → «На экран Домой». Nimbus откроется на весь экран, как приложение.'),
            row('Сочетания клавиш', h('span', {}), '⌘ Пробел — поиск · ⌘W — закрыть окно · ⌘M — свернуть · ⌘, — настройки · ⌃⌘Q — блокировка')));
      }
    }
    async function pickWallpaper() {
      const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
      input.onchange = async () => {
        const f = input.files[0];
        input.remove();
        if (!f || kindOf(f.name) !== 'image') return;
        const p = await freeName('/Pictures', f.name);
        const r = await api.fs.write(p, f).catch((e) => { notify('Ошибка', e.message); return null; });
        if (r && !r.quarantined) set({ wallpaper: 'file:' + p });
      };
      document.body.append(input); input.click();
    }
    async function changePassword() {
      const cur = await dialog({ title: 'Текущий пароль', input: { type: 'password' }, buttons: [{ label: 'Отмена', value: null }, { label: 'Далее', value: true, primary: true }] });
      if (!cur) return;
      const next = await dialog({ title: 'Новый пароль', message: 'Не короче 8 символов. Лучше фраза из нескольких слов.', input: { type: 'password' }, buttons: [{ label: 'Отмена', value: null }, { label: 'Далее', value: true, primary: true }] });
      if (!next) return;
      const again = await dialog({ title: 'Повтори новый пароль', input: { type: 'password' }, buttons: [{ label: 'Отмена', value: null }, { label: 'Сохранить', value: true, primary: true }] });
      if (again !== next) return notify('Пароль', 'Пароли не совпадают');
      try {
        await api.changePassword(cur, next);
        notify('Пароль изменён', api.mode === 'server' ? 'Войди с новым паролем' : '');
        if (api.mode === 'server') setTimeout(() => location.reload(), 1200);
      } catch (e) { notify('Пароль не изменён', e.message); }
    }
    render();
  },
};
