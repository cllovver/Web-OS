// nsh parser: a POSIX-shell subset. Words keep their raw text (quotes included); the interpreter expands them.
// Supports ; & && || | ! ( ) { }, if/elif/else, for, while/until, case, functions, [[ ]], redirections and here-docs.

export class ShSyntaxError extends Error {
  constructor(msg, incomplete = false) { super(msg); this.incomplete = incomplete; }
}

const OPS = ['&>>', '<<<', '<<-', '&&', '||', ';;', '>>', '<<', '>&', '<&', '&>', '>|', ';', '&', '|', '(', ')', '<', '>'];
const META = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);
const RESERVED = new Set(['if', 'then', 'elif', 'else', 'fi', 'for', 'in', 'do', 'done', 'while', 'until', 'case', 'esac', '{', '}', '!', 'function']);

// Reads a balanced $( … ), $(( … )) or ${ … } starting at s[i] (the opening bracket). Returns the index after the closer.
function skipBalanced(s, i, open, close) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'" && open === '(') { const j = s.indexOf("'", i + 1); if (j < 0) throw new ShSyntaxError('незакрытая кавычка \'', true); i = j; continue; }
    if (c === '"') { i = skipDq(s, i + 1); continue; }
    if (c === '`') { i = skipBq(s, i + 1); continue; }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  throw new ShSyntaxError(`незакрытая скобка ${open}`, true);
}
// Returns index of the closing " (s[i] is the first char inside the quotes).
function skipDq(s, i) {
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '"') return i;
    if (c === '$' && s[i + 1] === '(') { i = skipBalanced(s, i + 1, '(', ')') - 1; continue; }
    if (c === '$' && s[i + 1] === '{') { i = skipBalanced(s, i + 1, '{', '}') - 1; continue; }
    if (c === '`') { i = skipBq(s, i + 1); continue; }
  }
  throw new ShSyntaxError('незакрытая кавычка "', true);
}
function skipBq(s, i) {
  for (; i < s.length; i++) { if (s[i] === '\\') { i++; continue; } if (s[i] === '`') return i; }
  throw new ShSyntaxError('незакрытая обратная кавычка `', true);
}

