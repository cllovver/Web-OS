// Text editor: tabs, syntax highlighting, line numbers that follow wrapped lines, find & replace with regex,
// go to line, auto-indent, comment toggling, Markdown preview, encodings and line endings, external-change detection.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, fill } from '../ui/dom.js';
import { confirmBox, dialog, contextMenu, prompt, selectEl } from '../ui/components.js';
import { openFile, saveFile } from '../ui/filedialog.js';
import { highlight, langOf, LANGS, COMMENT } from '../ui/highlight.js';
import { markdown } from '../ui/markdown.js';
import { IS_MAC } from '../core/shortcuts.js';
import { basename, dirname, join, humanSize, debounce, escapeRe } from '../core/util.js';

let untitled = 0;

class Doc {
  constructor(ed, { path = null, text = '', readonly = false } = {}) {
    this.ed = ed; this.path = path; this.readonly = readonly;
    this.name = path ? basename(path) : `Без названия${untitled++ ? ' ' + untitled : ''}.txt`;
    this.lang = langOf(this.name);
    this.eol = /\r\n/.test(text) ? 'CRLF' : 'LF';
    this.saved = text.replace(/\r\n/g, '\n');
    this.text = this.saved;
    this.selection = [0, 0]; this.scroll = 0;
    this.preview = false;
  }
  get dirty() { return this.text !== this.saved; }
}

class Editor {
  constructor(ctx) {
    this.ctx = ctx;
    this.docs = [];
    this.win = ctx.openWindow({ title: 'Текст', width: 820, height: 600, minWidth: 360, minHeight: 240 });
    this.win.menus = () => this.menus();
    this.win.sessionArgs = () => (this.doc?.path ? { path: this.doc.path } : {});
    this.win.onBeforeClose = () => this.confirmClose(this.docs.filter((d) => d.dirty));
    this.build();
    this.applySettings();
    ctx.proc.on(sys.settings.on('editor.*', () => this.applySettings()));
    ctx.proc.on(sys.bus.on('fs', (e) => this.onFsChange(e)));
  }

