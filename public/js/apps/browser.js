// Browser: tabs, address bar with suggestions, bookmarks, history, start page and two engines.
// Remote engine: a real Chromium runs on a server and streams the page as images (full web, downloads are
// scanned by Shield). That server is the Nimbus server itself, or, for Nimbus without one (GitHub Pages), a
// browser server the user connects (server/relay.js, e.g. on Vercel). Without either: pages load in a frame,
// and sites that forbid being shown inside another page open in the device's browser instead.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, fill, fmtDate, onLongPress } from '../ui/dom.js';
import { contextMenu, prompt, formDialog } from '../ui/components.js';
import { IS_MAC } from '../core/shortcuts.js';
import { basename, debounce, uid } from '../core/util.js';

const ENGINES = {
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q='], google: ['Google', 'https://www.google.com/search?q='], bing: ['Bing', 'https://www.bing.com/search?q='],
  yandex: ['Яндекс', 'https://ya.ru/search/?text='], wikipedia: ['Википедия', 'https://ru.wikipedia.org/w/index.php?search='],
};
const DEFAULT_BOOKMARKS = [
  ['Википедия', 'https://ru.wikipedia.org/'], ['GitHub', 'https://github.com/'], ['YouTube', 'https://www.youtube.com/'],
  ['DuckDuckGo', 'https://duckduckgo.com/'], ['OpenStreetMap', 'https://www.openstreetmap.org/'], ['MDN', 'https://developer.mozilla.org/ru/'],
];
// Sites that forbid being shown inside another page (X-Frame-Options / CSP frame-ancestors). Without the Nimbus
// server a page can only be shown in a frame, so these open in the device's browser instead of an empty frame.
// The user can override any site either way; their choice is remembered (store.frames).
const NO_FRAME = new Set(`youtube.com youtu.be github.com duckduckgo.com bing.com ya.ru dzen.ru vk.com vk.ru vkvideo.ru ok.ru mail.ru rutube.ru
  facebook.com instagram.com threads.net x.com twitter.com reddit.com linkedin.com tiktok.com pinterest.com quora.com
  web.telegram.org t.me whatsapp.com discord.com twitch.tv netflix.com spotify.com kinopoisk.ru
  amazon.com aliexpress.com aliexpress.ru ebay.com ozon.ru wildberries.ru avito.ru gosuslugi.ru sberbank.ru tbank.ru tinkoff.ru alfabank.ru vtb.ru
  apple.com icloud.com microsoft.com live.com office.com outlook.com chatgpt.com openai.com claude.ai notion.so figma.com
  stackoverflow.com openstreetmap.org paypal.com dropbox.com zoom.us slack.com steampowered.com steamcommunity.com`.split(/\s+/));
const refusesFrames = (url) => {
  const host = hostOf(url).toLowerCase();
  if (/(^|\.)(google|yandex)\.(com?\.)?[a-z]{2,3}$/.test(host)) return true;
  for (let d = host; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) if (NO_FRAME.has(d)) return true;
  return false;
};
// YouTube pages refuse frames but its player does not, so videos play inside Nimbus.
const youtubeEmbed = (url) => {
  try {
    const u = new URL(url), host = u.hostname.replace(/^(www|m|music)\./, '');
    const id = host === 'youtu.be' ? u.pathname.slice(1) : host === 'youtube.com' ? (u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:shorts|live)\/([\w-]+)/.exec(u.pathname)?.[1]) : null;
    return /^[\w-]{11}$/.test(id || '') ? `https://www.youtube.com/embed/${id}` : null;
  } catch { return null; }
};
// The browser Nimbus itself runs in: where pages that refuse frames are opened.
const OUTSIDE = /Safari/.test(navigator.userAgent) && !/Chrom|CriOS|FxiOS|Firefox|Edg|OPR|Android/.test(navigator.userAgent) ? 'Safari' : 'новой вкладке';
// The project's own browser server; only its key has to be entered.
const DEFAULT_RELAY = 'https://nimbus-browser-ruby.vercel.app';
const COARSE = matchMedia('(pointer: coarse)').matches;
const INTERNAL = { start: 'Начальная страница', history: 'История', bookmarks: 'Закладки', downloads: 'Загрузки', about: 'О браузере' };
const user = () => sys.users.current?.name || 'guest';
const kHist = () => `browser.history.${user()}`, kMarks = () => `browser.bookmarks.${user()}`, kDl = () => `browser.downloads.${user()}`, kFrames = () => `browser.frames.${user()}`;
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const letterColor = (s) => `hsl(${[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 55% 48%)`;
const favicon = (u, title) => { const host = hostOf(u); return h('span', { class: 'br-fav', style: { background: letterColor(host) } }, (title || host || '?').trim()[0]?.toUpperCase() || '?'); };

// ---------------------------------------------------------------- data shared by all windows
const store = {
  marks: null, hist: null, dls: null, frames: null, relay: null,
  async load() {
    this.relay = await sys.kv.get('browser.server', null) || { url: DEFAULT_RELAY, key: '' }; // { url, key } of the connected browser server
    if (this.user === user()) return;
    this.user = user();
    this.marks = await sys.kv.get(kMarks(), null) || DEFAULT_BOOKMARKS.map(([title, url]) => ({ id: uid(), title, url }));
    this.hist = await sys.kv.get(kHist(), []);
    this.dls = await sys.kv.get(kDl(), []);
    this.frames = await sys.kv.get(kFrames(), {});
  },
  // Remember that a site can (true) or cannot (false) be shown in a frame.
  setFrame(url, ok) { this.frames[hostOf(url)] = ok; sys.kv.set(kFrames(), this.frames); },
  // What to load in the frame for url, or null when it has to open outside.
  frameSrc(url) {
    const o = this.frames[hostOf(url)];
    if (o === false) return null;
    return youtubeEmbed(url) || (o || !refusesFrames(url) ? url : null);
  },
  saveMarks() { sys.kv.set(kMarks(), this.marks); sys.bus.emit('browser', { what: 'marks' }); },
  saveHist: debounce(() => { sys.kv.set(kHist(), store.hist); sys.bus.emit('browser', { what: 'hist' }); }, 500),
  visit(url, title) {
    if (!/^https?:/.test(url)) return;
    const prev = this.hist[0];
    if (prev && prev.url === url) { prev.title = title || prev.title; prev.t = Date.now(); } else this.hist.unshift({ url, title: title || hostOf(url), t: Date.now() });
    if (this.hist.length > 3000) this.hist.length = 3000;
    this.saveHist();
  },
  marked(url) { return this.marks.find((m) => m.url === url); },
};

class Tab {
  constructor(br, { url, priv } = {}) {
    this.br = br; this.id = uid(); this.priv = !!priv;
    this.title = 'Новая вкладка'; this.url = ''; this.loading = false;
    this.back = []; this.fwd = [];
    this.el = h('div', { class: 'br-page' });
  }
}

