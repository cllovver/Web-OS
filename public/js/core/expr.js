// Safe math expression evaluator (no eval): + - * / % ^ ** !, parentheses, functions, constants,
// hex/bin/oct literals and bitwise ops for the programmer calculator. Used by Spotlight, Calculator and the Terminal.
const FN = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log2: Math.log2, log10: Math.log10,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc, sign: Math.sign,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
  min: Math.min, max: Math.max, pow: Math.pow, hypot: Math.hypot, atan2: Math.atan2,
};
const TRIG = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan };
const CONST = { pi: Math.PI, 'π': Math.PI, e: Math.E, tau: Math.PI * 2, phi: (1 + Math.sqrt(5)) / 2, inf: Infinity };

function fact(n) {
  if (n < 0 || !Number.isInteger(n)) throw new Error('factorial is defined for integers n ≥ 0');
  if (n > 170) return Infinity;
  let r = 1; for (let i = 2; i <= n; i++) r *= i; return r;
}

function tokenize(src) {
  const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,(?=\d{1,2}(\D|$))/g, '.');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if ((m = /^0x[0-9a-f]+|^0b[01]+|^0o[0-7]+/i.exec(s.slice(i)))) { out.push({ t: 'n', v: Number(m[0].toLowerCase().replace('0o', '0o')) }); i += m[0].length; continue; }
    if ((m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i)))) { out.push({ t: 'n', v: parseFloat(m[0]) }); i += m[0].length; continue; }
    if ((m = /^[a-zπ_][a-z0-9_]*/i.exec(s.slice(i)))) { out.push({ t: 'id', v: m[0].toLowerCase() }); i += m[0].length; continue; }
    if ((m = /^(\*\*|<<|>>|[-+*/%^!(),&|~])/.exec(s.slice(i)))) { out.push({ t: 'op', v: m[0] }); i += m[0].length; continue; }
    throw new Error(`unexpected character “${c}”`);
  }
  return out;
}

// Grammar (lowest → highest): bitor | ; bitand & ; shift << >> ; add + - ; mul * / % (and implicit) ; unary - + ~ ; pow ^ ** (right) ; postfix ! %
// xor: true makes ^ a bitwise XOR between & and | (programmer calculators), instead of power.
export function evaluate(src, { deg = false, vars = {}, xor = false } = {}) {
  const tk = tokenize(String(src));
  if (!tk.length) throw new Error('empty expression');
  let p = 0;
  const peek = () => tk[p], isOp = (v) => tk[p]?.t === 'op' && tk[p].v === v;
  const eat = (v) => { if (!isOp(v)) throw new Error(`expected “${v}”`); p++; };
  const bit = (a, b, f) => { if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error('bitwise operations work on integers only'); return Number(f(BigInt(a), BigInt(b))); };
  function bor() { let a = bxor(); while (isOp('|')) { p++; a = bit(a, bxor(), (x, y) => x | y); } return a; }
  function bxor() { let a = band(); while (xor && isOp('^')) { p++; a = bit(a, band(), (x, y) => x ^ y); } return a; }
  function band() { let a = shift(); while (isOp('&')) { p++; a = bit(a, shift(), (x, y) => x & y); } return a; }
  function shift() { let a = add(); while (isOp('<<') || isOp('>>')) { const o = tk[p++].v; const b = add(); a = bit(a, b, o === '<<' ? (x, y) => x << y : (x, y) => x >> y); } return a; }
  function add() { let a = mul(); while (isOp('+') || isOp('-')) { const o = tk[p++].v; const b = mul(); a = o === '+' ? a + b : a - b; } return a; }
  function mul() {
    let a = unary();
    for (;;) {
      if (isOp('*') || isOp('/') || isOp('%')) {
        const o = tk[p++].v; const b = unary();
        if (o === '/' && b === 0) throw new Error('division by zero');
        a = o === '*' ? a * b : o === '/' ? a / b : a % b;
      } else if (peek() && (peek().t === 'n' || peek().t === 'id' || isOp('('))) a *= unary(); // implicit: 2pi, 3(4+1)
      else return a;
    }
  }
  function unary() {
    if (isOp('-')) { p++; return -unary(); }
    if (isOp('+')) { p++; return unary(); }
    if (isOp('~')) { p++; const v = unary(); if (!Number.isInteger(v)) throw new Error('~ works on integers only'); return ~v; }
    return pow();
  }
  function pow() { const b = postfix(); if ((!xor && isOp('^')) || isOp('**')) { p++; return b ** unary(); } return b; }
  function postfix() {
    let v = primary();
    for (;;) {
      if (isOp('!')) { p++; v = fact(v); }
      // "50%" → 0.5, but "7 % 3" stays modulo
      else if (isOp('%') && !(tk[p + 1] && (tk[p + 1].t === 'n' || tk[p + 1].t === 'id' || tk[p + 1].v === '('))) { p++; v /= 100; }
      else return v;
    }
  }
  function primary() {
    const t = tk[p++];
    if (!t) throw new Error('incomplete expression');
    if (t.t === 'n') return t.v;
    if (t.t === 'op' && t.v === '(') { const v = bor(); eat(')'); return v; }
    if (t.t === 'id') {
      if (t.v in vars) return vars[t.v];
      if (t.v in CONST) return CONST[t.v];
      const f = FN[t.v] || TRIG[t.v];
      if (!f) throw new Error(`unknown name “${t.v}”`);
      eat('(');
      const args = [];
      if (!isOp(')')) { args.push(bor()); while (isOp(',')) { p++; args.push(bor()); } }
      eat(')');
      if (TRIG[t.v]) {
        const inv = t.v.startsWith('a');
        const r = inv ? f(args[0]) : f(deg ? args[0] * Math.PI / 180 : args[0]);
        return inv && deg ? r * 180 / Math.PI : Math.abs(r) < 1e-15 ? 0 : r;
      }
      return f(...args);
    }
    throw new Error(`unexpected “${t.v}”`);
  }
  const v = bor();
  if (p < tk.length) throw new Error(`extra “${tk[p].v}”`);
  return v;
}

// Looks like arithmetic rather than a word search? (Spotlight)
export const looksMath = (s) => /\d/.test(s) && /^[\d\s.,+\-*/%^!()×÷−a-zπ]*$/i.test(s) && /[+\-*/%^!()×÷]|sqrt|sin|cos|log|pi/i.test(s);

export function format(v, digits = 12) {
  if (typeof v !== 'number' || Number.isNaN(v)) return 'Not a number';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  const r = Number(v.toPrecision(digits));
  return Math.abs(r) >= 1e15 || (Math.abs(r) < 1e-9 && r !== 0) ? r.toExponential(8).replace(/\.?0+e/, 'e') : String(r);
}
