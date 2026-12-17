// Command registry for nsh. Every command carries its own manual page, so `man`, `help`, `apropos`
// and Tab completion always match what the command really does.
export const COMMANDS = new Map();
export const GROUPS = {
  files: 'Файлы и папки', text: 'Обработка текста', shell: 'Оболочка и сценарии', system: 'Система и процессы',
  apps: 'Приложения и окна', net: 'Сеть', security: 'Безопасность и пользователи', archive: 'Архивы и данные',
  dev: 'Разработка и утилиты', fun: 'Прочее',
};

export class UsageError extends Error { constructor(msg) { super(msg); this.usage = true; } }

/**
 * def(name, { group, summary, usage, desc, opts: [['-x', 'что делает']], examples: [['cmd', 'пояснение']], aliases, limit }, run)
 * run(c) gets the command context; returns an exit status (default 0).
 */
export function def(name, meta, run) {
  const cmd = { name, group: 'dev', opts: [], examples: [], ...meta, run };
  COMMANDS.set(name, cmd);
  for (const a of meta.aliases || []) COMMANDS.set(a, { ...cmd, aliasOf: name });
  return cmd;
}

// getopts-style parser. spec: 'abn:' (letters, ':' = takes a value). longs: { 'long-name': 'a' | 'long-name=' }.
// Numbers like -5 are kept when numeric is true (head -5). Unknown options throw UsageError.
export function getopts(args, spec = '', { longs = {}, numeric = false, stopAtFirst = false } = {}) {
  const flags = {}, rest = [];
  const takes = (ch) => spec.includes(ch + ':');
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { rest.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--') && a.length > 2) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      const m = longs[k] ?? longs[k + '='];
      if (m == null) throw new UsageError(`неизвестный параметр --${k}`);
      const needs = (k + '=') in longs || takes(m);
      if (needs) { const val = v ?? args[++i]; if (val == null) throw new UsageError(`параметру --${k} нужно значение`); flags[m] = val; }
      else flags[m] = true;
      continue;
    }
    if (numeric && /^-\d+$/.test(a)) { flags.num = Number(a.slice(1)); continue; }
    if (a.startsWith('-') && a.length > 1 && (!/^-\d/.test(a) || spec.includes(a[1]))) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (!spec.includes(ch)) throw new UsageError(`неизвестный параметр -${ch}`);
        if (takes(ch)) { const val = a.slice(j + 1) || args[++i]; if (val == null) throw new UsageError(`параметру -${ch} нужно значение`); flags[ch] = val; break; }
        flags[ch] = (flags[ch] === true || typeof flags[ch] === 'number') ? (flags[ch] === true ? 2 : flags[ch] + 1) : true;
      }
      continue;
    }
    rest.push(a);
    if (stopAtFirst) { rest.push(...args.slice(i + 1)); break; }
  }
  return { flags, rest };
}

// Edit distance, for "did you mean" suggestions.
export function lev(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
export function suggest(word, names, max = 3) {
  return [...new Set(names)].map((n) => [n, lev(word, n)]).filter(([, d]) => d <= Math.max(1, Math.floor(word.length / 3))).sort((a, b) => a[1] - b[1]).slice(0, max).map(([n]) => n);
}

// Manual page as plain text (ANSI bold for headings when colored).
export function manPage(cmd, { color = true } = {}) {
  const B = (s) => (color ? `\x1b[1m${s}\x1b[0m` : s);
  const out = [];
  out.push(B('НАЗВАНИЕ'), `    ${cmd.name}${cmd.aliases?.length ? ', ' + cmd.aliases.join(', ') : ''} — ${cmd.summary}`, '');
  out.push(B('СИНТАКСИС'), ...String(cmd.usage || cmd.name).split('\n').map((l) => '    ' + l), '');
  if (cmd.desc) out.push(B('ОПИСАНИЕ'), ...wrap(cmd.desc, 76).map((l) => '    ' + l), '');
  if (cmd.opts?.length) { out.push(B('ПАРАМЕТРЫ')); for (const [o, d] of cmd.opts) out.push(`    ${o.padEnd(18)} ${d}`); out.push(''); }
  if (cmd.examples?.length) { out.push(B('ПРИМЕРЫ')); for (const [e, d] of cmd.examples) out.push(`    $ ${e}`, ...(d ? [`      ${d}`] : [])); out.push(''); }
  if (cmd.limit) out.push(B('ОГРАНИЧЕНИЯ'), ...wrap(cmd.limit, 76).map((l) => '    ' + l), '');
  out.push(B('РАЗДЕЛ'), `    ${GROUPS[cmd.group] || cmd.group}`);
  return out.join('\n');
}
export function wrap(text, width) {
  const res = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) { if ((line + ' ' + w).trim().length > width) { res.push(line.trim()); line = w; } else line += ' ' + w; }
    res.push(line.trim());
  }
  return res;
}
