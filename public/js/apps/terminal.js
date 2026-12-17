// Terminal: tabs of nsh sessions with ANSI colors, Tab completion, history (!!, Ctrl+R), multi-line input,
// interactive prompts (sudo, read), live-updating output (top, watch) and an extra-keys bar for touch screens.
import { sys } from '../core/sys.js';
import { h, svgSym } from '../ui/dom.js';
import { contextMenu, confirmBox } from '../ui/components.js';
import { IS_MAC } from '../core/shortcuts.js';
import { basename, debounce, pad } from '../core/util.js';
import { Shell, Input, COMMANDS, BUILTINS, docOf, quote } from '../core/sh/index.js';

const THEMES = [['nimbus', 'Nimbus'], ['paper', 'Бумага'], ['ocean', 'Океан'], ['phosphor', 'Люминофор']];
const CURSORS = [['block', 'Блок'], ['bar', 'Черта'], ['underline', 'Подчёркивание']];
const CMD_PREFIX = new Set(['sudo', 'time', 'watch', 'xargs', 'exec', 'env', 'nohup', 'timeout', 'repeat', 'command', 'builtin']);
const CMD_ARGS = new Set(['man', 'help', 'which', 'type', 'tldr', 'whatis', 'info']);
const ESCAPE_RE = /([\s'"\\$`!&;|()<>*?[\]#{}])/g;

// ---------------------------------------------------------------- shared command history (per user)
const H = { user: undefined, list: [] };
const histKey = () => `terminal.history.${sys.users.current?.name || 'guest'}`;
const saveHistory = debounce(() => { if (sys.settings.get('privacy.terminalHistory')) sys.kv.set(histKey(), H.list); }, 400);
async function loadHistory() {
  const u = sys.users.current?.name;
  if (H.user !== u) { H.user = u; H.list = sys.settings.get('privacy.terminalHistory') ? [...(await sys.kv.get(histKey(), []))] : []; }
  return H.list;
}
function addHistory(cmd) {
  if (!cmd.trim() || /^\s/.test(cmd)) return; // a leading space keeps a command out of history, like bash
  if (H.list[H.list.length - 1] !== cmd) H.list.push(cmd);
  if (H.list.length > 1000) H.list.splice(0, H.list.length - 1000);
  saveHistory();
}

// !! !n !-n !prefix !$ and ^old^new, outside single quotes.
export function expandHistory(cmd, hist) {
  const last = hist[hist.length - 1];
  const need = (x, tok) => { if (x == null) throw new Error(`nsh: ${tok}: событие не найдено`); return x; };
  const qs = /^\^([^^]*)\^([^^]*)\^?$/.exec(cmd);
  if (qs) { const l = need(last, '^'); if (!l.includes(qs[1])) throw new Error(`nsh: :s^${qs[1]}^${qs[2]}: замена не удалась`); return l.replace(qs[1], qs[2]); }
  let out = '', sq = false, dq = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i], nx = cmd[i + 1];
    if (ch === '\\' && !sq) { out += ch + (nx ?? ''); i++; continue; }
    if (ch === "'" && !dq) sq = !sq;
    else if (ch === '"' && !sq) dq = !dq;
    if (ch !== '!' || sq || nx == null || /[\s=(]/.test(nx)) { out += ch; continue; }
    let m;
    if (nx === '!') { out += need(last, '!!'); i++; }
    else if (nx === '$') { out += need(last, '!$').trim().split(/\s+/).pop(); i++; }
    else if ((m = /^-?\d+/.exec(cmd.slice(i + 1)))) { const n = Number(m[0]); out += need(n < 0 ? hist[hist.length + n] : hist[n - 1], '!' + m[0]); i += m[0].length; }
    else if ((m = /^[^\s;|&()<>"']+/.exec(cmd.slice(i + 1)))) { out += need([...hist].reverse().find((x) => x.startsWith(m[0])), '!' + m[0]); i += m[0].length; }
    else out += ch;
  }
  return out;
}

// ---------------------------------------------------------------- ANSI SGR → DOM
const ANSI_RE = /\x1b\[([\d;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|\x07|\r(?!\n)/g;
const freshStyle = () => ({ fg: null, bg: null, b: false, d: false, i: false, u: false, s: false, inv: false });
function color256(n) {
  if (n < 16) return { c: n };
  if (n >= 232) { const v = 8 + (n - 232) * 10; return { rgb: `rgb(${v},${v},${v})` }; }
  n -= 16; const k = (x) => (x ? 55 + x * 40 : 0);
  return { rgb: `rgb(${k(Math.floor(n / 36))},${k(Math.floor(n / 6) % 6)},${k(n % 6)})` };
}
function applySgr(st, params) {
  const p = params.split(';').map((x) => (x === '' ? 0 : Number(x)));
  for (let k = 0; k < p.length; k++) {
    const v = p[k];
    if (v === 0) Object.assign(st, freshStyle());
    else if (v === 1) st.b = true; else if (v === 2) st.d = true; else if (v === 3) st.i = true; else if (v === 4) st.u = true;
    else if (v === 7) st.inv = true; else if (v === 9) st.s = true;
    else if (v === 22) st.b = st.d = false; else if (v === 23) st.i = false; else if (v === 24) st.u = false; else if (v === 27) st.inv = false; else if (v === 29) st.s = false;
    else if (v >= 30 && v <= 37) st.fg = { c: v - 30 }; else if (v >= 90 && v <= 97) st.fg = { c: v - 82 }; else if (v === 39) st.fg = null;
    else if (v >= 40 && v <= 47) st.bg = { c: v - 40 }; else if (v >= 100 && v <= 107) st.bg = { c: v - 92 }; else if (v === 49) st.bg = null;
    else if (v === 38 || v === 48) {
      let c = null;
      if (p[k + 1] === 5) { c = color256(p[k + 2] || 0); k += 2; }
      else if (p[k + 1] === 2) { c = { rgb: `rgb(${p[k + 2] | 0},${p[k + 3] | 0},${p[k + 4] | 0})` }; k += 4; }
      if (v === 38) st.fg = c; else st.bg = c;
    }
  }
}
function styledNode(text, st) {
  const plain = !st.fg && !st.bg && !st.b && !st.d && !st.i && !st.u && !st.s && !st.inv;
  if (plain) return document.createTextNode(text);
  const el = document.createElement('span');
  el.textContent = text;
  let fg = st.fg, bg = st.bg;
  if (st.inv) { [fg, bg] = [bg || { v: 'var(--t-fg)' }, fg || { v: 'var(--t-bg)' }]; }
  const css = (c) => c.v || c.rgb || `var(--c${c.c + (st.b && c.c < 8 && c === st.fg ? 8 : 0)})`;
  if (fg) el.style.color = css(fg);
  if (bg) el.style.background = css(bg);
  el.className = [st.b && 'b', st.d && 'd', st.i && 'i', st.u && 'u', st.s && 's'].filter(Boolean).join(' ');
  return el;
}
// Append text with escape sequences to parent; returns flags for the caller (bell, clear).
function renderAnsi(text, st, parent) {
  const res = { bell: false, clear: false };
  const frag = document.createDocumentFragment();
  let last = 0, m;
  ANSI_RE.lastIndex = 0;
  while ((m = ANSI_RE.exec(text))) {
    if (m.index > last) frag.append(styledNode(text.slice(last, m.index), st));
    last = ANSI_RE.lastIndex;
    if (m[0] === '\x07') res.bell = true;
    else if (m[2] === 'm') applySgr(st, m[1]);
    else if (m[2] === 'J' && (m[1] === '2' || m[1] === '3')) { res.clear = true; frag.replaceChildren(); }
  }
  if (last < text.length) frag.append(styledNode(text.slice(last), st));
  parent.append(frag);
  return res;
}
const stripAnsi = (s) => s.replace(ANSI_RE, '');

// ---------------------------------------------------------------- one shell session (a tab)
class Session {
  constructor(term, { cwd } = {}) {
    this.term = term;
    this.style = freshStyle();
    this.chunks = [];
    this.mode = 'idle'; // idle | busy | read | search
    this.pending = ''; // collected lines of an unfinished command
    this.queue = []; // pasted lines waiting to run
    this.gen = 0;
    this.hidx = null;
    this.lastChar = '\n';
    this.outEl = h('div', { class: 'term-out', role: 'log', 'aria-live': 'polite' });
    this.pEl = h('span', { class: 'term-prompt' });
    this.bEl = h('span'); this.cEl = h('span', { class: 'term-cur' }); this.aEl = h('span');
    this.input = h('textarea', { class: 'term-input', rows: 1, autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send', 'aria-label': 'Командная строка' });
    this.line = h('div', { class: 'term-line' }, this.pEl, this.bEl, this.cEl, this.aEl, this.input);
    this.view = h('div', { class: 'term-view' }, this.outEl, this.line);
    this.bind();
    const home = sys.fs.home(), user = sys.users.current?.name || 'guest';
    this.sh = new Shell({
      fs: sys.fs, cwd: cwd || home, hooks: this.hooks(),
      env: { HOME: home, USER: user, LOGNAME: user, HOSTNAME: sys.settings.get('system.hostname') || 'nimbus', SHELL: '/System/bin/nsh', TERM: 'xterm-256color', PATH: '/System/bin:/Applications', LANG: 'ru_RU.UTF-8', EDITOR: 'textedit' },
    });
  }
  get cwd() { return this.sh.cwd; }
  tilde(p) { const home = this.sh.home; return p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p; }
  label() { return this.mode === 'busy' && this.running ? this.running : this.cwd === this.sh.home ? '~' : basename(this.cwd) || '/'; }

  hooks() {
    return {
      readLine: (prompt, o = {}) => this.readLine(prompt, o),
      live: (text) => this.live(text),
      clear: () => this.clear(),
      cols: () => this.cols(),
      history: () => H.list,
      clearHistory: async () => { H.list.length = 0; await sys.kv.set(histKey(), []); },
      clipboardRead: () => sys.clipboard.readText(),
      clipboardWrite: (t) => sys.clipboard.copyText(t, 'Терминал'),
      isApp: (name) => !!sys.apps.find(name),
      external: async (name, args) => {
        const app = sys.apps.find(name);
        if (!app || app.id !== name.toLowerCase() && app.name.toLowerCase() !== name.toLowerCase()) return null;
        const path = args[0] ? this.sh.resolve(args[0]) : null;
        await sys.apps.launch(app.id, path ? { path } : {});
        return 0;
      },
      jobDone: (job) => { this.write(`[${job.id}]+  ${job.state === 'killed' ? 'Прервано' : job.status ? `Выход ${job.status}` : 'Готово'}\t${job.cmd}\n`); this.term.renderTabs(); },
      cwdChanged: () => { this.term.renderTabs(); this.term.updateTitle(); },
    };
  }

  // ---------------------------------------------------------------- output
  write(s, cls) {
    if (!s) return;
    this.chunks.push([s, cls]);
    if (!this.flushPending) { this.flushPending = true; (document.hidden ? (f) => setTimeout(f, 40) : requestAnimationFrame)(() => this.flush()); }
  }
  flush() {
    this.flushPending = false;
    if (!this.chunks.length) return;
    const chunks = this.chunks.splice(0);
    const stick = this.atBottom();
    let bell = false;
    for (const [text, cls] of chunks) {
      const target = cls ? this.outEl.appendChild(h('span', { class: 'term-' + cls })) : this.outEl;
      const r = renderAnsi(text, this.style, target);
      if (r.clear) this.outEl.replaceChildren();
      bell ||= r.bell;
      this.lastChar = stripAnsi(text).slice(-1) || this.lastChar;
    }
    if (bell) this.bell();
    while (this.outEl.childNodes.length > 4000) for (let n = 0; n < 1000; n++) this.outEl.firstChild?.remove();
    if (stick) this.scrollEnd();
  }
  atBottom() { const v = this.view; return v.scrollHeight - v.scrollTop - v.clientHeight < 60; }
  scrollEnd() { this.view.scrollTop = this.view.scrollHeight; }
  bell() { if (sys.settings.get('terminal.bell')) sys.sound.play('pop'); this.view.classList.remove('flash'); void this.view.offsetWidth; this.view.classList.add('flash'); }
  live(text) {
    this.flush();
    if (!this.liveEl?.isConnected) { this.liveEl = h('div', { class: 'term-live' }); this.outEl.append(this.liveEl); }
    this.liveEl.replaceChildren();
    renderAnsi(text, freshStyle(), this.liveEl);
    this.lastChar = '\n';
    if (this.atBottom()) this.scrollEnd();
  }
  clear() { this.flush(); this.outEl.replaceChildren(); this.liveEl = null; this.lastChar = '\n'; }
  cols() {
    if (!this.charW) { const probe = h('span', { class: 'term-probe' }, 'M'.repeat(20)); this.view.append(probe); this.charW = probe.getBoundingClientRect().width / 20 || 8; probe.remove(); }
    return Math.max(20, Math.floor((this.view.clientWidth - 24) / this.charW));
  }
  echo(text) { this.flush(); const p = h('span', { class: 'term-prompt' }); renderAnsi(this.promptText(), freshStyle(), p); this.outEl.append(p, document.createTextNode(text + '\n')); this.lastChar = '\n'; }

  // ---------------------------------------------------------------- prompt and input line
  promptText() {
    if (this.mode === 'read') return this.readPrompt;
    if (this.pending) return this.sh.get('PS2') ?? '> ';
    const ps1 = this.sh.get('PS1') ?? sys.settings.get('terminal.prompt');
    const now = new Date(), user = sys.users.current?.name || 'guest', host = sys.settings.get('system.hostname') || 'nimbus';
    const G = (s) => `\x1b[1;32m${s}\x1b[0m`, B = (s) => `\x1b[1;34m${s}\x1b[0m`;
    return ps1.replace(/\\([uhHwW$tTAdnae[\]\\])/g, (m, c) => ({
      u: G(user), h: G(host.split('.')[0]), H: G(host), w: B(this.tilde(this.cwd)), W: B(this.cwd === this.sh.home ? '~' : basename(this.cwd) || '/'),
      $: sys.users.isElevated() ? '#' : '$', t: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`, T: `${pad(now.getHours() % 12 || 12)}:${pad(now.getMinutes())}`,
      A: `${pad(now.getHours())}:${pad(now.getMinutes())}`, d: now.toLocaleDateString('ru', { weekday: 'short', day: 'numeric', month: 'short' }), n: '\n', a: '', e: '\x1b', '[': '', ']': '', '\\': '\\',
    }[c] ?? m));
  }
  renderPrompt() { this.pEl.replaceChildren(); renderAnsi(this.promptText(), freshStyle(), this.pEl); this.renderLine(); }
  renderLine() {
    const v = this.input.value, s = this.input.selectionStart ?? v.length;
    this.line.classList.toggle('busy', this.mode === 'busy');
    if (this.mode === 'search') {
      const sr = this.search;
      this.pEl.textContent = `(поиск в истории)«${v}»${sr.match == null && v ? ' — не найдено' : ''}: `;
      const m = sr.match ?? '', at = Math.max(0, m.indexOf(v));
      this.bEl.textContent = m.slice(0, at); this.cEl.textContent = m[at] || ' '; this.aEl.textContent = m.slice(at + 1);
      return;
    }
    const shown = this.secret ? '' : v, c = this.secret ? 0 : s;
    this.bEl.textContent = shown.slice(0, c);
    this.cEl.textContent = shown[c] && shown[c] !== '\n' ? shown[c] : ' ';
    this.aEl.textContent = shown.slice(c + 1);
  }
  focus() { if (!this.term.win.el.contains(document.activeElement) || document.activeElement !== this.input) this.input.focus({ preventScroll: true }); }
  insert(text) { const i = this.input; i.setRangeText(text, i.selectionStart, i.selectionEnd, 'end'); this.onInput(); }
  setLine(v) { this.input.value = v; this.input.setSelectionRange(v.length, v.length); this.renderLine(); }

  bind() {
    const i = this.input;
    i.addEventListener('keydown', (e) => this.key(e));
    i.addEventListener('input', () => this.onInput());
    i.addEventListener('beforeinput', (e) => {
      if (this.term.ctrlLatch && e.data && e.data.length === 1) { e.preventDefault(); this.term.setLatch(false); this.ctrlKey(e.data.toLowerCase()); }
    });
    for (const t of ['select', 'keyup', 'click']) i.addEventListener(t, () => this.renderLine());
    i.addEventListener('focus', () => this.view.classList.add('focused'));
    i.addEventListener('blur', () => this.view.classList.remove('focused'));
    // A tap/click focuses the line unless the user is selecting text to copy.
    this.view.addEventListener('pointerup', () => setTimeout(() => { if (getSelection().isCollapsed) this.focus(); }, 0));
    this.view.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, this.term.contextItems()); });
  }
  onInput() {
    const v = this.input.value;
    if (this.mode === 'search') { this.searchFind(H.list.length); this.renderLine(); return; }
    if (v.includes('\n') && this.mode !== 'busy') {
      // pasted several lines: run them one after another, keep the tail in the input
      const lines = v.split(/\r?\n/);
      this.setLine(lines.pop());
      if (this.mode === 'read') { this.finishRead(lines.shift()); this.queue.push(...lines); return; }
      this.queue.push(...lines);
      this.drain();
      return;
    }
    this.renderLine();
    this.scrollEnd();
  }

  // ---------------------------------------------------------------- keys
  key(e) {
    const t = this.term;
    const ctrl = e.ctrlKey || t.ctrlLatch, mod = IS_MAC ? e.metaKey : e.ctrlKey && e.shiftKey;
    if (t.ctrlLatch && e.key.length === 1) { e.preventDefault(); t.setLatch(false); return this.ctrlKey(e.key.toLowerCase()); }
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      const map = { t: () => t.newSession({ cwd: this.cwd }), n: () => sys.apps.launch('terminal', { cwd: this.cwd }), k: () => this.clear(), '=': () => t.zoom(1), '+': () => t.zoom(1), '-': () => t.zoom(-1), 0: () => t.zoom(0), c: IS_MAC ? null : () => t.copy(), v: IS_MAC ? null : () => t.paste() };
      if (/^[1-9]$/.test(k) && t.sessions[k - 1]) { e.preventDefault(); return t.switchTo(t.sessions[k - 1]); }
      if (map[k]) { e.preventDefault(); return map[k](); }
      return;
    }
    if (this.mode === 'search') return this.searchKey(e);
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); return this.enter(); }
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1) {
      // Let Ctrl+C copy when there is a selection (Windows/Linux habit); Ctrl+V pastes natively.
      if (e.key === 'c' && !getSelection().isCollapsed) return;
      if (e.key === 'v') return;
      if (this.ctrlKey(e.key.toLowerCase()) !== false) e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'Tab': e.preventDefault(); if (this.mode === 'idle') this.complete(); return;
      case 'ArrowUp': if (this.mode === 'idle') { e.preventDefault(); this.histMove(-1); } return;
      case 'ArrowDown': if (this.mode === 'idle') { e.preventDefault(); this.histMove(1); } return;
      case 'PageUp': e.preventDefault(); this.view.scrollTop -= this.view.clientHeight * 0.9; return;
      case 'PageDown': e.preventDefault(); this.view.scrollTop += this.view.clientHeight * 0.9; return;
      case 'Escape': if (this.mode === 'idle' && this.input.value) { e.preventDefault(); this.setLine(''); } return;
    }
    requestAnimationFrame(() => this.renderLine());
  }
  ctrlKey(k) {
    const i = this.input, v = i.value, s = i.selectionStart;
    switch (k) {
      case 'c': return this.interrupt();
      case 'd':
        if (this.mode === 'read' && !v) return this.finishRead(null);
        if (this.mode === 'idle' && !v && !this.pending) { this.echo('exit'); this.term.closeSession(this); return; }
        if (s < v.length) { i.setRangeText('', s, s + 1, 'end'); this.renderLine(); }
        return;
      case 'l': this.clear(); return;
      case 'a': i.setSelectionRange(0, 0); break;
      case 'e': i.setSelectionRange(v.length, v.length); break;
      case 'b': i.setSelectionRange(Math.max(0, s - 1), Math.max(0, s - 1)); break;
      case 'f': i.setSelectionRange(s + 1, s + 1); break;
      case 'u': i.setRangeText('', 0, s, 'start'); this.cut = v.slice(0, s); break;
      case 'k': this.cut = v.slice(s); i.setRangeText('', s, v.length, 'end'); break;
      case 'w': { const st = v.slice(0, s).replace(/\S+\s*$/, '').length; this.cut = v.slice(st, s); i.setRangeText('', st, s, 'start'); break; }
      case 'y': if (this.cut) i.setRangeText(this.cut, s, i.selectionEnd, 'end'); break;
      case 'r': if (this.mode === 'idle') this.startSearch(); return;
      case 'g': return;
      default: return false;
    }
    this.renderLine();
  }
  interrupt() {
    if (this.mode === 'read') { this.flush(); this.write('^C\n'); this.finishRead(null); this.ctrl?.abort(); return; }
    if (this.mode === 'busy') {
      this.write('^C\n');
      this.ctrl?.abort();
      // a command stuck on something that cannot be cancelled (a network request) is detached after a moment
      const gen = this.gen;
      setTimeout(() => { if (this.mode === 'busy' && this.gen === gen) { this.write('\x1b[2m[команда не ответила на прерывание и отключена от терминала]\x1b[0m\n'); this.finishCommand(gen, 130); } }, 1500);
      return;
    }
    this.queue.length = 0;
    this.echo(this.input.value + '^C');
    this.pending = ''; this.hidx = null;
    this.setLine(''); this.renderPrompt();
  }
  histMove(d) {
    const list = H.list;
    if (this.hidx == null) { if (d > 0) return; this.draft = this.input.value; this.hidx = list.length; }
    const n = Math.min(list.length, Math.max(0, this.hidx + d));
    if (n === this.hidx && d < 0 && n === 0) { this.bell(); return; }
    this.hidx = n;
    if (n >= list.length) { this.hidx = null; this.setLine(this.draft || ''); } else this.setLine(list[n]);
  }
  startSearch() { this.search = { draft: this.input.value, idx: H.list.length, match: null }; this.mode = 'search'; this.input.value = ''; this.renderLine(); }
  searchFind(from) {
    const q = this.input.value, sr = this.search;
    if (!q) { sr.match = null; sr.idx = H.list.length; return; }
    for (let k = from - 1; k >= 0; k--) if (H.list[k].includes(q)) { sr.idx = k; sr.match = H.list[k]; return; }
    if (from === H.list.length) sr.match = null; else this.bell();
  }
  searchKey(e) {
    const sr = this.search, end = (line, run) => { this.mode = 'idle'; this.search = null; this.setLine(line); this.renderPrompt(); if (run) this.enter(); };
    if (e.ctrlKey && e.key === 'r') { e.preventDefault(); this.searchFind(sr.idx); this.renderLine(); return; }
    if (e.ctrlKey && (e.key === 'c' || e.key === 'g') || e.key === 'Escape') { e.preventDefault(); return end(sr.draft); }
    if (e.key === 'Enter') { e.preventDefault(); return end(sr.match ?? sr.draft, true); }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.key)) { e.preventDefault(); return end(sr.match ?? sr.draft); }
  }

  // ---------------------------------------------------------------- running commands
  enter() {
    if (this.mode === 'read') return this.finishRead(this.input.value);
    if (this.mode !== 'idle') return;
    const text = this.input.value;
    this.setLine('');
    this.submit(text);
  }
  async drain() { while (this.mode === 'idle' && this.queue.length) await this.submit(this.queue.shift()); }
  async submit(text) {
    this.echo(text);
    this.hidx = null;
    const full = this.pending + text;
    if (Shell.incomplete(full)) { this.pending = full + '\n'; this.renderPrompt(); return; }
    this.pending = '';
    let cmd = full;
    if (cmd.includes('!') || cmd.startsWith('^')) {
      try { const x = expandHistory(cmd, H.list); if (x !== cmd) { this.write(x + '\n'); cmd = x; } }
      catch (e) { this.write(e.message + '\n', 'err'); this.renderPrompt(); return; }
    }
    addHistory(cmd);
    if (!cmd.trim()) { this.renderPrompt(); this.scrollEnd(); return; }
    await this.exec(cmd);
  }
  exec(cmd) {
    const gen = ++this.gen;
    this.mode = 'busy';
    this.ctrl = new AbortController();
    this.running = cmd.trim().split(/\s+/)[0].replace(/^sudo$/, cmd.trim().split(/\s+/)[1] || 'sudo');
    this.proc = sys.proc.spawn({ name: this.running, kind: 'task', icon: 'square-terminal' });
    const ctrl = this.ctrl;
    this.proc.atExit(() => ctrl.abort());
    this.renderLine(); this.term.renderTabs(); this.term.updateTitle();
    const write = (cls) => (s) => { if (this.gen === gen) this.write(s, cls); };
    return new Promise((resolve) => {
      this.done = resolve;
      this.sh.runTop(cmd, { out: write(), err: write('err'), stdin: new Input(''), tty: true, signal: ctrl.signal })
        .then((r) => this.finishCommand(gen, r.status, r.exit), (e) => { write('err')(`nsh: ${e.message}\n`); this.finishCommand(gen, 1); });
    });
  }
  finishCommand(gen, status, exit) {
    if (this.gen !== gen || this.mode === 'idle') return;
    this.gen++;
    this.proc?.exit(status);
    this.proc = null; this.liveEl = null; this.running = null;
    this.mode = 'idle';
    if (this.readResolve) this.finishRead(null, true);
    this.flush();
    if (this.lastChar !== '\n') this.write('\x1b[7m%\x1b[0m\n'); // like zsh: mark output that did not end with a newline
    this.done?.(); this.done = null;
    if (exit) { this.term.closeSession(this); return; }
    this.renderPrompt(); this.term.renderTabs(); this.term.updateTitle();
    this.flush(); this.scrollEnd();
    if (this.queue.length) setTimeout(() => this.drain(), 0);
  }
  readLine(prompt, { secret = false } = {}) {
    this.flush();
    return new Promise((resolve) => {
      this.readResolve = resolve;
      this.readPrompt = prompt; this.secret = secret;
      this.mode = 'read';
      this.input.value = ''; this.renderPrompt();
      this.focus(); this.scrollEnd();
    });
  }
  finishRead(value, silent) {
    const r = this.readResolve;
    if (!r) return;
    if (!silent) this.echo(value == null ? '' : this.secret ? '' : value);
    this.readResolve = null; this.secret = false;
    this.mode = this.proc ? 'busy' : 'idle';
    this.setLine('');
    this.renderPrompt();
    r(value);
  }

  // ---------------------------------------------------------------- Tab completion
  async complete() {
    const i = this.input, v = i.value, pos = i.selectionStart;
    const left = v.slice(0, pos);
    let start = pos;
    while (start > 0 && (!/[\s;|&()<>]/.test(left[start - 1]) || left[start - 2] === '\\')) start--;
    const raw = left.slice(start);
    const quoteCh = /^['"]/.test(raw) ? raw[0] : '';
    const word = (quoteCh ? raw.slice(1) : raw).replace(/\\(.)/g, '$1');
    const seg = left.slice(0, start).split(/[;|&(]+/).pop().trim().split(/\s+/).filter(Boolean);
    while (seg.length && /^\w+=/.test(seg[0])) seg.shift();
    const cmdPos = !seg.length || seg.every((w) => CMD_PREFIX.has(w));
    const cmd = seg.find((w) => !CMD_PREFIX.has(w));
    let cands = [];
    const names = (list) => list.filter((n) => n.startsWith(word)).map((n) => ({ text: n, label: n }));
    if (word.startsWith('$')) {
      const p = word.replace(/^\$\{?/, '');
      cands = [...this.sh.vars.keys(), 'RANDOM', 'SECONDS', 'PWD'].filter((n, k, a) => n.startsWith(p) && a.indexOf(n) === k).map((n) => ({ text: (word.startsWith('${') ? '${' + n + '}' : '$' + n), label: n }));
    } else if (cmdPos && !/[/~]/.test(word)) {
      cands = names([...new Set([...COMMANDS.keys(), ...Object.keys(BUILTINS), ...this.sh.functions.keys(), ...this.sh.aliases.keys()])].sort());
    } else if (word.startsWith('-') && cmd) {
      const d = docOf(cmd);
      const opts = new Set((d?.opts || []).flatMap(([o]) => o.split(/[\s,/]+/).filter((x) => /^-/.test(x)).map((x) => x.replace(/[=[].*$/, ''))));
      cands = names([...opts]);
    } else if (CMD_ARGS.has(cmd) && seg.length === 1) {
      cands = names([...new Set([...COMMANDS.keys(), ...Object.keys(BUILTINS)])].sort());
    } else if (['launch', 'run', 'quit'].includes(cmd) || cmd === 'open' && seg[seg.length - 1] === '-a') {
      cands = names(sys.apps.all().map((a) => a.id));
    } else if (['settings', 'defaults', 'gsettings'].includes(cmd) && seg.length === 2 && ['get', 'set', 'reset'].includes(seg[1])) {
      cands = names(sys.settings.list().map((s) => s.key));
    } else if (['settings', 'defaults', 'gsettings'].includes(cmd) && seg.length === 1) {
      cands = names(['list', 'get', 'set', 'reset', 'open', 'export']);
    } else if (['systemctl', 'launchctl', 'service'].includes(cmd) && seg.length === 1) {
      cands = names(['status', 'start', 'stop', 'restart', 'list']);
    } else if (['systemctl', 'launchctl', 'service'].includes(cmd)) {
      cands = names([...sys.proc.services.keys()]);
    } else {
      cands = await this.pathCands(word, ['cd', 'pushd', 'rmdir'].includes(cmd));
    }
    if (!cands.length) return this.bell();
    const esc = (s) => (quoteCh ? s : s.replace(ESCAPE_RE, '\\$1'));
    const replace = (text, final) => {
      const isVar = text.startsWith('$');
      let ins = isVar ? text : quoteCh + esc(text);
      if (final && !text.endsWith('/')) ins += (quoteCh ? quoteCh : '') + ' ';
      i.setRangeText(ins, start, pos, 'end');
      this.renderLine();
    };
    if (cands.length === 1) return replace(cands[0].text, true);
    let pre = cands[0].text;
    for (const c of cands) while (!c.text.startsWith(pre)) pre = pre.slice(0, -1);
    if (pre.length > word.length) return replace(pre, false);
    // nothing more to add: list the choices under the line, like bash on a double Tab
    this.echo(v);
    const shown = cands.slice(0, 300);
    const cols = this.cols();
    const w = Math.max(...shown.map((c) => c.label.length)) + 2, per = Math.max(1, Math.floor(cols / w)), rows = Math.ceil(shown.length / per);
    let out = '';
    for (let r = 0; r < rows; r++) { let l = ''; for (let k = 0; k < per; k++) { const c = shown[k * rows + r]; if (c) l += (c.dir ? `\x1b[1;34m${c.label}\x1b[0m` : c.label) + ' '.repeat(w - c.label.length); } out += l.trimEnd() + '\n'; }
    if (cands.length > shown.length) out += `\x1b[2m… и ещё ${cands.length - shown.length}\x1b[0m\n`;
    this.write(out);
    this.flush(); this.scrollEnd();
  }
  async pathCands(word, dirsOnly) {
    const slash = word.lastIndexOf('/');
    const dirPart = slash >= 0 ? word.slice(0, slash + 1) : word === '~' ? '~/' : '';
    const base = slash >= 0 ? word.slice(slash + 1) : word === '~' ? '' : word;
    const list = await sys.fs.list(this.sh.resolve(dirPart || '.')).catch(() => []);
    let m = list.filter((e) => e.name.startsWith(base) && (base.startsWith('.') || !e.name.startsWith('.')));
    if (!m.length) m = list.filter((e) => e.name.toLowerCase().startsWith(base.toLowerCase()) && !e.name.startsWith('.'));
    if (dirsOnly) m = m.filter((e) => e.type === 'dir');
    return m.sort((a, b) => a.name.localeCompare(b.name, 'ru')).map((e) => ({ text: dirPart + e.name + (e.type === 'dir' ? '/' : ''), label: e.name + (e.type === 'dir' ? '/' : ''), dir: e.type === 'dir' }));
  }
  async start({ run, path, motd = true } = {}) {
    await loadHistory();
    if (motd) {
      const m = await sys.fs.readText('/etc/motd').catch(() => '');
      if (m) this.write(m.endsWith('\n') ? m : m + '\n');
      this.write('\x1b[2mTab дополняет, ↑ — история, Ctrl+R — поиск. Все клавиши: man terminal\x1b[0m\n\n');
    }
    const rc = `${this.sh.home}/.nshrc`;
    if (await sys.fs.stat(rc).catch(() => null)) await this.sh.run(`source ${quote(rc)}`, { out: (s) => this.write(s), err: (s) => this.write(s, 'err'), stdin: new Input(''), tty: true });
    this.renderPrompt();
    if (path) { this.input.value = ''; await this.submit(`nsh ${quote(path)}`); }
    else if (run) await this.submit(run);
    this.flush();
  }
}

// ---------------------------------------------------------------- the window
class Terminal {
  constructor(ctx) {
    this.ctx = ctx;
    this.sessions = [];
    this.active = null;
    this.ctrlLatch = false;
    this.win = ctx.openWindow({ title: 'Терминал', width: 760, height: 480, minWidth: 360, minHeight: 220 });
    this.win.menus = () => this.menus();
    this.win.sessionArgs = () => ({ cwd: this.active?.cwd });
    this.win.onBeforeClose = async () => {
      const busy = this.sessions.filter((s) => s.mode !== 'idle');
      if (!busy.length) return true;
      return confirmBox('Закрыть окно Терминала?', `Запущенные команды будут остановлены: ${busy.map((s) => s.running || 'команда').join(', ')}.`, { ok: 'Закрыть', danger: true });
    };
    this.win.onClose.push(() => { for (const s of this.sessions) { s.ctrl?.abort(); s.proc?.exit(143); } });
    this.win.onFocus.push(() => setTimeout(() => this.active?.focus(), 0));
    this.tabsEl = h('div', { class: 'tabs term-tabs' });
    this.stack = h('div', { class: 'term-stack' });
    this.keysEl = this.buildKeys();
    this.root = h('div', { class: 'term' }, this.tabsEl, this.stack, this.keysEl);
    this.win.body.append(this.root);
    this.applySettings();
    ctx.proc.on(sys.settings.on('terminal.*', () => this.applySettings()));
    ctx.proc.on(sys.settings.on('privacy.terminalHistory', (v) => { if (!v) sys.kv.set(histKey(), []); }));
    ctx.proc.on(sys.bus.on('session', () => { H.user = undefined; }));
  }
  applySettings() {
    const s = sys.settings;
    this.root.dataset.theme = s.get('terminal.theme');
    this.root.dataset.cursor = s.get('terminal.cursor');
    this.root.style.setProperty('--t-size', s.get('terminal.fontSize') + 'px');
    for (const x of this.sessions) { x.charW = 0; x.renderPrompt(); }
  }
  zoom(d) { const s = sys.settings, v = d ? s.get('terminal.fontSize') + d : 13; s.set('terminal.fontSize', Math.min(24, Math.max(9, v))); }
  buildKeys() {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const key = (label, fn, cls) => h('button', { class: ['term-key', cls], onpointerdown: (e) => e.preventDefault(), onclick: () => { fn(); } }, label);
    const send = (k, o = {}) => () => { const s = this.active; if (!s) return; s.focus(); s.key({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, ...o }); };
    const ins = (ch) => () => { const s = this.active; if (!s) return; s.focus(); s.insert(ch); };
    this.latchBtn = key('ctrl', () => this.setLatch(!this.ctrlLatch), 'mod');
    const bar = h('div', { class: 'term-keys', hidden: !coarse, role: 'toolbar', 'aria-label': 'Дополнительные клавиши' },
      key('esc', send('Escape')), key('tab', send('Tab')), this.latchBtn, key('^C', () => this.active?.interrupt(), 'mod'),
      key('↑', send('ArrowUp')), key('↓', send('ArrowDown')),
      key('←', () => { const s = this.active, i = s.input, p = Math.max(0, i.selectionStart - 1); i.setSelectionRange(p, p); s.renderLine(); }),
      key('→', () => { const s = this.active, i = s.input, p = i.selectionStart + 1; i.setSelectionRange(p, p); s.renderLine(); }),
      ...['|', '-', '/', '~', '$', '*', '>', '&', ';', '"', "'"].map((c) => key(c, ins(c))));
    return bar;
  }
  setLatch(on) { this.ctrlLatch = on; this.latchBtn.classList.toggle('on', on); }

  newSession(o = {}) {
    const s = new Session(this, o);
    this.sessions.push(s);
    this.stack.append(s.view);
    this.switchTo(s);
    s.start(o).catch((e) => s.write(`nsh: ${e.message}\n`, 'err'));
    return s;
  }
  switchTo(s) {
    this.active = s;
    for (const x of this.sessions) x.view.hidden = x !== s;
    this.renderTabs(); this.updateTitle();
    s.focus();
    s.scrollEnd();
  }
  closeSession(s) {
    s.ctrl?.abort(); s.proc?.exit(143);
    const k = this.sessions.indexOf(s);
    if (k < 0) return;
    this.sessions.splice(k, 1);
    s.view.remove();
    if (!this.sessions.length) { this.win.close(true); return; }
    this.switchTo(this.sessions[Math.min(k, this.sessions.length - 1)]);
  }
  renderTabs() {
    this.tabsEl.hidden = this.sessions.length < 2;
    if (this.tabsEl.hidden) return;
    this.tabsEl.replaceChildren(...this.sessions.map((s, k) => h('div', { class: ['tab', s === this.active && 'on'], role: 'tab', 'aria-selected': String(s === this.active), onclick: () => this.switchTo(s) },
      s.mode === 'busy' ? h('span', { class: 'term-busy', 'aria-label': 'выполняется' }) : null,
      h('span', { class: 'ellipsis' }, s.label()), k < 9 ? h('span', { class: 'term-tabn' }, (IS_MAC ? '⌘' : '') + (k + 1)) : null,
      h('span', { class: 'x', role: 'button', 'aria-label': 'Закрыть вкладку', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); this.closeSession(s); } }))),
      h('button', { class: 'tab-add', 'aria-label': 'Новая вкладка', 'data-tip': 'Новая вкладка', html: svgSym('plus'), onclick: () => this.newSession({ cwd: this.active?.cwd }) }));
  }
  updateTitle() {
    const s = this.active;
    if (!s) return;
    const user = sys.users.current?.name || 'guest';
    this.win.setTitle?.(`${user} — ${s.mode === 'busy' && s.running ? s.running : s.tilde(s.cwd)} — ${s.cols()}×${Math.max(5, Math.floor(s.view.clientHeight / ((sys.settings.get('terminal.fontSize') || 13) * 1.4)))}`);
  }
  selectionText() { const sel = getSelection(); return sel.isCollapsed || !this.root.contains(sel.anchorNode) ? '' : sel.toString(); }
  copy() { const t = this.selectionText(); if (t) sys.clipboard.copyText(t, 'Терминал'); }
  async paste() { const s = this.active; if (!s) return; s.focus(); s.insert(await sys.clipboard.readText()); }
  selectAll() { const r = document.createRange(); r.selectNodeContents(this.active.outEl); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
  async exportText() {
    const s = this.active, d = new Date();
    const path = await sys.fs.freeName(`${sys.fs.home()}/Documents`, `Терминал ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.txt`);
    await sys.fs.writeText(path, s.outEl.innerText);
    sys.notify.post({ app: 'terminal', title: 'Текст терминала сохранён', body: path.replace(sys.fs.home(), '~'), action: { label: 'Показать', run: () => sys.apps.launch('finder', { path: `${sys.fs.home()}/Documents`, select: path }) } });
  }
  run(cmd) { const s = this.active; if (!s || s.mode !== 'idle') return; s.setLine(''); s.submit(cmd); }
  contextItems() {
    const sel = this.selectionText();
    return [
      { label: 'Копировать', icon: 'copy', shortcut: IS_MAC ? 'Mod+C' : 'Ctrl+Shift+C', disabled: !sel, action: () => this.copy() },
      { label: 'Вставить', icon: 'clipboard-paste', shortcut: IS_MAC ? 'Mod+V' : 'Ctrl+Shift+V', action: () => this.paste() },
      { label: 'Выделить всё', action: () => this.selectAll() },
      sel ? { label: `Найти «${sel.slice(0, 24)}» в man`, hidden: !COMMANDS.has(sel.trim()) && !BUILTINS[sel.trim()], action: () => this.run(`man ${sel.trim()}`) } : null,
      { divider: true },
      { label: 'Очистить экран', shortcut: 'Ctrl+L', action: () => this.active.clear() },
      { label: 'Новая вкладка', shortcut: IS_MAC ? 'Mod+T' : 'Ctrl+Shift+T', action: () => this.newSession({ cwd: this.active?.cwd }) },
      { label: 'Показать папку в Finder', icon: 'folder', action: () => sys.apps.launch('finder', { path: this.active.cwd }) },
    ].filter(Boolean);
  }
  menus() {
    const s = this.active, st = sys.settings, M = (k) => (IS_MAC ? `Mod+${k}` : `Ctrl+Shift+${k}`);
    return [
      { label: 'Оболочка', items: [
        { label: 'Новое окно', shortcut: M('N'), action: () => sys.apps.launch('terminal', { cwd: s?.cwd }) },
        { label: 'Новая вкладка', shortcut: M('T'), action: () => this.newSession({ cwd: s?.cwd }) },
        { label: 'Закрыть вкладку', disabled: this.sessions.length < 2, action: () => this.closeSession(s) },
        { divider: true },
        { label: 'Прервать команду', shortcut: 'Ctrl+C', disabled: s?.mode === 'idle', action: () => s.interrupt() },
        { label: 'Очистить экран', shortcut: 'Ctrl+L', action: () => s.clear() },
        { label: 'Очистить прокрутку', shortcut: M('K'), action: () => s.clear() },
        { label: 'Сохранить текст в Документы', action: () => this.exportText() },
        { divider: true },
        { label: 'Показать папку в Finder', action: () => sys.apps.launch('finder', { path: s.cwd }) },
      ] },
      { label: 'Правка', items: [
        { label: 'Копировать', shortcut: M('C'), disabled: !this.selectionText(), action: () => this.copy() },
        { label: 'Вставить', shortcut: M('V'), action: () => this.paste() },
        { label: 'Выделить всё', action: () => this.selectAll() },
        { divider: true },
        { label: 'Поиск в истории команд', shortcut: 'Ctrl+R', action: () => { s.focus(); s.startSearch(); } },
        { label: 'Очистить историю команд', action: () => this.run('history -c') },
      ] },
      { label: 'Вид', items: [
        { label: 'Крупнее', shortcut: IS_MAC ? 'Mod+=' : 'Ctrl+Shift+=', action: () => this.zoom(1) },
        { label: 'Мельче', shortcut: IS_MAC ? 'Mod+-' : 'Ctrl+Shift+-', action: () => this.zoom(-1) },
        { label: 'Обычный размер', shortcut: IS_MAC ? 'Mod+0' : 'Ctrl+Shift+0', action: () => this.zoom(0) },
        { divider: true },
        { label: 'Тема', items: THEMES.map(([v, l]) => ({ label: l, checked: st.get('terminal.theme') === v, action: () => st.set('terminal.theme', v) })) },
        { label: 'Курсор', items: CURSORS.map(([v, l]) => ({ label: l, checked: st.get('terminal.cursor') === v, action: () => st.set('terminal.cursor', v) })) },
        { label: 'Панель дополнительных клавиш', checked: !this.keysEl.hidden, action: () => { this.keysEl.hidden = !this.keysEl.hidden; } },
        { label: 'Звуковой сигнал', checked: st.get('terminal.bell'), action: () => st.set('terminal.bell', !st.get('terminal.bell')) },
      ] },
      { label: 'Справка', items: [
        { label: 'Все команды', action: () => this.run('commands') },
        { label: 'Руководство по nsh', action: () => this.run('man nsh') },
        { label: 'Сочетания клавиш терминала', action: () => this.run('man terminal') },
      ] },
    ];
  }
}

export default {
  window: {},
  async main(ctx) {
    const t = new Terminal(ctx);
    const a = ctx.args || {};
    t.newSession({ cwd: a.cwd, run: a.run, path: a.path });
  },
};
