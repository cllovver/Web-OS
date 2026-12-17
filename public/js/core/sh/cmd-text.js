// Text-processing commands. They read files given as arguments or standard input, like their Unix namesakes.
import { def, UsageError, getopts } from './registry.js';
import { patRe } from './shell.js';

const G = 'text';
export async function inputs(c, files) {
  if (!files.length || (files.length === 1 && files[0] === '-')) return [{ name: '-', text: c.stdin }];
  const out = [];
  for (const f of files) {
    if (f === '-') { out.push({ name: '-', text: c.stdin }); continue; }
    const p = c.resolve(f);
    const st = await c.fs.stat(p);
    if (st.type === 'dir') throw Object.assign(new Error(`${f}: это папка`), { code: 'EISDIR' });
    out.push({ name: f, text: await c.fs.readText(p) });
  }
  return out;
}
const splitLines = (t) => { const l = t.split('\n'); if (l.length && l[l.length - 1] === '') l.pop(); return l; };
const joinLines = (l) => (l.length ? l.join('\n') + '\n' : '');
export const unescapeC = (s) => s.replace(/\\(x[0-9a-fA-F]{1,2}|0[0-7]{0,3}|u[0-9a-fA-F]{4}|.)/g, (_, e) => ({ n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '\\': '\\' }[e] ?? (e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : e[0] === 'u' ? String.fromCharCode(parseInt(e.slice(1), 16)) : e[0] === '0' ? String.fromCharCode(parseInt(e.slice(1) || '0', 8)) : '\\' + e)));
const toRe = (pat, { ere = true, icase, word, line, fixed, global } = {}) => {
  let src = fixed ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ere ? pat : breToEre(pat);
  if (word) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  if (line) src = `^(?:${src})$`;
  try { return new RegExp(src, 'u' + (icase ? 'i' : '') + (global ? 'g' : '')); }
  catch (e) { throw new UsageError(`неверное регулярное выражение «${pat}»: ${e.message.replace(/^.*: /, '')}`); }
};
// Basic regular expressions: \( \) \{ \} \| \+ \? are operators, bare ones are literal.
function breToEre(p) {
  let o = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\' && i + 1 < p.length) { const n = p[++i]; o += '(){}|+?'.includes(n) ? n : '\\' + n; }
    else if ('(){}|+?'.includes(c)) o += '\\' + c;
    else o += c;
  }
  return o;
}

// ---------------------------------------------------------------- printf
export function sprintf(fmt, args) {
  let k = 0, out = '';
  const take = () => args[k++] ?? '';
  const once = () => fmt.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?([sdiuxXofeEgGcb%q])/g, (m, flags, width, prec, conv) => {
    if (conv === '%') return '%';
    if (width === '*') width = take(); if (prec === '*') prec = take();
    let v = take(), s;
    switch (conv) {
      case 's': s = String(v); if (prec != null) s = s.slice(0, +prec); break;
      case 'q': s = /^[\w./-]+$/.test(v) ? v : "'" + String(v).replace(/'/g, "'\\''") + "'"; break;
      case 'b': s = unescapeC(String(v)); break;
      case 'c': s = String(v).charAt(0); break;
      case 'd': case 'i': case 'u': { const n = Math.trunc(Number(v) || 0); s = String(Math.abs(n)); if (prec != null) s = s.padStart(+prec, '0'); s = (n < 0 ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '') + s; break; }
      case 'x': case 'X': case 'o': { const n = Math.trunc(Number(v) || 0) >>> 0; s = n.toString(conv === 'o' ? 8 : 16); if (conv === 'X') s = s.toUpperCase(); if (flags.includes('#') && n) s = (conv === 'o' ? '0' : conv === 'x' ? '0x' : '0X') + s; break; }
      case 'f': case 'e': case 'E': case 'g': case 'G': {
        const n = Number(v) || 0, pr = prec != null ? +prec : 6;
        s = conv === 'f' ? n.toFixed(pr) : conv === 'e' || conv === 'E' ? n.toExponential(pr) : String(Number(n.toPrecision(pr || 1)));
        if (conv === 'E' || conv === 'G') s = s.toUpperCase();
        if (n >= 0 && flags.includes('+')) s = '+' + s; break;
      }
    }
    if (width) { const w = +width; if (flags.includes('-')) s = s.padEnd(w); else if (flags.includes('0') && /[diufxXoeEgG]/.test(conv)) { const sign = /^[+-]/.test(s) ? s[0] : ''; s = sign + s.slice(sign.length).padStart(w - sign.length, '0'); } else s = s.padStart(w); }
    return s;
  });
  do { out += once(); } while (k < args.length && /%[^%]/.test(fmt) && k > 0);
  return unescapeC(out);
}

