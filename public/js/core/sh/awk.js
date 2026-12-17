// A compact awk interpreter: patterns, BEGIN/END, fields, associative arrays, user functions and the
// common built-in functions. Enough for the everyday one-liners and small report scripts.
import { sprintf } from './cmd-text.js';

const KW = new Set(['BEGIN', 'END', 'function', 'func', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'next', 'exit', 'return', 'delete', 'in', 'print', 'printf', 'getline']);
const BUILTIN = new Set(['length', 'substr', 'index', 'split', 'sub', 'gsub', 'match', 'sprintf', 'tolower', 'toupper', 'int', 'sqrt', 'exp', 'log', 'sin', 'cos', 'atan2', 'rand', 'srand', 'system', 'systime', 'strftime']);
class AwkError extends Error {}
class Next {} class Exit { constructor(c) { this.code = c; } } class Ret { constructor(v) { this.v = v; } } class Brk {} class Cont {}

function lex(src) {
  const t = []; let i = 0;
  const operand = () => { const p = t[t.length - 1]; return p && (p.t === 'num' || p.t === 'str' || p.t === 'name' || p.t === 'func' || p.t === 'builtin' || (p.t === 'op' && [')', ']', '$', '++', '--'].includes(p.v)) || (p.t === 'kw' && p.v === 'getline')); };
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
    if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '\n') { t.push({ t: 'nl' }); i++; continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1]))) { const m = /^(0x[0-9a-f]+|\d*\.?\d+(?:e[+-]?\d+)?)/i.exec(src.slice(i)); t.push({ t: 'num', v: Number(m[1]) }); i += m[1].length; continue; }
    if (c === '"') { let s = ''; i++; while (i < src.length && src[i] !== '"') { if (src[i] === '\\') { const n = src[++i]; s += { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '/': '/', a: '\x07', b: '\b' }[n] ?? '\\' + n; i++; continue; } s += src[i++]; } i++; t.push({ t: 'str', v: s }); continue; }
    if (c === '/' && !operand()) { let s = ''; i++; while (i < src.length && src[i] !== '/') { if (src[i] === '\\' && src[i + 1] === '/') { s += '/'; i += 2; continue; } if (src[i] === '\n') throw new AwkError('незакрытое регулярное выражение'); s += src[i++]; } i++; t.push({ t: 're', v: s }); continue; }
    const m = /^[A-Za-z_]\w*/.exec(src.slice(i));
    if (m) { const w = m[0]; i += w.length; if (KW.has(w)) t.push({ t: 'kw', v: w === 'func' ? 'function' : w }); else if (BUILTIN.has(w)) t.push({ t: 'builtin', v: w }); else if (src[i] === '(') t.push({ t: 'func', v: w }); else t.push({ t: 'name', v: w }); continue; }
    const op = ['+=', '-=', '*=', '/=', '%=', '^=', '**', '==', '<=', '>=', '!=', '++', '--', '&&', '||', '>>', '!~'].find((o) => src.startsWith(o, i)) || c;
    if (!'{}()[];,+-*/%^!><|?:~$=&'.includes(op[0]) || op === '&') throw new AwkError(`неожиданный символ «${c}»`);
    t.push({ t: 'op', v: op === '**' ? '^' : op }); i += op.length;
  }
  t.push({ t: 'eof' });
  return t;
}