export function tokenize(src) {
  const toks = [];
  const heredocs = [];
  let i = 0, line = 1, inTest = false;
  const push = (t) => { t.line = line; toks.push(t); };
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '\\' && src[i + 1] === '\n') { i += 2; line++; continue; }
    if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '\n') {
      push({ t: 'nl' }); i++; line++;
      // here-document bodies start on the line after their operator
      for (const hd of heredocs.splice(0)) {
        const lines = [];
        for (;;) {
          if (i >= src.length) throw new ShSyntaxError(`here-документ не закрыт строкой «${hd.delim}»`, true);
          let j = src.indexOf('\n', i); if (j < 0) j = src.length;
          let l = src.slice(i, j); i = j + 1; line++;
          if (hd.strip) l = l.replace(/^\t+/, '');
          if (l === hd.delim) break;
          lines.push(l);
        }
        hd.redir.body = lines.length ? lines.join('\n') + '\n' : '';
      }
      continue;
    }
    // inside [[ … ]] the operators are just words
    if (inTest && ((c === '&' || c === '|') && src[i + 1] === c || '()<>'.includes(c) && /[\s]|$/.test(src[i + 1] ?? ''))) {
      const j = '&|'.includes(c) ? i + 2 : i + 1;
      push({ t: 'word', v: src.slice(i, j) }); i = j; continue;
    }
    // io-number: 2> 2>> 2>&1
    const io = /^(\d+)(?=[<>])/.exec(src.slice(i, i + 4));
    const op = OPS.find((o) => src.startsWith(o, io ? i + io[1].length : i));
    if (op && (!io || op[0] === '<' || op[0] === '>')) {
      const fd = io ? Number(io[1]) : null;
      i += (io ? io[1].length : 0) + op.length;
      push({ t: 'op', v: op, fd });
      if (op === '<<' || op === '<<-') {
        while (src[i] === ' ' || src[i] === '\t') i++;
        const w = readWord();
        if (!w) throw new ShSyntaxError('после << нужен ограничитель');
        const quoted = /['"\\]/.test(w);
        const delim = w.replace(/['"\\]/g, '');
        const t = { t: 'heredoc', delim, quoted, body: null };
        push(t);
        heredocs.push({ delim, strip: op === '<<-', redir: t });
      }
      continue;
    }
    const w = readWord();
    if (w === '[[') inTest = true; else if (w === ']]') inTest = false;
    push({ t: 'word', v: w });
  }
  if (heredocs.length) throw new ShSyntaxError(`here-документ не закрыт строкой «${heredocs[0].delim}»`, true);
  push({ t: 'eof' });
  return toks;

  function readWord() {
    const start = i;
    while (i < src.length) {
      const c = src[i];
      if (META.has(c) && !(inTest && '()<>'.includes(c))) break;
      if (c === '\\') { i += 2; continue; }
      if (c === "'") { const j = src.indexOf("'", i + 1); if (j < 0) throw new ShSyntaxError("незакрытая кавычка '", true); i = j + 1; continue; }
      if (c === '"') { i = skipDq(src, i + 1) + 1; continue; }
      if (c === '`') { i = skipBq(src, i + 1) + 1; continue; }
      if (c === '$' && src[i + 1] === '(') { i = skipBalanced(src, i + 1, '(', ')'); continue; }
      if (c === '$' && src[i + 1] === '{') { i = skipBalanced(src, i + 1, '{', '}'); continue; }
      i++;
    }
    for (let k = start; k < i; k++) if (src[k] === '\n') line++;
    return src.slice(start, i);
  }
}

export function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const isWord = (v) => peek().t === 'word' && peek().v === v;
  const skipNl = () => { while (peek().t === 'nl') p++; };
  const fail = (msg) => { const t = peek(); throw new ShSyntaxError(t.t === 'eof' ? `неожиданный конец ввода: ${msg}` : `строка ${t.line}: ${msg} (рядом с «${t.v ?? 'перевод строки'}»)`, t.t === 'eof'); };
  const expectWord = (v) => { skipNl(); if (!isWord(v)) fail(`ожидалось «${v}»`); p++; };

  // list until one of the stop words (in command position) or a closing token
  function list(stops = []) {
    const items = [];
    for (;;) {
      skipNl();
      const t = peek();
      if (t.t === 'eof') break;
      if (t.t === 'op' && (t.v === ')' || t.v === ';;')) break;
      if (t.t === 'word' && stops.includes(t.v)) break;
      const node = andOr();
      let async = false;
      const s = peek();
      if (s.t === 'op' && (s.v === ';' || s.v === '&')) { async = s.v === '&'; p++; }
      else if (s.t !== 'nl' && s.t !== 'eof' && !(s.t === 'op' && (s.v === ')' || s.v === ';;')) && !(s.t === 'word' && stops.includes(s.v))) fail('неожиданный элемент');
      items.push({ node, async });
    }
    return { type: 'list', items };
  }
  function andOr() {
    const first = pipeline();
    const rest = [];
    while (peek().t === 'op' && (peek().v === '&&' || peek().v === '||')) { const op = next().v; skipNl(); rest.push({ op, node: pipeline() }); }
    return rest.length ? { type: 'andor', first, rest } : first;
  }
  function pipeline() {
    let neg = false;
    if (isWord('!')) { p++; neg = true; }
    const cmds = [command()];
    while (peek().t === 'op' && peek().v === '|') { p++; skipNl(); cmds.push(command()); }
    return cmds.length === 1 && !neg ? cmds[0] : { type: 'pipeline', neg, cmds };
  }
  function redirs(node) {
    node.redirs = node.redirs || [];
    while (peek().t === 'op' && ['>', '>>', '<', '<<', '<<-', '<<<', '>&', '<&', '&>', '&>>', '>|'].includes(peek().v)) node.redirs.push(redir());
    return node;
  }
  function redir() {
    const o = next();
    if (o.v === '<<' || o.v === '<<-') { const hd = next(); return { fd: o.fd ?? 0, op: '<<', heredoc: hd }; }
    if (peek().t !== 'word') fail(`после ${o.v} нужно имя файла`);
    return { fd: o.fd ?? (o.v[0] === '<' ? 0 : 1), op: o.v, target: next().v };
  }
  function command() {
    const t = peek();
    if (t.t === 'op' && t.v === '(') { p++; const body = list(); if (!(peek().t === 'op' && peek().v === ')')) fail('ожидалась «)»'); p++; return redirs({ type: 'subshell', body }); }
    if (t.t !== 'word') fail('ожидалась команда');
    switch (t.v) {
      case '{': { p++; const body = list(['}']); expectWord('}'); return redirs({ type: 'group', body }); }
      case 'if': {
        p++; const clauses = []; let els = null;
        const cond = list(['then']); expectWord('then'); const body = list(['elif', 'else', 'fi']);
        clauses.push({ cond, body });
        for (;;) {
          skipNl();
          if (isWord('elif')) { p++; const c = list(['then']); expectWord('then'); clauses.push({ cond: c, body: list(['elif', 'else', 'fi']) }); continue; }
          if (isWord('else')) { p++; els = list(['fi']); }
          expectWord('fi'); break;
        }
        return redirs({ type: 'if', clauses, else: els });
      }
      case 'while': case 'until': {
        p++; const cond = list(['do']); expectWord('do'); const body = list(['done']); expectWord('done');
        return redirs({ type: 'while', until: t.v === 'until', cond, body });
      }
      case 'for': {
        p++;
        if (peek().t !== 'word') fail('ожидалось имя переменной');
        const v = next().v;
        if (!/^[A-Za-z_]\w*$/.test(v)) fail(`«${v}» — недопустимое имя переменной`);
        let items = null;
        skipNl();
        if (isWord('in')) { p++; items = []; while (peek().t === 'word') items.push(next().v); }
        if (peek().t === 'op' && peek().v === ';') p++;
        expectWord('do'); const body = list(['done']); expectWord('done');
        return redirs({ type: 'for', var: v, items, body });
      }
      case 'case': {
        p++; if (peek().t !== 'word') fail('ожидалось слово после case');
        const word = next().v; expectWord('in');
        const arms = [];
        for (;;) {
          skipNl();
          if (isWord('esac')) { p++; break; }
          if (peek().t === 'op' && peek().v === '(') p++;
          const pats = [];
          for (;;) { if (peek().t !== 'word') fail('ожидался шаблон'); pats.push(next().v); if (peek().t === 'op' && peek().v === '|') { p++; continue; } break; }
          if (!(peek().t === 'op' && peek().v === ')')) fail('ожидалась «)» после шаблона');
          p++;
          const body = list(['esac']);
          arms.push({ pats, body });
          if (peek().t === 'op' && peek().v === ';;') { p++; continue; }
          skipNl(); if (isWord('esac')) { p++; break; }
          fail('ожидалось «;;» или «esac»');
        }
        return redirs({ type: 'case', word, arms });
      }
      case 'function': {
        p++; if (peek().t !== 'word') fail('ожидалось имя функции');
        const name = next().v;
        if (peek().t === 'op' && peek().v === '(') { p++; if (!(peek().t === 'op' && peek().v === ')')) fail('ожидалась «)»'); p++; }
        skipNl(); return { type: 'func', name, body: command() };
      }
      case 'then': case 'elif': case 'else': case 'fi': case 'do': case 'done': case 'esac': case '}': case 'in':
        fail(`неожиданное «${t.v}»`);
    }
    // name() { … }
    if (/^[A-Za-z_][\w.-]*$/.test(t.v) && toks[p + 1]?.t === 'op' && toks[p + 1].v === '(' && toks[p + 2]?.t === 'op' && toks[p + 2].v === ')') {
      p += 3; skipNl(); return { type: 'func', name: t.v, body: command() };
    }
    // simple command
    const node = { type: 'simple', assigns: [], words: [], redirs: [] };
    for (;;) {
      const x = peek();
      if (x.t === 'word') {
        if (!node.words.length && /^[A-Za-z_]\w*\+?=/.test(x.v)) { const m = /^([A-Za-z_]\w*)(\+?)=/.exec(x.v); node.assigns.push({ name: m[1], append: !!m[2], value: x.v.slice(m[0].length) }); p++; continue; }
        node.words.push(x.v); p++; continue;
      }
      if (x.t === 'op' && ['>', '>>', '<', '<<', '<<-', '<<<', '>&', '<&', '&>', '&>>', '>|'].includes(x.v)) { node.redirs.push(redir()); continue; }
      break;
    }
    if (!node.words.length && !node.assigns.length && !node.redirs.length) fail('ожидалась команда');
    return node;
  }

  const ast = list();
  if (peek().t !== 'eof') fail('лишний элемент');
  return ast;
}

export const isReserved = (w) => RESERVED.has(w);