class Browser {
  constructor(ctx) {
    this.ctx = ctx;
    this.tabs = [];
    this.server = sys.mode === 'server';
    this.win = ctx.openWindow({ title: 'Браузер', width: 1040, height: 700, minWidth: 380, minHeight: 300, chrome: 'unified', maximized: COARSE });
    this.win.menus = () => this.menus();
    this.win.sessionArgs = () => ({ url: this.tab?.url || undefined });
    this.win.titleEl.hidden = true;
    this.build();
    ctx.proc.on(sys.bus.on('browser', () => { this.renderBookmarksBar(); this.renderStar(); if (/^nimbus:/.test(this.tab?.url)) this.renderInternal(this.tab); }));
    ctx.proc.on(sys.settings.on('browser.*', () => { this.renderBookmarksBar(); this.addr.placeholder = this.placeholder(); }));
    this.win.onClose.push(() => { for (const t of this.tabs) this.disposeTab(t); });
  }

  // Pages come from a Chromium on a server: the Nimbus server, or a connected browser server.
  get remoteMode() { return this.server || !!(store.relay?.url && store.relay?.key); }

  // ---------------------------------------------------------------- layout
  build() {
    const tb = (icon, label, fn, cls) => h('button', { class: ['tb', cls], 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.backBtn = tb('chevron-left', 'Назад', () => this.go(-1));
    this.fwdBtn = tb('chevron-right', 'Вперёд', () => this.go(1));
    this.reloadBtn = tb('rotate-cw', 'Обновить', () => (this.tab.loading ? this.stop() : this.reload()));
    this.lock = h('span', { class: 'br-lock' });
    // No inputmode=url: the iPad URL keyboard has no space bar, and this field also takes searches.
    this.addr = h('input', { class: 'br-addr', type: 'text', placeholder: this.placeholder(), enterkeyhint: 'go', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Адрес' });
    this.clear = h('button', { class: 'tb br-clear', 'aria-label': 'Очистить', hidden: true, html: svgSym('circle-x', 'sm'), onpointerdown: (e) => e.preventDefault(), onclick: () => { this.addr.value = ''; this.addr.focus(); this.suggest(); } });
    this.star = tb('star', 'Добавить в закладки', () => this.toggleMark(), 'br-star');
    this.extBtn = tb('external-link', `Открыть в ${OUTSIDE}`, () => this.openOutside());
    // For pages that take text in ways the browser server cannot see (canvas editors): brings up the iPad keyboard.
    this.kbdBtn = tb('keyboard', 'Клавиатура', () => this.tab?.kbd?.focus({ preventScroll: true }));
    this.progress = h('div', { class: 'br-progress' });
    this.sugg = h('div', { class: 'br-sugg', hidden: true, role: 'listbox' });
    const addrBox = h('div', { class: 'br-addrbox' }, this.lock, this.addr, this.clear, this.star, this.progress, this.sugg);
    this.win.toolbar.append(h('div', { class: 'tb-group' }, this.backBtn, this.fwdBtn), this.reloadBtn, addrBox,
      this.kbdBtn, this.extBtn, tb('plus', 'Новая вкладка', () => this.newTab()), tb('ellipsis', 'Меню', (e) => contextMenu(e, this.menus().flatMap((m) => [{ label: m.label, items: m.items }]))));
    this.tabsEl = h('div', { class: 'tabs br-tabs' });
    this.marksBar = h('div', { class: 'br-marks' });
    this.pages = h('div', { class: 'br-pages' });
    this.win.body.append(this.tabsEl, this.marksBar, this.pages);
    this.bindAddr();
    this.win.el.addEventListener('keydown', (e) => this.key(e));
  }
  placeholder() { return `Поиск в ${ENGINES[sys.settings.get('browser.search')]?.[0] || 'интернете'} или адрес`; }
  bindAddr() {
    const a = this.addr;
    // iOS places the caret after the focus event, so select once more on the next tick.
    a.addEventListener('focus', () => { const v = a.value; a.select(); setTimeout(() => a.value === v && a.select()); this.addrFocused = true; this.clear.hidden = !a.value; });
    a.addEventListener('blur', () => { this.addrFocused = false; this.clear.hidden = true; setTimeout(() => { this.sugg.hidden = true; }, 150); this.renderAddr(); });
    a.addEventListener('input', () => { this.clear.hidden = !a.value; this.suggest(); });
    a.addEventListener('keydown', (e) => {
      const items = [...this.sugg.querySelectorAll('.br-sugg-item')];
      const cur = items.findIndex((x) => x.classList.contains('on'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!items.length || this.sugg.hidden) return;
        e.preventDefault();
        const n = (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length + 1) % (items.length + 1) - 1;
        items.forEach((x, k) => x.classList.toggle('on', k === n));
        if (n >= 0) a.value = items[n].dataset.url;
      } else if (e.key === 'Enter') { e.preventDefault(); this.sugg.hidden = true; this.open(a.value); a.blur(); }
      else if (e.key === 'Escape') { this.sugg.hidden = true; this.renderAddr(); a.blur(); this.focusPage(); }
    });
  }
  suggest() {
    const q = this.addr.value.trim().toLowerCase();
    if (!q) { this.sugg.hidden = true; return; }
    const seen = new Set(), res = [];
    for (const x of [...store.marks.map((m) => ({ ...m, mark: true })), ...store.hist]) {
      if (res.length >= 7) break;
      if (seen.has(x.url) || !(x.url.toLowerCase().includes(q) || (x.title || '').toLowerCase().includes(q))) continue;
      seen.add(x.url); res.push(x);
    }
    const engine = ENGINES[sys.settings.get('browser.search')] || ENGINES.duckduckgo;
    fill(this.sugg,
      h('button', { class: 'br-sugg-item', dataset: { url: this.addr.value }, onpointerdown: (e) => e.preventDefault(), onclick: () => { this.open(this.addr.value); this.addr.blur(); } }, sym('search', 'sm'), h('span', { class: 'ellipsis' }, `${this.addr.value} — поиск в ${engine[0]}`)),
      ...res.map((x) => h('button', { class: 'br-sugg-item', dataset: { url: x.url }, onpointerdown: (e) => e.preventDefault(), onclick: () => { this.open(x.url); this.addr.blur(); } },
        sym(x.mark ? 'star' : 'history', 'sm'), h('span', { class: 'ellipsis' }, x.title || x.url), h('span', { class: 'ellipsis muted small' }, hostOf(x.url)))));
    this.sugg.hidden = false;
  }

  // ---------------------------------------------------------------- tabs
  get tab() { return this.active; }
  newTab(url, o = {}) {
    const t = new Tab(this, o);
    this.tabs.splice(this.active ? this.tabs.indexOf(this.active) + 1 : this.tabs.length, 0, t);
    this.pages.append(t.el);
    this.switchTo(t);
    this.navigate(t, url || sys.settings.get('browser.home') || 'nimbus://start', { record: false });
    if (!url) this.addr.focus({ preventScroll: true }); // synchronous, so a tap on + brings up the iPad keyboard
    return t;
  }
  switchTo(t) {
    this.active = t;
    for (const x of this.tabs) x.el.hidden = x !== t;
    this.renderTabs(); this.renderChrome();
  }
  closeTab(t) {
    const k = this.tabs.indexOf(t);
    this.disposeTab(t);
    this.tabs.splice(k, 1); t.el.remove();
    if (!this.tabs.length) { this.win.close(true); return; }
    if (this.active === t) this.switchTo(this.tabs[Math.min(k, this.tabs.length - 1)]);
    else this.renderTabs();
  }
  disposeTab(t) { t.closed = true; this.teardownEngine(t); }
  renderTabs() {
    this.tabsEl.hidden = this.tabs.length < 2;
    if (this.tabsEl.hidden) return;
    fill(this.tabsEl, ...this.tabs.map((t) => {
      const el = h('div', { class: ['tab', t === this.active && 'on', t.priv && 'priv'], role: 'tab', title: t.url, onclick: () => this.switchTo(t), onauxclick: (e) => { if (e.button === 1) this.closeTab(t); } },
        t.loading ? h('span', { class: 'br-spin' }) : t.url && /^https?:/.test(t.url) ? favicon(t.url, t.title) : sym(t.priv ? 'eye-off' : 'globe', 'sm'),
        h('span', { class: 'ellipsis' }, t.title || 'Без названия'),
        h('span', { class: 'x', role: 'button', 'aria-label': 'Закрыть вкладку', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); this.closeTab(t); } }));
      const items = () => [
        { label: 'Обновить', action: () => this.reload(t) },
        { label: 'Дублировать', action: () => this.newTab(t.url) },
        { label: 'Закрыть другие вкладки', disabled: this.tabs.length < 2, action: () => this.tabs.filter((x) => x !== t).forEach((x) => this.closeTab(x)) },
        { divider: true }, { label: 'Закрыть', action: () => this.closeTab(t) },
      ];
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!el.dataset.longpress) contextMenu(e, items()); });
      onLongPress(el, (e) => contextMenu(e, items()));
      return el;
    }), h('button', { class: 'tab-add', 'aria-label': 'Новая вкладка', html: svgSym('plus'), onclick: () => this.newTab() }));
  }
  renderChrome() {
    const t = this.tab;
    if (!t) return;
    this.backBtn.disabled = !t.back.length && !(t.remote && t.canBack);
    this.fwdBtn.disabled = !t.fwd.length && !(t.remote && t.canFwd);
    this.reloadBtn.innerHTML = svgSym(t.loading ? 'x' : 'rotate-cw');
    this.reloadBtn.setAttribute('aria-label', t.loading ? 'Остановить' : 'Обновить');
    this.progress.classList.toggle('on', t.loading);
    this.extBtn.hidden = this.server || !/^https?:/.test(t.url);
    this.kbdBtn.hidden = !COARSE || !t.screen?.isConnected;
    this.win.setTitle(t.title || 'Браузер');
    this.renderAddr(); this.renderStar(); this.renderBookmarksBar();
  }
  renderAddr() {
    const t = this.tab;
    if (this.addrFocused || !t) return;
    const internal = /^nimbus:/.test(t.url);
    this.addr.value = internal ? '' : t.url;
    const secure = /^https:/.test(t.url);
    fill(this.lock, internal ? sym(t.priv ? 'eye-off' : 'search', 'sm') : /^blob:|^file:/.test(t.displayUrl || t.url) ? sym('file', 'sm') : sym(secure ? 'lock' : 'triangle-alert', 'sm'));
    this.lock.dataset.tip = internal ? '' : secure ? 'Защищённое соединение (HTTPS)' : 'Соединение не защищено';
    if (t.displayUrl) this.addr.value = t.displayUrl;
  }
  renderStar() { const t = this.tab; if (!t) return; const m = /^https?:/.test(t.url) && store.marked(t.url); this.star.innerHTML = svgSym('star', m ? 'filled' : ''); this.star.classList.toggle('on', !!m); this.star.hidden = !/^https?:/.test(t.url); }
  renderBookmarksBar() {
    const show = sys.settings.get('browser.bookmarksBar');
    this.marksBar.hidden = !show || !store.marks?.length;
    if (this.marksBar.hidden) return;
    fill(this.marksBar, ...store.marks.slice(0, 30).map((m) => {
      const b = h('button', { class: 'br-mark', title: m.url, onclick: (e) => (e.metaKey || e.ctrlKey ? this.newTab(m.url) : this.open(m.url)) }, favicon(m.url, m.title), h('span', { class: 'ellipsis' }, m.title));
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!b.dataset.longpress) contextMenu(e, this.markMenu(m)); });
      onLongPress(b, (e) => contextMenu(e, this.markMenu(m)));
      return b;
    }));
  }
  markMenu(m) {
    return [
      { label: 'Открыть в новой вкладке', action: () => this.newTab(m.url) },
      { label: 'Переименовать…', action: async () => { const n = await prompt('Название закладки', { value: m.title }); if (n) { m.title = n; store.saveMarks(); } } },
      { label: 'Копировать адрес', action: () => sys.clipboard.copyText(m.url) },
      { divider: true },
      { label: 'Удалить', action: () => { store.marks = store.marks.filter((x) => x !== m); store.saveMarks(); } },
    ];
  }

  // ---------------------------------------------------------------- navigation
  resolve(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    if (/^nimbus:\/\//.test(s)) return s;
    const u = sys.net.resolveUrl(s);
    if (u) return u;
    const e = ENGINES[sys.settings.get('browser.search')] || ENGINES.duckduckgo;
    return e[1] + encodeURIComponent(s);
  }
  open(input, t = this.tab) { const url = this.resolve(input); if (url) this.navigate(t, url); }
  // outside: a site that refuses frames may open in the device's browser right away (only on a tap or Enter).
  navigate(t, url, { record = true, fromHistory = false, outside = !fromHistory } = {}) {
    // Between web pages of a remote tab, Back and Forward use the server browser's own history.
    const inRemote = t.remote && /^https?:/.test(t.url) && /^https?:/.test(url);
    if (record && t.url && t.url !== url && !fromHistory) { if (!inRemote) t.back.push(t.url); t.fwd = []; }
    t.url = url; t.displayUrl = null;
    if (t === this.tab && this.addrFocused) this.addr.blur(); // a tap on a tile or bookmark does not blur the field on iPad
    if (/^nimbus:\/\//.test(url)) { this.teardownEngine(t); this.renderInternal(t); }
    else if (/^https?:/.test(url)) (this.remoteMode ? this.loadRemote(t, url) : this.loadFrame(t, url, outside));
    else if (/^(javascript|data|file):/i.test(url)) { this.teardownEngine(t); this.errorPage(t, 'Адрес не открыт', 'Ссылки javascript:, data: и file: не открываются из адресной строки — это защита от вредоносных ссылок.'); }
    else { this.teardownEngine(t); this.errorPage(t, 'Неизвестный адрес', `Nimbus не знает, как открыть «${url}».`); }
    if (t === this.tab) { this.renderTabs(); this.renderChrome(); }
  }
  go(d) {
    const t = this.tab;
    if (t.ws?.readyState === 1 && (d < 0 ? t.canBack : t.canFwd) && !/^nimbus:/.test(t.url)) { this.send(t, { t: d < 0 ? 'back' : 'fwd' }); return; }
    const from = d < 0 ? t.back : t.fwd, to = d < 0 ? t.fwd : t.back;
    if (!from.length) return;
    to.push(t.url);
    this.navigate(t, from.pop(), { fromHistory: true });
  }
  reload(t = this.tab) {
    if (t.ws?.readyState === 1) this.send(t, { t: 'reload' });
    else if (t.frame) { t.loading = true; this.renderChrome(); t.frame.src = t.frameSrc; }
    else this.navigate(t, t.url, { record: false, outside: false });
  }
  stop() { const t = this.tab; if (t.frame) t.frame.src = 'about:blank'; t.loading = false; this.renderChrome(); this.renderTabs(); }
  focusPage() { (this.tab?.screen || this.tab?.frame)?.focus?.(); }
  setLoading(t, v) { t.loading = v; if (t === this.tab) this.renderChrome(); this.renderTabs(); }
  teardownEngine(t) {
    const ws = t.ws;
    t.ws = null; t.remote = false; t.pendingUrl = null; // t.ws !== ws stops its reconnects
    if (ws) { if (ws.readyState === 1) ws.send('{"t":"close"}'); ws.close(); }
    t.frame = null; t.screen = null; t.loading = false; t.rects = null;
    if (t.blobUrl) { URL.revokeObjectURL(t.blobUrl); t.blobUrl = null; }
  }

  // ---------- frame engine (no server)
  loadFrame(t, url, outside) {
    if (!sys.net.state().online) { this.teardownEngine(t); return this.errorPage(t, 'Нет подключения к интернету', sys.settings.get('net.offline') ? 'Включён авиарежим Nimbus (Пункт управления).' : 'Проверьте сеть устройства.'); }
    if (sys.settings.get('net.firewall') && sys.perms.status('browser', 'network') === 'denied') { this.teardownEngine(t); return this.errorPage(t, 'Доступ к сети запрещён', 'Браузеру запрещено пользоваться сетью: Настройки → Конфиденциальность → Сеть.'); }
    this.teardownEngine(t);
    t.title = hostOf(url);
    if (!t.priv) store.visit(url, t.title);
    const src = store.frameSrc(url);
    // window.open needs the tap or Enter that started this; without the UserActivation API, just try.
    if (!src) return this.outsidePage(t, false); // the user wants sites inside Nimbus, never a jump to Safari
    t.frameSrc = src;
    // Sites run in their own origin, so allow-same-origin does not give them access to Nimbus.
    t.frame = h('iframe', { class: 'br-frame', src, referrerpolicy: 'strict-origin-when-cross-origin', allow: 'fullscreen; clipboard-write; autoplay; encrypted-media; picture-in-picture', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads', title: url });
    t.frame.addEventListener('load', () => { this.setLoading(t, false); });
    const note = h('div', { class: 'br-note' }, sym('info', 'sm'),
      h('span', { class: 'grow' }, 'Страница пустая или пишет «отказано в подключении»? Значит, сайт не разрешает показывать себя внутри Nimbus.'),
      h('button', { class: 'btn sm', onclick: () => { store.setFrame(url, false); this.teardownEngine(t); this.outsidePage(t, true); } }, `Открыть в ${OUTSIDE}`),
      h('button', { class: 'tb', 'aria-label': 'Скрыть', html: svgSym('x', 'sm'), onclick: () => { note.remove(); this.noteHidden = true; } }));
    fill(t.el, this.noteHidden ? null : note, t.frame);
    this.setLoading(t, true);
    setTimeout(() => { if (t.loading && t.frame?.isConnected) this.setLoading(t, false); }, 15000);
  }
  openOutside(t = this.tab) { if (/^https?:/.test(t.url)) window.open(t.url, '_blank', 'noopener'); }
  // In place of an empty frame: the site opens in the device's browser, with a way to try it here anyway.
  outsidePage(t, open) {
    if (open) this.openOutside(t);
    const host = hostOf(t.url);
    fill(t.el, h('div', { class: 'empty br-error br-outside' },
      h('span', { class: 'br-tile-ico', style: { background: letterColor(host) } }, host[0]?.toUpperCase() || '?'),
      h('h2', {}, host),
      h('p', { class: 'muted' }, 'Этот сайт запрещает показывать себя внутри других страниц. Введите ключ сервера браузера один раз, и такие сайты будут открываться прямо здесь, с сервера.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', onclick: () => this.serverSettings() }, 'Показать здесь через сервер'),
        h('button', { class: 'btn', onclick: () => this.openOutside(t) }, `Открыть в ${OUTSIDE}`),
        h('button', { class: 'btn', title: 'Попробовать показать сайт внутри Nimbus', onclick: () => { store.setFrame(t.url, true); this.navigate(t, t.url, { record: false, outside: false }); } }, 'Показать здесь'))));
    this.setLoading(t, false);
  }

  // ---------- local HTML files (from Finder): sandboxed, without access to Nimbus or the network origin
  async openFile(path) {
    const t = this.tab;
    this.teardownEngine(t);
    const text = await sys.fs.readText(path);
    t.blobUrl = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
    t.url = 'nimbus://file'; t.displayUrl = path; t.title = basename(path);
    t.frame = h('iframe', { class: 'br-frame', src: t.blobUrl, sandbox: 'allow-popups', title: path });
    t.frameSrc = t.blobUrl;
    fill(t.el, h('div', { class: 'br-note' }, sym('shield', 'sm'), h('span', { class: 'grow' }, 'Локальная страница показана в песочнице без скриптов и без доступа к вашим файлам. Чтобы запустить её как программу (со скриптами), откройте её в «Запуск программ».'), h('button', { class: 'btn sm', onclick: () => sys.apps.launch('runner', { path }) }, 'Запустить')), t.frame);
    this.renderTabs(); this.renderChrome();
  }

  // ---------- remote engine (Nimbus server or a connected browser server)
  loadRemote(t, url) {
    if (!t.screen?.isConnected) {
      this.teardownEngine(t);
      t.canvas = h('canvas');
      t.kbd = h('textarea', { class: 'br-kbd', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Ввод текста на странице' });
      t.screen = h('div', { class: 'br-screen', tabindex: 0 }, t.canvas, t.kbd);
      fill(t.el, t.screen);
      this.bindRemote(t);
    }
    t.remote = true;
    if (t.ws?.readyState === 1) this.send(t, { t: 'nav', url });
    else { t.pendingUrl = url; if (!t.ws) { t.fails = 0; this.connect(t); } }
    this.setLoading(t, true);
  }
  send(t, m) { if (t.ws?.readyState === 1) t.ws.send(JSON.stringify(m)); }
  // One connection per tab. The server keeps the tab (session t.id) for a while after a drop, so a reconnect
  // (iPad asleep, network switch, hosting time limit) continues the same page.
  connect(t) {
    const relay = !this.server && store.relay;
    let ws;
    try { ws = new WebSocket(`${(relay ? relay.url : location.origin).replace(/^http/, 'ws')}/api/browser?s=${t.id}`, relay ? ['nimbus', relay.key] : undefined); }
    catch { return this.remoteDown(t); }
    t.ws = ws; t.remote = true;
    ws.binaryType = 'blob';
    const g = t.canvas.getContext('2d');
    let opened = false;
    ws.onopen = () => { opened = true; t.fails = 0; t.vw = 0; this.resizeRemote(t); };
    ws.onmessage = async (ev) => {
      if (t.ws !== ws) return;
      if (typeof ev.data !== 'string') {
        const bmp = await createImageBitmap(ev.data).catch(() => null);
        if (!bmp) return;
        if (t.canvas.width !== bmp.width || t.canvas.height !== bmp.height) { t.canvas.width = bmp.width; t.canvas.height = bmp.height; }
        g.drawImage(bmp, 0, 0); bmp.close?.();
        return;
      }
      const m = JSON.parse(ev.data);
      if (m.t === 'hello') {
        // A new server tab (first connection, or the old one is gone): open the page again.
        const url = t.pendingUrl || (!m.resumed && /^https?:/.test(t.url) ? t.url : null);
        t.pendingUrl = null;
        if (url) this.send(t, { t: 'nav', url }); else this.setLoading(t, false);
      }
      if (m.t === 'state') {
        if (m.url && m.url !== 'about:blank') t.url = m.url;
        t.title = m.title || hostOf(t.url);
        if ('canBack' in m) { t.canBack = m.canBack; t.canFwd = m.canForward; }
        this.setLoading(t, 'loading' in m ? !!m.loading : t.loading);
        if (!t.loading && !t.priv) store.visit(t.url, t.title);
      }
      if (m.t === 'edit') t.rects = m.rects || [];
      if (m.t === 'toast') sys.notify.post({ app: 'browser', title: 'Браузер', body: m.message });
      if (m.t === 'error') { t.ws = null; ws.close(); this.errorPage(t, 'Браузер на сервере недоступен', m.message); }
      if (m.t === 'download') this.recordDownload(m.name, m.result || {}, t.url);
      if (m.t === 'file') this.saveFile(t, m);
    };
    ws.onclose = () => {
      if (t.ws !== ws) return; // closed on purpose or replaced
      t.ws = null;
      if (t.closed || this.win.destroyed) return;
      if (!opened && ++t.fails >= 2) return this.remoteDown(t);
      setTimeout(() => { if (!t.ws && t.remote && !t.closed && t.screen?.isConnected) this.connect(t); }, opened ? 300 : 1500);
    };
  }
  // Two failed attempts in a row: say why if we can (the browser server answers plain requests, too).
  async remoteDown(t) {
    const relay = !this.server && store.relay;
    let text = 'Сервер Nimbus не отвечает. Проверьте подключение к интернету.';
    if (relay) {
      const host = hostOf(relay.url);
      const info = await fetch(`${relay.url}/api/browser`, { cache: 'no-store' }).then((r) => r.json().catch(() => ({ alien: true })), () => null);
      text = !info ? `Сервер браузера ${host} не отвечает. Проверьте адрес и что проект на Vercel развёрнут (Deployments → Ready).`
        : info.alien || info.nimbus !== 'browser-relay' ? `По адресу ${host} нет сервера браузера Nimbus. Проверьте адрес в настройках.`
        : !info.ok ? `Сервер браузера ${host} работает, но не настроен: ${info.error}. Добавьте ключ в Vercel → Settings → Environment Variables и сделайте Redeploy.`
        : `Сервер браузера ${host} работает, но не принял ключ. Ключ в Nimbus должен совпадать с NIMBUS_BROWSER_KEY в Vercel (после изменения переменной нужен Redeploy).`;
    }
    if (t.closed || t.ws) return;
    this.errorPage(t, 'Нет связи с сервером браузера', text, relay ? [
      ['Открыть без сервера', () => { this.teardownEngine(t); this.loadFrame(t, t.url, true); this.renderChrome(); }],
      ['Настроить…', () => this.serverSettings()],
    ] : []);
  }
  resizeRemote(t) {
    const r = t.screen.getBoundingClientRect();
    const w = Math.round(r.width), hh = Math.round(r.height);
    if (w < 50 || (w === t.vw && hh === t.vh)) return;
    t.vw = w; t.vh = hh;
    this.send(t, { t: 'resize', w, h: hh, dpr: Math.min(devicePixelRatio || 1, 2) }); // sharp text on Retina
  }
  bindRemote(t) {
    const s = t.screen;
    new ResizeObserver(debounce(() => this.resizeRemote(t), 150)).observe(s);
    const box = () => t.canvas.getBoundingClientRect();
    const pos = (e) => { const r = box(); return { x: ((e.clientX - r.left) / r.width) * t.vw, y: ((e.clientY - r.top) / r.height) * t.vh }; };
    // Scrolling: movement is added up and sent once a frame; a flick keeps gliding and slows down, as on iPad.
    let acc = null, raf = 0, glide = 0;
    const wheel = (p, dx, dy) => {
      acc = acc ? { ...acc, dx: acc.dx + dx, dy: acc.dy + dy } : { ...p, dx, dy };
      raf ||= requestAnimationFrame(() => { raf = 0; if (acc.dx || acc.dy) this.send(t, { t: 'wheel', ...acc }); acc = null; });
    };
    const fling = (p, vx, vy) => {
      let last = performance.now();
      const step = (now) => {
        const dt = now - last, k = 0.997 ** dt;
        last = now; vx *= k; vy *= k;
        if (Math.hypot(vx, vy) < 0.05 || !s.isConnected) return;
        wheel(p, vx * dt, vy * dt);
        glide = requestAnimationFrame(step);
      };
      glide = requestAnimationFrame(step);
    };
    let touch = null;
    s.addEventListener('pointerdown', (e) => {
      e.preventDefault(); // no emulated mousedown after a tap: it would move focus off the keyboard field
      cancelAnimationFrame(glide);
      s.setPointerCapture(e.pointerId);
      const p = pos(e);
      if (e.pointerType === 'mouse') { s.focus({ preventScroll: true }); this.send(t, { t: 'down', ...p, button: e.button }); return; }
      touch = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, at: e.timeStamp, vx: 0, vy: 0, moved: false, p };
    });
    s.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { if (e.buttons) this.send(t, { t: 'move', ...pos(e) }); return; }
      if (!touch) return;
      if (!touch.moved && Math.hypot(e.clientX - touch.sx, e.clientY - touch.sy) < 8) return;
      touch.moved = true;
      const k = t.vw / box().width, dx = -(e.clientX - touch.x) * k, dy = -(e.clientY - touch.y) * k, dt = Math.max(1, e.timeStamp - touch.at);
      touch.vx = 0.8 * (dx / dt) + 0.2 * touch.vx; touch.vy = 0.8 * (dy / dt) + 0.2 * touch.vy;
      wheel(touch.p, dx, dy); // the page follows the finger
      touch.x = e.clientX; touch.y = e.clientY; touch.at = e.timeStamp;
    });
    s.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') return this.send(t, { t: 'up', ...pos(e) });
      if (touch && !touch.moved) this.tap(t, touch.p);
      else if (touch && e.timeStamp - touch.at < 80) fling(touch.p, touch.vx, touch.vy);
      touch = null;
    });
    s.addEventListener('pointercancel', () => { touch = null; });
    s.addEventListener('contextmenu', (e) => e.preventDefault());
    s.addEventListener('wheel', (e) => { e.preventDefault(); wheel(pos(e), e.deltaX, e.deltaY); }, { passive: false });
    const SPECIAL = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'Home', 'End', 'PageUp', 'PageDown']);
    const onKey = (e) => {
      if (e.isComposing) return;
      if (e.metaKey || e.ctrlKey) { if (['a', 'c', 'v', 'x', 'z'].includes(e.key.toLowerCase())) { this.send(t, { t: 'key', key: 'Control+' + e.key.toLowerCase() }); e.preventDefault(); } return; }
      if (SPECIAL.has(e.key)) { e.preventDefault(); this.send(t, { t: 'key', key: e.key }); }
      else if (e.target === s && e.key.length === 1) { e.preventDefault(); this.send(t, { t: 'type', text: e.key }); }
    };
    s.addEventListener('keydown', onKey);
    // The on-screen keyboard types into a hidden field; whatever lands there goes to the page.
    const flush = () => { if (t.kbd.value) { this.send(t, { t: 'type', text: t.kbd.value }); t.kbd.value = ''; } };
    t.kbd.addEventListener('input', (e) => { if (!e.isComposing) flush(); });
    t.kbd.addEventListener('compositionend', flush);
    s.addEventListener('paste', (e) => { e.preventDefault(); const x = e.clipboardData.getData('text'); if (x) this.send(t, { t: 'type', text: x }); });
  }
  // A tap is a click. On a text field the hidden input is focused inside the tap itself, the only moment
  // iPad agrees to bring up its keyboard; the server sends where the fields are in advance.
  tap(t, p) {
    this.send(t, { t: 'click', ...p });
    const f = (t.rects || []).find(([x, y, w, hh]) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + hh);
    if (!f) { if (document.activeElement === t.kbd) t.kbd.blur(); return; }
    const k = t.canvas.getBoundingClientRect().width / t.vw;
    Object.assign(t.kbd.style, { left: `${f[0] * k}px`, top: `${f[1] * k}px`, width: `${Math.max(1, f[2] * k)}px`, height: `${Math.max(1, f[3] * k)}px` });
    t.kbd.focus({ preventScroll: true });
  }
  recordDownload(name, r, url) {
    store.dls.unshift({ name, path: r.path, t: Date.now(), verdict: r.verdict, quarantined: !!r.quarantined, url });
    store.dls.length = Math.min(store.dls.length, 200);
    sys.kv.set(kDl(), store.dls);
    sys.notify.post({ app: 'browser', title: r.quarantined ? 'Загрузка заблокирована Shield' : 'Загрузка завершена', body: r.quarantined ? `${name}: найдена угроза, файл помещён в карантин` : `${name} → Загрузки${r.verdict === 'suspicious' ? ' (подозрительный файл)' : ''}`, icon: r.quarantined ? 'shield-alert' : 'download' });
    sys.bus.emit('fs', { op: 'write', path: r.path || '' });
    sys.bus.emit('browser', { what: 'downloads' });
  }
  // A download from a browser server without storage arrives here and is saved (and checked by Shield) on the device.
  async saveFile(t, m) {
    const bin = atob(m.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const r = {};
    try {
      r.path = await sys.fs.freeName(`${sys.fs.home()}/Downloads`, m.name);
      await sys.fs.write(r.path, new Blob([bytes]), { parents: true });
    } catch (e) {
      if (e.code !== 'EVIRUS') return sys.notify.post({ app: 'browser', title: 'Загрузка не сохранена', body: `${m.name}: ${e.message}`, icon: 'download' });
      r.path = null; r.quarantined = true;
    }
    this.recordDownload(m.name, r, t.url);
  }
  // Connect a browser server (server/relay.js, e.g. on Vercel) so every site opens inside Nimbus.
  async serverSettings() {
    const cur = store.relay || {};
    const r = await formDialog('Сервер браузера', [
      { name: 'url', label: 'Адрес сервера', value: cur.url || DEFAULT_RELAY, placeholder: 'https://nimbus-browser.vercel.app', hint: 'Пусто — открывать сайты без сервера.' },
      { name: 'key', label: 'Ключ доступа', value: cur.key || '', placeholder: 'Пусто — Nimbus создаст новый', hint: 'Тот же ключ задаётся на сервере в переменной NIMBUS_BROWSER_KEY.' },
    ], {
      ok: 'Сохранить',
      message: 'Сервер браузера показывает любые сайты прямо в Nimbus: страницу открывает Chromium на сервере, поэтому запрет «не показывать внутри других страниц» не мешает. Как запустить свой сервер на Vercel — в README проекта.',
      validate: (v) => {
        const url = v.url.trim();
        if (url) { try { if (!/^https?:$/.test(new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).protocol)) throw 0; } catch { return 'Неверный адрес'; } }
        const key = v.key.trim();
        return key && !/^[\w-]{24,200}$/.test(key) ? 'Ключ — от 24 латинских букв, цифр, «-» и «_»' : null;
      },
    });
    if (!r) return;
    let url = r.url.trim().replace(/\/+$/, '').replace(/\/api\/browser$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    const key = r.key.trim() || btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
    store.relay = { url, key };
    await sys.kv.set('browser.server', store.relay);
    if (!r.key.trim()) {
      sys.clipboard.copyText(key);
      await prompt('Ключ создан', { value: key, ok: 'Готово', message: 'Ключ скопирован. Вставьте его в Vercel: проект → Settings → Environment Variables → NIMBUS_BROWSER_KEY, затем Deployments → Redeploy. Посмотреть ключ снова можно здесь же.' });
    }
    for (const t of this.tabs) if (/^https?:/.test(t.url)) { this.teardownEngine(t); this.navigate(t, t.url, { record: false, outside: false }); }
    sys.bus.emit('browser', { what: 'server' });
  }

  // ---------------------------------------------------------------- internal pages
  errorPage(t, title, text, more = []) {
    t.title = title;
    fill(t.el, h('div', { class: 'empty br-error' }, sym('globe-lock'), h('h2', {}, title), h('p', { class: 'muted' }, text),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => this.reload(t) }, 'Повторить'), /^https?:/.test(t.url) && !this.server ? h('button', { class: 'btn', onclick: () => this.openOutside(t) }, `Открыть в ${OUTSIDE}`) : null,
        more.map(([label, fn]) => h('button', { class: 'btn', onclick: fn }, label)))));
    this.setLoading(t, false);
  }
  renderInternal(t) {
    const page = t.url.replace(/^nimbus:\/\//, '').split(/[?#/]/)[0] || 'start';
    t.title = t.priv && page === 'start' ? 'Частный доступ' : INTERNAL[page] || 'Nimbus';
    const r = { start: () => this.pageStart(t), history: () => this.pageHistory(t), bookmarks: () => this.pageBookmarks(t), downloads: () => this.pageDownloads(t), about: () => this.pageAbout(t) }[page];
    if (!r) return this.errorPage(t, 'Нет такой страницы', t.url);
    fill(t.el, h('div', { class: 'br-internal' }, r()));
    if (t === this.tab) { this.renderTabs(); this.win.setTitle(t.title); }
  }
  pageStart(t) {
    const q = h('input', { class: 'field br-search', type: 'search', placeholder: 'Поиск или адрес сайта', enterkeyhint: 'search', autocapitalize: 'off', onkeydown: (e) => { if (e.key === 'Enter') this.open(q.value, t); } });
    const recent = [...new Map(store.hist.map((x) => [hostOf(x.url), x])).values()].slice(0, 8);
    return h('div', { class: 'br-start' },
      h('h1', {}, t.priv ? 'Частный доступ' : 'Избранное'),
      t.priv ? h('p', { class: 'muted' }, 'В этой вкладке посещённые страницы не попадают в историю.') : null,
      q,
      h('div', { class: 'br-tiles' }, store.marks.slice(0, 12).map((m) => h('button', { class: 'br-tile', onclick: () => this.open(m.url, t) }, h('span', { class: 'br-tile-ico', style: { background: letterColor(hostOf(m.url)) } }, m.title[0]?.toUpperCase()), h('span', { class: 'ellipsis' }, m.title)))),
      recent.length && !t.priv ? h('h3', {}, 'Недавно посещённые') : null,
      recent.length && !t.priv ? h('div', { class: 'br-tiles sm' }, recent.map((x) => h('button', { class: 'br-tile', onclick: () => this.open(x.url, t) }, favicon(x.url, x.title), h('span', { class: 'ellipsis' }, x.title)))) : null,
      h('p', { class: 'br-mode small muted' }, sym(this.remoteMode ? 'server' : 'info', 'sm'), this.server
        ? ' Страницы открываются в Chromium на сервере Nimbus: сайты не видят ваше устройство, загрузки проверяет Shield и сохраняет в «Загрузки».'
        : this.remoteMode ? ` Страницы открывает Chromium на сервере браузера ${hostOf(store.relay.url)}, поэтому внутри Nimbus показываются любые сайты. Загрузки проверяет Shield и сохраняет в «Загрузки».`
        : ` Сервер браузера не подключён: страницы открываются внутри Nimbus, а сайты, которые это запрещают (поисковики, соцсети, банки), — сразу в ${OUTSIDE}. Видео YouTube играют здесь.`,
        this.server ? null : h('button', { class: 'btn sm', onclick: () => this.serverSettings() }, this.remoteMode ? 'Сервер браузера…' : 'Подключить сервер браузера')));
  }
  pageHistory(t) {
    const q = h('input', { class: 'field', type: 'search', placeholder: 'Поиск в истории', oninput: () => render() });
    const list = h('div', { class: 'br-list' });
    const render = () => {
      const s = q.value.trim().toLowerCase();
      const items = store.hist.filter((x) => !s || x.url.toLowerCase().includes(s) || (x.title || '').toLowerCase().includes(s)).slice(0, 500);
      let day = '';
      fill(list, items.length ? null : h('div', { class: 'empty' }, sym('history'), 'История пуста'), ...items.flatMap((x) => {
        const d = new Date(x.t).toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long' });
        const head = d !== day ? h('h3', {}, (day = d)) : null;
        const row = h('div', { class: 'list-row' }, h('span', { class: 'muted small num' }, new Date(x.t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })), favicon(x.url, x.title),
          h('a', { href: '#', class: 'ellipsis grow', onclick: (e) => { e.preventDefault(); this.open(x.url, t); } }, x.title || x.url), h('span', { class: 'muted small ellipsis' }, hostOf(x.url)),
          h('button', { class: 'tb', 'aria-label': 'Удалить из истории', html: svgSym('x', 'sm'), onclick: () => { store.hist = store.hist.filter((y) => y !== x); store.saveHist(); render(); } }));
        return [head, row];
      }));
    };
    render();
    return h('div', { class: 'br-doc' }, h('div', { class: 'row-flex' }, h('h1', { class: 'grow' }, 'История'),
      h('button', { class: 'btn danger', onclick: () => { store.hist = []; store.saveHist(); render(); } }, 'Очистить историю')), q, list);
  }
  pageBookmarks(t) {
    const list = h('div', { class: 'br-list' }, store.marks.map((m) => h('div', { class: 'list-row', oncontextmenu: (e) => { e.preventDefault(); contextMenu(e, this.markMenu(m)); } }, favicon(m.url, m.title),
      h('a', { href: '#', class: 'ellipsis grow', onclick: (e) => { e.preventDefault(); this.open(m.url, t); } }, m.title), h('span', { class: 'muted small ellipsis' }, m.url),
      h('button', { class: 'tb', 'aria-label': 'Действия', html: svgSym('ellipsis', 'sm'), onclick: (e) => contextMenu(e, this.markMenu(m)) }))));
    return h('div', { class: 'br-doc' }, h('div', { class: 'row-flex' }, h('h1', { class: 'grow' }, 'Закладки'),
      h('button', { class: 'btn', onclick: () => this.exportBookmarks() }, 'Экспорт в HTML'), h('button', { class: 'btn', onclick: () => this.importBookmarks() }, 'Импорт…')),
      store.marks.length ? list : h('div', { class: 'empty' }, sym('star'), 'Закладок нет. Нажмите ☆ в адресной строке.'));
  }
  pageDownloads() {
    return h('div', { class: 'br-doc' }, h('h1', {}, 'Загрузки'),
      !this.remoteMode ? h('p', { class: 'muted' }, 'Без сервера браузера файлы скачиваются браузером устройства. Чтобы добавить их в Nimbus, перетащите файл в Finder или используйте «Загрузить файлы с устройства».') : null,
      store.dls.length ? h('div', { class: 'br-list' }, store.dls.map((d) => h('div', { class: 'list-row' }, sym(d.quarantined ? 'shield-alert' : 'file-down', 'sm'),
        h('span', { class: 'ellipsis grow' }, d.name), h('span', { class: 'muted small' }, d.quarantined ? 'в карантине' : fmtDate(d.t)),
        d.path && !d.quarantined ? h('button', { class: 'btn sm', onclick: () => sys.apps.launch('finder', { path: d.path.replace(/\/[^/]*$/, ''), select: d.path }) }, 'Показать') : null)))
        : h('div', { class: 'empty' }, sym('download'), 'Загрузок пока нет'));
  }
  pageAbout() {
    return h('div', { class: 'br-doc' }, h('h1', {}, 'Браузер Nimbus'),
      h('p', {}, `Режим: ${this.server ? 'Chromium на сервере Nimbus (полноценный веб, изоляция от устройства).' : this.remoteMode ? `Chromium на сервере браузера ${hostOf(store.relay.url)} (полноценный веб, изоляция от устройства).` : 'встроенная рамка (без сервера).'}`),
      h('p', {}, `Поисковая система: ${ENGINES[sys.settings.get('browser.search')]?.[0]}. Изменить: меню «Вид» → «Поисковая система» или команда «settings set browser.search google».`),
      this.remoteMode ? null : h('p', { class: 'muted' }, `Ограничения режима без сервера: многие сайты запрещают показывать себя внутри других страниц — они открываются в ${OUTSIDE}. Браузер не видит, по каким ссылкам вы переходите внутри страницы (кнопки «Назад/Вперёд» работают для адресов, открытых из адресной строки и закладок), не может искать текст на странице и не сохраняет её. Это защита браузеров, а не ошибка Nimbus.`));
  }
  async exportBookmarks() {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${store.marks.map((m) => `  <DT><A HREF="${m.url.replace(/"/g, '&quot;')}">${m.title.replace(/</g, '&lt;')}</A>`).join('\n')}\n</DL><p>\n`;
    const path = await sys.fs.freeName(`${sys.fs.home()}/Documents`, 'Закладки.html');
    await sys.fs.writeText(path, html);
    sys.notify.post({ app: 'browser', title: 'Закладки сохранены', body: path.replace(sys.fs.home(), '~') });
  }
  async importBookmarks() {
    const { pickFiles } = await import('../shell/dnd.js');
    const files = await pickFiles({ accept: '.html,.htm' });
    for (const f of files || []) {
      const doc = new DOMParser().parseFromString(await f.text(), 'text/html');
      for (const a of doc.querySelectorAll('a[href^="http"]')) if (!store.marked(a.href)) store.marks.push({ id: uid(), title: a.textContent.trim() || hostOf(a.href), url: a.href });
    }
    store.saveMarks();
  }
  toggleMark() {
    const t = this.tab, m = store.marked(t.url);
    if (m) store.marks = store.marks.filter((x) => x !== m); else store.marks.push({ id: uid(), title: t.title || hostOf(t.url), url: t.url });
    store.saveMarks();
  }

  // ---------------------------------------------------------------- keys and menus
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    const map = { l: () => this.addr.focus(), t: () => this.newTab(), r: () => this.reload(), d: () => this.toggleMark(), '[': () => this.go(-1), ']': () => this.go(1), y: () => this.newTab('nimbus://history') };
    if (e.shiftKey && k === 'n') { e.preventDefault(); return this.newTab(null, { priv: true }); }
    if (/^[1-9]$/.test(k) && this.tabs[k - 1]) { e.preventDefault(); return this.switchTo(this.tabs[k - 1]); }
    if (map[k] && (k !== 'r' || !e.shiftKey)) { e.preventDefault(); map[k](); }
  }
  menus() {
    const t = this.tab, M = (k) => `Mod+${k}`;
    return [
      { label: 'Файл', items: [
        { label: 'Новая вкладка', shortcut: M('T'), action: () => this.newTab() },
        { label: 'Новая частная вкладка', shortcut: 'Mod+Shift+N', action: () => this.newTab(null, { priv: true }) },
        { label: 'Новое окно', action: () => sys.apps.launch('browser') },
        { label: 'Открыть адрес…', shortcut: M('L'), action: () => this.addr.focus() },
        { divider: true },
        { label: 'Закрыть вкладку', action: () => this.closeTab(t) },
        { label: `Открыть в ${OUTSIDE}`, hidden: this.server, disabled: !/^https?:/.test(t?.url), action: () => this.openOutside() },
        { label: 'Сервер браузера…', hidden: this.server, action: () => this.serverSettings() },
      ] },
      { label: 'Вид', items: [
        { label: 'Обновить страницу', shortcut: M('R'), action: () => this.reload() },
        { label: 'Панель закладок', checked: sys.settings.get('browser.bookmarksBar'), action: () => sys.settings.set('browser.bookmarksBar', !sys.settings.get('browser.bookmarksBar')) },
        { label: 'Поисковая система', items: Object.entries(ENGINES).map(([k, [name]]) => ({ label: name, checked: sys.settings.get('browser.search') === k, action: () => sys.settings.set('browser.search', k) })) },
      ] },
      { label: 'История', items: [
        { label: 'Назад', shortcut: M('['), disabled: this.backBtn.disabled, action: () => this.go(-1) },
        { label: 'Вперёд', shortcut: M(']'), disabled: this.fwdBtn.disabled, action: () => this.go(1) },
        { label: 'Начальная страница', action: () => this.navigate(t, 'nimbus://start') },
        { divider: true },
        { label: 'Вся история', shortcut: M('Y'), action: () => this.newTab('nimbus://history') },
        { label: 'Загрузки', action: () => this.newTab('nimbus://downloads') },
        ...store.hist.slice(0, 8).map((x) => ({ label: x.title || x.url, action: () => this.open(x.url) })),
      ] },
      { label: 'Закладки', items: [
        { label: /^https?:/.test(t?.url) && store.marked(t.url) ? 'Удалить закладку' : 'Добавить закладку', shortcut: M('D'), disabled: !/^https?:/.test(t?.url), action: () => this.toggleMark() },
        { label: 'Все закладки', action: () => this.newTab('nimbus://bookmarks') },
        { divider: true },
        ...store.marks.slice(0, 15).map((m) => ({ label: m.title, action: () => this.open(m.url) })),
      ] },
    ];
  }
}

export default {
  window: {},
  async main(ctx) {
    await store.load();
    const b = new Browser(ctx);
    const a = ctx.args || {};
    const isHtml = a.path && /\.html?$/i.test(a.path);
    b.newTab(isHtml ? 'nimbus://start' : a.url || (a.path ? null : null), { priv: a.private });
    if (isHtml) await b.openFile(a.path);
    else if (a.path && /\.url$/i.test(a.path)) { const t = await sys.fs.readText(a.path); const m = /URL=(\S+)/i.exec(t); if (m) b.open(m[1]); }
  },
};