function parse(src) {
  const T = lex(src); let p = 0;
  const peek = (k = 0) => T[p + k], next = () => T[p++];
  const is = (t, v) => peek().t === t && (v === undefined || peek().v === v);
  const op = (v) => is('op', v);
  const kw = (v) => is('kw', v);
  const eat = (t, v) => { if (!is(t, v)) throw new AwkError(`ожидалось «${v ?? t}», а встретилось «${peek().v ?? peek().t}»`); return next(); };
  const nls = () => { while (is('nl') || op(';')) p++; };
  const optNl = () => { while (is('nl')) p++; };
  const prog = { begin: [], end: [], rules: [], funcs: {} };
  nls();
  while (!is('eof')) {
    if (kw('BEGIN')) { next(); optNl(); prog.begin.push(block()); }
    else if (kw('END')) { next(); optNl(); prog.end.push(block()); }
    else if (kw('function')) { next(); const name = next().v; eat('op', '('); const params = []; while (!op(')')) { params.push(eat('name').v); if (op(',')) { next(); optNl(); } } next(); optNl(); prog.funcs[name] = { params, body: block() }; }
    else { let pat = null, pat2 = null; if (!op('{')) { pat = expr(); if (op(',')) { next(); optNl(); pat2 = expr(); } } prog.rules.push({ pat, pat2, body: op('{') ? block() : null, range: false }); }
    nls();
  }
  return prog;

  function block() { eat('op', '{'); const s = []; nls(); while (!op('}')) { s.push(stmt()); nls(); } next(); return { k: 'block', s }; }
  function simpleEnd() { if (op(';') || is('nl')) { next(); return; } if (op('}') || is('eof')) return; throw new AwkError(`ожидался конец оператора, а встретилось «${peek().v ?? peek().t}»`); }
  function stmt() {
    if (op('{')) return block();
    if (kw('if')) { next(); eat('op', '('); const c = expr(); eat('op', ')'); optNl(); const a = stmt(); let b = null; const save = p; nls(); if (kw('else')) { next(); optNl(); b = stmt(); } else p = save; return { k: 'if', c, a, b }; }
    if (kw('while')) { next(); eat('op', '('); const c = expr(); eat('op', ')'); optNl(); if (op(';')) { next(); return { k: 'while', c, body: { k: 'block', s: [] } }; } return { k: 'while', c, body: stmt() }; }
    if (kw('do')) { next(); optNl(); const body = stmt(); nls(); eat('kw', 'while'); eat('op', '('); const c = expr(); eat('op', ')'); simpleEnd(); return { k: 'do', c, body }; }
    if (kw('for')) {
      next(); eat('op', '(');
      if (is('name') && peek(1).t === 'kw' && peek(1).v === 'in' && peek(3)?.v === ')') { const v = next().v; next(); const arr = eat('name').v; eat('op', ')'); optNl(); return { k: 'forin', v, arr, body: stmt() }; }
      const init = op(';') ? null : simple(); eat('op', ';'); optNl();
      const c = op(';') ? null : expr(); eat('op', ';'); optNl();
      const step = op(')') ? null : simple(); eat('op', ')'); optNl();
      return { k: 'for', init, c, step, body: stmt() };
    }
    if (op(';')) { next(); return { k: 'block', s: [] }; }
    const s = simple(); simpleEnd(); return s;
  }
  function simple() {
    if (kw('print') || kw('printf')) {
      const kind = next().v; let args = [];
      if (!(op(';') || op('}') || is('nl') || op('>') || op('>>') || op('|') || is('eof'))) {
        if (op('(')) { const save = p; next(); const list = [expr(true)]; while (op(',')) { next(); optNl(); list.push(expr(true)); } if (op(')') && !(peek(1).t === 'op' && !['>', '>>', '|', ';', '}'].includes(peek(1).v) && peek(1).t !== 'nl')) { next(); args = list; } else { p = save; args = exprList(); } }
        else args = exprList();
      }
      let dest = null; if (op('>') || op('>>')) { const m = next().v; dest = { mode: m, e: concat(true) }; } else if (op('|')) throw new AwkError('вывод в команду через | не поддерживается');
      return { k: kind, args, dest };
    }
    if (kw('next')) { next(); return { k: 'next' }; }
    if (kw('exit')) { next(); return { k: 'exit', e: op(';') || op('}') || is('nl') || is('eof') ? null : expr() }; }
    if (kw('return')) { next(); return { k: 'return', e: op(';') || op('}') || is('nl') ? null : expr() }; }
    if (kw('break')) { next(); return { k: 'break' }; }
    if (kw('continue')) { next(); return { k: 'continue' }; }
    if (kw('delete')) { next(); const n = eat('name').v; if (op('[')) { next(); const idx = exprList(); eat('op', ']'); return { k: 'delete', n, idx }; } return { k: 'delete', n }; }
    if (kw('getline')) throw new AwkError('getline не поддерживается');
    return { k: 'expr', e: expr() };
  }
  function exprList() { const l = [expr(true)]; while (op(',')) { next(); optNl(); l.push(expr(true)); } return l; }
  function expr(noGt) { return ternary(noGt); }
  function ternary(noGt) {
    const c = or(noGt);
    if (op('?')) { next(); optNl(); const a = ternary(noGt); optNl(); eat('op', ':'); optNl(); const b = ternary(noGt); return { k: 'cond', c, a, b }; }
    if (['=', '+=', '-=', '*=', '/=', '%=', '^='].includes(peek().v) && peek().t === 'op' && ['var', 'field', 'index'].includes(c.k)) { const o = next().v; optNl(); return { k: 'assign', o, l: c, r: ternary(noGt) }; }
    return c;
  }
  function or(noGt) { let l = and(noGt); while (op('||')) { next(); optNl(); l = { k: 'or', l, r: and(noGt) }; } return l; }
  function and(noGt) { let l = inop(noGt); while (op('&&')) { next(); optNl(); l = { k: 'and', l, r: inop(noGt) }; } return l; }
  function inop(noGt) { let l = match(noGt); while (kw('in')) { next(); l = { k: 'in', key: l, arr: eat('name').v }; } return l; }
  function match(noGt) { let l = cmp(noGt); while (op('~') || op('!~')) { const o = next().v; l = { k: 'match', neg: o === '!~', l, r: cmp(noGt) }; } return l; }
  function cmp(noGt) { const l = concat(noGt); if (['<', '<=', '!=', '==', '>=', ...(noGt ? [] : ['>'])].includes(peek().v) && peek().t === 'op') { const o = next().v; return { k: 'cmp', o, l, r: concat(noGt) }; } return l; }
  function startsPrimary() { const x = peek(); return x.t === 'num' || x.t === 'str' || x.t === 're' || x.t === 'name' || x.t === 'func' || x.t === 'builtin' || (x.t === 'op' && ['$', '!', '(', '-', '+', '++', '--'].includes(x.v)); }
  function concat(noGt) { let l = add(); while (startsPrimary() && !(peek().t === 'op' && ['-', '+'].includes(peek().v))) l = { k: 'cat', l, r: add() }; return l; }
  function add() { let l = mul(); while (op('+') || op('-')) { const o = next().v; l = { k: 'bin', o, l, r: mul() }; } return l; }
  function mul() { let l = unary(); while (op('*') || op('/') || op('%')) { const o = next().v; l = { k: 'bin', o, l, r: unary() }; } return l; }
  function unary() { if (op('!')) { next(); return { k: 'not', e: unary() }; } if (op('-')) { next(); return { k: 'neg', e: unary() }; } if (op('+')) { next(); return { k: 'num', e: unary() }; } return pow(); }
  function pow() { const l = incdec(); if (op('^')) { next(); return { k: 'bin', o: '^', l, r: unary() }; } return l; }
  function incdec() {
    if (op('++') || op('--')) { const o = next().v; return { k: 'pre', o, e: primary() }; }
    const e = primary();
    if ((op('++') || op('--')) && ['var', 'field', 'index'].includes(e.k)) { const o = next().v; return { k: 'post', o, e }; }
    return e;
  }
  function primary() {
    const x = next();
    if (x.t === 'num') return { k: 'lit', v: x.v };
    if (x.t === 'str') return { k: 'lit', v: x.v };
    if (x.t === 're') return { k: 're', v: x.v };
    if (x.t === 'op' && x.v === '$') return { k: 'field', e: incdec() };
    if (x.t === 'op' && x.v === '(') { const e = expr(); if (op(',')) { const l = [e]; while (op(',')) { next(); l.push(expr()); } eat('op', ')'); if (!kw('in')) throw new AwkError('ожидалось in'); next(); return { k: 'in', key: { k: 'multi', l }, arr: eat('name').v }; } eat('op', ')'); return { k: 'group', e }; }
    if (x.t === 'builtin') {
      const args = [];
      if (op('(')) { next(); optNl(); while (!op(')')) { args.push(expr()); optNl(); if (op(',')) { next(); optNl(); } } next(); }
      return { k: 'call', b: true, n: x.v, args };
    }
    if (x.t === 'func') { eat('op', '('); const args = []; optNl(); while (!op(')')) { args.push(expr()); optNl(); if (op(',')) { next(); optNl(); } } next(); return { k: 'call', n: x.v, args }; }
    if (x.t === 'name') { if (op('[')) { next(); const idx = exprList(); eat('op', ']'); return { k: 'index', n: x.v, idx }; } return { k: 'var', n: x.v }; }
    throw new AwkError(`неожиданное «${x.v ?? (x.t === 'nl' ? 'перевод строки' : x.t)}»`);
  }
}

