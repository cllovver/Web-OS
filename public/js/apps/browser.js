// Browser: the page is rendered by Chromium on the Nimbus server and streamed here as images.
import { api } from '../api.js';
import { h, notify, emit } from '../ui.js';
import { APP_ICONS, UI } from '../icons.js';

const FAVS = [
  ['Google', 'google.com', '#4285f4', 'G'], ['YouTube', 'youtube.com', '#ff0033', '▶'], ['Wikipedia', 'ru.wikipedia.org', '#555', 'W'],
  ['GitHub', 'github.com', '#24292f', '◆'], ['DuckDuckGo', 'duckduckgo.com', '#de5833', 'D'], ['Яндекс', 'ya.ru', '#fc3f1d', 'Я'],
];
const KBD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>';

export default {
  id: 'browser', name: 'Браузер', icon: APP_ICONS.browser, width: 1000, height: 660, minWidth: 360,
  async launch(win, args) {
    const addr = h('input', { class: 'field addr', type: 'url', placeholder: 'Поиск или адрес сайта', enterkeyhint: 'go', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    const kbdBtn = h('button', { class: 'tb', 'aria-label': 'Клавиатура', html: KBD });
    win.toolbar.append(
      h('button', { class: 'tb', 'aria-label': 'Назад', html: UI.back, onclick: () => send({ t: 'back' }) }),
      h('button', { class: 'tb', 'aria-label': 'Вперёд', html: UI.fwd, onclick: () => send({ t: 'fwd' }) }),
      h('button', { class: 'tb', 'aria-label': 'Обновить', html: UI.reload, onclick: () => send({ t: 'reload' }) }),
      kbdBtn);
    win.toolbar.style.flex = '1';
    win.toolbar.style.marginLeft = '8px';
    win.toolbar.insertBefore(addr, kbdBtn);
    win.el.querySelector('.w-title').hidden = true;

    const canvas = h('canvas');
    const bar = h('div', { class: 'loading', style: { width: '0' } });
    const kbd = h('textarea', { class: 'bkbd', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Ввод текста на странице' });
    const screen = h('div', { class: 'bscreen', tabindex: 0 }, canvas, bar, kbd);
    win.body.append(screen);

    const start = h('div', { class: 'start-page' }, h('h2', { style: { margin: 0 } }, 'Избранное'),
      h('div', { class: 'favs' }, FAVS.map(([n, u, c, g]) => h('button', { class: 'fav', onclick: () => nav(u) }, h('b', { style: { background: c } }, g), n))),
      h('small', { style: { color: 'var(--fg3)', maxWidth: '420px', textAlign: 'center', padding: '0 20px' } }, 'Сайты открываются на сервере Nimbus: твоё устройство и IP не видны сайтам, загрузки проверяются Shield и сохраняются в «Загрузки».'));

    if (api.mode !== 'server') {
      screen.append(h('div', { class: 'bmsg' }, h('div', {},
        h('h3', {}, 'Браузеру нужен сервер Nimbus'),
        'В демо-режиме (GitHub Pages) сервера нет, поэтому сайты нельзя открыть изнутри системы. Когда Nimbus будет запущен на сервере, браузер заработает: страницы будут открываться на сервере, а сюда приходить картинкой.',
        h('p', {}, h('button', { class: 'btn primary', onclick: () => { const u = addr.value.trim(); if (u) window.open(/^https?:/.test(u) ? u : 'https://duckduckgo.com/?q=' + encodeURIComponent(u), '_blank', 'noopener'); } }, 'Открыть адрес в обычном браузере')))));
      addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') screen.querySelector('.btn').click(); });
      return;
    }

    let ws, vw = 0, vh = 0, closed = false;
    const ctx = canvas.getContext('2d');
    let pending = null;
    function connect() {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/browser`);
      ws.binaryType = 'blob';
      ws.onopen = () => { resize(); if (args.url) nav(args.url); else screen.append(start); };
      ws.onmessage = async (ev) => {
        if (typeof ev.data !== 'string') {
          pending = ev.data;
          const bmp = await createImageBitmap(pending).catch(() => null);
          if (!bmp) return;
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
          ctx.drawImage(bmp, 0, 0);
          bmp.close?.();
          return;
        }
        const m = JSON.parse(ev.data);
        if (m.t === 'state') {
          if (document.activeElement !== addr && m.url && m.url !== 'about:blank') addr.value = m.url;
          if (m.url && m.url !== 'about:blank') start.remove();
          win.setTitle(m.title || 'Браузер');
          bar.style.width = m.loading ? '70%' : '100%';
          if (!m.loading) setTimeout(() => { bar.style.width = '0'; }, 300);
        }
        if (m.t === 'toast') notify('Браузер', m.message);
        if (m.t === 'error') screen.append(h('div', { class: 'bmsg' }, h('div', {}, h('h3', {}, 'Браузер недоступен'), m.message)));
        if (m.t === 'download') {
          const r = m.result;
          notify(r.quarantined ? 'Загрузка заблокирована' : 'Загрузка завершена', r.quarantined ? `${m.name}: угроза, файл в карантине` : `${m.name} → Загрузки${r.verdict === 'suspicious' ? ' (подозрительный)' : ''}`, { icon: r.quarantined ? UI.shield : UI.share });
          emit('fs-change', {});
        }
      };
      ws.onclose = () => { if (!closed) setTimeout(() => !closed && connect(), 1500); };
    }
    const send = (m) => ws?.readyState === 1 && ws.send(JSON.stringify(m));
    function nav(u) { start.remove(); addr.value = u; addr.blur(); send({ t: 'nav', url: u }); }
    function resize() {
      const r = screen.getBoundingClientRect();
      const w = Math.round(r.width), hh = Math.round(r.height);
      if (w < 50 || (w === vw && hh === vh)) return;
      vw = w; vh = hh;
      send({ t: 'resize', w, h: hh });
    }
    win.onResize = () => { clearTimeout(win._rz); win._rz = setTimeout(resize, 150); };
    new ResizeObserver(() => win.onResize()).observe(screen);
    addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') nav(addr.value.trim()); });
    addr.addEventListener('focus', () => addr.select());

    // Map screen coordinates to the remote viewport.
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * vw, y: ((e.clientY - r.top) / r.height) * vh }; };
    let touch = null;
    screen.addEventListener('pointerdown', (e) => {
      if (e.target === kbd) return;
      screen.focus({ preventScroll: true });
      screen.setPointerCapture(e.pointerId);
      const p = pos(e);
      if (e.pointerType === 'mouse') send({ t: 'down', ...p, button: e.button });
      else touch = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, p };
    });
    screen.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { if (e.buttons) send({ t: 'move', ...pos(e) }); return; }
      if (!touch) return;
      const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
      if (!touch.moved && Math.hypot(e.clientX - touch.sx, e.clientY - touch.sy) < 8) return;
      touch.moved = true;
      send({ t: 'wheel', ...touch.p, dx: -dx * 1.6, dy: -dy * 1.6 }); // finger drag = scroll
      touch.x = e.clientX; touch.y = e.clientY;
    });
    screen.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') return send({ t: 'up', ...pos(e) });
      if (touch && !touch.moved) { send({ t: 'click', ...touch.p }); }
      touch = null;
    });
    screen.addEventListener('contextmenu', (e) => { e.preventDefault(); });
    screen.addEventListener('wheel', (e) => { e.preventDefault(); send({ t: 'wheel', ...pos(e), dx: e.deltaX, dy: e.deltaY }); }, { passive: false });

    // Keyboard: physical keys while the screen is focused, or the on-screen keyboard via a hidden textarea.
    const SPECIAL = { Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Escape: 'Escape', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey) {
        if (['a', 'c', 'v', 'x', 'z'].includes(e.key.toLowerCase())) { send({ t: 'key', key: 'Control+' + e.key.toLowerCase() }); e.preventDefault(); }
        return;
      }
      if (SPECIAL[e.key]) { e.preventDefault(); send({ t: 'key', key: SPECIAL[e.key] }); }
      else if (e.target === screen && e.key.length === 1) { e.preventDefault(); send({ t: 'type', text: e.key }); }
    };
    screen.addEventListener('keydown', onKey);
    kbd.addEventListener('keydown', onKey);
    kbd.addEventListener('input', () => { if (kbd.value) { send({ t: 'type', text: kbd.value }); kbd.value = ''; } });
    kbdBtn.addEventListener('click', () => { kbd.focus(); });
    screen.addEventListener('paste', (e) => { const t = e.clipboardData.getData('text'); if (t) send({ t: 'type', text: t }); });

    win.onClose.push(() => { closed = true; ws?.close(); });
    win.menus = () => [{ label: 'Файл', items: [{ label: 'Новое окно', action: () => import('../wm.js').then((m) => m.launch('browser')) }, { label: 'Домой', action: () => { screen.append(start); } }] }];
    connect();
  },
};
