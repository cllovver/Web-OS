// Calculator: basic, scientific and programmer modes on the shared expression engine (no eval), live result,
// memory, Ans, a history tape that survives restarts, full keyboard input and copy/paste.
import { sys } from '../core/sys.js';
import { h, svgSym, fill } from '../ui/dom.js';
import { contextMenu } from '../ui/components.js';
import { evaluate, format } from '../core/expr.js';
import { IS_MAC } from '../core/shortcuts.js';

const histKey = () => `calc.history.${sys.users.current?.name}`;
const MODES = [['basic', 'Обычный'], ['sci', 'Инженерный'], ['prog', 'Программист']];
const BASES = [[16, 'HEX'], [10, 'DEC'], [8, 'OCT'], [2, 'BIN']];
const PREFIX = { 16: '0x', 8: '0o', 2: '0b' };

class Calculator {
  constructor(ctx) {
    this.ctx = ctx;
    this.expr = '';
    this.ans = 0; this.mem = 0;
    this.mode = sys.settings.get('calc.mode') || 'basic';
    this.deg = true; this.base = 10; this.inv = false;
    this.justDone = false;
    this.win = ctx.openWindow({ title: 'Калькулятор', width: 340, height: 520, minWidth: 260, minHeight: 420 });
    this.win.menus = () => this.menus();
    this.build();
    this.load();
  }
  async load() { this.history = await sys.kv.get(histKey(), []); this.renderTape(); }
  build() {
    this.exprEl = h('div', { class: 'calc-expr', 'aria-live': 'polite' });
    this.resEl = h('div', { class: 'calc-res', 'aria-live': 'polite', tabindex: 0 });
    this.flags = h('div', { class: 'calc-flags small' });
    this.bases = h('div', { class: 'calc-bases' });
    this.keys = h('div', { class: 'calc-keys' });
    this.modeSeg = h('div', { class: 'seg sm calc-mode' }, MODES.map(([v, l]) => h('button', { dataset: { v }, onclick: () => this.setMode(v) }, l)));
    this.tape = h('div', { class: 'calc-tape' });
    this.tapeWrap = h('aside', { class: 'calc-tapewrap', hidden: true }, h('div', { class: 'row-flex calc-tapehead' }, h('b', { class: 'grow' }, 'История'),
      h('button', { class: 'btn plain sm', onclick: () => { this.history = []; this.saveHist(); this.renderTape(); } }, 'Очистить')), this.tape);
    this.win.toolbar.append(this.modeSeg, h('button', { class: 'tb', 'aria-label': 'История', 'data-tip': 'История вычислений', html: svgSym('history'), onclick: () => this.toggleTape() }));
    this.root = h('div', { class: 'calc' }, h('div', { class: 'calc-main' }, h('div', { class: 'calc-display' }, this.flags, this.exprEl, this.resEl, this.bases), this.keys), this.tapeWrap);
    this.win.body.append(this.root);
    this.root.tabIndex = -1;
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.resEl.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, [{ label: 'Копировать результат', action: () => this.copy() }, { label: 'Вставить', action: () => this.paste() }]); });
    this.win.onFocus.push(() => setTimeout(() => { if (!this.root.contains(document.activeElement)) this.root.focus({ preventScroll: true }); }, 0));
    this.root.addEventListener('paste', (e) => { const t = e.clipboardData.getData('text'); if (t) { e.preventDefault(); this.input(t.trim()); } });
    this.setMode(this.mode);
  }
  setMode(m) {
    this.mode = m;
    sys.settings.set('calc.mode', m).catch(() => {});
    for (const b of this.modeSeg.children) b.classList.toggle('on', b.dataset.v === m);
    if (m !== 'prog') this.base = 10;
    this.root.dataset.mode = m;
    const want = { basic: [340, 520], sci: [620, 520], prog: [520, 600] }[m];
    if (this.win.state === 'normal' && (this.win.w < want[0] || this.win.h < want[1])) {
      this.win.w = Math.min(Math.max(this.win.w, want[0]), innerWidth - 20); this.win.h = Math.min(Math.max(this.win.h, want[1]), innerHeight - 110); this.win.apply?.();
    }
    this.renderKeys(); this.render();
    this.root.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- keys
  renderKeys() {
    const K = (label, act, cls, tip) => h('button', { class: ['calc-key', cls], 'data-tip': tip, 'aria-label': tip || label, onclick: () => { act(); this.root.focus({ preventScroll: true }); } }, label);
    const ins = (s, label = s, cls, tip) => K(label, () => this.input(s), cls, tip);
    const fn = (name, label = name) => K(label, () => this.input(name + '('), 'fn');
    const basic = [
      K(this.expr ? '⌫' : 'AC', () => (this.expr ? this.back() : this.clear()), 'fn', this.expr ? 'Стереть символ' : 'Очистить'), K('±', () => this.negate(), 'fn', 'Сменить знак'), ins('%', '%', 'fn', 'Процент'), ins('÷', '÷', 'op'),
      ins('7'), ins('8'), ins('9'), ins('×', '×', 'op'),
      ins('4'), ins('5'), ins('6'), ins('−', '−', 'op'),
      ins('1'), ins('2'), ins('3'), ins('+', '+', 'op'),
      K('MR', () => this.input(format(this.mem)), 'fn small', 'Вспомнить из памяти'), ins('0'), ins(',', ','), K('=', () => this.equals(), 'op eq', 'Вычислить'),
    ];
    const inv = this.inv;
    const sci = [
      K('(', () => this.input('('), 'fn'), K(')', () => this.input(')'), 'fn'), K('mc', () => { this.mem = 0; this.render(); }, 'fn small', 'Очистить память'), K('m+', () => this.memAdd(1), 'fn small', 'Прибавить к памяти'), K('m−', () => this.memAdd(-1), 'fn small', 'Вычесть из памяти'),
      K('2ⁿᵈ', () => { this.inv = !this.inv; this.renderKeys(); }, ['fn', inv && 'on'], 'Обратные функции'), ins('^2', 'x²', 'fn'), ins('^3', 'x³', 'fn'), ins('^', 'xʸ', 'fn'), inv ? ins('2^', '2ˣ', 'fn') : ins('e^', 'eˣ', 'fn'),
      ins('1/', '1/x', 'fn'), fn('sqrt', '√x'), fn('cbrt', '∛x'), inv ? fn('log2', 'log₂') : fn('ln', 'ln'), fn('log', 'log₁₀'),
      ins('!', 'x!', 'fn'), inv ? fn('asin', 'sin⁻¹') : fn('sin'), inv ? fn('acos', 'cos⁻¹') : fn('cos'), inv ? fn('atan', 'tan⁻¹') : fn('tan'), ins('e', 'e', 'fn'),
      K(this.deg ? 'Deg' : 'Rad', () => { this.deg = !this.deg; this.renderKeys(); this.render(); }, 'fn small', 'Градусы / радианы'), inv ? fn('asinh', 'sinh⁻¹') : fn('sinh'), inv ? fn('acosh', 'cosh⁻¹') : fn('cosh'), inv ? fn('atanh', 'tanh⁻¹') : fn('tanh'), ins('π', 'π', 'fn'),
      K('Ans', () => this.input('ans'), 'fn small', 'Предыдущий результат'), K('Rand', () => this.input(format(Math.random())), 'fn small', 'Случайное число'), ins('E', 'EE', 'fn', 'Степень десяти'), fn('abs', '|x|'), fn('round', 'round'),
    ];
    const hexKey = (d) => K(d, () => this.input(d), ['fn', this.base < 16 && 'dis'], d);
    const dis = (d) => (Number(d) >= this.base ? 'dis' : '');
    const prog = [
      ...['A', 'B', 'C', 'D', 'E', 'F'].map(hexKey),
      ins('&', 'AND', 'fn'), ins('|', 'OR', 'fn'), ins('^', 'XOR', 'fn', 'Исключающее ИЛИ'), ins('~', 'NOT', 'fn'), ins('<<', '<<', 'fn'), ins('>>', '>>', 'fn'),
      ins('(', '(', 'fn'), ins(')', ')', 'fn'), ins(' mod ', 'mod', 'fn'),
    ];
    const progDigits = [
      K(this.expr ? '⌫' : 'AC', () => (this.expr ? this.back() : this.clear()), 'fn'), K('±', () => this.negate(), 'fn'), ins('%', '%', 'fn'), ins('÷', '÷', 'op'),
      ...['7', '8', '9'].map((d) => K(d, () => this.input(d), dis(d))), ins('×', '×', 'op'),
      ...['4', '5', '6'].map((d) => K(d, () => this.input(d), dis(d))), ins('−', '−', 'op'),
      ...['1', '2', '3'].map((d) => K(d, () => this.input(d), dis(d))), ins('+', '+', 'op'),
      K('00', () => this.input('00'), ''), ins('0'), K('FF', () => this.input('FF'), ['fn', this.base < 16 && 'dis']), K('=', () => this.equals(), 'op eq'),
    ];
    if (this.mode === 'prog') fill(this.keys, h('div', { class: 'calc-grid g6' }, prog), h('div', { class: 'calc-grid' }, progDigits));
    else if (this.mode === 'sci') fill(this.keys, h('div', { class: 'calc-grid g5 sci' }, sci), h('div', { class: 'calc-grid' }, basic));
    else fill(this.keys, h('div', { class: 'calc-grid' }, basic));
  }
  key(e) {
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (mod) {
      if (e.key === 'c') { if (getSelection().isCollapsed) { e.preventDefault(); this.copy(); } return; }
      const n = '123'.indexOf(e.key);
      if (n >= 0) { e.preventDefault(); this.setMode(MODES[n][0]); }
      return;
    }
    const k = e.key;
    let s = null;
    if (/^[0-9.,()]$/.test(k)) s = k;
    else if (this.mode === 'prog' && /^[a-fA-F]$/.test(k) && this.base === 16) s = k.toUpperCase();
    else if (k === '+') s = '+'; else if (k === '-') s = '−'; else if (k === '*') s = '×'; else if (k === '/') s = '÷';
    else if (k === '^' || k === '%' || k === '!') s = k;
    else if (this.mode === 'prog' && /^[&|~]$/.test(k)) s = k;
    else if (this.mode === 'prog' && (k === '<' || k === '>')) s = k + k;
    else if (k === 'Enter' || k === '=') { e.preventDefault(); return this.equals(); }
    else if (k === 'Backspace') { e.preventDefault(); return this.back(); }
    else if (k === 'Escape' || k === 'Delete') { e.preventDefault(); return this.clear(); }
    else if (this.mode !== 'basic' && /^[a-z]$/i.test(k)) s = k.toLowerCase(); // typing function names: sin, sqrt, pi…
    if (s != null) { e.preventDefault(); this.input(s); this.flash(s); }
  }
  flash(s) { const b = [...this.keys.querySelectorAll('.calc-key')].find((x) => x.textContent === s); if (b) { b.classList.add('press'); setTimeout(() => b.classList.remove('press'), 120); } }

  // ---------------------------------------------------------------- editing
  input(s) {
    if (this.justDone) {
      // after "=": an operator continues from the result, a digit starts a new expression
      if (/^[+−×÷^%!&|<>]|^\^|^ mod /.test(s)) this.expr = this.lastText; else this.expr = '';
      this.justDone = false;
    }
    if (s === '1/') { this.expr = `1/(${this.expr || '0'})`; }
    else this.expr += s;
    this.render();
  }
  back() { this.justDone = false; this.expr = this.expr.replace(/(sqrt|cbrt|log2|log|ln|asinh|acosh|atanh|sinh|cosh|tanh|asin|acos|atan|sin|cos|tan|abs|round)\($|ans$| mod $|.$/u, ''); this.render(); }
  clear() { this.expr = ''; this.justDone = false; this.render(); }
  negate() {
    if (this.justDone) { this.expr = this.lastText; this.justDone = false; }
    const m = /(.*?)(−?)([^+−×÷^(]*)$/u.exec(this.expr);
    this.expr = m[2] ? m[1] + m[3] : m[1] + '−' + m[3];
    this.render();
  }
  source() {
    const s = this.expr.replace(/ mod /g, ' % ');
    if (this.mode !== 'prog') return s.replace(/,/g, '.').replace(/(\d)E/g, '$1e'); // the comma is always the decimal point here
    return this.base === 10 ? s : s.replace(/\b[0-9A-F]+\b/g, (m) => PREFIX[this.base] + m);
  }
  compute() {
    if (!this.expr.trim()) return { v: null };
    try {
      let src = this.source();
      // auto-close open parentheses for the live preview
      const open = (src.match(/\(/g) || []).length - (src.match(/\)/g) || []).length;
      if (open > 0) src += ')'.repeat(open);
      let v;
      if (this.mode === 'prog') {
        v = evalProg(src, this.ans);
      } else v = evaluate(src, { deg: this.deg, vars: { ans: this.ans } });
      return { v };
    } catch (e) { return { v: null, err: e.message }; }
  }
  equals() {
    const { v, err } = this.compute();
    if (v == null) { if (err) { this.resEl.classList.add('err'); this.resEl.textContent = err; } return; }
    this.history.unshift({ expr: this.expr, result: this.text(v), t: Date.now() });
    this.history.length = Math.min(this.history.length, 200);
    this.saveHist();
    this.ans = v;
    this.lastText = this.mode === 'prog' ? (this.base === 10 ? String(v) : (v >>> 0).toString(this.base).toUpperCase()) : format(v).replace('.', ',');
    this.exprEl.textContent = this.expr + ' =';
    this.expr = this.lastText;
    this.justDone = true;
    this.render(true);
    this.renderTape();
  }
  memAdd(sign) { const { v } = this.compute(); this.mem += sign * (v ?? this.ans ?? 0); this.render(); }
  saveHist() { sys.kv.set(histKey(), this.history); }
  text(v) { return this.mode === 'prog' ? `${v} (0x${(v >>> 0).toString(16).toUpperCase()})` : format(v).replace('.', ','); }
  copy() { const t = this.resEl.textContent.replace(/\s/g, ''); if (t) sys.clipboard.copyText(t, 'Калькулятор'); }
  async paste() { this.input((await sys.clipboard.readText()).trim()); }

  // ---------------------------------------------------------------- rendering
  render(done = false) {
    const { v, err } = this.compute();
    if (!done) this.exprEl.textContent = this.expr ? ' ' : '';
    this.resEl.classList.remove('err');
    const shown = done ? this.lastText : this.expr || '0';
    this.resEl.textContent = shown;
    if (!done && this.expr) this.exprEl.textContent = v != null && this.expr !== this.text(v) ? `= ${this.mode === 'prog' ? this.progShow(v) : format(v).replace('.', ',')}` : err && /оборвано/.test(err) ? '' : err ? '…' : '';
    // shrink long numbers so they fit
    const len = shown.length;
    this.resEl.style.fontSize = len > 22 ? '22px' : len > 14 ? '30px' : len > 9 ? '38px' : '';
    fill(this.flags, this.mem ? h('span', { class: 'calc-flag' }, 'M') : null, this.mode === 'sci' ? h('span', { class: 'calc-flag' }, this.deg ? 'DEG' : 'RAD') : null, this.mode === 'prog' ? h('span', { class: 'calc-flag' }, '32-бит') : null);
    this.bases.hidden = this.mode !== 'prog';
    if (this.mode === 'prog') {
      const n = v ?? (this.justDone ? this.ans : 0);
      fill(this.bases, BASES.map(([b, l]) => h('button', { class: ['calc-base', this.base === b && 'on'], onclick: () => this.setBase(b) }, h('span', { class: 'calc-bl' }, l), h('span', { class: 'mono ellipsis' }, b === 10 ? String(n | 0) : groupDigits((n >>> 0).toString(b).toUpperCase(), b === 2 ? 4 : b === 16 ? 2 : 3)))));
    }
    const ac = this.keys.querySelector('.calc-key');
    if (ac && (ac.textContent === 'AC' || ac.textContent === '⌫')) ac.textContent = this.expr && !this.justDone ? '⌫' : 'AC';
  }
  progShow(v) { return this.base === 10 ? String(v) : (v >>> 0).toString(this.base).toUpperCase(); }
  setBase(b) {
    const { v } = this.compute();
    this.base = b;
    if (v != null) { this.expr = b === 10 ? String(v | 0) : (v >>> 0).toString(b).toUpperCase(); this.justDone = true; this.lastText = this.expr; }
    this.renderKeys(); this.render(v != null);
    this.root.focus({ preventScroll: true });
  }
  toggleTape() { this.tapeWrap.hidden = !this.tapeWrap.hidden; if (!this.tapeWrap.hidden && this.win.w < 520 && this.win.state === 'normal') { this.win.w += 220; this.win.apply?.(); } }
  renderTape() {
    fill(this.tape, this.history?.length ? this.history.map((x) => h('button', { class: 'calc-tapeitem', 'data-tip': 'Вставить результат', onclick: () => { this.expr = this.justDone ? '' : this.expr; this.justDone = false; this.input(x.result.replace(/ \(.*\)$/, '')); } },
      h('div', { class: 'small muted ellipsis' }, x.expr + ' ='), h('div', { class: 'calc-tr' }, x.result))) : h('div', { class: 'empty small' }, 'Здесь появятся вычисления'));
  }
  menus() {
    return [
      { label: 'Вид', items: MODES.map(([v, l], k) => ({ label: l, shortcut: `Mod+${k + 1}`, checked: this.mode === v, action: () => this.setMode(v) })).concat([{ divider: true }, { label: 'История вычислений', checked: !this.tapeWrap.hidden, action: () => this.toggleTape() }]) },
      { label: 'Правка', items: [{ label: 'Копировать результат', shortcut: 'Mod+C', action: () => this.copy() }, { label: 'Вставить', shortcut: 'Mod+V', action: () => this.paste() }, { label: 'Очистить', shortcut: 'Escape', action: () => this.clear() }] },
    ];
  }
}

const groupDigits = (s, n) => s.replace(new RegExp(`\\B(?=(.{${n}})+$)`, 'g'), ' ');
// Programmer mode: 32-bit integer arithmetic. ^ is XOR here, as on every programmer calculator.
export const evalProg = (src, ans = 0) => Math.trunc(evaluate(src, { xor: true, vars: { ans } })) | 0;

export default {
  window: {},
  async main(ctx) { new Calculator(ctx); },
};