const isNumStr = (s) => typeof s === 'string' && /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(s);
const num = (v) => (typeof v === 'number' ? v : v == null ? 0 : parseFloat(v) || 0);
const str = (v, fmt = '%.6g') => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : sprintf(fmt, [v])) : v == null ? '' : String(v));
const bool = (v) => (typeof v === 'number' ? v !== 0 : v != null && v !== '' && !(isNumStr(v) && num(v) === 0 && false));

export async function runAwk(src, inputs, { FS = ' ', vars = {}, out, writeFile } = {}) {
  let prog;
  try { prog = parse(src); } catch (e) { throw new Error('awk: синтаксическая ошибка: ' + e.message); }
  const G = { FS, OFS: ' ', ORS: '\n', RS: '\n', NR: 0, NF: 0, FNR: 0, FILENAME: '', SUBSEP: '\x1c', RSTART: 0, RLENGTH: -1, OFMT: '%.6g', ...vars };
  const arrays = {};
  let rec = '', fields = [];
  const files = new Map();
  const reCache = new Map();
  const toRe = (v) => { const s = typeof v === 'object' && v?.re ? v.re : str(v); if (!reCache.has(s)) reCache.set(s, new RegExp(s)); return reCache.get(s); };
  const split = (s, fs) => {
    if (fs === ' ') return s.trim() ? s.trim().split(/[ \t\n]+/) : [];
    if (s === '') return [];
    if (fs.length === 1 && fs !== '\\') return s.split(fs);
    return s.split(new RegExp(fs));
  };
  const setRec = (r) => { rec = r; fields = split(r, str(G.FS)); G.NF = fields.length; };
  const rebuild = () => { rec = fields.slice(0, G.NF).map((x) => str(x)).join(str(G.OFS)); };
  const getField = (k) => (k === 0 ? rec : fields[k - 1] ?? '');
  const setField = (k, v) => { if (k === 0) setRec(str(v)); else { while (fields.length < k) fields.push(''); fields[k - 1] = v; if (k > G.NF) G.NF = k; rebuild(); } };
  let frames = [];
  const scope = () => frames[frames.length - 1];
  const getVar = (n) => { const f = scope(); if (f && n in f) return f[n]; if (n === 'NF') return G.NF; return G[n]; };
  const setVar = (n, v) => { const f = scope(); if (f && n in f) { f[n] = v; return v; } if (n === 'NF') { G.NF = num(v); fields.length = Math.min(fields.length, G.NF); rebuild(); return v; } G[n] = v; return v; };
  const arr = (n) => { const f = scope(); if (f && n in f) { if (!(f[n] instanceof Map)) f[n] = new Map(); return f[n]; } return arrays[n] || (arrays[n] = new Map()); };
  const key = async (idx) => (await Promise.all(idx.map(ev))).map((x) => str(x)).join(str(G.SUBSEP));
  const assignTo = async (l, v) => {
    if (l.k === 'var') return setVar(l.n, v);
    if (l.k === 'field') { setField(num(await ev(l.e)), v); return v; }
    if (l.k === 'index') { arr(l.n).set(await key(l.idx), v); return v; }
    throw new AwkError('нельзя присвоить значение');
  };
  const compare = (a, b) => {
    const an = typeof a === 'number' || isNumStr(a), bn = typeof b === 'number' || isNumStr(b);
    if (an && bn) return num(a) - num(b);
    const x = str(a), y = str(b); return x < y ? -1 : x > y ? 1 : 0;
  };
  let steps = 0;
  async function ev(e) {
    switch (e.k) {
      case 'lit': return e.v;
      case 're': return toRe({ re: e.v }).test(rec) ? 1 : 0;
      case 'group': return ev(e.e);
      case 'field': return getField(num(await ev(e.e)));
      case 'var': return getVar(e.n) ?? '';
      case 'index': { const m = arr(e.n); const k = await key(e.idx); if (!m.has(k)) m.set(k, ''); return m.get(k); }
      case 'in': { const k = e.key.k === 'multi' ? await key(e.key.l) : str(await ev(e.key)); return arr(e.arr).has(k) ? 1 : 0; }
      case 'assign': { let v = await ev(e.r); if (e.o !== '=') { const cur = num(await ev(e.l)); const b = num(v); v = { '+=': cur + b, '-=': cur - b, '*=': cur * b, '/=': b ? cur / b : (() => { throw new AwkError('деление на ноль'); })(), '%=': cur % b, '^=': cur ** b }[e.o]; } return assignTo(e.l, v); }
      case 'cond': return bool(await ev(e.c)) ? ev(e.a) : ev(e.b);
      case 'or': return bool(await ev(e.l)) || bool(await ev(e.r)) ? 1 : 0;
      case 'and': return bool(await ev(e.l)) && bool(await ev(e.r)) ? 1 : 0;
      case 'match': { const s = str(await ev(e.l)); const re = e.r.k === 're' ? toRe({ re: e.r.v }) : toRe(await ev(e.r)); return re.test(s) !== e.neg ? 1 : 0; }
      case 'cmp': { const c = compare(await ev(e.l), await ev(e.r)); return ({ '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0, '==': c === 0, '!=': c !== 0 }[e.o]) ? 1 : 0; }
      case 'cat': return str(await ev(e.l), G.CONVFMT || '%.6g') + str(await ev(e.r), G.CONVFMT || '%.6g');
      case 'bin': { const a = num(await ev(e.l)), b = num(await ev(e.r)); switch (e.o) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': if (!b) throw new AwkError('деление на ноль'); return a / b; case '%': return a % b; case '^': return a ** b; } break; }
      case 'not': return bool(await ev(e.e)) ? 0 : 1;
      case 'neg': return -num(await ev(e.e));
      case 'num': return num(await ev(e.e));
      case 'pre': { const v = num(await ev(e.e)) + (e.o === '++' ? 1 : -1); await assignTo(e.e, v); return v; }
      case 'post': { const v = num(await ev(e.e)); await assignTo(e.e, v + (e.o === '++' ? 1 : -1)); return v; }
      case 'call': return e.b ? builtin(e) : callUser(e);
    }
    throw new AwkError('неизвестное выражение ' + e.k);
  }
  async function builtin(e) {
    const a = e.args; const v = async (k) => ev(a[k]);
    switch (e.n) {
      case 'length': return a.length ? (a[0].k === 'var' && (arrays[a[0].n] || scope()?.[a[0].n] instanceof Map) ? arr(a[0].n).size : [...str(await v(0))].length) : [...rec].length;
      case 'substr': { const s = [...str(await v(0))]; let m = Math.round(num(await v(1))); let n = a.length > 2 ? Math.round(num(await v(2))) : Infinity; if (m < 1) { n += m - 1; m = 1; } return s.slice(m - 1, n === Infinity ? undefined : m - 1 + Math.max(0, n)).join(''); }
      case 'index': return str(await v(0)).indexOf(str(await v(1))) + 1;
      case 'split': { const parts = split(str(await v(0)), a.length > 2 ? str(a[2].k === 're' ? a[2].v : await v(2)) : str(G.FS)); const m = arr(a[1].n); m.clear(); parts.forEach((x, k) => m.set(String(k + 1), x)); return parts.length; }
      case 'sub': case 'gsub': {
        const re = a[0].k === 're' ? new RegExp(a[0].v, e.n === 'gsub' ? 'g' : '') : new RegExp(str(await v(0)), e.n === 'gsub' ? 'g' : '');
        const target = a[2] || { k: 'field', e: { k: 'lit', v: 0 } };
        const repl = str(await v(1)); let n = 0;
        const res = str(await ev(target)).replace(re, (m) => { n++; return repl.replace(/\\&|&/g, (x) => (x === '&' ? m : '&')); });
        if (n) await assignTo(target, res);
        return n;
      }
      case 'match': { const m = (a[1].k === 're' ? new RegExp(a[1].v) : toRe(await v(1))).exec(str(await v(0))); G.RSTART = m ? m.index + 1 : 0; G.RLENGTH = m ? m[0].length : -1; return G.RSTART; }
      case 'sprintf': { const vals = []; for (let k = 0; k < a.length; k++) vals.push(await v(k)); return sprintf(str(vals[0]), vals.slice(1).map((x) => (typeof x === 'number' ? x : x))); }
      case 'tolower': return str(await v(0)).toLowerCase();
      case 'toupper': return str(await v(0)).toUpperCase();
      case 'int': return Math.trunc(num(await v(0)));
      case 'sqrt': return Math.sqrt(num(await v(0))); case 'exp': return Math.exp(num(await v(0))); case 'log': return Math.log(num(await v(0)));
      case 'sin': return Math.sin(num(await v(0))); case 'cos': return Math.cos(num(await v(0))); case 'atan2': return Math.atan2(num(await v(0)), num(await v(1)));
      case 'rand': return Math.random(); case 'srand': return 0;
      case 'systime': return Math.floor(Date.now() / 1000);
      case 'strftime': return new Date((a.length > 1 ? num(await v(1)) : Date.now() / 1000) * 1000).toLocaleString('ru');
      case 'system': throw new AwkError('system() недоступна в Nimbus');
    }
  }
  async function callUser(e) {
    const f = prog.funcs[e.n];
    if (!f) throw new AwkError(`функция ${e.n} не определена`);
    if (frames.length > 200) throw new AwkError('слишком глубокая рекурсия');
    const fr = {};
    for (let k = 0; k < f.params.length; k++) {
      const x = e.args[k];
      if (x && x.k === 'var' && (arrays[x.n] || scope()?.[x.n] instanceof Map)) fr[f.params[k]] = arr(x.n);
      else fr[f.params[k]] = x ? await ev(x) : '';
    }
    frames.push(fr);
    try { await exec(f.body); return ''; } catch (r) { if (r instanceof Ret) return r.v; throw r; } finally { frames.pop(); }
  }
  async function emit(s, dest) {
    if (!dest) { out(s); return; }
    const name = str(await ev(dest.e));
    if (!files.has(name)) files.set(name, { mode: dest.mode, buf: '' });
    files.get(name).buf += s;
  }
  async function exec(s) {
    if (++steps % 2000 === 0) await new Promise((r) => setTimeout(r, 0));
    switch (s.k) {
      case 'block': for (const x of s.s) await exec(x); return;
      case 'expr': await ev(s.e); return;
      case 'print': { const vals = s.args.length ? await Promise.all(s.args.map(ev)) : [rec]; await emit(vals.map((x) => str(x, str(G.OFMT))).join(str(G.OFS)) + str(G.ORS), s.dest); return; }
      case 'printf': { const vals = await Promise.all(s.args.map(ev)); await emit(sprintf(str(vals[0]), vals.slice(1)), s.dest); return; }
      case 'if': if (bool(await ev(s.c))) await exec(s.a); else if (s.b) await exec(s.b); return;
      case 'while': while (bool(await ev(s.c))) { try { await exec(s.body); } catch (x) { if (x instanceof Brk) break; if (x instanceof Cont) continue; throw x; } } return;
      case 'do': do { try { await exec(s.body); } catch (x) { if (x instanceof Brk) break; if (x instanceof Cont) continue; throw x; } } while (bool(await ev(s.c))); return;
      case 'for': if (s.init) await exec(s.init); while (!s.c || bool(await ev(s.c))) { try { await exec(s.body); } catch (x) { if (x instanceof Brk) break; if (!(x instanceof Cont)) throw x; } if (s.step) await exec(s.step); } return;
      case 'forin': for (const k of [...arr(s.arr).keys()]) { setVar(s.v, k); try { await exec(s.body); } catch (x) { if (x instanceof Brk) break; if (x instanceof Cont) continue; throw x; } } return;
      case 'next': throw new Next();
      case 'exit': throw new Exit(s.e ? num(await ev(s.e)) : 0);
      case 'return': throw new Ret(s.e ? await ev(s.e) : '');
      case 'break': throw new Brk();
      case 'continue': throw new Cont();
      case 'delete': if (s.idx) arr(s.n).delete(await key(s.idx)); else arr(s.n).clear(); return;
    }
  }
  let code = 0;
  try {
    try { for (const b of prog.begin) await exec(b); }
    catch (x) { if (x instanceof Exit) { code = x.code; throw x; } throw x; }
    if (prog.rules.length || prog.end.length) {
      outer: for (const f of inputs) {
        G.FILENAME = f.name === '-' ? '' : f.name; G.FNR = 0;
        const records = str(G.RS) === '' ? f.text.split(/\n{2,}/) : f.text.split(str(G.RS) === '\n' ? '\n' : new RegExp(str(G.RS)));
        if (records.length && records[records.length - 1] === '') records.pop();
        for (const r of records) {
          G.NR++; G.FNR++; setRec(r);
          try {
            for (const rule of prog.rules) {
              let hit;
              if (rule.pat2) { if (!rule.range) { if (bool(await ev(rule.pat))) { hit = true; rule.range = !bool(await ev(rule.pat2)); } } else { hit = true; if (bool(await ev(rule.pat2))) rule.range = false; } }
              else hit = !rule.pat || bool(await ev(rule.pat));
              if (hit) { if (rule.body) await exec(rule.body); else out(rec + str(G.ORS)); }
            }
          } catch (x) { if (x instanceof Next) continue; if (x instanceof Exit) { code = x.code; break outer; } throw x; }
        }
      }
    }
    for (const b of prog.end) await exec(b);
  } catch (x) {
    if (x instanceof Exit) code = x.code;
    else if (x instanceof AwkError) throw new Error('awk: ' + x.message);
    else if (!(x instanceof Next)) throw x;
  }
  for (const [name, f] of files) await writeFile?.(name, f.buf, f.mode === '>>');
  return code;
}