  // ---------------------------------------------------------------- layout
  build() {
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.previewBtn = tb('eye', 'Просмотр Markdown', () => this.togglePreview());
    this.win.toolbar.append(tb('file-plus', 'Новый документ', () => this.newDoc()), tb('folder-open', 'Открыть…', () => this.openDialog()), tb('save', 'Сохранить', () => this.save()),
      h('span', { class: 'tb-sep' }), tb('undo-2', 'Отменить', () => this.exec('undo')), tb('redo-2', 'Повторить', () => this.exec('redo')), tb('search', 'Найти и заменить', () => this.showFind(true)), this.previewBtn);
    this.tabsEl = h('div', { class: 'tabs ed-tabs' });
    this.banner = h('div', { class: 'ed-banner', hidden: true });
    this.findBar = this.buildFind();
    this.ta = h('textarea', { class: 'ed-ta', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'soft', 'aria-label': 'Текст документа' });
    this.hl = h('pre', { class: 'ed-hl', 'aria-hidden': 'true' });
    this.hlWrap = h('div', { class: 'ed-hlwrap' }, this.hl);
    this.area = h('div', { class: 'ed-area' }, this.hlWrap, this.ta);
    this.previewEl = h('div', { class: 'ed-preview md-body', hidden: true });
    this.status = h('div', { class: 'statusbar ed-status' });
    this.win.body.append(h('div', { class: 'ed' }, this.tabsEl, this.banner, this.findBar, h('div', { class: 'ed-main' }, this.area, this.previewEl), this.status));
    const t = this.ta;
    const rehl = () => { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.renderHL()); };
    t.addEventListener('input', () => { this.doc.text = t.value; rehl(); this.renderDirty(); this.renderStatus(); if (this.doc.preview) this.renderPreviewSoon(); });
    t.addEventListener('scroll', () => { this.hl.style.transform = `translate(${-t.scrollLeft}px, ${-t.scrollTop}px)`; });
    t.addEventListener('keydown', (e) => this.key(e));
    for (const ev of ['keyup', 'click', 'select']) t.addEventListener(ev, () => this.renderStatus());
    new ResizeObserver(() => rehl()).observe(this.area);
    this.area.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, this.contextItems()); });
    this.win.onFocus.push(() => setTimeout(() => { if (!this.win.el.contains(document.activeElement) || document.activeElement === this.win.el) t.focus({ preventScroll: true }); }, 0));
    // drop files from Finder or the device to open them
    this.area.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-nimbus-paths')) e.preventDefault(); });
    this.area.addEventListener('drop', async (e) => {
      const paths = e.dataTransfer.getData('application/x-nimbus-paths');
      if (paths) { e.preventDefault(); for (const p of JSON.parse(paths)) this.openPath(p); return; }
      if (e.dataTransfer.files.length) { e.preventDefault(); for (const f of e.dataTransfer.files) this.addDoc(new Doc(this, { text: await f.text() }), f.name); }
    });
  }
  applySettings() {
    const s = sys.settings;
    this.area.style.setProperty('--ed-size', s.get('editor.fontSize') + 'px');
    this.area.style.setProperty('--ed-tab', s.get('editor.tabSize'));
    this.area.classList.toggle('nowrap', !s.get('editor.wrap'));
    this.area.classList.toggle('nolines', !s.get('editor.lineNumbers'));
    this.ta.wrap = s.get('editor.wrap') ? 'soft' : 'off';
    if (this.doc) this.renderHL();
  }

  // ---------------------------------------------------------------- documents
  get doc() { return this.active; }
  addDoc(d, name) {
    if (name) { d.name = name; d.lang = langOf(name); }
    // replace an untouched empty untitled document
    if (this.docs.length === 1 && !this.docs[0].path && !this.docs[0].text && !this.docs[0].dirty && d.path) this.docs = [];
    this.docs.push(d);
    this.switchTo(d);
    return d;
  }
  newDoc() { return this.addDoc(new Doc(this)); }
  async openPath(path) {
    const open = this.docs.find((d) => d.path === path);
    if (open) return this.switchTo(open);
    try {
      const st = await sys.fs.stat(path);
      if (st.size > 8 * 1024 * 1024) throw new Error('файл больше 8 МБ — откройте его в Терминале (head, less) или в Просмотре');
      const text = await sys.fs.readText(path);
      if (/\u0000/.test(text.slice(0, 4000)) && !(await confirmBox('Похоже, это не текстовый файл', `«${basename(path)}» содержит двоичные данные. Открыть как текст? Сохранение может его повредить.`, { ok: 'Открыть' }))) return;
      this.addDoc(new Doc(this, { path, text, readonly: !!st.readonly }));
      sys.fs.addRecent?.(path);
    } catch (e) { sys.shell.toastError(e); }
  }
  async openDialog() { const p = await openFile({ title: 'Открыть документ', multiple: true, start: this.doc?.path ? dirname(this.doc.path) : undefined }); for (const x of p || []) await this.openPath(x); }
  switchTo(d) {
    if (this.doc) { this.doc.selection = [this.ta.selectionStart, this.ta.selectionEnd]; this.doc.scroll = this.ta.scrollTop; }
    this.active = d;
    this.ta.value = d.text;
    this.ta.readOnly = d.readonly;
    this.ta.setSelectionRange(...d.selection);
    this.ta.scrollTop = d.scroll;
    this.renderTabs(); this.renderHL(); this.renderDirty(); this.renderStatus(); this.renderBanner();
    this.previewEl.hidden = !d.preview; this.area.hidden = d.preview && this.win.w < 700;
    if (d.preview) this.renderPreview();
    this.previewBtn.hidden = d.lang !== 'md' && d.lang !== 'html';
    this.previewBtn.classList.toggle('on', d.preview);
    setTimeout(() => this.ta.focus({ preventScroll: true }), 0);
  }
  async closeDoc(d) {
    if (d.dirty && !(await this.confirmClose([d]))) return;
    const k = this.docs.indexOf(d);
    this.docs.splice(k, 1);
    if (!this.docs.length) { this.win.close(true); return; }
    if (d === this.doc) this.switchTo(this.docs[Math.min(k, this.docs.length - 1)]); else this.renderTabs();
  }
  async confirmClose(dirty) {
    for (const d of dirty) {
      this.switchTo(d);
      const r = await dialog({ title: `Сохранить изменения в «${d.name}»?`, message: 'Если не сохранить, изменения будут потеряны.', icon: 'file-text',
        buttons: [{ label: 'Не сохранять', value: 'drop', danger: true }, { label: 'Отмена', value: null }, { label: 'Сохранить', value: 'save', primary: true }] });
      if (!r) return false;
      if (r === 'save' && !(await this.save(d))) return false;
    }
    return true;
  }
  async save(d = this.doc, as = false) {
    if (!d.path || as || d.readonly) {
      const p = await saveFile({ title: as ? 'Сохранить как' : 'Сохранить документ', name: d.name, dir: d.path ? dirname(d.path) : join(sys.fs.home(), 'Documents') });
      if (!p) return false;
      d.path = p; d.name = basename(p); d.lang = langOf(d.name); d.readonly = false;
    }
    try {
      this.selfWrite = d.path;
      await sys.fs.writeText(d.path, d.eol === 'CRLF' ? d.text.replace(/\n/g, '\r\n') : d.text);
      d.saved = d.text;
      if (d === this.doc) this.switchTo(d); else this.renderTabs();
      sys.fs.addRecent?.(d.path);
      return true;
    } catch (e) { sys.shell.toastError(e); return false; }
    finally { setTimeout(() => { this.selfWrite = null; }, 300); }
  }
  async revert(d = this.doc) {
    if (!d.path) return;
    d.text = d.saved = (await sys.fs.readText(d.path)).replace(/\r\n/g, '\n');
    d.changedOnDisk = false;
    if (d === this.doc) { const s = this.ta.selectionStart; this.ta.value = d.text; this.ta.setSelectionRange(s, s); }
    this.renderHL(); this.renderDirty(); this.renderBanner(); this.renderTabs();
  }
  onFsChange(e) {
    for (const d of this.docs) {
      if (!d.path) continue;
      if ((e.op === 'move' || e.op === 'rename') && e.from === d.path) { d.path = e.to; d.name = basename(e.to); this.renderTabs(); continue; }
      if ((e.op === 'remove' || e.op === 'trash') && (e.path === d.path || e.from === d.path)) { d.deleted = true; if (d === this.doc) this.renderBanner(); continue; }
      if (e.path === d.path && e.op === 'write' && this.selfWrite !== d.path) { if (d.dirty) { d.changedOnDisk = true; if (d === this.doc) this.renderBanner(); } else this.revert(d); }
    }
  }

  // ---------------------------------------------------------------- rendering
  renderTabs() {
    this.tabsEl.hidden = this.docs.length < 2;
    if (!this.tabsEl.hidden) fill(this.tabsEl, ...this.docs.map((d) => h('div', { class: ['tab', d === this.doc && 'on'], role: 'tab', title: d.path || d.name, onclick: () => this.switchTo(d) },
      h('span', { class: 'ellipsis' }, d.name), d.dirty ? h('span', { class: 'ed-dot', 'aria-label': 'не сохранён' }) : null,
      h('span', { class: 'x', role: 'button', 'aria-label': 'Закрыть', html: svgSym('x', 'sm'), onclick: (e) => { e.stopPropagation(); this.closeDoc(d); } }))),
      h('button', { class: 'tab-add', 'aria-label': 'Новый документ', html: svgSym('plus'), onclick: () => this.newDoc() }));
    this.win.setTitle(this.doc ? this.doc.name + (this.doc.path ? ` — ${dirname(this.doc.path).replace(sys.fs.home(), '~')}` : '') : 'Текст');
  }
  renderDirty() { this.win.el.classList.toggle('dirty', this.docs.some((d) => d.dirty)); if (this.docs.length > 1) { const on = this.tabsEl.querySelector('.tab.on'); if (on && !!on.querySelector('.ed-dot') !== this.doc.dirty) this.renderTabs(); } }
  renderBanner() {
    const d = this.doc;
    const msg = d.readonly ? ['lock', 'Файл только для чтения. Изменения можно сохранить как копию.', ['Сохранить копию…', () => this.save(d, true)]]
      : d.deleted ? ['triangle-alert', 'Файл удалён или перемещён в Корзину. Сохраните документ, чтобы не потерять текст.', ['Сохранить как…', () => this.save(d, true)]]
      : d.changedOnDisk ? ['refresh-cw', 'Файл изменён другой программой.', ['Загрузить с диска', () => this.revert(d)], ['Оставить мою версию', () => { d.changedOnDisk = false; this.renderBanner(); }]] : null;
    this.banner.hidden = !msg;
    if (msg) fill(this.banner, sym(msg[0], 'sm'), h('span', { class: 'grow' }, msg[1]), msg.slice(2).map(([l, fn]) => h('button', { class: 'btn sm', onclick: fn }, l)));
  }
  renderHL() {
    const d = this.doc;
    if (!d) return;
    const text = this.ta.value;
    // one block per logical line keeps line numbers aligned with soft-wrapped lines (CSS counters)
    const lines = highlight(text + '\n', d.lang).split('\n');
    lines.pop();
    this.hl.innerHTML = lines.map((l) => `<div class="ln">${l || ' '}</div>`).join('');
    this.area.style.setProperty('--ed-gutter', `${String(lines.length).length + 1.6}ch`);
    this.hl.style.width = this.ta.clientWidth + 'px';
    this.hl.style.transform = `translate(${-this.ta.scrollLeft}px, ${-this.ta.scrollTop}px)`;
  }
  renderStatus() {
    const d = this.doc, t = this.ta, v = t.value, s = t.selectionStart, e = t.selectionEnd;
    const before = v.slice(0, s), line = before.split('\n').length, col = s - before.lastIndexOf('\n');
    const words = (v.match(/[\p{L}\p{N}_'-]+/gu) || []).length;
    const sel = e > s ? ` · выделено ${e - s}` : '';
    fill(this.status,
      h('span', { class: 'num' }, `Строка ${line}, столбец ${col}${sel}`),
      h('span', { class: 'grow' }),
      h('span', { class: 'num' }, `${words} сл. · ${v.length} симв.`),
      h('button', { class: 'btn plain sm', 'data-tip': 'Конец строк', onclick: () => { d.eol = d.eol === 'LF' ? 'CRLF' : 'LF'; d.saved += ' '; this.renderDirty(); this.renderStatus(); } }, d.eol),
      h('span', {}, 'UTF-8'),
      selectEl(LANGS, d.lang, (l) => { d.lang = l; this.renderHL(); this.previewBtn.hidden = l !== 'md' && l !== 'html'; }, { class: 'select sm', 'aria-label': 'Язык подсветки' }));
  }
  togglePreview() {
    const d = this.doc;
    d.preview = !d.preview;
    this.previewBtn.classList.toggle('on', d.preview);
    this.previewEl.hidden = !d.preview;
    this.area.hidden = d.preview && this.win.w < 700;
    if (d.preview) this.renderPreview();
  }
  renderPreview() {
    const d = this.doc;
    if (d.lang === 'html') {
      // HTML preview without scripts: a sandboxed frame with no permissions at all
      fill(this.previewEl, h('iframe', { class: 'ed-frame', sandbox: '', srcdoc: d.text, title: 'Просмотр HTML' }));
    } else this.previewEl.innerHTML = markdown(d.text);
  }
  renderPreviewSoon = debounce(() => this.renderPreview(), 300);

  // ---------------------------------------------------------------- editing commands
  exec(cmd) { this.ta.focus(); document.execCommand(cmd); }
  // execCommand keeps the browser's own undo history, unlike assigning value
  insert(text, from = this.ta.selectionStart, to = this.ta.selectionEnd) {
    const t = this.ta;
    t.focus();
    t.setSelectionRange(from, to);
    if (!document.execCommand('insertText', false, text)) { t.setRangeText(text, from, to, 'end'); t.dispatchEvent(new Event('input')); }
  }
  lineRange() {
    const v = this.ta.value, s = this.ta.selectionStart, e = this.ta.selectionEnd;
    const a = v.lastIndexOf('\n', s - 1) + 1;
    let b = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e); if (b < 0) b = v.length;
    return [a, b];
  }
  indent(out) {
    const unit = ' '.repeat(sys.settings.get('editor.tabSize'));
    const [a, b] = this.lineRange(), block = this.ta.value.slice(a, b);
    const next = block.split('\n').map((l) => (out ? l.replace(new RegExp(`^( {1,${unit.length}}|\\t)`), '') : unit + l)).join('\n');
    this.insert(next, a, b);
    this.ta.setSelectionRange(a, a + next.length);
  }
  toggleComment() {
    const c = COMMENT[this.doc.lang];
    if (!c) return;
    const [a, b] = this.lineRange(), block = this.ta.value.slice(a, b);
    let next;
    if (Array.isArray(c)) { const [o, cl] = c; next = block.trim().startsWith(o) ? block.replace(o + ' ', '').replace(o, '').replace(' ' + cl, '').replace(cl, '') : `${o} ${block} ${cl}`; }
    else { const lines = block.split('\n'); const all = lines.filter((l) => l.trim()).every((l) => l.trim().startsWith(c)); next = lines.map((l) => (!l.trim() ? l : all ? l.replace(new RegExp(`^(\\s*)${escapeRe(c)} ?`), '$1') : l.replace(/^(\s*)/, `$1${c} `))).join('\n'); }
    this.insert(next, a, b);
    this.ta.setSelectionRange(a, a + next.length);
  }
  duplicateLine() { const [a, b] = this.lineRange(); const block = this.ta.value.slice(a, b); this.insert('\n' + block, b, b); }
  async gotoLine() {
    const n = Number(await prompt('Перейти к строке', { placeholder: `1–${this.ta.value.split('\n').length}`, type: 'number' }));
    if (!n) return;
    const lines = this.ta.value.split('\n');
    const pos = lines.slice(0, Math.max(0, n - 1)).reduce((s, l) => s + l.length + 1, 0);
    this.ta.focus(); this.ta.setSelectionRange(pos, pos);
    const lh = parseFloat(getComputedStyle(this.ta).lineHeight) || 20;
    this.ta.scrollTop = Math.max(0, (n - 4) * lh);
    this.renderStatus();
  }
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey, k = e.key.toLowerCase();
    if (e.key === 'Tab' && !mod) { e.preventDefault(); const t = this.ta; if (t.selectionStart !== t.selectionEnd && t.value.slice(t.selectionStart, t.selectionEnd).includes('\n') || e.shiftKey) this.indent(e.shiftKey); else this.insert(' '.repeat(sys.settings.get('editor.tabSize'))); return; }
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey) {
      // keep the indentation of the current line, and indent once more after { [ ( :
      const t = this.ta, before = t.value.slice(0, t.selectionStart), line = before.slice(before.lastIndexOf('\n') + 1);
      let ind = /^\s*/.exec(line)[0];
      if (/[{[(:]\s*$/.test(line) && this.doc.lang !== 'plain' && this.doc.lang !== 'md') ind += ' '.repeat(sys.settings.get('editor.tabSize'));
      e.preventDefault(); this.insert('\n' + ind); return;
    }
    if (e.key === 'Escape' && !this.findBar.hidden) { this.showFind(false); return; }
    if (!mod) return;
    const map = {
      s: () => this.save(this.doc, e.shiftKey), o: () => this.openDialog(), n: () => this.newDoc(), t: () => this.newDoc(), f: () => this.showFind(e.altKey), h: () => this.showFind(true),
      g: () => (e.shiftKey ? this.find(-1) : this.find(1)), l: () => this.gotoLine(), '/': () => this.toggleComment(), d: () => this.duplicateLine(),
      ']': () => this.indent(false), '[': () => this.indent(true), '=': () => this.zoom(1), '+': () => this.zoom(1), '-': () => this.zoom(-1), 0: () => this.zoom(0), p: () => (e.shiftKey ? this.togglePreview() : null),
    };
    if (IS_MAC && k === 'z' && e.shiftKey) { e.preventDefault(); return this.exec('redo'); }
    if (map[k] && !(k === 'p' && !e.shiftKey)) { e.preventDefault(); map[k](); }
  }
  zoom(d) { const s = sys.settings; s.set('editor.fontSize', d ? Math.min(28, Math.max(10, s.get('editor.fontSize') + d)) : 14); }

  // ---------------------------------------------------------------- find & replace
  buildFind() {
    this.q = h('input', { class: 'field sm', placeholder: 'Найти', 'aria-label': 'Найти', spellcheck: 'false', autocapitalize: 'off' });
    this.r = h('input', { class: 'field sm', placeholder: 'Заменить на', 'aria-label': 'Заменить на', spellcheck: 'false', autocapitalize: 'off' });
    this.fopts = { case: false, word: false, re: false };
    const opt = (k, label, txt) => h('button', { class: 'tb ed-opt', 'aria-pressed': 'false', 'data-tip': label, onclick: (e) => { this.fopts[k] = !this.fopts[k]; e.currentTarget.classList.toggle('on', this.fopts[k]); e.currentTarget.setAttribute('aria-pressed', String(this.fopts[k])); this.updateCount(); } }, txt);
    this.count = h('span', { class: 'small muted num ed-count' });
    this.replRow = h('div', { class: 'ed-find-row' }, this.r, h('button', { class: 'btn sm', onclick: () => this.replaceOne() }, 'Заменить'), h('button', { class: 'btn sm', onclick: () => this.replaceAll() }, 'Заменить все'));
    const bar = h('div', { class: 'ed-find', hidden: true },
      h('div', { class: 'ed-find-row' }, this.q, opt('case', 'Учитывать регистр', 'Aa'), opt('word', 'Слово целиком', 'ab'), opt('re', 'Регулярное выражение', '.*'), this.count,
        h('button', { class: 'tb', 'aria-label': 'Предыдущее', html: svgSym('chevron-up'), onclick: () => this.find(-1) }), h('button', { class: 'tb', 'aria-label': 'Следующее', html: svgSym('chevron-down'), onclick: () => this.find(1) }),
        h('button', { class: 'tb', 'aria-label': 'Закрыть поиск', html: svgSym('x'), onclick: () => this.showFind(false) })),
      this.replRow);
    this.q.addEventListener('input', () => { this.updateCount(); this.find(0); });
    this.q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.find(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') this.showFind(false); });
    this.r.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.replaceOne(); } if (e.key === 'Escape') this.showFind(false); });
    return bar;
  }
  showFind(on, replace = on) {
    if (on === false) { this.findBar.hidden = true; this.ta.focus(); return; }
    this.findBar.hidden = false;
    this.replRow.hidden = !replace && this.doc.readonly;
    const sel = this.ta.value.slice(this.ta.selectionStart, this.ta.selectionEnd);
    if (sel && !sel.includes('\n')) this.q.value = sel;
    this.q.focus(); this.q.select(); this.updateCount();
  }
  regex(global = true) {
    const q = this.q.value;
    if (!q) return null;
    try {
      let src = this.fopts.re ? q : escapeRe(q);
      if (this.fopts.word) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
      this.q.classList.remove('invalid');
      return new RegExp(src, (global ? 'g' : '') + (this.fopts.case ? '' : 'i') + 'mu');
    } catch { this.q.classList.add('invalid'); return null; }
  }
  matches() { const re = this.regex(); if (!re) return []; const out = []; let m; while ((m = re.exec(this.ta.value)) && out.length < 20000) { out.push([m.index, m.index + m[0].length]); if (!m[0]) re.lastIndex++; } return out; }
  updateCount() { const n = this.matches().length; this.count.textContent = this.q.value ? (n ? `${n} совп.` : 'нет совпадений') : ''; }
  find(dir) {
    const ms = this.matches();
    if (!ms.length) return;
    const pos = dir < 0 ? this.ta.selectionStart : dir === 0 ? this.ta.selectionStart : this.ta.selectionEnd;
    let k = dir < 0 ? ms.findLastIndex(([a]) => a < pos) : ms.findIndex(([a]) => a >= pos);
    if (k < 0) k = dir < 0 ? ms.length - 1 : 0;
    const [a, b] = ms[k];
    this.select(a, b);
    this.count.textContent = `${k + 1} из ${ms.length}`;
  }
  select(a, b) {
    const t = this.ta;
    t.setSelectionRange(a, b);
    // scroll the match into view: measure with the highlight layer, which has the same line layout
    const line = t.value.slice(0, a).split('\n').length - 1;
    const el = this.hl.children[line];
    if (el) { const top = el.offsetTop; if (top < t.scrollTop || top > t.scrollTop + t.clientHeight - 40) t.scrollTop = Math.max(0, top - t.clientHeight / 3); }
    this.renderStatus();
  }
  replaceOne() {
    if (this.doc.readonly) return;
    const re = this.regex(false), t = this.ta;
    if (!re) return;
    const sel = t.value.slice(t.selectionStart, t.selectionEnd);
    const m = re.exec(sel);
    if (m && m.index === 0 && m[0].length === sel.length) { const rep = this.fopts.re ? sel.replace(re, this.r.value) : this.r.value; const s = t.selectionStart; this.insert(rep); t.setSelectionRange(s + rep.length, s + rep.length); }
    this.find(1); this.updateCount();
  }
  replaceAll() {
    if (this.doc.readonly) return;
    const re = this.regex();
    if (!re) return;
    const n = this.matches().length;
    if (!n) return;
    const next = this.ta.value.replace(re, this.fopts.re ? this.r.value : () => this.r.value);
    this.insert(next, 0, this.ta.value.length);
    this.updateCount();
    sys.shell.toast(`Заменено: ${n}`);
  }

  // ---------------------------------------------------------------- menus
  contextItems() {
    const has = this.ta.selectionStart !== this.ta.selectionEnd;
    return [
      { label: 'Вырезать', disabled: !has || this.doc.readonly, action: () => this.exec('cut') },
      { label: 'Копировать', disabled: !has, action: () => { sys.clipboard.copyText(this.ta.value.slice(this.ta.selectionStart, this.ta.selectionEnd)); } },
      { label: 'Вставить', disabled: this.doc.readonly, action: async () => this.insert(await sys.clipboard.readText()) },
      { label: 'Выделить всё', action: () => { this.ta.focus(); this.ta.select(); } },
      { divider: true },
      { label: 'Найти…', action: () => this.showFind(true, false) },
      { label: 'Закомментировать', hidden: !COMMENT[this.doc.lang], action: () => this.toggleComment() },
    ];
  }
  menus() {
    const d = this.doc, M = (k) => `Mod+${k}`, s = sys.settings;
    return [
      { label: 'Файл', items: [
        { label: 'Новый документ', shortcut: M('N'), action: () => this.newDoc() },
        { label: 'Открыть…', shortcut: M('O'), action: () => this.openDialog() },
        { label: 'Новое окно', action: () => sys.apps.launch('textedit') },
        { divider: true },
        { label: 'Сохранить', shortcut: M('S'), action: () => this.save() },
        { label: 'Сохранить как…', shortcut: 'Mod+Shift+S', action: () => this.save(d, true) },
        { label: 'Вернуть сохранённую версию', disabled: !d?.path || !d.dirty, action: () => this.revert() },
        { divider: true },
        { label: 'Показать в Finder', disabled: !d?.path, action: () => sys.apps.launch('finder', { path: dirname(d.path), select: d.path }) },
        { label: 'Открыть в Терминале', disabled: !d?.path, action: () => sys.apps.launch('terminal', { cwd: dirname(d.path) }) },
        { label: 'Запустить', hidden: !d?.path || !/\.(js|py|html?|nsh|sh)$/i.test(d.path), action: async () => { if (d.dirty) await this.save(); if (/\.(nsh|sh)$/i.test(d.path)) sys.apps.launch('terminal', { cwd: dirname(d.path), run: `nsh '${d.path.replace(/'/g, "'\\''")}'` }); else sys.apps.launch('runner', { path: d.path }); } },
        { label: 'Закрыть документ', action: () => this.closeDoc(d) },
      ] },
      { label: 'Правка', items: [
        { label: 'Отменить', shortcut: M('Z'), action: () => this.exec('undo') },
        { label: 'Повторить', shortcut: IS_MAC ? 'Mod+Shift+Z' : 'Ctrl+Y', action: () => this.exec('redo') },
        { divider: true },
        { label: 'Найти…', shortcut: M('F'), action: () => this.showFind(true, false) },
        { label: 'Найти и заменить…', shortcut: M('H'), action: () => this.showFind(true) },
        { label: 'Найти далее', shortcut: M('G'), action: () => this.find(1) },
        { label: 'Перейти к строке…', shortcut: M('L'), action: () => this.gotoLine() },
        { divider: true },
        { label: 'Увеличить отступ', shortcut: M(']'), action: () => this.indent(false) },
        { label: 'Уменьшить отступ', shortcut: M('['), action: () => this.indent(true) },
        { label: 'Закомментировать', shortcut: M('/'), disabled: !COMMENT[d?.lang], action: () => this.toggleComment() },
        { label: 'Дублировать строку', shortcut: M('D'), action: () => this.duplicateLine() },
      ] },
      { label: 'Вид', items: [
        { label: 'Переносить строки', checked: s.get('editor.wrap'), action: () => s.set('editor.wrap', !s.get('editor.wrap')) },
        { label: 'Номера строк', checked: s.get('editor.lineNumbers'), action: () => s.set('editor.lineNumbers', !s.get('editor.lineNumbers')) },
        { label: 'Просмотр Markdown / HTML', shortcut: 'Mod+Shift+P', disabled: d?.lang !== 'md' && d?.lang !== 'html', checked: d?.preview, action: () => this.togglePreview() },
        { divider: true },
        { label: 'Крупнее', shortcut: M('='), action: () => this.zoom(1) },
        { label: 'Мельче', shortcut: M('-'), action: () => this.zoom(-1) },
        { label: 'Ширина табуляции', items: [2, 4, 8].map((n) => ({ label: String(n), checked: s.get('editor.tabSize') === n, action: () => s.set('editor.tabSize', n) })) },
        { label: 'Подсветка синтаксиса', items: LANGS.map(([v, l]) => ({ label: l, checked: d?.lang === v, action: () => { d.lang = v; this.renderHL(); this.renderStatus(); } })) },
      ] },
    ];
  }
}

export default {
  window: {},
  async main(ctx) {
    const ed = new Editor(ctx);
    const a = ctx.args || {};
    if (a.path) await ed.openPath(a.path);
    if (!ed.docs.length) { const d = ed.newDoc(); if (a.text) { d.text = a.text; ed.switchTo(d); } }
  },
};