def('echo', { group: G, summary: 'Вывести текст', usage: 'echo [-n] [-e] [текст…]', opts: [['-n', 'без перевода строки в конце'], ['-e', 'обрабатывать \\n, \\t и другие escape-последовательности']], examples: [['echo "Привет, $USER"', ''], ['echo -e "a\\tb"', '']] }, (c) => {
  let a = c.args, n = false, e = false;
  while (a[0] && /^-[neE]+$/.test(a[0])) { if (a[0].includes('n')) n = true; if (a[0].includes('e')) e = true; a = a.slice(1); }
  const s = a.join(' ');
  c.out((e ? unescapeC(s) : s) + (n ? '' : '\n'));
});
def('printf', { group: G, summary: 'Форматированный вывод', usage: 'printf ФОРМАТ [аргументы…]', desc: 'Поддерживает %s %d %i %f %e %g %x %X %o %c %b %q %% с шириной, точностью и флагами - + 0 #. Формат повторяется, пока есть аргументы.', examples: [['printf "%-10s|%5.2f\\n" молоко 1.5', ''], ['printf "%s\\n" a b c', 'каждый аргумент на новой строке']] }, (c) => {
  if (!c.args.length) throw new UsageError('нужен формат');
  c.out(sprintf(c.args[0], c.args.slice(1)));
});
def('cat', { group: G, aliases: ['less', 'more', 'bat'], limit: 'less и more — то же, что cat: длинный вывод листается прокруткой окна.', summary: 'Показать содержимое файлов', usage: 'cat [-n] [-b] [-s] [-A] [файл…]', opts: [['-n', 'нумеровать строки'], ['-b', 'нумеровать непустые строки'], ['-s', 'сжимать повторяющиеся пустые строки'], ['-A', 'показать невидимые символы']], examples: [['cat notes.txt', ''], ['cat a.txt b.txt > all.txt', 'склеить файлы']] }, async (c) => {
  const { flags, rest } = c.opts('nbsAE');
  let text = (await inputs(c, rest)).map((x) => x.text).join('');
  if (flags.s) text = text.replace(/\n{3,}/g, '\n\n');
  if (flags.A || flags.E) text = text.replace(/\t/g, '^I').replace(/\r/g, '^M').replace(/\n/g, '$\n');
  if (flags.n || flags.b) { let k = 0; text = joinLines(splitLines(text).map((l) => (flags.b && !l ? l : `${String(++k).padStart(6)}\t${l}`))); }
  c.out(text);
});
def('tac', { group: G, summary: 'Показать файл с конца', usage: 'tac [файл…]' }, async (c) => c.out(joinLines(splitLines((await inputs(c, c.args)).map((x) => x.text).join('')).reverse())));
def('rev', { group: G, summary: 'Перевернуть каждую строку', usage: 'rev [файл…]' }, async (c) => c.out(joinLines(splitLines((await inputs(c, c.args)).map((x) => x.text).join('')).map((l) => [...l].reverse().join('')))));
def('head', { group: G, summary: 'Первые строки файла', usage: 'head [-n N | -N] [-c байт] [файл…]', opts: [['-n N', 'сколько строк (по умолчанию 10); -n -N — все, кроме последних N'], ['-c N', 'сколько символов']], examples: [['head -5 log.txt', '']] }, async (c) => {
  const { flags, rest } = c.opts('n:c:qv', { numeric: true });
  const ins = await inputs(c, rest);
  ins.forEach((x, k) => {
    if (ins.length > 1) c.out(`${k ? '\n' : ''}==> ${x.name} <==\n`);
    if (flags.c) { c.out(x.text.slice(0, Number(flags.c))); return; }
    const n = flags.num ?? Number(flags.n ?? 10);
    const l = splitLines(x.text);
    c.out(joinLines(n < 0 || String(flags.n).startsWith('-') ? l.slice(0, Math.max(0, l.length - Math.abs(n))) : l.slice(0, n)));
  });
});
def('tail', { group: G, summary: 'Последние строки файла', usage: 'tail [-n N | -N | -n +N] [-c байт] [файл…]', opts: [['-n N', 'сколько строк (по умолчанию 10); +N — начиная со строки N'], ['-c N', 'сколько последних символов']], limit: 'tail -f (слежение за файлом) не поддерживается: файл в Nimbus не дописывается другими процессами. Для журнала используйте journalctl -f.' }, async (c) => {
  const { flags, rest } = c.opts('n:c:qvf', { numeric: true });
  if (flags.f) c.err('tail: -f не поддерживается, показаны последние строки\n');
  const ins = await inputs(c, rest);
  ins.forEach((x, k) => {
    if (ins.length > 1) c.out(`${k ? '\n' : ''}==> ${x.name} <==\n`);
    if (flags.c) { c.out(x.text.slice(-Number(flags.c))); return; }
    const l = splitLines(x.text);
    const n = String(flags.n ?? '');
    c.out(joinLines(n.startsWith('+') ? l.slice(Number(n.slice(1)) - 1) : l.slice(-Math.abs(flags.num ?? Number(flags.n ?? 10)) || l.length)));
  });
});
def('wc', { group: G, summary: 'Посчитать строки, слова и символы', usage: 'wc [-l] [-w] [-c] [-m] [файл…]', opts: [['-l', 'строки'], ['-w', 'слова'], ['-m', 'символы'], ['-c', 'байты'], ['-L', 'длина самой длинной строки']], examples: [['ls | wc -l', 'сколько файлов в папке']] }, async (c) => {
  const { flags, rest } = c.opts('lwcmL');
  const any = flags.l || flags.w || flags.c || flags.m || flags.L;
  const ins = await inputs(c, rest);
  const tot = [0, 0, 0, 0, 0];
  const row = (x) => { const v = [(x.text.match(/\n/g) || []).length, (x.text.match(/\S+/g) || []).length, [...x.text].length, new TextEncoder().encode(x.text).length, Math.max(0, ...x.text.split('\n').map((l) => l.length))]; v.forEach((n, k) => { tot[k] += n; }); return v; };
  const fmt = (v, name) => { const cols = []; if (!any || flags.l) cols.push(v[0]); if (!any || flags.w) cols.push(v[1]); if (flags.m) cols.push(v[2]); if (!any || flags.c) cols.push(v[3]); if (flags.L) cols.push(v[4]); return cols.map((n) => String(n).padStart(any && cols.length === 1 && name === '-' ? 0 : 7)).join(' ') + (name !== '-' ? ' ' + name : '') + '\n'; };
  for (const x of ins) c.out(fmt(row(x), x.name));
  if (ins.length > 1) c.out(fmt(tot, 'итого'));
});
def('grep', { group: G, aliases: ['egrep', 'fgrep'], summary: 'Найти строки по шаблону', usage: 'grep [-iv nclLrwxoEFHhqs] [-A N] [-B N] [-C N] [-m N] [-e] ШАБЛОН [файл… | папка]', opts: [['-i', 'без учёта регистра'], ['-v', 'строки, которые НЕ подходят'], ['-n', 'номера строк'], ['-c', 'только количество'], ['-l / -L', 'только имена файлов с совпадениями / без'], ['-r', 'искать в папках рекурсивно'], ['-w / -x', 'целое слово / вся строка'], ['-o', 'только совпавшие части'], ['-E / -F', 'расширенные регулярные выражения / строка как есть'], ['-A/-B/-C N', 'строки контекста после / до / вокруг'], ['-m N', 'не больше N совпадений'], ['-q', 'ничего не выводить, только код возврата']], desc: 'Шаблон — регулярное выражение JavaScript (как ERE). Код возврата: 0 — найдено, 1 — нет совпадений, 2 — ошибка.', examples: [['grep -in "todo" *.txt', ''], ['grep -r "пароль" ~/Documents', 'поиск по всем файлам в папке'], ['ps | grep -v grep', '']] }, async (c) => {
  const { flags, rest } = c.opts('ivnclLrRwxoEFHhqsA:B:C:m:e:', { longs: { color: 'G', 'ignore-case': 'i', 'invert-match': 'v', count: 'c', recursive: 'r' } });
  const pat = flags.e ?? rest.shift();
  if (pat == null) throw new UsageError('нужен шаблон');
  const re = toRe(pat, { ere: flags.E || c.name === 'egrep' || true, fixed: flags.F || c.name === 'fgrep', icase: flags.i, word: flags.w, line: flags.x });
  const reG = new RegExp(re.source, re.flags + 'g');
  let files = [];
  if (flags.r || flags.R) {
    for (const r of rest.length ? rest : ['.']) {
      const p = c.resolve(r); const st = await c.fs.stat(p);
      if (st.type === 'file') files.push({ name: r, path: p });
      else for (const e of await c.fs.walk(p)) if (e.type === 'file' && e.size < 5e6 && ['text', 'code', 'web', 'other'].includes(e.kind)) files.push({ name: (r === '.' ? '' : r.replace(/\/$/, '') + '/') + e.path.slice(p.length + 1), path: e.path });
    }
  }
  const ins = files.length ? files : null;
  const list = ins || (await inputs(c, rest).catch((e) => { if (flags.s) return []; throw e; }));
  const showName = (flags.H || list.length > 1 || flags.r || flags.R) && !flags.h;
  const A = Number(flags.A ?? flags.C ?? 0), Bc = Number(flags.B ?? flags.C ?? 0), max = flags.m != null ? Number(flags.m) : Infinity;
  const hl = (l) => (c.tty ? l.replace(reG, (m) => `\x1b[1;31m${m}\x1b[0m`) : l);
  let found = false;
  for (const f of list) {
    c.check();
    const text = f.text ?? await c.fs.readText(f.path).catch(() => '');
    if (f.path && text.slice(0, 1000).includes('\0')) continue;
    const lines = splitLines(text);
    let n = 0, lastPrinted = -1, after = 0;
    const pre = (k, sep) => (showName ? c.color('35', f.name) + c.color('36', sep) : '') + (flags.n ? c.color('32', String(k + 1)) + c.color('36', sep) : '');
    for (let k = 0; k < lines.length && n < max; k++) {
      const hit = re.test(lines[k]) !== !!flags.v;
      if (hit) {
        n++; found = true;
        if (flags.q) return 0;
        if (flags.c || flags.l || flags.L) continue;
        if (Bc) for (let j = Math.max(lastPrinted + 1, k - Bc); j < k; j++) c.out(pre(j, '-') + lines[j] + '\n');
        if ((A || Bc) && lastPrinted >= 0 && k - Bc > lastPrinted + 1) c.out(c.color('36', '--') + '\n');
        if (flags.o && !flags.v) for (const m of lines[k].matchAll(reG)) c.out(pre(k, ':') + c.color('1;31', m[0]) + '\n');
        else c.out(pre(k, ':') + (flags.v ? lines[k] : hl(lines[k])) + '\n');
        lastPrinted = k; after = A;
      } else if (after > 0 && !flags.c && !flags.l) { c.out(pre(k, '-') + lines[k] + '\n'); lastPrinted = k; after--; }
    }
    if (flags.c) c.out((showName ? f.name + ':' : '') + n + '\n');
    if (flags.l && n) c.out(f.name + '\n');
    if (flags.L && !n) c.out(f.name + '\n');
  }
  return found ? 0 : 1;
});
def('sed', { group: G, summary: 'Потоковый редактор: замена и удаление строк', usage: "sed [-n] [-E] [-i] [-e СКРИПТ]… [СКРИПТ] [файл…]", desc: "Команды: s/шаблон/замена/[gip N] — замена; d — удалить; p — напечатать; q — выйти; y/abc/xyz/ — замена символов; a текст, i текст, c текст — добавить после / вставить перед / заменить строку; = — номер строки. Адреса: N, $, /рег/, N,M, /a/,/b/, N~шаг, с ! для отрицания. Команды разделяются «;». В замене & — всё совпадение, \\1…\\9 — группы.", opts: [['-n', 'печатать только по команде p'], ['-E, -r', 'расширенные регулярные выражения'], ['-i', 'изменить файл на месте'], ['-e СКРИПТ', 'добавить команду']], examples: [["sed 's/кот/пёс/g' рассказ.txt", ''], ["sed -n '2,5p' file.txt", 'строки 2–5'], ["sed -i '/^#/d' config.txt", 'удалить комментарии в файле']] }, async (c) => {
  const { flags, rest } = c.opts('nErie:s', { longs: { 'in-place': 'i', quiet: 'n' } });
  const scripts = [];
  if (flags.e) scripts.push(flags.e);
  for (let k = 0; k < c.args.length; k++) if (c.args[k] === '-e') scripts.push(c.args[k + 1]);
  if (!scripts.length) { if (!rest.length) throw new UsageError('нужен скрипт'); scripts.push(rest.shift()); }
  else for (const s of scripts) { const i = rest.indexOf(s); if (i >= 0) rest.splice(i, 1); }
  const prog = parseSed(scripts.join('\n'), !!(flags.E || flags.r));
  if (flags.i) {
    if (!rest.length) throw new UsageError('-i требует имя файла');
    for (const f of rest) { const p = c.resolve(f); await c.fs.writeText(p, runSed(prog, await c.fs.readText(p), !!flags.n)); }
    return 0;
  }
  c.out(runSed(prog, (await inputs(c, rest)).map((x) => x.text).join(''), !!flags.n));
});
function parseSed(src, ere) {
  const cmds = []; let i = 0;
  const ws = () => { while (/[ \t]/.test(src[i] || '')) i++; };
  const readRe = () => { const d = src[i++]; let s = ''; while (i < src.length && src[i] !== d) { if (src[i] === '\\' && src[i + 1] === d) { s += d; i += 2; continue; } if (src[i] === '\\') { s += src[i] + src[i + 1]; i += 2; continue; } s += src[i++]; } i++; return s; };
  const addr = () => {
    ws();
    if (src[i] === '$') { i++; return { last: true }; }
    if (/\d/.test(src[i] || '')) { let n = ''; while (/\d/.test(src[i] || '')) n += src[i++]; if (src[i] === '~') { i++; let s = ''; while (/\d/.test(src[i] || '')) s += src[i++]; return { first: +n, step: +s }; } return { line: +n }; }
    if (src[i] === '/' || src[i] === '\\') { if (src[i] === '\\') i++; return { re: toRe(readRe(), { ere }) }; }
    return null;
  };
  while (i < src.length) {
    ws(); if (src[i] === ';' || src[i] === '\n') { i++; continue; }
    if (i >= src.length) break;
    const a1 = addr(); let a2 = null;
    if (a1 && src[i] === ',') { i++; a2 = addr(); }
    ws(); let neg = false; if (src[i] === '!') { neg = true; i++; ws(); }
    const op = src[i++];
    const cmd = { a1, a2, neg, op, active: false };
    if (op === 's') {
      const d = src[i]; const pat = readRe(); const rep = (() => { let s = ''; while (i < src.length && src[i] !== d) { if (src[i] === '\\' && src[i + 1] === d) { s += d; i += 2; continue; } s += src[i++]; } i++; return s; })();
      let fl = ''; while (/[gipI0-9]/.test(src[i] || '')) fl += src[i++];
      cmd.re = toRe(pat, { ere, icase: /[iI]/.test(fl), global: fl.includes('g') }); cmd.rep = rep; cmd.print = fl.includes('p'); cmd.nth = Number(fl.replace(/\D/g, '')) || 0;
    } else if (op === 'y') { const d = src[i]; const a = readRe(); i--; const b = readRe(); cmd.map = new Map([...a].map((ch, k) => [ch, b[k]])); void d; }
    else if ('aic'.includes(op)) { ws(); if (src[i] === '\\') { i++; if (src[i] === '\n') i++; } let t = ''; while (i < src.length && src[i] !== '\n') t += src[i++]; cmd.text = unescapeC(t); }
    else if (!'dpqQ=nNhGgxlD{}'.includes(op)) throw new UsageError(`неизвестная команда sed «${op}»`);
    cmds.push(cmd);
  }
  return cmds;
}
function runSed(cmds, text, quiet) {
  const lines = splitLines(text), out = [];
  const match = (a, l, n) => a.last ? n === lines.length : a.line != null ? n === a.line : a.step != null ? (a.step ? n >= a.first && (n - a.first) % a.step === 0 : n === a.first) : a.re.test(l);
  for (let n = 1; n <= lines.length; n++) {
    let l = lines[n - 1], del = false, quit = false; const after = [];
    for (const cmd of cmds) {
      let sel = true;
      if (cmd.a1 && !cmd.a2) sel = match(cmd.a1, l, n);
      else if (cmd.a1 && cmd.a2) {
        if (!cmd.active && match(cmd.a1, l, n)) { cmd.active = true; sel = true; if (cmd.a2.line != null && cmd.a2.line <= n) cmd.active = false; }
        else if (cmd.active) { sel = true; if (match(cmd.a2, l, n) || (cmd.a2.line != null && n >= cmd.a2.line)) cmd.active = false; }
        else sel = false;
      }
      if (cmd.neg) sel = !sel;
      if (!sel) continue;
      if (cmd.op === 's') {
        let k = 0, did = false;
        const repl = (...m) => { k++; if (cmd.nth && k !== cmd.nth) return m[0]; did = true; return cmd.rep.replace(/\\(\d)|&|\\n|\\t|\\&|\\\\/g, (x, d) => d != null ? (m[+d] ?? '') : x === '&' ? m[0] : x === '\\n' ? '\n' : x === '\\t' ? '\t' : x === '\\&' ? '&' : '\\'); };
        l = l.replace(cmd.nth ? new RegExp(cmd.re.source, cmd.re.flags.includes('g') ? cmd.re.flags : cmd.re.flags + 'g') : cmd.re, repl);
        if (did && cmd.print) out.push(l);
      } else if (cmd.op === 'd') { del = true; break; }
      else if (cmd.op === 'p') out.push(l);
      else if (cmd.op === 'q') { quit = true; break; }
      else if (cmd.op === 'Q') { return joinLines(out); }
      else if (cmd.op === '=') out.push(String(n));
      else if (cmd.op === 'y') l = [...l].map((ch) => cmd.map.get(ch) ?? ch).join('');
      else if (cmd.op === 'a') after.push(cmd.text);
      else if (cmd.op === 'i') out.push(cmd.text);
      else if (cmd.op === 'c') { out.push(cmd.text); del = true; break; }
      else if (cmd.op === 'l') out.push(JSON.stringify(l).slice(1, -1) + '$');
    }
    if (!del && !quiet) out.push(l);
    out.push(...after);
    if (quit) break;
  }
  return joinLines(out);
}
def('cut', { group: G, summary: 'Вырезать столбцы или символы из строк', usage: 'cut -f СПИСОК [-d РАЗДЕЛИТЕЛЬ] [-s] | -c СПИСОК [файл…]', opts: [['-f 1,3-5', 'поля'], ['-d ,', 'разделитель полей (по умолчанию табуляция)'], ['-c 1-10', 'символы'], ['-s', 'пропускать строки без разделителя'], ['--output-delimiter=X', 'разделитель на выходе']], examples: [["cut -d: -f1 /etc/hosts", ''], ["echo 'a,b,c' | cut -d, -f2-", 'b,c']] }, async (c) => {
  const { flags, rest } = c.opts('f:d:c:b:s', { longs: { 'output-delimiter=': 'O' } });
  const spec = flags.f || flags.c || flags.b;
  if (!spec) throw new UsageError('укажите -f или -c');
  const ranges = spec.split(',').map((r) => { const m = /^(\d*)-(\d*)$/.exec(r); return m ? [m[1] ? +m[1] : 1, m[2] ? +m[2] : Infinity] : [+r, +r]; });
  const want = (k) => ranges.some(([a, b]) => k >= a && k <= b);
  const d = flags.d ?? '\t', od = flags.O ?? d;
  const lines = splitLines((await inputs(c, rest)).map((x) => x.text).join(''));
  c.out(joinLines(lines.flatMap((l) => {
    if (!flags.f) return [[...l].filter((_, k) => want(k + 1)).join('')];
    if (!l.includes(d)) return flags.s ? [] : [l];
    return [l.split(d).filter((_, k) => want(k + 1)).join(od)];
  })));
});
function trSet(s) {
  s = unescapeC(s)
    .replace(/\[:alpha:\]/g, 'a-zA-Zа-яА-ЯёЁ').replace(/\[:digit:\]/g, '0-9').replace(/\[:upper:\]/g, 'A-ZА-ЯЁ').replace(/\[:lower:\]/g, 'a-zа-яё')
    .replace(/\[:space:\]/g, ' \t\n\r\f\v').replace(/\[:alnum:\]/g, 'a-zA-Z0-9а-яА-ЯёЁ').replace(/\[:punct:\]/g, '!-/:-@[-`{-~');
  const out = []; const ch = [...s];
  for (let k = 0; k < ch.length; k++) {
    if (ch[k + 1] === '-' && ch[k + 2] !== undefined) { const a = ch[k].codePointAt(0), b = ch[k + 2].codePointAt(0); for (let x = a; x <= b; x++) out.push(String.fromCodePoint(x)); k += 2; }
    else out.push(ch[k]);
  }
  return out;
}
def('tr', { group: G, summary: 'Заменить или удалить символы', usage: 'tr [-d] [-s] [-c] НАБОР1 [НАБОР2]', opts: [['-d', 'удалить символы из НАБОР1'], ['-s', 'сжать повторы'], ['-c', 'дополнение НАБОР1']], desc: 'Наборы: диапазоны a-z и классы [:upper:] [:lower:] [:digit:] [:space:] [:alpha:] [:alnum:] [:punct:].', examples: [["echo hello | tr a-z A-Z", 'HELLO'], ["tr -d '\\r' < win.txt > unix.txt", '']] }, (c) => {
  const { flags, rest } = c.opts('dsc');
  if (!rest.length) throw new UsageError('нужен набор символов');
  let text = c.stdin;
  const s1 = new Set(trSet(rest[0])); const inS1 = (x) => s1.has(x) !== !!flags.c;
  if (flags.d) text = [...text].filter((x) => !inS1(x)).join('');
  else if (rest[1] != null) {
    const a = trSet(rest[0]), b = trSet(rest[1]);
    const map = new Map(a.map((x, k) => [x, b[Math.min(k, b.length - 1)]]));
    text = [...text].map((x) => (flags.c ? (s1.has(x) ? x : b[b.length - 1]) : map.get(x) ?? x)).join('');
  }
  if (flags.s) { const sq = new Set(rest[1] != null ? trSet(rest[1]) : [...s1]); let o = '', prev = ''; for (const x of text) { if (x === prev && sq.has(x)) continue; o += x; prev = x; } text = o; }
  c.out(text);
});
const humanNum = (s) => { const m = /^\s*([\d.]+)\s*([KMGTP]?)i?B?/i.exec(s); return m ? parseFloat(m[1]) * 1024 ** ' KMGTP'.indexOf((m[2] || ' ').toUpperCase()) : 0; };
def('sort', { group: G, summary: 'Сортировать строки', usage: 'sort [-rnhufbV] [-k N] [-t РАЗД] [-o файл] [файл…]', opts: [['-r', 'в обратном порядке'], ['-n', 'как числа'], ['-h', 'как размеры (2K, 1G)'], ['-V', 'как номера версий'], ['-u', 'убрать повторы'], ['-f', 'без учёта регистра'], ['-k N', 'по полю N'], ['-t X', 'разделитель полей'], ['-o файл', 'записать результат в файл'], ['-R', 'в случайном порядке']], examples: [['du -h * | sort -h', ''], ['sort -t, -k2 -n data.csv', '']] }, async (c) => {
  const { flags, rest } = c.opts('rnhufbVk:t:o:Rc');
  let lines = splitLines((await inputs(c, rest)).map((x) => x.text).join(''));
  const key = (l) => { if (!flags.k) return flags.b ? l.trimStart() : l; const [f, f2] = flags.k.split(','); const parts = flags.t ? l.split(flags.t) : l.trim().split(/\s+/); const a = parseInt(f) - 1; return parts.slice(a, f2 ? parseInt(f2) : undefined).join(flags.t || ' '); };
  const coll = new Intl.Collator('ru', { numeric: !!flags.V, sensitivity: flags.f ? 'base' : 'variant' });
  const cmp = flags.n ? (a, b) => (parseFloat(key(a)) || 0) - (parseFloat(key(b)) || 0) : flags.h ? (a, b) => humanNum(key(a)) - humanNum(key(b)) : (a, b) => coll.compare(key(a), key(b));
  if (flags.R) { for (let k = lines.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [lines[k], lines[j]] = [lines[j], lines[k]]; } }
  else lines.sort((a, b) => cmp(a, b) * (flags.r ? -1 : 1));
  if (flags.c) { const sorted = lines.every((l, k) => !k || cmp(lines[k - 1], l) <= 0); return sorted ? 0 : 1; }
  if (flags.u) lines = lines.filter((l, k) => !k || cmp(lines[k - 1], l) !== 0);
  if (flags.o) { await c.fs.writeText(c.resolve(flags.o), joinLines(lines)); return 0; }
  c.out(joinLines(lines));
});
def('uniq', { group: G, summary: 'Убрать соседние повторяющиеся строки', usage: 'uniq [-c] [-d] [-u] [-i] [файл]', opts: [['-c', 'показать количество повторов'], ['-d', 'только повторяющиеся'], ['-u', 'только уникальные'], ['-i', 'без учёта регистра']], examples: [['sort words.txt | uniq -c | sort -rn | head', 'самые частые строки']] }, async (c) => {
  const { flags, rest } = c.opts('cdui');
  const lines = splitLines((await inputs(c, rest)).map((x) => x.text).join(''));
  const groups = [];
  for (const l of lines) { const last = groups[groups.length - 1]; if (last && (flags.i ? last.l.toLowerCase() === l.toLowerCase() : last.l === l)) last.n++; else groups.push({ l, n: 1 }); }
  c.out(joinLines(groups.filter((g) => (!flags.d || g.n > 1) && (!flags.u || g.n === 1)).map((g) => (flags.c ? String(g.n).padStart(7) + ' ' : '') + g.l)));
});
def('nl', { group: G, summary: 'Пронумеровать строки', usage: 'nl [-ba] [файл…]', opts: [['-ba', 'нумеровать и пустые строки']] }, async (c) => {
  const { flags, rest } = c.opts('b:w:s:');
  let k = 0; const w = Number(flags.w || 6);
  c.out(joinLines(splitLines((await inputs(c, rest)).map((x) => x.text).join('')).map((l) => (!l && flags.b !== 'a' ? '' : String(++k).padStart(w) + (flags.s ?? '\t') + l))));
});
def('fold', { group: G, summary: 'Переносить длинные строки', usage: 'fold [-w ширина] [-s] [файл…]', opts: [['-w N', 'ширина (по умолчанию 80)'], ['-s', 'переносить по пробелам']] }, async (c) => {
  const { flags, rest } = c.opts('w:sb', { numeric: true });
  const w = flags.num || Number(flags.w || 80);
  const out = [];
  for (const l of splitLines((await inputs(c, rest)).map((x) => x.text).join(''))) {
    let s = l;
    while ([...s].length > w) { let cut = w; if (flags.s) { const sp = s.lastIndexOf(' ', w); if (sp > 0) cut = sp + 1; } out.push(s.slice(0, cut)); s = s.slice(cut); }
    out.push(s);
  }
  c.out(joinLines(out));
});
def('fmt', { group: G, summary: 'Переформатировать абзацы по ширине', usage: 'fmt [-w ширина] [файл…]' }, async (c) => {
  const { flags, rest } = c.opts('w:', { numeric: true });
  const w = flags.num || Number(flags.w || 75);
  const text = (await inputs(c, rest)).map((x) => x.text).join('');
  c.out(text.split(/\n\s*\n/).map((p) => { const words = p.split(/\s+/).filter(Boolean); const lines = []; let cur = ''; for (const x of words) { if (cur && (cur + ' ' + x).length > w) { lines.push(cur); cur = x; } else cur = cur ? cur + ' ' + x : x; } if (cur) lines.push(cur); return lines.join('\n'); }).join('\n\n') + '\n');
});
def('expand', { group: G, summary: 'Заменить табуляции пробелами', usage: 'expand [-t N] [файл…]' }, async (c) => {
  const { flags, rest } = c.opts('t:'); const t = Number(flags.t || 8);
  c.out(joinLines(splitLines((await inputs(c, rest)).map((x) => x.text).join('')).map((l) => { let o = ''; for (const ch of l) o += ch === '\t' ? ' '.repeat(t - (o.length % t)) : ch; return o; })));
});
def('paste', { group: G, summary: 'Склеить файлы построчно', usage: 'paste [-d РАЗД] [-s] файл…', opts: [['-d X', 'разделитель (по умолчанию табуляция)'], ['-s', 'склеить строки каждого файла в одну']] }, async (c) => {
  const { flags, rest } = c.opts('d:s');
  const d = unescapeC(flags.d ?? '\t');
  const cols = (await inputs(c, rest)).map((x) => splitLines(x.text));
  if (flags.s) { c.out(joinLines(cols.map((l) => l.join(d)))); return; }
  const n = Math.max(0, ...cols.map((l) => l.length));
  c.out(joinLines(Array.from({ length: n }, (_, k) => cols.map((l) => l[k] ?? '').join(d))));
});
def('comm', { group: G, summary: 'Сравнить два отсортированных файла', usage: 'comm [-123] файл1 файл2', desc: 'Три столбца: только в первом, только во втором, в обоих.' }, async (c) => {
  const { flags, rest } = c.opts('123');
  if (rest.length !== 2) throw new UsageError('нужны два файла');
  const [a, b] = (await inputs(c, rest)).map((x) => splitLines(x.text));
  let i = 0, j = 0; const out = [];
  const col = (k, l) => { if (flags[k + 1]) return; const indent = [0, 1, 2].slice(0, k).filter((x) => !flags[x + 1]).length; out.push('\t'.repeat(indent) + l); };
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i] < b[j])) col(0, a[i++]);
    else if (i >= a.length || b[j] < a[i]) col(1, b[j++]);
    else { col(2, a[i]); i++; j++; }
  }
  c.out(joinLines(out));
});
def('column', { group: G, summary: 'Выровнять текст по столбцам', usage: 'column [-t] [-s РАЗД] [-o РАЗД] [файл…]', opts: [['-t', 'таблица: выровнять поля'], ['-s X', 'разделитель входных полей'], ['-o X', 'разделитель выходных полей']], examples: [['cat data.csv | column -t -s,', '']] }, async (c) => {
  const { flags, rest } = c.opts('ts:o:N:');
  const lines = splitLines((await inputs(c, rest)).map((x) => x.text).join(''));
  if (!flags.t) { const w = Math.max(...lines.map((l) => l.length), 1) + 2; const per = Math.max(1, Math.floor(80 / w)); const rows = []; for (let k = 0; k < lines.length; k += per) rows.push(lines.slice(k, k + per).map((l) => l.padEnd(w)).join('').trimEnd()); c.out(joinLines(rows)); return; }
  const rows = lines.map((l) => (flags.s ? l.split(new RegExp(`[${flags.s.replace(/[\]\\^-]/g, '\\$&')}]`)) : l.trim().split(/\s+/)));
  if (flags.N) rows.unshift(flags.N.split(','));
  const widths = []; rows.forEach((r) => r.forEach((x, k) => { widths[k] = Math.max(widths[k] || 0, [...x].length); }));
  c.out(joinLines(rows.map((r) => r.map((x, k) => (k === r.length - 1 ? x : x + ' '.repeat(widths[k] - [...x].length))).join(flags.o ?? '  '))));
});
def('seq', { group: G, summary: 'Последовательность чисел', usage: 'seq [-s РАЗД] [-w] [первое [шаг]] последнее', opts: [['-s X', 'разделитель'], ['-w', 'выравнивать нулями']], examples: [['seq 5', '1..5'], ['seq 0 5 100', ''], ['for i in $(seq 3); do echo $i; done', '']] }, (c) => {
  const { flags, rest } = c.opts('s:wf:');
  const n = rest.map(Number);
  if (!n.length || n.some(isNaN)) throw new UsageError('нужны числа');
  const [a, st, b] = n.length === 1 ? [1, 1, n[0]] : n.length === 2 ? [n[0], 1, n[1]] : n;
  if (!st) throw new UsageError('шаг не может быть нулём');
  const dec = Math.max(...rest.map((x) => (x.split('.')[1] || '').length));
  const out = []; for (let x = a; st > 0 ? x <= b + 1e-9 : x >= b - 1e-9; x += st) { out.push(x.toFixed(dec)); if (out.length > 1e6) break; }
  const w = flags.w ? Math.max(...out.map((x) => x.length)) : 0;
  c.out(out.map((x) => (w ? x.padStart(w, '0') : x)).join(unescapeC(flags.s ?? '\n')) + '\n');
});
def('yes', { group: G, summary: 'Повторять строку', usage: 'yes [строка]', limit: 'Бесконечный вывод ограничен 10 000 строками: конвейеры в Nimbus передают текст целиком.' }, (c) => c.out((c.args.join(' ') || 'y') + '\n'.repeat(1) + ((c.args.join(' ') || 'y') + '\n').repeat(9999)));
def('shuf', { group: G, summary: 'Перемешать строки', usage: 'shuf [-n N] [-e слова…] [-i A-B] [файл]', opts: [['-n N', 'выбрать N строк'], ['-e', 'перемешать аргументы'], ['-i A-B', 'перемешать числа из диапазона']], examples: [['shuf -n 1 -e орёл решка', 'подбросить монету']] }, async (c) => {
  const { flags, rest } = c.opts('n:ei:r');
  let l = flags.e ? rest : flags.i ? (() => { const [a, b] = flags.i.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, k) => String(a + k)); })() : splitLines((await inputs(c, rest)).map((x) => x.text).join(''));
  const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  if (flags.r) { l = Array.from({ length: Number(flags.n || 1) }, () => l[rnd(l.length)]); }
  else { l = [...l]; for (let k = l.length - 1; k > 0; k--) { const j = rnd(k + 1); [l[k], l[j]] = [l[j], l[k]]; } if (flags.n) l = l.slice(0, Number(flags.n)); }
  c.out(joinLines(l));
});
def('tee', { group: G, summary: 'Вывести и одновременно записать в файл', usage: 'tee [-a] файл…', opts: [['-a', 'дописать, а не перезаписать']], examples: [['ls | tee list.txt | wc -l', '']] }, async (c) => {
  const { flags, rest } = c.opts('a');
  const t = c.stdin;
  for (const f of rest) { const p = c.resolve(f); const prev = flags.a ? await c.fs.readText(p).catch(() => '') : ''; await c.fs.writeText(p, prev + t); }
  c.out(t);
});
def('xargs', { group: G, summary: 'Выполнить команду для каждой строки ввода', usage: 'xargs [-n N] [-I СТРОКА] [-0] [-t] команда [арг…]', opts: [['-n N', 'не больше N аргументов на запуск'], ['-I {}', 'подставлять каждую строку вместо {}'], ['-0', 'разделитель — нулевой символ'], ['-d X', 'разделитель'], ['-t', 'печатать команды перед запуском']], examples: [['find . -name "*.tmp" | xargs rm', ''], ['ls *.txt | xargs -I {} cp {} backup/', '']] }, async (c) => {
  const { flags, rest } = c.opts('n:I:0d:tr', { stopAtFirst: true });
  const input = c.stdin;
  const items = flags.I ? splitLines(input) : (flags[0] ? input.split('\0') : flags.d ? input.split(unescapeC(flags.d)) : input.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((x) => x.replace(/^(["'])(.*)\1$/, '$2')).filter((x) => x !== '');
  const cmd = rest.length ? rest : ['echo'];
  if (!items.length && flags.r) return 0;
  const batches = flags.I ? items.map((x) => cmd.map((a) => a.split(flags.I).join(x))) : (() => { const n = Number(flags.n || items.length || 1); const b = []; for (let k = 0; k < Math.max(items.length, 1); k += n) b.push([...cmd, ...items.slice(k, k + n)]); return b; })();
  let st = 0;
  for (const words of batches) { c.check(); if (flags.t) c.err(words.join(' ') + '\n'); const r = await c.sh.call(words, { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); if (r) st = 123; }
  return st;
});
def('lower', { group: G, summary: 'Перевести текст в нижний регистр', usage: 'lower [текст…]' }, (c) => c.out((c.args.length ? c.args.join(' ') + '\n' : c.stdin).toLowerCase()));
def('upper', { group: G, summary: 'Перевести текст в верхний регистр', usage: 'upper [текст…]' }, (c) => c.out((c.args.length ? c.args.join(' ') + '\n' : c.stdin).toUpperCase()));
def('strings', { group: G, summary: 'Найти читаемые строки в двоичном файле', usage: 'strings [-n длина] файл' }, async (c) => {
  const { flags, rest } = c.opts('n:', { numeric: true }); const min = flags.num || Number(flags.n || 4);
  for (const f of rest) { const b = new Uint8Array(await (await c.fs.read(c.resolve(f))).arrayBuffer()); let cur = ''; for (const x of b) { if (x >= 32 && x < 127) cur += String.fromCharCode(x); else { if (cur.length >= min) c.out(cur + '\n'); cur = ''; } } if (cur.length >= min) c.out(cur + '\n'); }
});
def('diff', { group: G, summary: 'Сравнить два текстовых файла', usage: 'diff [-u] [-i] [-w] [-q] файл1 файл2', opts: [['-u', 'единый формат (+/-)'], ['-i', 'без учёта регистра'], ['-w', 'без учёта пробелов'], ['-q', 'только сказать, различаются ли']], desc: 'Код возврата: 0 — одинаковые, 1 — различаются.' }, async (c) => {
  const { flags, rest } = c.opts('uiwqyB');
  if (rest.length !== 2) throw new UsageError('нужны два файла');
  const [A, Bf] = await inputs(c, rest);
  const a = splitLines(A.text), b = splitLines(Bf.text);
  const norm = (l) => { if (flags.i) l = l.toLowerCase(); if (flags.w) l = l.replace(/\s+/g, ''); return l; };
  const ops = diffLines(a.map(norm), b.map(norm));
  if (!ops.some((o) => o.t !== '=')) return 0;
  if (flags.q) { c.out(`Файлы ${A.name} и ${Bf.name} различаются\n`); return 1; }
  if (flags.u) {
    c.out(c.color('1', `--- ${A.name}\n+++ ${Bf.name}\n`));
    for (const h of hunks(ops, 3)) {
      c.out(c.color('36', `@@ -${h.a + 1},${h.al} +${h.b + 1},${h.bl} @@`) + '\n');
      for (const o of h.ops) c.out(o.t === '=' ? ' ' + a[o.i] + '\n' : o.t === '-' ? c.color('31', '-' + a[o.i]) + '\n' : c.color('32', '+' + b[o.j]) + '\n');
    }
    return 1;
  }
  for (const h of hunks(ops, 0)) {
    const dels = h.ops.filter((o) => o.t === '-'), adds = h.ops.filter((o) => o.t === '+');
    const r = (s, n) => (n > 1 ? `${s + 1},${s + n}` : `${s + (n ? 1 : 0)}`);
    c.out(`${r(h.a, dels.length)}${dels.length && adds.length ? 'c' : dels.length ? 'd' : 'a'}${r(h.b, adds.length)}\n`);
    for (const o of dels) c.out(c.color('31', '< ' + a[o.i]) + '\n');
    if (dels.length && adds.length) c.out('---\n');
    for (const o of adds) c.out(c.color('32', '> ' + b[o.j]) + '\n');
  }
  return 1;
});
export function diffLines(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4e6) { // too big for LCS table: fall back to a line-by-line comparison
    const ops = []; for (let k = 0; k < Math.max(n, m); k++) { if (a[k] === b[k]) ops.push({ t: '=', i: k, j: k }); else { if (k < n) ops.push({ t: '-', i: k }); if (k < m) ops.push({ t: '+', j: k }); } } return ops;
  }
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) { if (a[i] === b[j]) ops.push({ t: '=', i: i++, j: j++ }); else if (L[i + 1][j] >= L[i][j + 1]) ops.push({ t: '-', i: i++ }); else ops.push({ t: '+', j: j++ }); }
  while (i < n) ops.push({ t: '-', i: i++ }); while (j < m) ops.push({ t: '+', j: j++ });
  return ops;
}
function hunks(ops, ctx) {
  const out = []; let cur = null, ai = 0, bi = 0, lastChange = -1e9;
  ops.forEach((o, k) => {
    const change = o.t !== '=';
    if (change) {
      if (!cur || k - lastChange > ctx * 2 + 1) { if (cur) out.push(cur); const back = ops.slice(Math.max(0, k - ctx), k).filter((x) => x.t === '='); cur = { a: ai - back.length, b: bi - back.length, ops: [...back] }; }
      cur.ops.push(o); lastChange = k;
    } else if (cur && k - lastChange <= ctx) cur.ops.push(o);
    if (o.t !== '+') ai++; if (o.t !== '-') bi++;
  });
  if (cur) out.push(cur);
  for (const h of out) { h.al = h.ops.filter((o) => o.t !== '+').length; h.bl = h.ops.filter((o) => o.t !== '-').length; }
  return out;
}
def('cmp', { group: G, summary: 'Побайтово сравнить два файла', usage: 'cmp [-s] файл1 файл2' }, async (c) => {
  const { flags, rest } = c.opts('sl');
  if (rest.length !== 2) throw new UsageError('нужны два файла');
  const [x, y] = await Promise.all(rest.map(async (f) => new Uint8Array(await (await c.fs.read(c.resolve(f))).arrayBuffer())));
  for (let k = 0, line = 1; k < Math.max(x.length, y.length); k++) {
    if (x[k] === 10) line++;
    if (x[k] !== y[k]) { if (!flags.s) c.out(k >= x.length || k >= y.length ? `cmp: конец файла ${k >= x.length ? rest[0] : rest[1]}\n` : `${rest[0]} ${rest[1]} различаются: байт ${k + 1}, строка ${line}\n`); return 1; }
  }
  return 0;
});
def('jq', { group: G, summary: 'Выбрать данные из JSON', usage: "jq [-r] [-c] ФИЛЬТР [файл]", desc: 'Поддерживаемое подмножество jq: . .поле .a.b .[N] .[] .поле[] ."ключ", конвейер |, keys, values, length, type, to_entries, from_entries, sort, reverse, unique, first, last, min, max, add, map(ФИЛЬТР), select(ФИЛЬТР ОП значение) с == != > < >= <=, has("k"), tostring, tonumber, ascii_downcase, ascii_upcase.', opts: [['-r', 'строки без кавычек'], ['-c', 'компактный вывод']], examples: [["cat package.json | jq .name", ''], ["jq '.items[] | select(.done == false) | .title' todo.json", '']], limit: 'Реализовано подмножество языка jq; переменные, функции пользователя и reduce не поддерживаются.' }, async (c) => {
  const { flags, rest } = c.opts('rcSsn');
  const filter = rest.shift() ?? '.';
  const text = (await inputs(c, rest)).map((x) => x.text).join('');
  let data;
  if (flags.n) data = null;
  else { try { data = JSON.parse(text); } catch (e) { throw new Error(`входные данные — не JSON: ${e.message}`); } }
  for (const v of jqRun(filter.trim(), [data])) c.out((flags.r && typeof v === 'string' ? v : JSON.stringify(v, null, flags.c ? 0 : 2)) + '\n');
});
export function jqRun(f, inputs) {
  const parts = splitTop(f, '|');
  if (parts.length > 1) return parts.reduce((vals, p) => jqRun(p.trim(), vals), inputs);
  if (f.includes(',') && splitTop(f, ',').length > 1) return inputs.flatMap((v) => splitTop(f, ',').flatMap((p) => jqRun(p.trim(), [v])));
  return inputs.flatMap((v) => jqOne(f, v));
}
function splitTop(s, sep) { const out = []; let d = 0, q = false, last = 0; for (let k = 0; k < s.length; k++) { const ch = s[k]; if (ch === '"' && s[k - 1] !== '\\') q = !q; if (q) continue; if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--; else if (ch === sep && d === 0) { out.push(s.slice(last, k)); last = k + 1; } } out.push(s.slice(last)); return out; }
function jqOne(f, v) {
  if (f === '.' || f === '') return [v];
  let m;
  if ((m = /^(map|select|sort_by|group_by|has|map_values|any|all)\((.*)\)$/s.exec(f))) {
    const [, fn, arg] = m;
    if (fn === 'map') return [asArr(v).flatMap((x) => jqRun(arg, [x]))];
    if (fn === 'map_values') return [Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jqRun(arg, [x])[0]]))];
    if (fn === 'has') return [Object.prototype.hasOwnProperty.call(v ?? {}, JSON.parse(arg))];
    if (fn === 'sort_by') return [[...asArr(v)].sort((a, b) => cmpJ(jqRun(arg, [a])[0], jqRun(arg, [b])[0]))];
    if (fn === 'any') return [asArr(v).some((x) => truthy(jqRun(arg, [x])[0]))];
    if (fn === 'all') return [asArr(v).every((x) => truthy(jqRun(arg, [x])[0]))];
    if (fn === 'group_by') { const g = new Map(); for (const x of asArr(v)) { const k = JSON.stringify(jqRun(arg, [x])[0]); g.set(k, [...(g.get(k) || []), x]); } return [[...g.values()]]; }
    return truthy(jqCond(arg, v)) ? [v] : [];
  }
  const simple = { keys: () => Object.keys(v ?? {}).sort(), values: () => Object.values(v ?? {}), length: () => (v == null ? 0 : typeof v === 'object' ? Object.keys(v).length : String(v).length), type: () => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v), to_entries: () => Object.entries(v).map(([key, value]) => ({ key, value })), from_entries: () => Object.fromEntries(v.map((e) => [e.key ?? e.name, e.value])), sort: () => [...v].sort(cmpJ), reverse: () => (typeof v === 'string' ? [...v].reverse().join('') : [...v].reverse()), unique: () => [...new Map(v.map((x) => [JSON.stringify(x), x])).values()].sort(cmpJ), first: () => v[0], last: () => v[v.length - 1], min: () => [...v].sort(cmpJ)[0], max: () => [...v].sort(cmpJ).pop(), add: () => v.reduce((a, b) => (a == null ? b : typeof a === 'string' || typeof a === 'number' ? a + b : Array.isArray(a) ? a.concat(b) : { ...a, ...b }), null), tostring: () => (typeof v === 'string' ? v : JSON.stringify(v)), tonumber: () => Number(v), ascii_downcase: () => String(v).toLowerCase(), ascii_upcase: () => String(v).toUpperCase(), not: () => !truthy(v), empty: () => undefined, flatten: () => v.flat(Infinity), floor: () => Math.floor(v), tojson: () => JSON.stringify(v), fromjson: () => JSON.parse(v) };
  if (simple[f]) { const r = simple[f](); return r === undefined && f === 'empty' ? [] : [r]; }
  if (/^(".*"|-?\d+(\.\d+)?|true|false|null)$/.test(f)) return [JSON.parse(f)];
  if (f.startsWith('[') && f.endsWith(']') && !f.startsWith('[.')) return [jqRun(f.slice(1, -1), [v])];
  if (/^[.\[]/.test(f)) return jqPath(f, v);
  throw new UsageError(`jq: неизвестный фильтр «${f}»`);
}
function jqPath(f, v) {
  let vals = [v];
  const re = /\.?\[\]|\.?\[(-?\d+)?:(-?\d+)?\]|\.?\[(-?\d+)\]|\.?\["([^"]+)"\]|\."([^"]+)"|\.([A-Za-z_$][\w$]*)|\./gy;
  let m; let pos = 0;
  while (pos < f.length) {
    re.lastIndex = pos; m = re.exec(f);
    if (!m) throw new UsageError(`jq: не понимаю «${f.slice(pos)}»`);
    pos = re.lastIndex;
    const opt = f[pos] === '?'; if (opt) pos++;
    const t = m[0];
    if (t === '.') continue;
    if (t.endsWith('[]')) { vals = vals.flatMap((x) => (x && typeof x === 'object' ? Object.values(x) : opt ? [] : (() => { throw new UsageError('jq: нельзя перебрать ' + typeOf(x)); })())); continue; }
    if (m[1] !== undefined || m[2] !== undefined || /\[:|:\]/.test(t)) { vals = vals.map((x) => x?.slice(m[1] ? +m[1] : 0, m[2] ? +m[2] : undefined)); continue; }
    if (m[3] !== undefined) { vals = vals.map((x) => (Array.isArray(x) ? x.at(+m[3]) ?? null : null)); continue; }
    const key = m[4] ?? m[5] ?? m[6];
    vals = vals.map((x) => (x && typeof x === 'object' ? x[key] ?? null : x == null ? null : opt ? null : (() => { throw new UsageError(`jq: у ${typeOf(x)} нет поля «${key}»`); })()));
  }
  return vals;
}
function jqCond(expr, v) {
  const m = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(expr);
  if (!m) return jqRun(expr, [v])[0];
  const a = jqRun(m[1].trim(), [v])[0], b = jqRun(m[3].trim(), [v])[0];
  switch (m[2]) { case '==': return JSON.stringify(a) === JSON.stringify(b); case '!=': return JSON.stringify(a) !== JSON.stringify(b); case '>': return a > b; case '<': return a < b; case '>=': return a >= b; case '<=': return a <= b; }
}
const truthy = (x) => x !== false && x != null;
const asArr = (v) => (Array.isArray(v) ? v : Object.values(v ?? {}));
const typeOf = (x) => (x === null ? 'null' : Array.isArray(x) ? 'массива' : typeof x === 'object' ? 'объекта' : typeof x === 'string' ? 'строки' : 'числа');
const cmpJ = (a, b) => (typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a < typeof b ? -1 : 1);
def('json', { group: G, summary: 'Проверить и красиво оформить JSON', usage: 'json [-c] [файл]', opts: [['-c', 'компактно в одну строку']] }, async (c) => {
  const { flags, rest } = c.opts('c');
  const t = (await inputs(c, rest)).map((x) => x.text).join('');
  let v; try { v = JSON.parse(t); } catch (e) { c.err(`json: ошибка: ${e.message}\n`); return 1; }
  c.out(JSON.stringify(v, null, flags.c ? 0 : 2) + '\n');
});
def('csv', { group: G, summary: 'Показать CSV как таблицу', usage: 'csv [-d РАЗД] [файл]', desc: 'Учитывает кавычки и запятые внутри полей.' }, async (c) => {
  const { flags, rest } = c.opts('d:');
  const rows = parseCsv((await inputs(c, rest)).map((x) => x.text).join(''), flags.d || ',');
  const widths = []; rows.forEach((r) => r.forEach((x, k) => { widths[k] = Math.min(40, Math.max(widths[k] || 0, x.length)); }));
  rows.forEach((r, i) => { c.out(r.map((x, k) => (x.length > 40 ? x.slice(0, 39) + '…' : x).padEnd(widths[k])).join(' │ ') + '\n'); if (!i) c.out(widths.map((w) => '─'.repeat(w)).join('─┼─') + '\n'); });
});
export function parseCsv(text, d = ',') {
  const rows = []; let row = [], f = '', q = false;
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (q) { if (ch === '"' && text[k + 1] === '"') { f += '"'; k++; } else if (ch === '"') q = false; else f += ch; continue; }
    if (ch === '"') q = true; else if (ch === d) { row.push(f); f = ''; } else if (ch === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (ch !== '\r') f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
def('base64', { group: 'archive', summary: 'Кодировать или декодировать Base64', usage: 'base64 [-d] [-w N] [файл]', opts: [['-d', 'декодировать'], ['-w N', 'переносить строки через N символов (0 — без переносов)']] }, async (c) => {
  const { flags, rest } = c.opts('dw:i');
  if (flags.d) { const s = (rest.length ? await c.fs.readText(c.resolve(rest[0])) : c.stdin).replace(/\s+/g, ''); let bin; try { bin = atob(s); } catch { throw new Error('неверные данные Base64'); } c.out(new TextDecoder().decode(Uint8Array.from(bin, (x) => x.charCodeAt(0)))); return; }
  const bytes = rest.length ? new Uint8Array(await (await c.fs.read(c.resolve(rest[0]))).arrayBuffer()) : new TextEncoder().encode(c.stdin);
  let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  const b = btoa(s); const w = Number(flags.w ?? 76);
  c.out((w ? b.match(new RegExp(`.{1,${w}}`, 'g'))?.join('\n') ?? '' : b) + '\n');
});
def('xxd', { group: 'archive', aliases: ['hexdump'], summary: 'Шестнадцатеричный дамп файла', usage: 'xxd [-l N] [-s N] [-p] [файл]', opts: [['-l N', 'не больше N байт'], ['-s N', 'начать со смещения N'], ['-p', 'только шестнадцатеричные цифры']] }, async (c) => {
  const { flags, rest } = c.opts('l:s:pC');
  let b = rest.length ? new Uint8Array(await (await c.fs.read(c.resolve(rest[0]))).arrayBuffer()) : new TextEncoder().encode(c.stdin);
  const off = Number(flags.s || 0); b = b.subarray(off, flags.l ? off + Number(flags.l) : undefined);
  if (b.length > 1 << 20 && !flags.l) { c.err('xxd: файл больше 1 МБ, показан первый мегабайт (используйте -l / -s)\n'); b = b.subarray(0, 1 << 20); }
  const hex = (x) => x.toString(16).padStart(2, '0');
  if (flags.p) { c.out((Array.from(b, hex).join('').match(/.{1,60}/g) || []).join('\n') + '\n'); return; }
  for (let k = 0; k < b.length; k += 16) { c.check(); const row = b.subarray(k, k + 16); c.out(`${(k + off).toString(16).padStart(8, '0')}: ${Array.from(row, hex).join('').replace(/(.{4})/g, '$1 ').padEnd(40)} ${Array.from(row, (x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('')}\n`); }
});
async function hashCmd(c, algo) {
  const { flags, rest } = c.opts('c');
  const { sha } = await import('../util.js');
  if (flags.c) {
    let bad = 0;
    for (const l of splitLines((await inputs(c, rest)).map((x) => x.text).join(''))) { const m = /^([0-9a-f]+)\s+\*?(.+)$/.exec(l); if (!m) continue; const h = await sha(algo, await c.fs.read(c.resolve(m[2]))); const ok = h === m[1]; if (!ok) bad++; c.out(`${m[2]}: ${ok ? 'ОК' : 'НЕ СОВПАДАЕТ'}\n`); }
    return bad ? 1 : 0;
  }
  if (!rest.length) { c.out(`${await sha(algo, c.stdin)}  -\n`); return; }
  for (const f of rest) c.out(`${await sha(algo, await c.fs.read(c.resolve(f)))}  ${f}\n`);
}
def('sha256sum', { group: 'security', summary: 'Контрольная сумма SHA-256', usage: 'sha256sum [-c] [файл…]', opts: [['-c', 'проверить суммы из файла']], examples: [['sha256sum installer.zip', '']] }, (c) => hashCmd(c, 'SHA-256'));
def('sha1sum', { group: 'security', summary: 'Контрольная сумма SHA-1', usage: 'sha1sum [-c] [файл…]' }, (c) => hashCmd(c, 'SHA-1'));
def('sha512sum', { group: 'security', summary: 'Контрольная сумма SHA-512', usage: 'sha512sum [-c] [файл…]' }, (c) => hashCmd(c, 'SHA-512'));
def('md5sum', { group: 'security', summary: 'MD5 недоступен — используйте SHA-256', usage: 'md5sum файл…', limit: 'Браузер не предоставляет MD5 (устаревший и небезопасный алгоритм). Ближайшая замена — sha256sum.' }, (c) => { c.err('md5sum: MD5 не поддерживается браузером. Используйте sha256sum — он надёжнее.\n'); return 1; });
def('cksum', { group: 'security', summary: 'CRC32 и размер файла', usage: 'cksum [файл…]' }, async (c) => {
  const { crc32 } = await import('../archive.js');
  for (const f of c.args.length ? c.args : ['-']) { const b = f === '-' ? new TextEncoder().encode(c.stdin) : new Uint8Array(await (await c.fs.read(c.resolve(f))).arrayBuffer()); c.out(`${crc32(b)} ${b.length}${f === '-' ? '' : ' ' + f}\n`); }
});
def('urlencode', { group: G, summary: 'Закодировать текст для URL', usage: 'urlencode [-d] текст…', opts: [['-d', 'декодировать']] }, (c) => { const { flags, rest } = c.opts('d'); const s = rest.length ? rest.join(' ') : c.stdin.replace(/\n$/, ''); c.out((flags.d ? decodeURIComponent(s) : encodeURIComponent(s)) + '\n'); });
def('htmlescape', { group: G, summary: 'Экранировать HTML-символы', usage: 'htmlescape [текст…]' }, (c) => c.out((c.args.length ? c.args.join(' ') + '\n' : c.stdin).replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]))));
def('wordfreq', { group: G, summary: 'Частота слов в тексте', usage: 'wordfreq [-n N] [файл…]' }, async (c) => {
  const { flags, rest } = c.opts('n:'); const m = new Map();
  for (const w of ((await inputs(c, rest)).map((x) => x.text).join('').toLowerCase().match(/[\p{L}\p{N}'-]+/gu) || [])) m.set(w, (m.get(w) || 0) + 1);
  [...m].sort((a, b) => b[1] - a[1]).slice(0, Number(flags.n || 20)).forEach(([w, n]) => c.out(`${String(n).padStart(6)} ${w}\n`));
});
def('trim', { group: G, summary: 'Убрать пробелы в начале и конце строк', usage: 'trim [файл…]' }, async (c) => c.out(joinLines(splitLines((await inputs(c, c.args)).map((x) => x.text).join('')).map((l) => l.trim()))));
def('dos2unix', { group: G, summary: 'Перевести переводы строк Windows (CRLF) в Unix (LF)', usage: 'dos2unix файл…' }, async (c) => { for (const f of c.args) { const p = c.resolve(f); await c.fs.writeText(p, (await c.fs.readText(p)).replace(/\r\n/g, '\n')); c.err(`dos2unix: ${f} преобразован\n`); } });
def('unix2dos', { group: G, summary: 'Перевести переводы строк Unix (LF) в Windows (CRLF)', usage: 'unix2dos файл…' }, async (c) => { for (const f of c.args) { const p = c.resolve(f); await c.fs.writeText(p, (await c.fs.readText(p)).replace(/\r?\n/g, '\r\n')); } });
def('awk', { group: G, summary: 'Язык обработки текстовых таблиц', usage: "awk [-F РАЗД] [-v имя=значение] 'программа' [файл…]", desc: 'Программа — правила «шаблон { действие }», BEGIN и END. Поля: $0, $1…$NF; переменные NR, NF, FS, OFS, ORS, FILENAME. Операторы: print, printf, if/else, while, for, for (k in массив), next, exit, delete. Функции: length, substr, index, split, sub, gsub, match, sprintf, tolower, toupper, int, sqrt, rand.', opts: [['-F X', 'разделитель полей'], ['-v имя=знач', 'задать переменную']], examples: [["awk '{print $1}' file.txt", 'первый столбец'], ["awk -F, '$3 > 100 {s += $3} END {print s}' data.csv", 'сумма'], ["ls -l | awk 'NR>1 {print $5, $9}'", '']] }, async (c) => {
  const { flags, rest } = c.opts('F:v:f:');
  const { runAwk } = await import('./awk.js');
  const vars = {}; for (let k = 0; k < c.args.length; k++) if (c.args[k] === '-v') { const [a, ...b] = c.args[k + 1].split('='); vars[a] = b.join('='); }
  let prog = flags.f ? await c.fs.readText(c.resolve(flags.f)) : rest.shift();
  if (prog == null) throw new UsageError('нужна программа');
  const files = rest.filter((x) => !/^[A-Za-z_]\w*=/.test(x));
  for (const x of rest.filter((y) => /^[A-Za-z_]\w*=/.test(y))) { const [a, ...b] = x.split('='); vars[a] = b.join('='); }
  const ins = await inputs(c, files);
  return runAwk(prog, ins, { FS: flags.F != null ? unescapeC(flags.F === 't' ? '\t' : flags.F) : ' ', vars, out: c.out, writeFile: async (p, t, app) => { const path = c.resolve(p); const prev = app ? await c.fs.readText(path).catch(() => '') : ''; await c.fs.writeText(path, prev + t); } });
});
export { splitLines, joinLines };
