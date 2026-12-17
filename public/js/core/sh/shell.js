// nsh interpreter: expansion, redirections, pipelines, control flow, functions, aliases and builtins.
// Pipelines pass text between stages (each stage finishes before the next starts), which is how the
// browser can run them without real processes; `yes`/`watch`-style endless producers are bounded.
import { parse, ShSyntaxError } from './parse.js';
import { COMMANDS, UsageError, getopts, suggest, manPage } from './registry.js';
import { resolvePath, normPath, dirname, basename } from '../util.js';

class Signal { constructor(kind, n = 1, status = 0) { this.kind = kind; this.n = n; this.status = status; } }
export class Interrupt extends Error { constructor() { super('^C'); this.code = 'EINTR'; } }

// Input stream: a string that `read` consumes line by line.
export class Input {
  constructor(text = '', piped = false) { this.text = text; this.pos = 0; this.piped = piped; }
  line() { if (this.pos >= this.text.length) return null; let j = this.text.indexOf('\n', this.pos); if (j < 0) j = this.text.length; const l = this.text.slice(this.pos, j); this.pos = j + 1; return l; }
  all() { const s = this.text.slice(this.pos); this.pos = this.text.length; return s; }
}

const IFS_WS = /[ \t\n]+/;
const escGlob = (s) => s.replace(/[*?[\]\\]/g, '\\$&');
// Shell pattern → RegExp (for case, [[ == ]], ${var#pat}). Backslash escapes a char.
export function patSource(p, { slash = true } = {}) {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\') { re += (p[i + 1] ?? '\\').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); i++; }
    else if (c === '*') re += slash ? '[\\s\\S]*' : '[^/]*';
    else if (c === '?') re += slash ? '[\\s\\S]' : '[^/]';
    else if (c === '[') { const j = p.indexOf(']', i + 2); if (j > i) { let body = p.slice(i + 1, j); if (body[0] === '!') body = '^' + body.slice(1); re += '[' + body.replace(/\\/g, '\\\\') + ']'; i = j; } else re += '\\['; }
    else re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return re;
}
export const patRe = (p, o) => new RegExp('^' + patSource(p, o) + '$');
const hasGlobChars = (s) => /(^|[^\\])[*?[]/.test(s);
const unescape = (s) => s.replace(/\\(.)/g, '$1');

export class Shell {
  /**
   * @param {object} o
   *  fs: VFS-like {list, stat, readText, writeText, exists}
   *  env: initial variables; cwd, home, user
   *  hooks: { external(name, args, c) → status|null, readLine(prompt, {secret}), history() → string[], clear(), jobDone(job) }
   */
  constructor({ fs, env = {}, cwd = '/', hooks = {}, parent = null } = {}) {
    this.fs = fs;
    this.hooks = hooks;
    this.vars = new Map(Object.entries(env));
    this.exported = new Set(Object.keys(env));
    this.functions = new Map();
    this.aliases = new Map();
    this.positional = [];
    this.status = 0;
    this.cwd = cwd;
    this.dirStack = [];
    this.jobs = [];
    this.nextJob = 1;
    this.lastBg = '';
    this.locals = [];
    this.opts = { errexit: false, xtrace: false, nounset: false, noglob: false };
    this.started = Date.now();
    this.ticks = 0;
    this.depth = 0;
    if (parent) {
      this.vars = new Map(parent.vars); this.exported = new Set(parent.exported); this.functions = new Map(parent.functions);
      this.aliases = new Map(parent.aliases); this.positional = [...parent.positional]; this.status = parent.status;
      this.cwd = parent.cwd; this.opts = { ...parent.opts }; this.depth = parent.depth; this.started = parent.started; this.lastBg = parent.lastBg;
    }
    this.vars.set('PWD', this.cwd);
  }
  get home() { return this.get('HOME') || '/'; }
  get(name) { return this.vars.get(name); }
  set(name, value, { exp } = {}) {
    this.vars.set(name, String(value));
    if (exp) this.exported.add(name);
  }
  env() { const o = {}; for (const k of this.exported) if (this.vars.has(k)) o[k] = this.vars.get(k); return o; }
  resolve(p) { return resolvePath(this.cwd, p, this.home); }
  child() { const c = new Shell({ fs: this.fs, hooks: this.hooks, parent: this }); c.depth = this.depth + 1; return c; }

  // ---------------------------------------------------------------- entry points
  // Run source text. io: { out(s), err(s), stdin: Input, tty, signal }
  async run(src, io) {
    let ast;
    try { ast = parse(src); }
    catch (e) { if (e instanceof ShSyntaxError) { io.err(`nsh: синтаксическая ошибка: ${e.message}\n`); this.status = 2; return 2; } throw e; }
    try { this.status = await this.execList(ast, io); }
    catch (e) {
      if (e instanceof Signal) { if (e.kind === 'exit' || e.kind === 'return') this.status = e.status; else this.status = 0; if (e.kind === 'exit') throw e; }
      else if (e instanceof Interrupt) { this.status = 130; }
      else { io.err(`nsh: ${e.message}\n`); this.status = 1; }
    }
    return this.status;
  }
  // Like run() but also stops at `exit` and reports it (for scripts and the Terminal).
  async runTop(src, io) {
    try { return { status: await this.run(src, io) }; }
    catch (e) { if (e instanceof Signal && e.kind === 'exit') return { status: e.status, exit: true }; throw e; }
  }
  // Is this text a complete command, or does it need more lines (open quote, if without fi…)?
  static incomplete(src) { try { parse(src); return false; } catch (e) { return e instanceof ShSyntaxError && e.incomplete; } }

  // ---------------------------------------------------------------- execution
  async tick(io) {
    if (io.signal?.aborted) throw new Interrupt();
    // let the browser breathe so Ctrl+C and painting work inside tight loops
    if (++this.ticks % 150 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  async execList(list, io) {
    let st = 0;
    for (const { node, async } of list.items) {
      await this.tick(io);
      if (async) { this.background(node, io); st = 0; continue; }
      st = await this.exec(node, io);
      this.status = st;
      if (this.opts.errexit && st !== 0 && node.type !== 'andor') throw new Signal('exit', 1, st);
    }
    return st;
  }
  background(node, io) {
    const id = this.nextJob++;
    const ctrl = new AbortController();
    const job = { id, pid: 1000 + Math.floor(Math.random() * 9000), cmd: this.describe(node), state: 'running', started: Date.now(), ctrl };
    this.jobs.push(job);
    this.lastBg = String(job.pid);
    io.err(`[${id}] ${job.pid}\n`);
    const sub = this.child();
    job.promise = sub.exec(node, { ...io, stdin: new Input(''), signal: ctrl.signal }).then((st) => { job.state = 'done'; job.status = st; }, (e) => { job.state = e instanceof Interrupt ? 'killed' : 'done'; job.status = e instanceof Interrupt ? 130 : 1; })
      .finally(() => this.hooks.jobDone?.(job));
  }
  describe(node) {
    if (node.type === 'simple') return [...node.assigns.map((a) => `${a.name}=${a.value}`), ...node.words].join(' ');
    if (node.type === 'pipeline') return node.cmds.map((c) => this.describe(c)).join(' | ');
    if (node.type === 'andor') return [this.describe(node.first), ...node.rest.map((r) => `${r.op} ${this.describe(r.node)}`)].join(' ');
    return node.type;
  }
  async exec(node, io) {
    switch (node.type) {
      case 'list': return this.execList(node, io);
      case 'andor': {
        let st = await this.exec(node.first, io);
        for (const { op, node: n } of node.rest) { if ((op === '&&' && st === 0) || (op === '||' && st !== 0)) st = await this.exec(n, io); }
        return st;
      }
      case 'pipeline': {
        let input = io.stdin;
        let st = 0;
        for (let i = 0; i < node.cmds.length; i++) {
          const last = i === node.cmds.length - 1;
          let buf = '';
          const sio = last ? { ...io, stdin: input } : { ...io, stdin: input, out: (s) => { buf += s; }, tty: false };
          st = await this.exec(node.cmds[i], sio);
          if (!last) input = new Input(buf, true);
        }
        return node.neg ? (st === 0 ? 1 : 0) : st;
      }
      case 'simple': return this.execSimple(node, io);
      case 'func': this.functions.set(node.name, node.body); return 0;
      default: return this.withRedirs(node.redirs, io, (rio) => this.execCompound(node, rio));
    }
  }
  async execCompound(node, io) {
    switch (node.type) {
      case 'group': return this.execList(node.body, io);
      case 'subshell': { const c = this.child(); try { return await c.execList(node.body, io); } catch (e) { if (e instanceof Signal && e.kind === 'exit') return e.status; throw e; } }
      case 'if': {
        for (const cl of node.clauses) if ((await this.execList(cl.cond, io)) === 0) return this.execList(cl.body, io);
        return node.else ? this.execList(node.else, io) : 0;
      }
      case 'while': {
        let st = 0;
        for (let guard = 0; ; guard++) {
          await this.tick(io);
          const c = await this.execList(node.cond, io);
          if (node.until ? c === 0 : c !== 0) break;
          try { st = await this.execList(node.body, io); }
          catch (e) { if (e instanceof Signal && e.kind === 'break') { if (e.n > 1) { e.n--; throw e; } break; } if (e instanceof Signal && e.kind === 'continue') { if (e.n > 1) { e.n--; throw e; } continue; } throw e; }
        }
        return st;
      }
      case 'for': {
        let items;
        if (node.items) { items = []; for (const w of node.items) items.push(...await this.expand(w, io)); }
        else items = [...this.positional];
        let st = 0;
        for (const v of items) {
          await this.tick(io);
          this.set(node.var, v);
          try { st = await this.execList(node.body, io); }
          catch (e) { if (e instanceof Signal && e.kind === 'break') { if (e.n > 1) { e.n--; throw e; } break; } if (e instanceof Signal && e.kind === 'continue') { if (e.n > 1) { e.n--; throw e; } continue; } throw e; }
        }
        return st;
      }
      case 'case': {
        const w = await this.expandStr(node.word, io);
        for (const arm of node.arms) for (const p of arm.pats) {
          if (patRe(await this.expandPattern(p, io)).test(w)) return this.execList(arm.body, io);
        }
        return 0;
      }
    }
    throw new Error('неизвестный узел ' + node.type);
  }

  async execSimple(node, io) {
    await this.tick(io);
    // aliases: first word, unquoted, not recursive
    const w0 = node.words[0];
    if (w0 && this.aliases.has(w0) && !node._aliased) {
      const src = this.aliases.get(w0) + ' ' + node.words.slice(1).join(' ');
      const ast = parse(src);
      const mark = (n) => { if (n.type === 'simple') n._aliased = true; for (const k of ['first', 'node']) if (n[k]) mark(n[k]); (n.items || []).forEach((x) => mark(x.node)); (n.rest || []).forEach((x) => mark(x.node)); (n.cmds || []).forEach(mark); };
      mark(ast);
      if (ast.items.length === 1 && ast.items[0].node.type === 'simple') { const a = ast.items[0].node; a.assigns.unshift(...node.assigns); a.redirs.push(...node.redirs); return this.execSimple(a, io); }
      return this.withRedirs(node.redirs, io, (rio) => this.execList(ast, rio));
    }
    const words = [];
    if (w0 === '[[') { // no splitting or globbing inside [[ ]]; the right side of == / != stays a pattern
      for (let k = 0; k < node.words.length; k++) words.push(k && ['==', '=', '!='].includes(node.words[k - 1]) ? await this.expandPattern(node.words[k], io) : await this.expandStr(node.words[k], io));
    } else for (const w of node.words) words.push(...await this.expand(w, io));
    const assigns = [];
    for (const a of node.assigns) assigns.push([a.name, (a.append ? (this.get(a.name) ?? '') : '') + await this.expandStr(a.value, io, { tilde: true })]);
    if (this.opts.xtrace) io.err('+ ' + [...assigns.map(([k, v]) => `${k}=${v}`), ...words].join(' ') + '\n');
    if (!words.length) {
      for (const [k, v] of assigns) this.set(k, v);
      return node.redirs.length ? this.withRedirs(node.redirs, io, async () => 0) : 0;
    }
    return this.withRedirs(node.redirs, io, (rio) => this.call(words, rio, Object.fromEntries(assigns)));
  }

  // Run a command by name with already-expanded words.
  async call(words, io, tmpEnv = {}) {
    const [name, ...args] = words;
    if (this.functions.has(name)) return this.callFunction(name, args, io);
    const b = BUILTINS[name];
    if (b) {
      try { return (await b.call(this, args, io, tmpEnv)) ?? 0; }
      catch (e) { return this.report(name, e, io); }
    }
    const cmd = COMMANDS.get(name);
    if (cmd) return this.runCommand(cmd, name, args, io, tmpEnv);
    if (name.includes('/')) return this.runScript(this.resolve(name), args, io);
    const ext = await this.hooks.external?.(name, args, this.ctx(name, args, io, tmpEnv));
    if (ext != null) return ext;
    const names = [...COMMANDS.keys(), ...Object.keys(BUILTINS), ...this.functions.keys(), ...this.aliases.keys()];
    const sug = suggest(name, names);
    io.err(`nsh: команда не найдена: ${name}${sug.length ? `\n  Возможно, вы имели в виду: ${sug.join(', ')}` : ''}\n  Список команд: help · поиск по описанию: apropos <слово>\n`);
    return 127;
  }
  async callFunction(name, args, io) {
    if (this.depth > 200) { io.err(`nsh: ${name}: слишком глубокая рекурсия\n`); return 1; }
    const saved = this.positional; const frame = new Map();
    this.positional = args; this.locals.push(frame); this.depth++;
    try { return await this.exec(this.functions.get(name), io); }
    catch (e) { if (e instanceof Signal && e.kind === 'return') return e.status; throw e; }
    finally {
      this.depth--; this.positional = saved; this.locals.pop();
      for (const [k, v] of frame) { if (v === undefined) this.vars.delete(k); else this.vars.set(k, v); }
    }
  }
  ctx(name, args, io, tmpEnv = {}) {
    const sh = this;
    const stdin = io.stdin || new Input('');
    const tty = !!io.tty;
    return {
      name, args, argv: [name, ...args], sh, fs: this.fs, cwd: this.cwd, home: this.home, user: this.get('USER') || 'user',
      env: { ...this.env(), ...tmpEnv },
      get stdin() { return stdin.all(); },
      stdinLine: () => stdin.line(),
      piped: !!stdin.piped,
      out: io.out, err: io.err, tty, signal: io.signal,
      print: (s = '') => io.out(s + '\n'),
      check() { if (io.signal?.aborted) throw new Interrupt(); },
      resolve: (p) => this.resolve(p),
      opts: (spec, o) => getopts(args, spec, o),
      color: (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s)),
      readLine: (prompt, o) => (this.hooks.readLine ? this.hooks.readLine(prompt, o) : Promise.resolve(null)),
      run: (src, o = {}) => sh.child().run(src, { ...io, ...o }),
      capture: async (src) => { let b = ''; await sh.child().run(src, { ...io, out: (s) => { b += s; }, tty: false, stdin: new Input('') }); return b; },
      ui: this.hooks,
      sleep: (ms) => new Promise((res, rej) => { const t = setTimeout(res, ms); io.signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Interrupt()); }, { once: true }); }),
    };
  }
  async runCommand(cmd, name, args, io, tmpEnv) {
    if (args.length === 1 && args[0] === '--help') { io.out(manPage(COMMANDS.get(cmd.aliasOf) || cmd, { color: io.tty }) + '\n'); return 0; }
    const c = this.ctx(name, args, io, tmpEnv);
    try { const st = await cmd.run(c); return typeof st === 'number' ? st : 0; }
    catch (e) { return this.report(name, e, io, cmd); }
  }
  report(name, e, io, cmd) {
    if (e instanceof Signal) throw e;
    if (e instanceof Interrupt) throw e;
    if (e instanceof UsageError || e.usage) {
      io.err(`${name}: ${e.message}\n`);
      const c = cmd || COMMANDS.get(name);
      if (c?.usage) io.err(`Использование: ${String(c.usage).split('\n')[0]}\nПодробнее: man ${c.aliasOf || c.name}\n`);
      return 2;
    }
    io.err(`${name}: ${e.message}\n`);
    if (e.code === 'EACCES' || e.code === 'EPERM') io.err(`  Подсказка: повторите с sudo, если у вас есть пароль администратора.\n`);
    return e.status ?? 1;
  }
  async runScript(path, args, io, { source = false } = {}) {
    let text;
    try { text = await this.fs.readText(path); }
    catch (e) { io.err(`nsh: ${path}: ${e.message}\n`); return 127; }
    if (/\0/.test(text.slice(0, 512))) { io.err(`nsh: ${path}: это двоичный файл, а не сценарий. Откройте его командой open.\n`); return 126; }
    if (source) { const saved = this.positional; if (args.length) this.positional = args; try { return await this.run(text, io); } finally { if (args.length) this.positional = saved; } }
    const c = this.child();
    c.positional = args; c.set('0', path);
    try { return await c.execList(parse(text), io); }
    catch (e) {
      if (e instanceof Signal) return e.status;
      if (e instanceof ShSyntaxError) { io.err(`${path}: синтаксическая ошибка: ${e.message}\n`); return 2; }
      throw e;
    }
  }

  // ---------------------------------------------------------------- redirections
  async withRedirs(redirs, io, fn) {
    if (!redirs?.length) return fn(io);
    const rio = { ...io };
    const files = [];
    for (const r of redirs) {
      if (r.op === '<<') { rio.stdin = new Input(r.heredoc.quoted ? r.heredoc.body : await this.expandStr(r.heredoc.body, io, { heredoc: true }), true); continue; }
      if (r.op === '<<<') { rio.stdin = new Input((await this.expandStr(r.target, io)) + '\n', true); continue; }
      const target = await this.expandStr(r.target, io, { tilde: true });
      if (r.op === '>&' || r.op === '<&') {
        if (target === '1') rio.err = rio.out; else if (target === '2') rio.out = rio.err;
        else if (target === '-') { if (r.fd === 2) rio.err = () => {}; else rio.out = () => {}; }
        else { // >&file means &>file
          const f = { path: this.resolve(target), append: false, buf: '' }; files.push(f); rio.out = rio.err = (s) => { f.buf += s; };
        }
        continue;
      }
      if (r.op === '<') {
        if (target === '/dev/null') { rio.stdin = new Input('', true); continue; }
        if (target === '/dev/clipboard') { rio.stdin = new Input(await (this.hooks.clipboardRead?.() ?? ''), true); continue; }
        rio.stdin = new Input(await this.fs.readText(this.resolve(target)), true);
        continue;
      }
      const append = r.op === '>>' || r.op === '&>>';
      let sink;
      if (target === '/dev/null') sink = () => {};
      else if (target === '/dev/stderr') sink = io.err;
      else if (target === '/dev/stdout') sink = io.out;
      else {
        const f = { path: target === '/dev/clipboard' ? null : this.resolve(target), clip: target === '/dev/clipboard', append, buf: '' };
        if (f.path && (await this.fs.stat(f.path).catch(() => null))?.type === 'dir') throw Object.assign(new Error(`${target}: это папка`), { code: 'EISDIR' });
        if (f.path && !append) await this.fs.writeText(f.path, ''); // create / truncate now, like a real shell
        files.push(f); sink = (s) => { f.buf += s; };
      }
      if (r.op === '&>' || r.op === '&>>') { rio.out = sink; rio.err = sink; rio.tty = false; }
      else if (r.fd === 2) rio.err = sink;
      else { rio.out = sink; rio.tty = false; }
    }
    let st;
    try { st = await fn(rio); }
    finally {
      for (const f of files) {
        if (f.clip) { await this.hooks.clipboardWrite?.(f.buf); continue; }
        const prev = f.append ? await this.fs.readText(f.path).catch(() => '') : '';
        await this.fs.writeText(f.path, prev + f.buf);
      }
    }
    return st;
  }

  // ---------------------------------------------------------------- expansion
  // Full word expansion → list of fields (brace, tilde, parameter, command, arithmetic, split, glob).
  async expand(raw, io) {
    const out = [];
    for (const w of braceExpand(raw)) {
      const fields = await this.expandParts(w, io, { split: true });
      for (const f of fields) {
        const pattern = f.parts.map((p) => (p.q ? escGlob(p.t) : p.t)).join('');
        const literal = f.parts.map((p) => p.t).join('');
        if (!this.opts.noglob && f.parts.some((p) => !p.q && hasGlobChars(p.t))) {
          const m = await this.glob(pattern);
          if (m.length) { out.push(...m); continue; }
        }
        if (literal !== '' || f.keep) out.push(literal);
      }
    }
    return out;
  }
  // Expansion without splitting/globbing (assignments, redirection targets, case words, here-docs).
  async expandStr(raw, io, o = {}) {
    const fields = await this.expandParts(raw, io, { split: false, ...o });
    return fields.map((f) => f.parts.map((p) => p.t).join('')).join(' ');
  }
  // For patterns: keep quoted parts literal by escaping them.
  async expandPattern(raw, io) {
    const fields = await this.expandParts(raw, io, { split: false });
    return fields.map((f) => f.parts.map((p) => (p.q ? escGlob(p.t) : p.t)).join('')).join(' ');
  }
  async expandParts(raw, io, { split, tilde = true, heredoc = false }) {
    const fields = [{ parts: [], keep: false }];
    const cur = () => fields[fields.length - 1];
    const add = (t, q) => { if (t !== '') cur().parts.push({ t, q }); if (q) cur().keep = true; };
    const addSplit = (t) => {
      if (!split) { add(t, false); return; }
      const pieces = t.split(IFS_WS);
      pieces.forEach((p, i) => { if (i > 0) fields.push({ parts: [], keep: false }); if (p) add(p, false); });
    };
    let i = 0;
    const s = raw;
    if (tilde && !heredoc && s[0] === '~') {
      const m = /^~([A-Za-z0-9_.-]*)(?=\/|$)/.exec(s);
      if (m) { add(m[1] ? `/Users/${m[1]}` : this.home, true); i = m[0].length; }
    }
    const walk = async (dq) => {
      while (i < s.length) {
        const c = s[i];
        if (dq && c === '"') return;
        if (c === '\\') {
          const n = s[i + 1];
          if (n === undefined) { add('\\', true); i++; continue; }
          if (dq || heredoc) { if ('$`"\\\n'.includes(n) && !(heredoc && n === '"')) { if (n !== '\n') add(n, true); } else add('\\' + n, true); }
          else if (n !== '\n') add(n, true);
          i += 2; continue;
        }
        if (c === "'" && !dq && !heredoc) { const j = s.indexOf("'", i + 1); add(s.slice(i + 1, j), true); cur().keep = true; i = j + 1; continue; }
        if (c === '"' && !dq && !heredoc) { i++; cur().keep = true; await walk(true); i++; continue; }
        if (c === '`') {
          let j = i + 1; while (j < s.length && s[j] !== '`') { if (s[j] === '\\') j++; j++; }
          const v = await this.subst(s.slice(i + 1, j).replace(/\\([`\\$])/g, '$1'), io);
          (dq || heredoc) ? add(v, true) : addSplit(v); i = j + 1; continue;
        }
        if (c === '$') {
          const r = await this.dollar(s, i, io, dq || heredoc);
          i = r.end;
          if (r.fields) { // "$@"
            r.fields.forEach((f, k) => { if (k > 0) fields.push({ parts: [], keep: true }); add(f, true); });
            if (!r.fields.length && dq) cur().keep = cur().parts.length > 0;
            continue;
          }
          if (r.value == null) { add('$', dq); continue; }
          (dq || heredoc) ? add(r.value, true) : addSplit(r.value);
          continue;
        }
        add(c, dq || heredoc); i++;
      }
    };
    await walk(false);
    return fields;
  }
  async subst(src, io) {
    let buf = '';
    const c = this.child();
    try { await c.run(src, { ...io, out: (x) => { buf += x; }, tty: false, stdin: new Input('') }); }
    catch (e) { if (!(e instanceof Signal)) throw e; }
    this.status = c.status;
    return buf.replace(/\n+$/, '');
  }
  // Parses a $-expansion at s[i]. Returns { end, value } or { end, fields } for "$@".
  async dollar(s, i, io, dq) {
    const n = s[i + 1];
    if (n === '(' && s[i + 2] === '(') {
      let depth = 0, j = i + 1;
      for (; j < s.length; j++) { if (s[j] === '(') depth++; else if (s[j] === ')' && --depth === 0) break; }
      const expr = await this.expandStr(s.slice(i + 3, j - 1), io);
      return { end: j + 1, value: String(this.arith(expr)) };
    }
    if (n === '(') {
      let depth = 0, j = i + 1, q = null;
      for (; j < s.length; j++) {
        const ch = s[j];
        if (q) { if (ch === '\\' && q === '"') j++; else if (ch === q) q = null; continue; }
        if (ch === '\\') { j++; continue; }
        if (ch === "'" || ch === '"') { q = ch; continue; }
        if (ch === '(') depth++; else if (ch === ')' && --depth === 0) break;
      }
      return { end: j + 1, value: await this.subst(s.slice(i + 2, j), io) };
    }
    if (n === '{') {
      let depth = 0, j = i + 1;
      for (; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '{') depth++; else if (s[j] === '}' && --depth === 0) break; }
      const body = s.slice(i + 2, j);
      if (body === '@' && dq) return { end: j + 1, fields: [...this.positional] };
      return { end: j + 1, value: await this.param(body, io) };
    }
    if (n === '@' && dq) return { end: i + 2, fields: [...this.positional] };
    if (n && '?#$!@*-0123456789'.includes(n)) return { end: i + 2, value: this.special(n) };
    const m = /^[A-Za-z_]\w*/.exec(s.slice(i + 1));
    if (m) {
      const v = this.lookup(m[0]);
      if (v == null && this.opts.nounset) throw new Error(`${m[0]}: переменная не задана`);
      return { end: i + 1 + m[0].length, value: v ?? '' };
    }
    return { end: i + 1, value: null };
  }
  special(ch) {
    switch (ch) {
      case '?': return String(this.status);
      case '#': return String(this.positional.length);
      case '$': return '4242';
      case '!': return this.lastBg;
      case '@': case '*': return this.positional.join(' ');
      case '-': return Object.entries(this.opts).filter(([, v]) => v).map(([k]) => ({ errexit: 'e', xtrace: 'x', nounset: 'u', noglob: 'f' }[k])).join('');
      case '0': return this.get('0') || 'nsh';
      default: return this.positional[Number(ch) - 1] ?? '';
    }
  }
  lookup(name) {
    if (name === 'RANDOM') return String(Math.floor(Math.random() * 32768));
    if (name === 'SECONDS') return String(Math.floor((Date.now() - this.started) / 1000));
    if (name === 'PWD') return this.cwd;
    if (name === 'EPOCHSECONDS') return String(Math.floor(Date.now() / 1000));
    return this.vars.get(name);
  }
  async param(body, io) {
    if (body.startsWith('#') && body.length > 1) return String((this.paramValue(body.slice(1)) ?? '').length);
    const m = /^([A-Za-z_]\w*|[0-9]+|[?#$!@*])(.*)$/s.exec(body);
    if (!m) throw new Error(`\${${body}}: неверная подстановка`);
    const [, name, rest] = m;
    const v = this.paramValue(name);
    if (!rest) { if (v == null && this.opts.nounset) throw new Error(`${name}: переменная не задана`); return v ?? ''; }
    const ex = (w) => this.expandStr(w, io);
    let r;
    if ((r = /^(:?)([-=+?])(.*)$/s.exec(rest))) {
      const [, colon, op, word] = r;
      const unset = v == null || (colon && v === '');
      if (op === '-') return unset ? ex(word) : v;
      if (op === '=') { if (unset) { const w = await ex(word); this.set(name, w); return w; } return v; }
      if (op === '+') return unset ? '' : ex(word);
      if (op === '?') { if (unset) throw new Error(`${name}: ${(await ex(word)) || 'параметр не задан или пуст'}`); return v; }
    }
    const val = v ?? '';
    if ((r = /^(##?|%%?)(.*)$/s.exec(rest))) {
      const [, op, pw] = r; const src = patSource(await this.expandPattern(pw, io));
      if (op === '#') { for (let k = 0; k <= val.length; k++) if (new RegExp('^' + src + '$').test(val.slice(0, k))) return val.slice(k); return val; }
      if (op === '##') { for (let k = val.length; k >= 0; k--) if (new RegExp('^' + src + '$').test(val.slice(0, k))) return val.slice(k); return val; }
      if (op === '%') { for (let k = val.length; k >= 0; k--) if (new RegExp('^' + src + '$').test(val.slice(k))) return val.slice(0, k); return val; }
      if (op === '%%') { for (let k = 0; k <= val.length; k++) if (new RegExp('^' + src + '$').test(val.slice(k))) return val.slice(0, k); return val; }
    }
    if ((r = /^\/(\/?)([^/]*)(?:\/(.*))?$/s.exec(rest))) {
      const [, all, pw, rep = ''] = r; const re = new RegExp(patSource(await this.expandPattern(pw, io)), all ? 'g' : '');
      const to = await ex(rep);
      return val.replace(re, () => to);
    }
    if (rest === '^^') return val.toUpperCase();
    if (rest === ',,') return val.toLowerCase();
    if (rest === '^') return val.charAt(0).toUpperCase() + val.slice(1);
    if (rest === ',') return val.charAt(0).toLowerCase() + val.slice(1);
    if ((r = /^:\s*(-?\s*[\w$()+*\/ -]+?)(?::\s*([\w$()+*\/ -]+))?$/.exec(rest))) {
      let off = this.arith(await ex(r[1])); if (off < 0) off = Math.max(0, val.length + off);
      if (r[2] == null) return val.slice(off);
      let len = this.arith(await ex(r[2]));
      return len < 0 ? val.slice(off, val.length + len) : val.slice(off, off + len);
    }
    throw new Error(`\${${body}}: неверная подстановка`);
  }
  paramValue(name) {
    if (/^\d+$/.test(name)) return name === '0' ? this.special('0') : this.positional[Number(name) - 1];
    if (name.length === 1 && '?#$!@*'.includes(name)) return this.special(name);
    return this.lookup(name);
  }

  async glob(pattern) {
    const abs = pattern.startsWith('/');
    const base = abs ? '/' : pattern.startsWith('~') ? this.home : this.cwd;
    const segs = pattern.split('/').filter(Boolean);
    let paths = [{ path: base, rel: abs ? '/' : '' }];
    for (let k = 0; k < segs.length; k++) {
      const seg = segs[k];
      const next = [];
      for (const p of paths) {
        if (!hasGlobChars(seg)) {
          const lit = unescape(seg);
          const path = normPath(p.path + '/' + lit);
          if (k === segs.length - 1 ? await this.fs.exists(path) : true) next.push({ path, rel: p.rel + (p.rel && !p.rel.endsWith('/') ? '/' : '') + lit });
          continue;
        }
        const re = patRe(seg, { slash: false });
        let items = [];
        try { items = await this.fs.list(p.path, { hidden: true }); } catch {}
        for (const e of items) {
          if (e.name.startsWith('.') && !seg.startsWith('.')) continue;
          if (k < segs.length - 1 && e.type !== 'dir') continue;
          if (re.test(e.name)) next.push({ path: e.path, rel: p.rel + (p.rel && !p.rel.endsWith('/') ? '/' : '') + e.name });
        }
      }
      paths = next;
      if (!paths.length) break;
    }
    return paths.map((p) => p.rel).sort((a, b) => a.localeCompare(b));
  }

  // ---------------------------------------------------------------- arithmetic $(( ))
  arith(src) { return arith(src, this); }
}

// Brace expansion: a{b,c}d → abd acd; {1..5}; {a..e}; {01..10..2}. Quotes and $ { } are left alone.
export function braceExpand(w) {
  let depth = 0, start = -1, q = null;
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '$' && w[i + 1] === '{') { let d = 0; for (; i < w.length; i++) { if (w[i] === '{') d++; else if (w[i] === '}' && --d === 0) break; } continue; }
    if (c === '{') { if (depth++ === 0) start = i; }
    else if (c === '}' && depth > 0 && --depth === 0) {
      const body = w.slice(start + 1, i), pre = w.slice(0, start), post = w.slice(i + 1);
      const seq = /^(-?\w+)\.\.(-?\w+)(?:\.\.(-?\d+))?$/.exec(body);
      let alts = null;
      if (seq) {
        const [, a, b, st] = seq; const step = Math.abs(Number(st) || 1);
        if (/^-?\d+$/.test(a) && /^-?\d+$/.test(b)) {
          const x = +a, y = +b, width = (a.replace('-', '').startsWith('0') || b.replace('-', '').startsWith('0')) ? Math.max(a.length, b.length) : 0;
          alts = []; for (let v = x; x <= y ? v <= y : v >= y; v += x <= y ? step : -step) { alts.push(width ? String(v).padStart(width, '0') : String(v)); if (alts.length > 10000) break; }
        } else if (a.length === 1 && b.length === 1) {
          const x = a.charCodeAt(0), y = b.charCodeAt(0); alts = []; for (let v = x; x <= y ? v <= y : v >= y; v += x <= y ? step : -step) alts.push(String.fromCharCode(v));
        }
      } else {
        const parts = []; let d = 0, last = 0, qq = null;
        for (let k = 0; k < body.length; k++) { const ch = body[k]; if (qq) { if (ch === qq) qq = null; continue; } if (ch === "'" || ch === '"') qq = ch; else if (ch === '\\') k++; else if (ch === '{') d++; else if (ch === '}') d--; else if (ch === ',' && d === 0) { parts.push(body.slice(last, k)); last = k + 1; } }
        if (parts.length) { parts.push(body.slice(last)); alts = parts; }
      }
      if (!alts) continue;
      return alts.flatMap((a) => braceExpand(pre + a + post));
    }
  }
  return [w];
}

// Integer arithmetic with C precedence, variables and assignment.
export function arith(src, sh) {
  const toks = [];
  const re = /\s*(0x[0-9a-f]+|\d+|[A-Za-z_]\w*|\*\*=?|<<=?|>>=?|&&|\|\||[<>=!]=|\+\+|--|[-+*/%&|^]=|[-+*/%()<>!~&|^?:,=])/giy;
  let m; let pos = 0;
  src = String(src).trim();
  while (pos < src.length) { re.lastIndex = pos; m = re.exec(src); if (!m) throw new Error(`ошибка в выражении: «${src.slice(pos)}»`); toks.push(m[1]); pos = re.lastIndex; while (src[pos] === ' ') pos++; }
  let p = 0;
  const peek = () => toks[p], next = () => toks[p++];
  const val = (t) => { if (/^\d/.test(t)) return t.startsWith('0x') || t.startsWith('0X') ? parseInt(t, 16) : parseInt(t, 10); const v = sh?.lookup(t) ?? sh?.get(t); return v == null || v === '' ? 0 : (/^-?\d+$/.test(v.trim()) ? parseInt(v, 10) : arith(v, sh)); };
  const setv = (n, v) => { sh?.set(n, String(v)); return v; };
  const BIN = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%'], ['**']];
  const apply = (op, a, b) => {
    switch (op) {
      case '||': return a || b ? 1 : 0; case '&&': return a && b ? 1 : 0; case '|': return a | b; case '^': return a ^ b; case '&': return a & b;
      case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0; case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0;
      case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0; case '<<': return a << b; case '>>': return a >> b;
      case '+': return a + b; case '-': return a - b; case '*': return a * b;
      case '/': if (!b) throw new Error('деление на ноль'); return Math.trunc(a / b);
      case '%': if (!b) throw new Error('деление на ноль'); return a % b;
      case '**': return a ** b;
    }
  };
  function comma() { let v = assign(); while (peek() === ',') { p++; v = assign(); } return v; }
  function assign() {
    const t = peek(), op = toks[p + 1];
    if (/^[A-Za-z_]/.test(t || '') && op && /^(=|\*\*=|<<=|>>=|[-+*/%&|^]=)$/.test(op)) {
      p += 2; const r = assign();
      return setv(t, op === '=' ? r : apply(op.slice(0, -1), val(t), r));
    }
    return ternary();
  }
  function ternary() { const c = bin(0); if (peek() === '?') { p++; const a = assign(); if (next() !== ':') throw new Error('ожидалось «:»'); const b = assign(); return c ? a : b; } return c; }
  function bin(lvl) {
    if (lvl >= BIN.length) return unary();
    let a = bin(lvl + 1);
    while (BIN[lvl].includes(peek())) { const op = next(); const b = op === '**' ? bin(lvl) : bin(lvl + 1); a = apply(op, a, b); }
    return a;
  }
  function unary() {
    const t = peek();
    if (t === '-') { p++; return -unary(); } if (t === '+') { p++; return +unary(); }
    if (t === '!') { p++; return unary() ? 0 : 1; } if (t === '~') { p++; return ~unary(); }
    if (t === '++' || t === '--') { p++; const n = next(); return setv(n, val(n) + (t === '++' ? 1 : -1)); }
    return postfix();
  }
  function postfix() {
    const t = next();
    if (t === undefined) throw new Error('неожиданный конец выражения');
    if (t === '(') { const v = comma(); if (next() !== ')') throw new Error('ожидалась «)»'); return v; }
    if (/^[A-Za-z_]/.test(t)) { const v = val(t); if (peek() === '++' || peek() === '--') { const op = next(); setv(t, v + (op === '++' ? 1 : -1)); } return v; }
    if (/^\d/.test(t)) return val(t);
    throw new Error(`неожиданный символ «${t}» в выражении`);
  }
  if (!toks.length) return 0;
  const v = comma();
  if (p < toks.length) throw new Error(`лишний символ «${toks[p]}» в выражении`);
  return v;
}

// ---------------------------------------------------------------- test / [ / [[
async function evalTest(sh, args, dbl) {
  let p = 0;
  const fileStat = async (f) => { try { return await sh.fs.stat(sh.resolve(f)); } catch { return null; } };
  const num = (v) => { if (!/^\s*-?\d+\s*$/.test(v)) throw new UsageError(`${v}: ожидалось целое число`); return parseInt(v, 10); };
  async function or() { let v = await and(); while (args[p] === (dbl ? '||' : '-o')) { p++; const r = await and(); v = v || r; } return v; }
  async function and() { let v = await not(); while (args[p] === (dbl ? '&&' : '-a')) { p++; const r = await not(); v = v && r; } return v; }
  async function not() { if (args[p] === '!') { p++; return !(await not()); } return prim(); }
  async function prim() {
    const a = args[p];
    if (a === '(') { p++; const v = await or(); if (args[p++] !== ')') throw new UsageError('ожидалась «)»'); return v; }
    const op = args[p + 1];
    const BINOPS = ['=', '==', '!=', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot', '=~'];
    if (op !== undefined && BINOPS.includes(op) && args[p + 2] !== undefined) {
      const b = args[p + 2]; p += 3;
      switch (op) {
        case '=': case '==': return dbl ? patRe(b).test(a) : a === b;
        case '!=': return dbl ? !patRe(b).test(a) : a !== b;
        case '<': return a < b; case '>': return a > b;
        case '-eq': return num(a) === num(b); case '-ne': return num(a) !== num(b); case '-lt': return num(a) < num(b);
        case '-le': return num(a) <= num(b); case '-gt': return num(a) > num(b); case '-ge': return num(a) >= num(b);
        case '-nt': { const x = await fileStat(a), y = await fileStat(b); return !!x && (!y || x.mtime > y.mtime); }
        case '-ot': { const x = await fileStat(a), y = await fileStat(b); return !!y && (!x || x.mtime < y.mtime); }
        case '=~': { const m = new RegExp(b).exec(a); sh.set('BASH_REMATCH', m ? m[0] : ''); if (m) m.forEach((g, k) => sh.set('BASH_REMATCH_' + k, g ?? '')); return !!m; }
      }
    }
    if (/^-[a-zA-Z]$/.test(a) && args[p + 1] !== undefined) {
      const v = args[p + 1]; p += 2;
      switch (a) {
        case '-z': return v === ''; case '-n': return v !== '';
        case '-e': return !!(await fileStat(v)); case '-f': return (await fileStat(v))?.type === 'file'; case '-d': return (await fileStat(v))?.type === 'dir';
        case '-s': return ((await fileStat(v))?.size || 0) > 0;
        case '-r': return !!(await fileStat(v)) && sh.fs.canRead?.(sh.resolve(v)) !== false;
        case '-w': { const s = await fileStat(v); return !!s && !s.readonly; }
        case '-x': { const s = await fileStat(v); return !!s && (s.type === 'dir' || /\.(nsh|sh)$/.test(s.name) || ((s.mode ?? 0) & 0o111) !== 0); }
        case '-L': case '-h': return false;
        case '-v': return sh.vars.has(v);
        default: throw new UsageError(`${a}: неизвестная проверка`);
      }
    }
    p++;
    return a !== undefined && a !== '';
  }
  if (!args.length) return false;
  const v = await or();
  if (p < args.length) throw new UsageError(`лишний аргумент «${args[p]}»`);
  return v;
}

// ---------------------------------------------------------------- builtins
// Builtins change the shell itself, so they live here; everything else is in the command registry.
export const BUILTIN_DOCS = {};
const B = (names, doc, fn) => { for (const n of [].concat(names)) { BUILTINS[n] = fn; BUILTIN_DOCS[n] = { name: n, group: 'shell', builtin: true, aliases: [].concat(names).filter((x) => x !== n), ...doc }; } };
export const BUILTINS = {};

B('cd', { summary: 'Сменить текущую папку', usage: 'cd [папка | - | ~]', desc: 'Без аргумента переходит в домашнюю папку. «cd -» возвращает в предыдущую папку. Переменная CDPATH не поддерживается.', examples: [['cd ~/Documents', ''], ['cd ..', 'на уровень выше'], ['cd -', 'назад']] }, async function (args, io) {
  let t = args[0];
  if (t === '-') { t = this.get('OLDPWD') || this.cwd; io.out(t + '\n'); }
  const p = this.resolve(t ?? '~');
  const st = await this.fs.stat(p);
  if (st.type !== 'dir') throw Object.assign(new Error(`${t}: это не папка`), { code: 'ENOTDIR' });
  await this.fs.list(p); // permission check
  this.set('OLDPWD', this.cwd); this.cwd = p; this.vars.set('PWD', p);
  this.hooks.cwdChanged?.(p);
  return 0;
});
B('pwd', { summary: 'Показать текущую папку', usage: 'pwd' }, function (args, io) { io.out(this.cwd + '\n'); });
B('pushd', { summary: 'Перейти в папку, запомнив текущую в стеке', usage: 'pushd папка' }, async function (args, io) { const prev = this.cwd; const st = await BUILTINS.cd.call(this, args, io); if (!st) { this.dirStack.push(prev); io.out([this.cwd, ...[...this.dirStack].reverse()].join(' ') + '\n'); } return st; });
B('popd', { summary: 'Вернуться в папку из стека pushd', usage: 'popd' }, async function (args, io) { const d = this.dirStack.pop(); if (!d) { io.err('popd: стек папок пуст\n'); return 1; } return BUILTINS.cd.call(this, [d], io); });
B('dirs', { summary: 'Показать стек папок', usage: 'dirs' }, function (args, io) { io.out([this.cwd, ...[...this.dirStack].reverse()].join(' ') + '\n'); });
B('export', { summary: 'Экспортировать переменные в окружение команд', usage: 'export [ИМЯ[=значение]…]', examples: [['export EDITOR=textedit', '']] }, function (args, io) {
  if (!args.length || args[0] === '-p') { for (const k of [...this.exported].sort()) if (this.vars.has(k)) io.out(`export ${k}=${quote(this.vars.get(k))}\n`); return 0; }
  for (const a of args) { const m = /^([A-Za-z_]\w*)(?:=(.*))?$/s.exec(a); if (!m) { io.err(`export: «${a}»: недопустимое имя\n`); return 1; } if (m[2] !== undefined) this.set(m[1], m[2]); this.exported.add(m[1]); }
});
B('unset', { summary: 'Удалить переменную или функцию', usage: 'unset [-f] ИМЯ…' }, function (args) {
  const f = args[0] === '-f'; for (const a of args.filter((x) => !x.startsWith('-'))) { if (f) this.functions.delete(a); else { this.vars.delete(a); this.exported.delete(a); } }
});
B(['set'], { summary: 'Параметры оболочки и позиционные аргументы', usage: 'set [-euxf] [+euxf] [-- арг…]', opts: [['-e', 'остановить сценарий при первой ошибке'], ['-u', 'ошибка при обращении к пустой переменной'], ['-x', 'печатать команды перед выполнением'], ['-f', 'отключить подстановку * и ?']] }, function (args, io) {
  if (!args.length) { for (const [k, v] of [...this.vars].sort()) io.out(`${k}=${quote(v)}\n`); return 0; }
  const map = { e: 'errexit', u: 'nounset', x: 'xtrace', f: 'noglob' };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { this.positional = args.slice(i + 1); return 0; }
    if (a === '-o' || a === '+o') { const o = args[++i]; if (o in this.opts) this.opts[o] = a === '-o'; else if (o === 'pipefail') {} else throw new UsageError(`неизвестный параметр ${o}`); continue; }
    if (/^[-+][euxf]+$/.test(a)) { for (const ch of a.slice(1)) this.opts[map[ch]] = a[0] === '-'; continue; }
    this.positional = args.slice(i); return 0;
  }
});
B('shift', { summary: 'Сдвинуть позиционные аргументы', usage: 'shift [n]' }, function (args) { const n = Number(args[0] ?? 1); if (n > this.positional.length) return 1; this.positional = this.positional.slice(n); });
B('alias', { summary: 'Создать или показать псевдоним команды', usage: 'alias [имя[=команда]…]', examples: [["alias ll='ls -la'", '']] }, function (args, io) {
  if (!args.length) { for (const [k, v] of [...this.aliases].sort()) io.out(`alias ${k}=${quote(v)}\n`); return 0; }
  let st = 0;
  for (const a of args) { const i = a.indexOf('='); if (i < 0) { if (this.aliases.has(a)) io.out(`alias ${a}=${quote(this.aliases.get(a))}\n`); else { io.err(`alias: ${a}: не найден\n`); st = 1; } } else this.aliases.set(a.slice(0, i), a.slice(i + 1)); }
  this.hooks.aliasesChanged?.(this.aliases);
  return st;
});
B('unalias', { summary: 'Удалить псевдоним', usage: 'unalias [-a] имя…' }, function (args) { if (args[0] === '-a') this.aliases.clear(); else for (const a of args) this.aliases.delete(a); this.hooks.aliasesChanged?.(this.aliases); });
B(['source', '.'], { summary: 'Выполнить сценарий в текущей оболочке', usage: 'source файл [арг…]', desc: 'Переменные, функции и псевдонимы из файла остаются в текущей оболочке. Так загружается ~/.nshrc.' }, async function (args, io) {
  if (!args[0]) throw new UsageError('нужен файл');
  return this.runScript(this.resolve(args[0]), args.slice(1), io, { source: true });
});
B('eval', { summary: 'Выполнить строку как команду', usage: 'eval строка…' }, function (args, io) { return this.run(args.join(' '), io); });
B('exit', { summary: 'Выйти из оболочки или сценария', usage: 'exit [код]' }, function (args) { throw new Signal('exit', 1, Number(args[0] ?? this.status) & 255); });
B('return', { summary: 'Вернуться из функции', usage: 'return [код]' }, function (args) { throw new Signal('return', 1, Number(args[0] ?? this.status) & 255); });
B('break', { summary: 'Прервать цикл', usage: 'break [n]' }, function (args) { throw new Signal('break', Number(args[0] ?? 1)); });
B('continue', { summary: 'Перейти к следующей итерации цикла', usage: 'continue [n]' }, function (args) { throw new Signal('continue', Number(args[0] ?? 1)); });
B('local', { summary: 'Объявить локальную переменную функции', usage: 'local имя[=значение]…' }, function (args, io) {
  const frame = this.locals[this.locals.length - 1];
  if (!frame) { io.err('local: можно использовать только внутри функции\n'); return 1; }
  for (const a of args) { const [k, ...v] = a.split('='); if (!frame.has(k)) frame.set(k, this.vars.get(k)); this.vars.set(k, v.length ? v.join('=') : (this.vars.get(k) ?? '')); }
});
B(['declare', 'typeset'], { summary: 'Объявить переменные', usage: 'declare [-x] [-p] имя[=значение]…' }, function (args, io) {
  const x = args.includes('-x'); const names = args.filter((a) => !a.startsWith('-'));
  if (!names.length) return BUILTINS.set.call(this, [], io);
  const frame = this.locals[this.locals.length - 1];
  for (const a of names) { const [k, ...v] = a.split('='); if (frame && !frame.has(k)) frame.set(k, this.vars.get(k)); if (v.length) this.set(k, v.join('=')); else if (!this.vars.has(k)) this.set(k, ''); if (x) this.exported.add(k); }
});
B('readonly', { summary: 'Задать переменную (в nsh не защищается от изменения)', usage: 'readonly имя=значение' }, function (args) { for (const a of args) { const [k, ...v] = a.split('='); if (v.length) this.set(k, v.join('=')); } });
B('let', { summary: 'Вычислить арифметические выражения', usage: 'let выражение…', examples: [['let i=i+1', '']] }, function (args) { let v = 0; for (const a of args) v = this.arith(a); return v ? 0 : 1; });
B('read', { summary: 'Прочитать строку из ввода в переменные', usage: 'read [-r] [-s] [-p подсказка] [имя…]', opts: [['-p текст', 'показать подсказку'], ['-s', 'не показывать ввод (пароли)'], ['-r', 'не обрабатывать \\']], examples: [['read -p "Имя: " name', ''], ['cat list.txt | while read line; do echo "> $line"; done', '']] }, async function (args, io) {
  const { flags, rest } = getopts(args, 'rsp:n:t:');
  let line;
  if (io.stdin?.piped) line = io.stdin.line();
  else line = await (this.hooks.readLine ? this.hooks.readLine(flags.p || '', { secret: !!flags.s, signal: io.signal }) : null);
  if (line == null) return 1;
  if (!flags.r) line = line.replace(/\\(.)/g, '$1');
  const names = rest.length ? rest : ['REPLY'];
  const parts = line.trim().split(IFS_WS);
  names.forEach((n, k) => this.set(n, k === names.length - 1 ? parts.slice(k).join(' ') : (parts[k] ?? '')));
});
B(['test', '['], { summary: 'Проверить условие', usage: 'test выражение\n[ выражение ]', desc: 'Код возврата 0 — условие истинно. Строки: = != -z -n. Числа: -eq -ne -lt -le -gt -ge. Файлы: -e -f -d -s -r -w -x, -nt -ot. Логика: ! -a -o ( ).', examples: [['[ -f notes.txt ] && echo есть', ''], ['test "$a" -gt 5', '']] }, async function (args, io) {
  if (this._testName === '[' || args[args.length - 1] === ']') { if (args[args.length - 1] !== ']') throw new UsageError('нет закрывающей «]»'); args = args.slice(0, -1); }
  return (await evalTest(this, args, false)) ? 0 : 1;
});
B('[[', { summary: 'Расширенная проверка условия', usage: '[[ выражение ]]', desc: 'Как [ ], но поддерживает && || внутри, == и != с шаблонами (*, ?) и =~ с регулярными выражениями (совпадение в $BASH_REMATCH).', examples: [['[[ $f == *.txt && -s $f ]]', '']] }, async function (args) {
  if (args[args.length - 1] !== ']]') throw new UsageError('нет закрывающей «]]»');
  return (await evalTest(this, args.slice(0, -1), true)) ? 0 : 1;
});
B('true', { summary: 'Ничего не делать, успешно', usage: 'true' }, () => 0);
B(':', { summary: 'Пустая команда (успех)', usage: ':' }, () => 0);
B('false', { summary: 'Ничего не делать, с ошибкой', usage: 'false' }, () => 1);
B(['type', 'which', 'command'], { summary: 'Показать, что выполнится под этим именем', usage: 'type имя…\nwhich имя…\ncommand [-v] имя [арг…]' }, async function (args, io) {
  if (this._cmdName === 'command' && args[0] !== '-v' && args[0] !== '-V') { // command name args: run, bypassing functions
    const [n, ...r] = args; if (!n) return 0;
    if (BUILTINS[n]) return BUILTINS[n].call(this, r, io);
    const c = COMMANDS.get(n); if (c) return this.runCommand(c, n, r, io, {});
    io.err(`command: ${n}: не найдена\n`); return 127;
  }
  let st = 0;
  for (const n of args.filter((a) => a !== '-v' && a !== '-V' && a !== '-a')) {
    if (this.aliases.has(n)) io.out(`${n} — псевдоним для «${this.aliases.get(n)}»\n`);
    else if (this.functions.has(n)) io.out(`${n} — функция\n`);
    else if (BUILTINS[n]) io.out(`${n} — встроенная команда оболочки\n`);
    else if (COMMANDS.has(n)) io.out(this._cmdName === 'which' ? `/System/bin/${n}\n` : `${n} — команда Nimbus (/System/bin/${n})\n`);
    else if (await this.hooks.isApp?.(n)) io.out(`${n} — приложение (откроется в окне)\n`);
    else { io.err(`${n}: не найдено\n`); st = 1; }
  }
  return st;
});
B('builtin', { summary: 'Выполнить встроенную команду', usage: 'builtin имя [арг…]' }, function (args, io) { const [n, ...r] = args; if (!BUILTINS[n]) { io.err(`builtin: ${n}: не встроенная команда\n`); return 1; } return BUILTINS[n].call(this, r, io); });
B('exec', { summary: 'Выполнить команду (в nsh — как обычный вызов)', usage: 'exec команда [арг…]' }, function (args, io) { return args.length ? this.call(args, io) : 0; });
B('time', { summary: 'Измерить время выполнения команды', usage: 'time команда [арг…]' }, async function (args, io) {
  const t0 = performance.now(); const st = args.length ? await this.call(args, io) : 0;
  const s = (performance.now() - t0) / 1000;
  io.err(`\nreal\t${Math.floor(s / 60)}m${(s % 60).toFixed(3)}s\n`); return st;
});
B('jobs', { summary: 'Список фоновых задач', usage: 'jobs' }, function (args, io) {
  for (const j of this.jobs) io.out(`[${j.id}]  ${j.state === 'running' ? 'Выполняется' : j.state === 'killed' ? 'Прервано   ' : 'Готово     '}  ${j.cmd}\n`);
  this.jobs = this.jobs.filter((j) => j.state === 'running');
});
B(['wait', 'fg'], { summary: 'Дождаться фоновой задачи', usage: 'wait [%n]\nfg [%n]' }, async function (args, io) {
  const pick = args[0] ? this.jobs.filter((j) => String(j.id) === args[0].replace('%', '') || String(j.pid) === args[0]) : this.jobs;
  await Promise.race([Promise.all(pick.map((j) => j.promise)), new Promise((_, rej) => io.signal?.addEventListener('abort', () => rej(new Interrupt()), { once: true }))]);
  return pick[pick.length - 1]?.status ?? 0;
});
B('history', { summary: 'История команд', usage: 'history [-c] [n]', opts: [['-c', 'очистить историю']], desc: '!! повторяет последнюю команду, !n — команду с номером n, !текст — последнюю, начинающуюся с текста. Ctrl+R — поиск по истории.' }, async function (args, io) {
  if (args[0] === '-c') { await this.hooks.clearHistory?.(); return 0; }
  const h = (await this.hooks.history?.()) || [];
  const n = Number(args[0]) || h.length;
  h.slice(-n).forEach((c, k) => io.out(`${String(h.length - Math.min(n, h.length) + k + 1).padStart(5)}  ${c}\n`));
});
B('help', { summary: 'Список команд или справка по одной', usage: 'help [команда]' }, async function (args, io) {
  if (args[0]) return this.call(['man', args[0]], io);
  return this.call(['commands'], io);
});

// [ and command need to know their own name
const wrapName = (n, key) => { const f = BUILTINS[n]; BUILTINS[n] = function (...a) { this[key] = n; try { return f.apply(this, a); } finally { this[key] = null; } }; };
wrapName('[', '_testName'); wrapName('test', '_testName');
for (const n of ['type', 'which', 'command']) wrapName(n, '_cmdName');

export function quote(s) { s = String(s); return /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'"; }
export { manPage, basename, dirname };
