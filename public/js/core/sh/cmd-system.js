// System, apps, windows, users & security, network and developer commands. They call the same
// services as the graphical apps; where a browser cannot do something, the command says so and
// names the closest thing that works.
import { def, UsageError, COMMANDS, GROUPS, manPage, getopts, suggest } from './registry.js';
import { BUILTINS, BUILTIN_DOCS } from './shell.js';
import { sys } from '../sys.js';
import { humanSize, duration, sleep } from '../util.js';
import { findApp, grid } from './cmd-files.js';
import { sprintf, splitLines } from './cmd-text.js';

const conf = async (c, q) => /^(y|yes|д|да)$/i.test(((await c.readLine(`${q} [y/N] `)) || '').trim());
export const allDocs = () => { const m = new Map(); for (const [k, v] of COMMANDS) if (!v.aliasOf) m.set(k, v); for (const [k, v] of Object.entries(BUILTIN_DOCS)) if (!m.has(k) && !v.aliases.includes(k)) m.set(k, v); return m; };
export const docOf = (n) => { const c = COMMANDS.get(n); if (c) return COMMANDS.get(c.aliasOf || n); return BUILTIN_DOCS[n] || null; };

// ---------------------------------------------------------------- help system
export const TOPICS = {
  nsh: { name: 'nsh', summary: 'The Nimbus command shell', group: 'shell', usage: 'command [arguments] [| command] [> file]', desc: `The syntax is close to bash:
• Quotes: "…" expands $variables, '…' does not, \\ escapes a character.
• Variables: name=value, $name, \${name:-default}, \${#name}, \${name%pattern}, \${name/old/new}, \${name^^}. Special: $? $# $@ $1…$9 $$ $! $RANDOM $SECONDS.
• Substitution: $(command), \`command\`, $((expression)), {a,b,c}, {1..10}, ~, *, ?, [abc].
• Pipelines and lists: a | b, a && b, a || b, a ; b, a & (background), ! a.
• Redirections: > >> < 2> 2>&1 &> <<< and here-documents <<EOF.
• Conditions: if/elif/else/fi, case … in … esac, test / [ ] / [[ ]].
• Loops: for x in …; do …; done, while/until, break, continue.
• Functions: name() { …; }, local, return. Aliases: alias.
• Scripts: .nsh (or .sh) files. Run with ./script.nsh, nsh script.nsh or source script.nsh. ~/.nshrc runs at sign-in.
• Special files: /dev/null, /dev/clipboard (the clipboard), /dev/stdout, /dev/stderr.
Keys: Tab completes, ↑↓ history, Ctrl+R searches history, Ctrl+C interrupts, Ctrl+L clears the screen, Ctrl+A/E start/end of line, Ctrl+U/K delete to start/end, Ctrl+W deletes a word.`, limit: 'Pipelines pass the whole text after each command finishes, not as a stream. Arrays, trap, getopts and POSIX job control (fg/bg with signals) are not supported.' },
  nimbus: { name: 'nimbus', summary: 'How Nimbus works and what Terminal can do', group: 'system', usage: 'man nimbus', desc: "Nimbus is an operating environment that runs in the browser. Files are stored in this browser's IndexedDB (on the server in server mode). Terminal manages the same files, apps, settings, users and services as the graphical interface: the commands settings, apps, ps, kill, systemctl, shield, sudo, open. Anything that needs real hardware (Wi‑Fi, Bluetooth, the OS kernel, sockets) is not available to a browser: such commands say so plainly and suggest the closest alternative." },
  terminal: { name: 'terminal', summary: 'The Terminal window: keys and features', group: 'shell', usage: 'man terminal', desc: `Input and editing:
• Enter runs the command; an unfinished command (an open quote, if without fi, \\ at the end) continues on the next line with the > prompt.
• Tab completes a command, path, $variable, option (-x), app name or settings key; with several matches it lists them.
• ↑ ↓ history; Ctrl+R searches history (Ctrl+R again for earlier matches, Enter runs, Esc cancels).
• !! the last command, !n command number n, !-2 the one before last, !text the last one starting with text, !$ the last argument, ^old^new fixes the last command.
• Ctrl+C interrupts (or clears the line), Ctrl+D exits on an empty line, Ctrl+L clears the screen, Ctrl+A/E go to start/end, Ctrl+U/K delete to start/end, Ctrl+W deletes a word, Ctrl+Y pastes what was deleted.
• Pasting several lines runs them one by one.
Window: ⌘T (Ctrl+Shift+T) new tab, ⌘N new window, ⌘K clears the scrollback, ⌘+ / ⌘− / ⌘0 font size, ⌘1…9 switch to a tab. Theme, cursor, font and prompt are in the View menu and in Settings (command: settings list terminal).
On iPad there is a key bar at the bottom: esc, tab, ctrl (tap it, then a letter, for example ctrl then c), arrows and symbols missing from the on-screen keyboard.
The prompt is set by the terminal.prompt setting or the PS1 variable: \\u user, \\h computer, \\w folder, \\W its name, \\$ $ or # under sudo, \\t time, \\n new line, \\e[…m color.`, limit: 'Full-screen programs (vim, less, mc) are not supported: files open in the text editor (edit file), and long output scrolls.' },
};
def('man', { group: 'shell', aliases: ['info'], summary: 'Manual page for a command', usage: 'man command\nman nsh — shell syntax\nman nimbus — how the system works', examples: [['man grep', ''], ['man nsh', '']] }, (c) => {
  const n = c.args.find((a) => !/^-|^\d$/.test(a));
  if (!n) throw new UsageError('which page? For example: man ls. List of commands: help');
  const d = TOPICS[n] || docOf(n);
  if (!d) { const s = suggest(n, [...allDocs().keys()]); c.err(`man: no manual entry for “${n}”${s.length ? `. Maybe: ${s.join(', ')}` : ''}. Search: apropos ${n}\n`); return 1; }
  c.out(manPage(d, { color: c.tty }) + (d.builtin ? '\n    (shell builtin)\n' : '\n'));
});
def('commands', { group: 'shell', summary: 'All commands by section', usage: 'commands [section]' }, (c) => {
  const docs = allDocs();
  const want = c.args[0];
  c.out(c.color('1', `Nimbus Terminal — ${docs.size} commands. Details: man <command>, syntax: man nsh, search: apropos <word>`) + '\n');
  for (const [g, title] of Object.entries(GROUPS)) {
    if (want && g !== want && !title.toLowerCase().includes(want.toLowerCase())) continue;
    const list = [...docs.values()].filter((d) => d.group === g).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) continue;
    c.out('\n' + c.color('1;34', title) + c.color('2', ` (${list.length})`) + '\n');
    if (want) for (const d of list) c.out(`  ${d.name.padEnd(14)} ${d.summary}\n`);
    else c.out(grid(list.map((d) => '  ' + d.name), c.ui?.cols?.() || 80));
  }
});
def('apropos', { group: 'shell', aliases: ['whatis'], summary: 'Find a command by its description', usage: 'apropos word', examples: [['apropos archive', ''], ['whatis grep', 'short description']] }, (c) => {
  if (!c.args.length) throw new UsageError('what to search for?');
  if (c.name === 'whatis') { for (const n of c.args) { const d = docOf(n); c.out(d ? `${n} — ${d.summary}\n` : `${n}: nothing found\n`); } return; }
  const q = c.args.join(' ').toLowerCase();
  const hits = [...allDocs().values()].filter((d) => (d.name + ' ' + d.summary + ' ' + (d.desc || '')).toLowerCase().includes(q));
  for (const d of hits) c.out(`${c.color('1', d.name.padEnd(14))} ${d.summary}\n`);
  if (!hits.length) { c.err(`apropos: nothing found for “${q}”\n`); return 1; }
});
def('tldr', { group: 'shell', summary: 'Short usage examples for a command', usage: 'tldr command' }, (c) => {
  const d = docOf(c.args[0] || '');
  if (!d) throw new UsageError('command name required');
  c.out(c.color('1', d.name) + ' — ' + d.summary + '\n\n');
  for (const [e, x] of d.examples || []) c.out(`${x ? c.color('2', '• ' + x) + '\n' : ''}  ${c.color('32', e)}\n`);
  if (!d.examples?.length) c.out(`  ${d.usage}\n`);
});
def('clear', { group: 'shell', aliases: ['cls', 'reset'], summary: 'Clear the terminal screen', usage: 'clear' }, (c) => { c.ui?.clear?.(); });
def('env', { group: 'shell', aliases: ['printenv'], summary: 'Environment variables', usage: 'env [NAME=value… command]\nprintenv [NAME]' }, async (c) => {
  const set = []; let k = 0;
  for (; k < c.args.length && /^[A-Za-z_]\w*=/.test(c.args[k]); k++) set.push(c.args[k]);
  if (c.args[k] && c.name === 'env') { const sh = c.sh.child(); for (const a of set) { const [n, ...v] = a.split('='); sh.set(n, v.join('='), { exp: true }); } return sh.call(c.args.slice(k), { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); }
  if (c.name === 'printenv' && c.args[0]) { const v = c.env[c.args[0]]; if (v == null) return 1; c.out(v + '\n'); return; }
  for (const [n, v] of Object.entries(c.env).sort()) c.out(`${n}=${v}\n`);
});
def('sleep', { group: 'shell', summary: 'Wait', usage: 'sleep seconds[s|m|h]', examples: [['sleep 5 && say done', '']] }, async (c) => {
  const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(c.args[0] || '');
  if (!m) throw new UsageError('time required, for example 5, 1.5, 2m');
  await c.sleep(Number(m[1]) * { '': 1000, s: 1000, m: 60000, h: 3600000 }[m[2]]);
});
def('nsh', { group: 'shell', aliases: ['sh', 'bash', 'zsh'], summary: 'Run a script or command in a new shell', usage: 'nsh [-c command] [script [arg…]]', examples: [['nsh backup.nsh', ''], ['nsh -c "echo $((2+2))"', '']] }, async (c) => {
  if (c.args[0] === '-c') return c.sh.child().run(c.args.slice(1).join(' '), { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
  if (!c.args[0]) { c.err(`${c.name}: you are already in the nsh shell. Help: man nsh\n`); return 0; }
  return c.sh.runScript(c.resolve(c.args[0]), c.args.slice(1), { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
});
def('watch', { group: 'shell', summary: 'Repeat a command and show its output', usage: 'watch [-n seconds] command', desc: 'Updates the output in place until you press Ctrl+C.', examples: [['watch -n 2 ps', '']] }, async (c) => {
  const { flags, rest } = c.opts('n:t', { stopAtFirst: true });
  if (!rest.length) throw new UsageError('command required');
  const every = Number(flags.n || 2) * 1000;
  for (;;) {
    const out = await c.capture(rest.join(' '));
    const head = flags.t ? '' : `Every ${every / 1000} s: ${rest.join(' ')}    ${new Date().toLocaleTimeString('en-US')}\n\n`;
    if (c.ui?.live) c.ui.live(head + out); else c.out(head + out);
    await c.sleep(every);
  }
});
def('repeat', { group: 'shell', summary: 'Run a command N times', usage: 'repeat N command' }, async (c) => {
  const [n, ...cmd] = c.args; let st = 0;
  for (let k = 0; k < Number(n); k++) { c.check(); st = await c.sh.call(cmd, { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); }
  return st;
});
def('timeout', { group: 'shell', summary: 'Stop a command if it runs too long', usage: 'timeout seconds command' }, async (c) => {
  const [s, ...cmd] = c.args;
  const ctrl = new AbortController();
  c.signal?.addEventListener('abort', () => ctrl.abort());
  const t = setTimeout(() => ctrl.abort(), Number(s) * 1000);
  try { return await c.sh.call(cmd, { out: c.out, err: c.err, tty: c.tty, signal: ctrl.signal }); }
  catch (e) { if (ctrl.signal.aborted && !c.signal?.aborted) { c.err(`timeout: time is up (${s} s)\n`); return 124; } throw e; }
  finally { clearTimeout(t); }
});

// ---------------------------------------------------------------- date & time
const fmtDate = (d, f, utc) => {
  const g = (k) => (utc ? d['getUTC' + k]() : d['get' + k]());
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return f.replace(/%([YmdHMSjaAbBeyZsFTRDuVpIn%])/g, (_, k) => ({ Y: g('FullYear'), y: p(g('FullYear') % 100), m: p(g('Month') + 1), d: p(g('Date')), e: String(g('Date')).padStart(2), H: p(g('Hours')), I: p(g('Hours') % 12 || 12), p: g('Hours') < 12 ? 'AM' : 'PM', M: p(g('Minutes')), S: p(g('Seconds')), j: p(Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5), 3), a: days[g('Day')].slice(0, 3), A: days[g('Day')], b: months[g('Month')].slice(0, 3), B: months[g('Month')], Z: utc ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone, s: Math.floor(d / 1000), F: `${g('FullYear')}-${p(g('Month') + 1)}-${p(g('Date'))}`, T: `${p(g('Hours'))}:${p(g('Minutes'))}:${p(g('Seconds'))}`, R: `${p(g('Hours'))}:${p(g('Minutes'))}`, D: `${p(g('Month') + 1)}/${p(g('Date'))}/${p(g('FullYear') % 100)}`, u: g('Day') || 7, V: p(isoWeek(d)), n: '\n', '%': '%' }[k]));
};
const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
def('date', { group: 'system', summary: 'Current date and time', usage: 'date [-u] [-d DATE] [+FORMAT]', opts: [['-u', 'in UTC'], ['-d DATE', 'show the given date (ISO, “@seconds”)'], ['-I', 'ISO 8601 format'], ['+FORMAT', '%Y %m %d %H %M %S %A %B %j %V %s %F %T %Z…']], examples: [['date +%F', '2026-12-17'], ['date -d @0', 'start of the Unix epoch']], limit: "The device sets the system time; a browser can't change it. The Nimbus time zone is set in Settings → Date & Time." }, (c) => {
  const { flags, rest } = c.opts('ud:IR');
  const d = flags.d ? (flags.d.startsWith('@') ? new Date(Number(flags.d.slice(1)) * 1000) : new Date(flags.d)) : new Date();
  if (isNaN(d)) throw new UsageError(`invalid date “${flags.d}”`);
  if (rest[0]?.startsWith('+')) { c.out(fmtDate(d, rest[0].slice(1), flags.u) + '\n'); return; }
  if (flags.I) { c.out(d.toISOString().slice(0, 10) + '\n'); return; }
  if (flags.R) { c.out(d.toUTCString() + '\n'); return; }
  const tz = sys.settings?.get?.('time.zone');
  c.out(d.toLocaleString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: flags.u ? 'UTC' : tz && tz !== 'auto' ? tz : undefined, timeZoneName: 'short' }) + '\n');
});
def('cal', { group: 'system', aliases: ['ncal'], summary: 'Calendar for a month or a year', usage: 'cal [-3] [[month] year]' }, (c) => {
  const { flags, rest } = c.opts('3ym');
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  if (rest.length === 1) { y = Number(rest[0]); m = null; } else if (rest.length === 2) { m = Number(rest[0]) - 1; y = Number(rest[1]); }
  const month = (yy, mm) => {
    const title = new Date(yy, mm, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const lines = [title.padStart(Math.floor((20 + title.length) / 2)).padEnd(20), 'Mo Tu We Th Fr Sa Su'];
    const first = (new Date(yy, mm, 1).getDay() + 6) % 7, days = new Date(yy, mm + 1, 0).getDate();
    let l = '   '.repeat(first);
    for (let d = 1; d <= days; d++) {
      const s = String(d).padStart(2);
      l += (yy === now.getFullYear() && mm === now.getMonth() && d === now.getDate() && c.tty ? `\x1b[7m${s}\x1b[0m` : s) + ' ';
      if ((first + d) % 7 === 0) { lines.push(l.trimEnd()); l = ''; }
    }
    if (l) lines.push(l.trimEnd());
    while (lines.length < 8) lines.push('');
    return lines;
  };
  const side = (blocks) => { const out = []; for (let k = 0; k < 8; k++) out.push(blocks.map((b) => b[k].padEnd(20 + (b[k].includes('\x1b') ? 8 : 0))).join('   ').trimEnd()); return out.join('\n').trimEnd() + '\n'; };
  if (m == null) { for (let q = 0; q < 12; q += 3) c.out(side([0, 1, 2].map((k) => month(y, q + k))) + '\n'); return; }
  if (flags[3]) { c.out(side([-1, 0, 1].map((k) => { const d = new Date(y, m + k, 1); return month(d.getFullYear(), d.getMonth()); }))); return; }
  c.out(month(y, m).join('\n').trimEnd() + '\n');
});
def('uptime', { group: 'system', summary: 'How long the system has been running, and its load', usage: 'uptime' }, (c) => {
  const up = performance.now();
  c.out(`${new Date().toLocaleTimeString('en-US')}  up ${duration(up)},  user: ${sys.users.current?.name || '—'},  load: ${Math.round(sys.proc.load.cpu || 0)}%  ${sys.proc.load.fps || 0} fps\n`);
});

// ---------------------------------------------------------------- who am I
def('whoami', { group: 'security', summary: 'Name of the current user', usage: 'whoami' }, (c) => c.out((c.env.SUDO_USER ? 'root' : sys.users.current?.name || 'root') + '\n'));
def('id', { group: 'security', summary: 'User, role and rights', usage: 'id [user]' }, (c) => {
  const u = c.args[0] ? sys.users.get(c.args[0]) : sys.users.current;
  if (!u) throw new Error(`${c.args[0]}: no such user`);
  const role = sys.users.raw(u.name)?.role || 'standard';
  c.out(`uid=${u.name} (${u.fullName}) role=${role}${role === 'admin' ? ' groups=admin,staff' : ' groups=staff'}${u.name === sys.users.current?.name && sys.users.isElevated() ? ' (elevated with sudo)' : ''}\n`);
});
def('groups', { group: 'security', summary: 'Groups of a user', usage: 'groups [user]' }, (c) => { const u = sys.users.raw(c.args[0] || sys.users.current?.name); c.out((u?.role === 'admin' ? 'admin staff' : 'staff') + '\n'); });
def('users', { group: 'security', summary: 'Accounts on this computer', usage: 'users [-l]' }, (c) => {
  const list = sys.users.list();
  if (!c.args.includes('-l')) { c.out(list.map((u) => u.name).join(' ') + '\n'); return; }
  for (const u of list) c.out(`${u.name.padEnd(14)} ${u.fullName.padEnd(22)} ${(u.role === 'admin' ? 'administrator' : u.role === 'guest' ? 'guest' : 'standard').padEnd(14)} ${u.disabled ? 'disabled' : ''}${u.lastLogin ? 'signed in ' + new Date(u.lastLogin).toLocaleString('en-US') : ''}\n`);
});
def('who', { group: 'security', aliases: ['w'], summary: 'Who is signed in now', usage: 'who' }, (c) => { const u = sys.users.current; c.out(`${u?.name || 'root'}  console  ${new Date(Date.now() - performance.now()).toLocaleString('en-US')}\n`); });
def('last', { group: 'security', aliases: ['faillog'], summary: 'Log of sign-ins and failed attempts', usage: 'last [-n N]' }, async (c) => {
  const { flags } = c.opts('n:');
  const h = (await sys.kv.get('auth.history', [])).slice(-Number(flags.n || 20)).reverse();
  if (!h.length) c.out('The sign-in log is empty\n');
  for (const e of h) c.out(`${(e.user || '').padEnd(12)} ${new Date(e.t).toLocaleString('en-US').padEnd(22)} ${e.ok ? c.color('32', 'success') : c.color('31', 'wrong password')}${e.kind ? ' · ' + e.kind : ''}\n`);
});
def('sudo', { group: 'security', summary: 'Run a command with administrator rights', usage: 'sudo [-k] [-v] command [arg…]', desc: 'Asks for an administrator password; once entered, the rights last a few minutes (as in macOS). The password is checked by the same system as the sign-in screen, including brute-force protection.', opts: [['-k', 'drop elevated rights'], ['-v', 'only enter the password']], examples: [['sudo chown anna Shared.txt', ''], ['sudo -k', '']] }, async (c) => {
  const { flags, rest } = c.opts('kvs', { stopAtFirst: true });
  if (flags.k) { sys.users.dropElevation(); return 0; }
  if (!sys.users.isElevated()) {
    const me = sys.users.current;
    const admin = sys.users.isAdmin() ? me.name : sys.users.admins()[0]?.name;
    if (!admin) throw new Error('there is no administrator on this system');
    for (let tries = 0; tries < 3; tries++) {
      const pw = await c.readLine(`[sudo] password ${admin === me.name ? 'for ' + admin : 'of administrator ' + admin}: `, { secret: true });
      if (pw == null) return 1;
      const r = await sys.users.elevate(pw, admin).catch((e) => ({ ok: false, error: e }));
      if (r === true || r?.ok) break;
      c.err(r?.error?.code === 'ELOCKED' || r?.lockedMs ? 'sudo: sign-in is temporarily locked after failed attempts\n' : 'Wrong password, try again.\n');
      if (r?.lockedMs || tries === 2) { c.err('sudo: 3 incorrect password attempts\n'); return 1; }
    }
    if (!sys.users.isElevated()) return 1;
  }
  if (flags.v || !rest.length) return 0;
  sys.log.notice('sudo', `${sys.users.current?.name}: ${rest.join(' ')}`);
  const sh = c.sh.child();
  sh.set('SUDO_USER', sys.users.current?.name || '', { exp: true }); sh.set('USER', 'root', { exp: true });
  return sh.call(rest, { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
});
def('su', { group: 'security', summary: 'Switch user', usage: 'su [user]', desc: 'Opens the sign-in screen for another user; the current session is kept.' }, () => { sys.shell.lock('switch'); });
def('passwd', { group: 'security', summary: 'Change a password', usage: 'passwd [user]' }, async (c) => {
  const name = c.args[0] || sys.users.current.name;
  const self = name === sys.users.current.name;
  const cur = self ? await c.readLine('Current password: ', { secret: true }) : null;
  if (self && cur == null) return 1;
  const a = await c.readLine('New password: ', { secret: true });
  const b = await c.readLine('Repeat the new password: ', { secret: true });
  if (a == null || a !== b) { c.err("passwd: the passwords don't match\n"); return 1; }
  const { passwordStrength } = await import('../users.js');
  const s = passwordStrength(a);
  if (s.score < 2) c.err(`passwd: weak password${s.hint ? ' — ' + s.hint : ''}\n`);
  await (self ? sys.users.setPassword(name, a, cur) : sys.users.withAdmin(() => sys.users.setPassword(name, a), 'changing the password of user ' + name));
  c.out('Password changed\n');
});
def('useradd', { group: 'security', aliases: ['adduser'], summary: 'Create a user', usage: 'useradd [-a] [-n "Full Name"] login', opts: [['-a', 'administrator'], ['-g', 'guest'], ['-n NAME', 'full name']] }, async (c) => {
  const { flags, rest } = c.opts('agn:');
  const name = rest[0]; if (!name) throw new UsageError('login required');
  const pw = await c.readLine(`Password for ${name}: `, { secret: true });
  if (!pw) return 1;
  if ((await c.readLine('Repeat the password: ', { secret: true })) !== pw) { c.err("useradd: the passwords don't match\n"); return 1; }
  await sys.users.withAdmin(() => sys.users.create({ name, fullName: flags.n || name, password: pw, role: flags.a ? 'admin' : flags.g ? 'guest' : 'standard' }), 'creating a user');
  c.out(`Created user ${name}\n`);
});
def('userdel', { group: 'security', summary: 'Delete a user', usage: 'userdel [-k] login', opts: [['-k', 'keep the home folder']] }, async (c) => {
  const { flags, rest } = c.opts('kr');
  if (!rest[0]) throw new UsageError('login required');
  if (!(await conf(c, `Delete user ${rest[0]}${flags.k ? '' : ' along with their files'}?`))) return 1;
  await sys.users.withAdmin(() => sys.users.remove(rest[0], { deleteHome: !flags.k }), 'deleting a user');
});
def('usermod', { group: 'security', summary: "Change a user's role or name", usage: 'usermod [-r admin|standard|guest] [-n "Name"] [-L|-U] login', opts: [['-r ROLE', 'role'], ['-n NAME', 'full name'], ['-L / -U', 'disable / enable the account']] }, async (c) => {
  const { flags, rest } = c.opts('r:n:LU');
  const patch = {}; if (flags.r) patch.role = flags.r; if (flags.n) patch.fullName = flags.n; if (flags.L) patch.disabled = true; if (flags.U) patch.disabled = false;
  await sys.users.withAdmin(() => sys.users.update(rest[0], patch), 'changing a user');
});
def('lock', { group: 'security', aliases: ['lockscreen'], summary: 'Lock the screen', usage: 'lock' }, () => { sys.shell.lock(); });
def('logout', { group: 'security', summary: 'Log out of the account', usage: 'logout' }, () => { sys.shell.logout(); });

// ---------------------------------------------------------------- Shield antivirus
def('shield', { group: 'security', aliases: ['scan', 'av'], summary: 'Shield antivirus: file scans and quarantine', usage: 'shield scan [path…]\nshield quarantine\nshield restore ID\nshield delete ID\nshield status', desc: 'Checks against a signature database (SHA-256), by content (macros, scripts, double extensions, executables disguised as documents) and inside archives. Suspicious files are quarantined when saved.', examples: [['shield scan ~/Downloads', ''], ['shield quarantine', '']] }, async (c) => {
  let [sub, ...a] = c.args;
  if (c.name === 'scan') { a = c.args; sub = 'scan'; }
  sub = sub || 'status';
  if (sub === 'status') {
    const { ENGINE_VERSION, KNOWN_BAD } = await import('../../scanner.js');
    c.out(`Shield ${ENGINE_VERSION} · signatures: ${KNOWN_BAD.size} · real-time protection: ${sys.fs.realtime() ? c.color('32', 'on') : c.color('31', 'off')} · in quarantine: ${(await sys.fs.quarantine()).length}\n`);
    return;
  }
  if (sub === 'quarantine' || sub === 'q') { const q = await sys.fs.quarantine(); if (!q.length) c.out('Quarantine is empty\n'); for (const x of q) c.out(`${String(x.id).slice(0, 8)}  ${new Date(x.t || x.date || Date.now()).toLocaleString('en-US')}  ${x.path}  ${c.color('31', (x.threats || []).map((t) => t.name).join(', '))}\n`); return; }
  if (sub === 'restore' || sub === 'delete') {
    const q = await sys.fs.quarantine(); const it = q.find((x) => String(x.id).startsWith(a[0] || '-'));
    if (!it) throw new Error(`${a[0]}: no such quarantine entry`);
    if (sub === 'restore') { if (!(await conf(c, `The file was found to be dangerous (${(it.threats || []).map((t) => t.name).join(', ')}). Restore it anyway?`))) return 1; c.out(`Restored: ${await sys.fs.restoreQuarantined(it.id)}\n`); }
    else { await sys.fs.purgeQuarantined(it.id); c.out('Deleted permanently\n'); }
    return;
  }
  if (sub !== 'scan') throw new UsageError(`unknown subcommand ${sub}`);
  const { scan } = await import('../../scanner.js');
  let files = 0, bad = 0;
  for (const t of a.length ? a : ['~']) {
    const p = c.resolve(t); const st = await sys.fs.stat(p);
    const list = st.type === 'dir' ? (await sys.fs.walk(p, { hidden: true })).filter((e) => e.type === 'file') : [st];
    for (const e of list) {
      c.check();
      const blob = await sys.fs.read(e.path).catch(() => null); if (!blob) continue;
      const bytes = new Uint8Array(await (blob.size > 32 << 20 ? new Blob([blob.slice(0, 16 << 20), blob.slice(-16 << 20)]) : blob).arrayBuffer());
      const r = await scan(bytes, e.name, { size: blob.size });
      files++;
      if (r.verdict !== 'clean') { bad++; c.out(`${r.verdict === 'malicious' ? c.color('1;31', 'THREAT') : c.color('33', 'suspicious')}  ${e.path}\n${r.threats.map((x) => `        ${x.name}: ${x.detail}`).join('\n')}\n`); }
    }
  }
  c.out(`\nFiles scanned: ${files}, threats found: ${bad}\n`);
  sys.log.notice('shield', `Scan from Terminal: ${files} files, threats: ${bad}`);
  return bad ? 1 : 0;
});
def('perms', { group: 'security', summary: 'App permissions', usage: 'perms [app]\nperms set app permission granted|denied|ask', examples: [['perms browser', ''], ['perms set notes notifications denied', '']] }, async (c) => {
  const { PERMS } = await import('../perms.js');
  if (c.args[0] === 'set') { const [, app, perm, state] = c.args; if (!PERMS[perm]) throw new UsageError(`unknown permission. Available: ${Object.keys(PERMS).join(', ')}`); await sys.perms.set(findApp(app) || app, perm, state); return; }
  const apps = c.args[0] ? [sys.apps.get(findApp(c.args[0]))].filter(Boolean) : sys.apps.all();
  for (const a of apps) { const row = Object.keys(PERMS).map((p) => [p, sys.perms.status(a.id, p)]).filter(([, s]) => s && s !== 'unset' && s !== 'ask'); if (row.length || c.args[0]) c.out(`${c.color('1', a.name)}: ${row.map(([p, s]) => `${PERMS[p].name || p}=${s === 'granted' ? c.color('32', 'yes') : c.color('31', 'no')}`).join(', ') || 'no decisions'}\n`); }
});

// ---------------------------------------------------------------- system info
def('hostname', { group: 'system', summary: 'Computer name', usage: 'hostname [new-name]' }, async (c) => { if (c.args[0]) { await sys.users.withAdmin(() => sys.settings.set('system.hostname', c.args[0]), 'changing the computer name'); return; } c.out((sys.settings.get('system.hostname') || 'nimbus') + '\n'); });
def('uname', { group: 'system', summary: 'System information', usage: 'uname [-a] [-s] [-r] [-m] [-n]' }, (c) => {
  const { flags } = c.opts('asrmnvop');
  const ua = navigator.userAgent;
  const parts = { s: 'Nimbus', n: sys.settings.get('system.hostname') || 'nimbus', r: sys.version, v: `build ${sys.build} (${sys.mode === 'server' ? 'server' : 'local'})`, m: /arm|aarch64|iPad|iPhone|Mac/.test(ua) && navigator.maxTouchPoints > 1 ? 'arm64' : /x86_64|Win64|x64|amd64/i.test(ua) ? 'x86_64' : 'unknown', o: 'Nimbus/Web' };
  const keys = flags.a ? ['s', 'n', 'r', 'v', 'm', 'o'] : Object.keys(parts).filter((k) => flags[k]);
  c.out((keys.length ? keys : ['s']).map((k) => parts[k]).join(' ') + '\n');
});
def('arch', { group: 'system', summary: 'Architecture', usage: 'arch' }, (c) => c.sh.call(['uname', '-m'], c));
def('nproc', { group: 'system', summary: 'Number of CPU cores', usage: 'nproc' }, (c) => c.out((navigator.hardwareConcurrency || 1) + '\n'));
def('free', { group: 'system', summary: 'Memory', usage: 'free [-h]', limit: 'The browser reports only the approximate device memory (navigator.deviceMemory) and, in Chrome, the JavaScript heap size. Safari reports none of this.' }, (c) => {
  const h = c.args.includes('-h');
  const f = (n) => (n == null ? 'n/a' : h ? humanSize(n) : String(Math.round(n / 1024)));
  const dev = navigator.deviceMemory ? navigator.deviceMemory * 2 ** 30 : null, m = performance.memory;
  c.out(`${''.padEnd(12)}${'total'.padStart(12)}${'used'.padStart(12)}${'free'.padStart(12)}\n`);
  c.out(`${'Device:'.padEnd(12)}${f(dev).padStart(12)}${'n/a'.padStart(12)}${'n/a'.padStart(12)}\n`);
  c.out(`${'Nimbus JS:'.padEnd(12)}${f(m?.jsHeapSizeLimit).padStart(12)}${f(m?.usedJSHeapSize).padStart(12)}${f(m ? m.jsHeapSizeLimit - m.usedJSHeapSize : null).padStart(12)}\n`);
});
def('neofetch', { group: 'system', aliases: ['fastfetch', 'sysinfo', 'sw_vers'], summary: 'System summary with a logo', usage: 'neofetch' }, async (c) => {
  const art = ['      .--.      ', '   .-(    ).    ', '  (___.__)__)   ', '                ', '   N I M B U S  '];
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const u = sys.users.current;
  const info = [
    c.color('1;36', `${u?.name || 'root'}@${sys.settings.get('system.hostname') || 'nimbus'}`), '─'.repeat(22),
    `${c.color('1;36', 'OS')}: Nimbus ${sys.version} (${sys.build})`, `${c.color('1;36', 'Mode')}: ${sys.mode === 'server' ? 'server' : 'local, data in the browser'}`,
    `${c.color('1;36', 'Browser')}: ${(/(Edg|Chrome|Firefox|Version)\/([\d.]+)/.exec(navigator.userAgent) || [, 'unknown', ''])[1].replace('Version', 'Safari')} ${(/(Edg|Chrome|Firefox|Version)\/([\d.]+)/.exec(navigator.userAgent) || [])[2] || ''}`,
    `${c.color('1;36', 'Uptime')}: ${duration(performance.now())}`, `${c.color('1;36', 'Shell')}: nsh ${sys.version}`,
    `${c.color('1;36', 'Screen')}: ${screen.width}×${screen.height} @${devicePixelRatio}x`, `${c.color('1;36', 'Theme')}: ${sys.theme.dark ? 'dark' : 'light'}, accent ${sys.settings.get('appearance.accent')}`,
    `${c.color('1;36', 'Cores')}: ${navigator.hardwareConcurrency || '?'}`, `${c.color('1;36', 'Storage')}: ${est ? `${humanSize(est.usage)} / ${humanSize(est.quota)}` : 'n/a'}`,
    `${c.color('1;36', 'Apps')}: ${sys.apps.all().length}, processes: ${sys.proc.list().length}`,
  ];
  for (let k = 0; k < info.length; k++) c.out(c.color('1;34', art[k] || ' '.repeat(16)) + '  ' + info[k] + '\n');
});
def('ps', { group: 'system', summary: 'List processes', usage: 'ps [-a] [-x]', desc: "Nimbus processes: apps, services and jobs. CPU is the share of the browser's main thread time.", examples: [['ps | grep terminal', '']] }, (c) => {
  c.out(`${'PID'.padStart(6)}  ${'USER'.padEnd(10)} ${'%CPU'.padStart(5)}  ${'STATE'.padEnd(10)} ${'TIME'.padStart(9)}  COMMAND\n`);
  for (const p of sys.proc.list().sort((a, b) => a.pid - b.pid)) c.out(`${String(p.pid).padStart(6)}  ${String(p.user).padEnd(10)} ${(p.cpuPct || 0).toFixed(1).padStart(5)}  ${({ running: 'running', suspended: 'stopped', zombie: 'exited' }[p.state] || p.state).padEnd(10)} ${duration(Date.now() - p.started).padStart(9)}  ${p.name}${p.kind === 'service' ? c.color('2', ' [service]') : ''}\n`);
});
def('top', { group: 'system', aliases: ['htop'], summary: 'Processes and load in real time', usage: 'top [-n updates]', desc: 'Updates every second until you press Ctrl+C or q. More detail: Task Manager.' }, async (c) => {
  const { flags } = c.opts('n:d:');
  for (let k = 0; !flags.n || k < Number(flags.n); k++) {
    const L = sys.proc.load, m = performance.memory;
    const procs = sys.proc.list().sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0)).slice(0, 20);
    const txt = `Nimbus top — ${new Date().toLocaleTimeString('en-US')}  up ${duration(performance.now())}\nLoad: ${Math.round(L.cpu || 0)}%  FPS: ${L.fps || 0}  Processes: ${sys.proc.list().length}${m ? `  JS memory: ${humanSize(m.usedJSHeapSize)}` : ''}  Windows: ${sys.wm?.wins.length || 0}\n\n${'PID'.padStart(6)} ${'%CPU'.padStart(6)} ${'WAKEUPS'.padStart(9)}  COMMAND\n` + procs.map((p) => `${String(p.pid).padStart(6)} ${(p.cpuPct || 0).toFixed(1).padStart(6)} ${String(p.wakeups).padStart(9)}  ${p.name}`).join('\n') + '\n';
    if (c.ui?.live && c.tty) c.ui.live(txt); else { c.out(txt); if (!flags.n) break; }
    await c.sleep(Number(flags.d || 1) * 1000);
  }
});
async function killProcs(c, procs, sig) { let st = 0; for (const p of procs) { const ok = await sys.proc.kill(p.pid, sig).catch((e) => { c.err(`kill: ${p.pid}: ${e.message}\n`); return false; }); if (ok === false) st = 1; } return st; }
def('kill', { group: 'system', summary: 'End a process by its number', usage: 'kill [-9|-KILL|-STOP|-CONT] PID…\nkill -l', desc: 'TERM closes politely (an app may ask about unsaved data), KILL ends it at once, STOP/CONT freeze/unfreeze. %N is a terminal background job.' }, async (c) => {
  if (c.args[0] === '-l') { c.out('TERM KILL STOP CONT\n'); return; }
  let sig = 'TERM'; const a = [...c.args];
  if (a[0]?.startsWith('-')) { const s = a.shift().slice(1).toUpperCase(); sig = { 9: 'KILL', 15: 'TERM', 19: 'STOP', 18: 'CONT' }[s] || s.replace(/^SIG/, ''); }
  if (!['TERM', 'KILL', 'STOP', 'CONT'].includes(sig)) throw new UsageError(`unknown signal ${sig}`);
  let st = 0;
  for (const x of a) {
    if (x.startsWith('%')) { const j = c.sh.jobs.find((y) => String(y.id) === x.slice(1)); if (j) { j.ctrl.abort(); continue; } c.err(`kill: ${x}: no such job\n`); st = 1; continue; }
    const p = sys.proc.get(x);
    if (!p) { c.err(`kill: (${x}) — no such process\n`); st = 1; continue; }
    if (p.critical) { c.err(`kill: ${x}: ${p.name} is a system process and can't be ended\n`); st = 1; continue; }
    st |= await killProcs(c, [p], sig);
  }
  return st;
});
def('killall', { group: 'system', aliases: ['pkill'], summary: 'End processes by name', usage: 'killall [-9] name', examples: [['killall browser', '']] }, async (c) => {
  const a = [...c.args]; let sig = 'TERM'; if (a[0] === '-9' || a[0] === '-KILL') { a.shift(); sig = 'KILL'; }
  const q = (a[0] || '').toLowerCase(); if (!q) throw new UsageError('name required');
  const id = findApp(q);
  const procs = sys.proc.list().filter((p) => !p.critical && (p.appId === id || p.name.toLowerCase() === q || (c.name === 'pkill' && p.name.toLowerCase().includes(q))));
  if (!procs.length) { c.err(`${c.name}: no processes named “${a[0]}”\n`); return 1; }
  return killProcs(c, procs, sig);
});
def('pgrep', { group: 'system', aliases: ['pidof'], summary: 'Process numbers by name', usage: 'pgrep name' }, (c) => {
  const q = (c.args[0] || '').toLowerCase(); const ps = sys.proc.list().filter((p) => p.name.toLowerCase().includes(q) || p.appId === q);
  c.out(ps.map((p) => p.pid).join(c.name === 'pidof' ? ' ' : '\n') + (ps.length ? '\n' : '')); return ps.length ? 0 : 1;
});
def('systemctl', { group: 'system', aliases: ['launchctl', 'service', 'services'], summary: 'Manage system services', usage: 'systemctl [list|status|start|stop|restart] [service]', desc: 'Nimbus services: notifyd (notifications and alarms), powerd (power saving), shieldd (real-time antivirus), updated (updates), trashd (emptying the Trash), sessiond (saving the session).', examples: [['systemctl', ''], ['sudo systemctl restart updated', '']] }, async (c) => {
  let [sub = 'list', name] = c.args;
  if (c.name === 'service' && name) [sub, name] = [name, sub];
  const S = sys.proc.services;
  if (sub === 'list' || sub === 'list-units') { for (const s of S.values()) c.out(`${s.state === 'running' ? c.color('32', '●') : c.color('2', '○')} ${s.name.padEnd(10)} ${(s.state === 'running' ? 'running' : 'stopped').padEnd(12)} ${s.desc}\n`); return; }
  if (sub === 'status' && !name) { for (const x of S.values()) c.out(`${x.state === 'running' ? c.color('32', '●') : '○'} ${x.name.padEnd(10)} ${x.state === 'running' ? 'running' : 'stopped'}\n`); return; }
  const s = S.get(name);
  if (!s) throw new UsageError(`no service “${name || ''}”. List: systemctl list`);
  if (sub === 'status') { c.out(`${s.state === 'running' ? c.color('32', '●') : '○'} ${s.name} — ${s.desc}\n   State: ${s.state === 'running' ? 'running' : 'stopped'}${s.proc ? `, PID ${s.proc.pid}, since ${new Date(s.proc.started).toLocaleTimeString('en-US')}` : ''}${s.critical ? '\n   Critical service: it can\'t be stopped' : ''}\n`); return; }
  if (!['start', 'stop', 'restart'].includes(sub)) throw new UsageError(`unknown action ${sub}`);
  await sys.users.withAdmin(() => sys.proc[sub](name), `${sub} ${name}`);
  c.out(`${name}: ${{ start: 'started', stop: 'stopped', restart: 'restarted' }[sub]}\n`);
});
def('journalctl', { group: 'system', aliases: ['log', 'dmesg', 'syslog'], summary: 'System log', usage: 'journalctl [-n N] [-p level] [-u source] [-g text] [-f]', opts: [['-n N', 'last N entries'], ['-p level', 'debug, info, notice, warn, error'], ['-u source', 'for example auth, shield, kernel'], ['-g text', 'search'], ['-f', 'follow new entries (Ctrl+C to exit)']], examples: [['journalctl -p warn', 'warnings and errors'], ['journalctl -u auth', 'sign-ins and sudo']] }, async (c) => {
  const { flags } = c.opts('n:p:u:g:fr');
  const col = { debug: '2', info: '', notice: '36', warn: '33', error: '1;31' };
  const line = (e) => `${new Date(e.t).toLocaleString('en-US')} ${c.color('35', (e.source || '').padEnd(8))} ${c.color(col[e.level] || '', e.message)}\n`;
  const list = sys.log.query({ level: flags.p, source: flags.u, grep: flags.g, limit: Number(flags.n || (c.name === 'dmesg' ? 50 : 200)) });
  for (const e of flags.r ? [...list].reverse() : list) c.out(line(e));
  if (!flags.f) return;
  const off = sys.bus.on('log', (e) => { if ((!flags.u || e.source === flags.u) && (!flags.g || e.message.includes(flags.g))) c.out(line(e)); });
  try { await new Promise((_, rej) => c.signal?.addEventListener('abort', () => rej(new (class extends Error {})('^C')), { once: true })); } catch {} finally { off(); }
});
def('logger', { group: 'system', summary: 'Write a message to the log', usage: 'logger [-p level] message' }, (c) => { const { flags, rest } = c.opts('p:t:'); sys.log.write(flags.p || 'notice', flags.t || 'user', rest.join(' ') || c.stdin.trim()); });

// ---------------------------------------------------------------- power & session
def('shutdown', { group: 'system', aliases: ['poweroff', 'halt'], summary: 'Shut down Nimbus', usage: 'shutdown [-r] [now]', limit: "A browser can't turn off the device itself: Nimbus saves the session and closes." }, (c) => { if (c.args.includes('-r')) return c.sh.call(['reboot'], c); sys.shell.shutdown(); });
def('reboot', { group: 'system', aliases: ['restart'], summary: 'Restart Nimbus', usage: 'reboot' }, () => { sys.shell.restart(); });
def('pmset', { group: 'system', aliases: ['powercfg'], summary: 'Power mode and battery', usage: 'pmset [-g] | sleepnow | displaysleepnow | mode balanced|saver|performance', examples: [['pmset -g', ''], ['pmset sleepnow', 'screensaver and lock']] }, async (c) => {
  const a = c.args[0];
  if (a === 'sleepnow' || a === 'displaysleepnow') { sys.power.sleep(); return; }
  if (a === 'mode') { const m = { обычный: 'balanced', balanced: 'balanced', saver: 'saver', экономия: 'saver', performance: 'performance', производительность: 'performance' }[c.args[1]]; if (!m) throw new UsageError('modes: balanced, saver, performance'); await sys.settings.set('power.mode', m); return; }
  const b = sys.power.batteryInfo();
  c.out(`Power mode: ${sys.power.mode}\nKeep awake: ${sys.settings.get('power.keepAwake') ? 'yes' : 'no'}\nBattery: ${b ? `${Math.round(b.level * 100)}% ${b.charging ? '(charging)' : ''}` : 'not reported by the browser (Safari and Firefox hide the battery level)'}\n`);
});
def('battery', { group: 'system', summary: 'Battery level', usage: 'battery', limit: "The Battery Status API exists only in Chrome/Edge; Safari and Firefox don't report the battery level." }, (c) => { const b = sys.power.batteryInfo(); if (!b) { c.err("battery: the browser doesn't report the battery level\n"); return 1; } c.out(`${Math.round(b.level * 100)}%${b.charging ? ', charging' : ''}${isFinite(b.dischargingTime) && !b.charging ? `, ≈ ${duration(b.dischargingTime * 1000)} left` : ''}\n`); });
def('caffeinate', { group: 'system', summary: 'Keep the screen from turning off', usage: 'caffeinate [-t seconds] [command]', desc: 'Uses the Screen Wake Lock API. Without arguments, until you press Ctrl+C.' }, async (c) => {
  const { flags, rest } = c.opts('t:dis', { stopAtFirst: true });
  if (!sys.power.wakeSupported) { c.err("caffeinate: the browser doesn't support Wake Lock\n"); return 1; }
  await sys.power.setKeepAwake(true);
  c.err('The screen will stay on. Ctrl+C to cancel.\n');
  try { if (rest.length) return await c.sh.call(rest, { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); await c.sleep(flags.t ? Number(flags.t) * 1000 : 1e9); }
  finally { await sys.power.setKeepAwake(false); }
});

// ---------------------------------------------------------------- settings & appearance
def('settings', { group: 'system', aliases: ['defaults', 'gsettings'], summary: 'Read and change any setting', usage: 'settings list [prefix]\nsettings get key\nsettings set key value\nsettings reset [prefix]\nsettings open [pane]', desc: 'The same settings as in the Settings app. Values are checked against the schema: type, range, allowed options. System keys need sudo.', examples: [['settings list appearance', ''], ['settings set appearance.theme dark', ''], ['settings set dock.size 56', ''], ['settings open display', '']] }, async (c) => {
  const [sub = 'list', key, ...rest] = c.args;
  const S = sys.settings, sdef = (k) => { try { return S.def(k); } catch { return null; } };
  if (sub === 'list' || sub === 'read' && !sdef(key)) { for (const s of S.list(key || '')) c.out(`${c.color(S.isDefault(s.key) ? '' : '1', s.key.padEnd(30))} ${JSON.stringify(s.value)}${c.tty ? c.color('2', `  (${s.type}${s.options ? ': ' + s.options.join('|') : s.min != null ? `: ${s.min}…${s.max}` : ''})`) : ''}\n`); return; }
  if (sub === 'get' || sub === 'read') { const d = sdef(key); if (!d) throw new UsageError(`no setting “${key}”. List: settings list`); c.out(JSON.stringify(S.get(key)) + '\n'); return; }
  if (sub === 'set' || sub === 'write') {
    const d = sdef(key); if (!d) { const s = suggest(key, S.list().map((x) => x.key)); throw new UsageError(`no setting “${key}”${s.length ? `. Maybe: ${s.join(', ')}` : ''}`); }
    const raw = rest.join(' ');
    let v = raw;
    if (d.type === 'bool') v = /^(1|true|on|yes|да|вкл)$/i.test(raw) ? true : /^(0|false|off|no|нет|выкл)$/i.test(raw) ? false : (() => { throw new UsageError('expected true or false'); })();
    else if (d.type === 'int' || d.type === 'number') v = Number(raw);
    else if (d.type === 'list' || d.type === 'object') { try { v = JSON.parse(raw); } catch { throw new UsageError('expected a JSON value'); } }
    try { await S.set(key, v); } catch (e) { if (e.needAdmin || e.code === 'EPERM') await sys.users.withAdmin(() => S.set(key, v), 'changing a system setting'); else throw e; }
    c.out(`${key} = ${JSON.stringify(S.get(key))}\n`);
    return;
  }
  if (sub === 'reset' || sub === 'delete') { if (!(await conf(c, `Reset ${key ? `“${key}”` : 'all settings'} to the defaults?`))) return 1; await S.reset(key || ''); return; }
  if (sub === 'open') { await sys.apps.launch('settings', key ? { pane: key } : {}); return; }
  if (sub === 'export') { c.out(JSON.stringify(S.export(), null, 2) + '\n'); return; }
  throw new UsageError(`unknown subcommand ${sub}`);
});
const setQuick = (key, map) => async (c) => { const v = c.args[0]; if (!v) { c.out(sys.settings.get(key) + '\n'); return; } const val = map ? map[v] ?? v : v; await sys.settings.set(key, val); };
def('theme', { group: 'system', summary: 'Light, dark or automatic theme', usage: 'theme [light|dark|auto]' }, setQuick('appearance.theme', { светлая: 'light', тёмная: 'dark', темная: 'dark', авто: 'auto' }));
def('accent', { group: 'system', summary: 'Accent color', usage: 'accent [name|#rrggbb]' }, setQuick('appearance.accent'));
def('wallpaper', { group: 'system', summary: 'Desktop wallpaper', usage: 'wallpaper [name | image-file]', examples: [['wallpaper ~/Pictures/sea.jpg', '']] }, async (c) => {
  const { WALLPAPERS } = await import('../theme.js');
  const v = c.args[0];
  if (!v) { c.out(`Now: ${sys.settings.get('appearance.wallpaper')}\nAvailable: ${Object.keys(WALLPAPERS).join(', ')} or a path to an image\n`); return; }
  if (WALLPAPERS[v]) { await sys.settings.set('appearance.wallpaper', v); return; }
  const p = c.resolve(v); await sys.fs.stat(p); await sys.settings.set('appearance.wallpaper', 'file:' + p);
});
def('brightness', { group: 'system', summary: 'Nimbus brightness', usage: 'brightness [0-100]', limit: "A browser can't change the screen backlight; Nimbus dims the picture on top instead." }, setQuick('display.brightness'));
def('volume', { group: 'system', aliases: ['osascript'], summary: 'Nimbus sound volume', usage: 'volume [0-100 | mute | unmute]' }, async (c) => {
  if (c.name === 'osascript') { c.err("osascript: AppleScript isn't available. Use volume for the volume, notify for notifications and say for speech.\n"); return 1; }
  const v = c.args[0];
  if (!v) { c.out(`${sys.settings.get('sound.volume')}%${sys.settings.get('sound.muted') ? ' (muted)' : ''}\n`); return; }
  if (v === 'mute' || v === 'unmute') { await sys.settings.set('sound.muted', v === 'mute'); return; }
  await sys.settings.set('sound.volume', Math.max(0, Math.min(100, Number(v))));
});
def('dnd', { group: 'system', aliases: ['focus'], summary: 'Do Not Disturb', usage: 'dnd [on [minutes] | off]' }, (c) => {
  const [a, m] = c.args;
  if (a === 'on') sys.notify.setFocus(m ? Number(m) : 0); else if (a === 'off') sys.notify.setFocus(null);
  c.out(`Do Not Disturb: ${sys.notify.dndActive() ? 'on' : 'off'}\n`);
});
def('notify', { group: 'apps', aliases: ['notify-send'], summary: 'Show a notification', usage: 'notify [-t title] [-s] text…', opts: [['-t TITLE', 'title'], ['-s', 'with sound'], ['-u', 'urgent (shown even in Do Not Disturb)']], examples: [['long-task && notify "Done"', '']] }, (c) => {
  const { flags, rest } = c.opts('t:su');
  sys.notify.post({ app: 'terminal', title: flags.t || 'Terminal', body: rest.join(' ') || c.stdin.trim(), sound: !!flags.s, urgent: !!flags.u });
});
def('notifications', { group: 'apps', summary: 'Notification history', usage: 'notifications [-c]', opts: [['-c', 'clear']] }, (c) => {
  if (c.args[0] === '-c') { sys.notify.clear(); return; }
  for (const n of sys.notify.history.slice(0, 30)) c.out(`${new Date(n.t).toLocaleString('en-US')}  ${c.color('1', n.title)}${n.body ? ' — ' + n.body : ''}\n`);
});
def('remind', { group: 'apps', aliases: ['at'], summary: 'Remind after a delay or at a time', usage: 'remind 10m text\nremind 18:30 text\nremind -l', examples: [['remind 25m Break', ''], ['remind 9:00 Call', 'today or tomorrow at 9:00']] }, async (c) => {
  if (c.args[0] === '-l') { for (const s of sys.notify.scheduled) c.out(`${new Date(s.at).toLocaleString('en-US')}  ${s.title}${s.body ? ' — ' + s.body : ''}\n`); return; }
  const [when, ...text] = c.args;
  let at;
  const m = /^(\d+)(s|m|h|d)?$/.exec(when || ''), t = /^(\d{1,2}):(\d{2})$/.exec(when || '');
  if (m) at = Date.now() + Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2] || 'm'];
  else if (t) { const d = new Date(); d.setHours(+t[1], +t[2], 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); at = +d; }
  else throw new UsageError('give a time: 10m, 2h, 18:30');
  await sys.notify.schedule({ at, app: 'terminal', title: text.join(' ') || 'Reminder', sound: true });
  c.out(`I'll remind you ${new Date(at).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}\n`);
});
def('say', { group: 'apps', aliases: ['speak'], summary: 'Speak text aloud', usage: 'say [-v voice] text…', opts: [['-v VOICE', 'voice name (list: say -v ?)']] }, async (c) => {
  const { flags, rest } = c.opts('v:r:');
  if (flags.v === '?') { for (const v of sys.speech.voices()) c.out(`${v.name.padEnd(30)} ${v.lang}\n`); return; }
  const text = rest.join(' ') || c.stdin;
  if (!text.trim()) throw new UsageError('what should I say?');
  if (!('speechSynthesis' in globalThis)) throw new Error("the browser doesn't support speech synthesis");
  await new Promise((res) => { const u = new SpeechSynthesisUtterance(text); const v = flags.v && sys.speech.voices().find((x) => x.name.toLowerCase().includes(flags.v.toLowerCase())); if (v) u.voice = v; u.lang = v?.lang || 'en-US'; if (flags.r) u.rate = Number(flags.r) / 175; u.onend = res; u.onerror = res; c.signal?.addEventListener('abort', () => { speechSynthesis.cancel(); res(); }); speechSynthesis.speak(u); });
});
def('beep', { group: 'apps', aliases: ['afplay', 'play'], summary: 'System beep or sound', usage: 'beep [sound]\nafplay file', desc: 'Sounds: glass, pop, chime, bell, pulse. afplay plays an audio file from Nimbus.' }, async (c) => {
  const a = c.args[0];
  if (c.name !== 'beep' && a) { const url = await sys.fs.url(c.resolve(a)); const au = new Audio(url); sys.sound.attach(au); await au.play(); await new Promise((r) => { au.onended = r; c.signal?.addEventListener('abort', () => { au.pause(); r(); }); }); return; }
  sys.sound.play(a || 'pop');
});
def('pbcopy', { group: 'apps', aliases: ['clip'], summary: 'Copy input to the clipboard', usage: 'command | pbcopy', examples: [['pwd | pbcopy', '']] }, async (c) => { await sys.clipboard.copyText(c.args.length ? c.args.join(' ') : c.stdin, 'terminal'); });
def('pbpaste', { group: 'apps', summary: 'Paste from the clipboard', usage: 'pbpaste', limit: 'Safari may ask you to confirm pasting: tap “Paste”.' }, async (c) => { c.out(await sys.clipboard.readText()); });
def('clipboard', { group: 'apps', summary: 'Clipboard history', usage: 'clipboard [-c]' }, (c) => { if (c.args[0] === '-c') { sys.clipboard.clearHistory(); return; } sys.clipboard.history.forEach((x, k) => c.out(`${String(k + 1).padStart(3)}  ${String(x.text ?? x).replace(/\n/g, '⏎').slice(0, 70)}\n`)); });
def('screenshot', { group: 'apps', aliases: ['screencapture'], summary: 'Take a Nimbus screenshot', usage: 'screenshot', desc: 'Opens the Screenshot app.' }, () => sys.apps.launch('screenshot'));

// ---------------------------------------------------------------- apps & windows
def('apps', { group: 'apps', summary: 'Installed apps', usage: 'apps [-l]', examples: [['apps', ''], ['apps -l', 'with versions and categories']] }, (c) => {
  const list = sys.apps.all();
  if (!c.args.includes('-l') && c.tty) { c.out(grid(list.map((a) => ({ text: c.color(sys.apps.running(a.id).length ? '1;32' : '', a.id), plain: a.id })), c.ui?.cols?.() || 80)); c.out(c.color('2', 'Running apps are green. More: apps -l, launch: open -a <name>') + '\n'); return; }
  for (const a of list) c.out(`${a.id.padEnd(14)} ${a.name.padEnd(22)} ${(a.version || '').padEnd(8)} ${a.builtin ? 'built-in' : 'third-party'}${sys.apps.running(a.id).length ? c.color('32', '  ● running') : ''}\n`);
});
def('launch', { group: 'apps', aliases: ['run'], summary: 'Launch an app', usage: 'launch app', examples: [['launch calculator', '']] }, async (c) => { const id = findApp(c.args[0] || ''); if (!id) throw new Error(`app “${c.args[0] || ''}” not found. List: apps`); await sys.apps.launch(id); });
def('quit', { group: 'apps', summary: 'Quit an app', usage: 'quit app' }, async (c) => { const id = findApp(c.args[0] || ''); if (!id) throw new Error(`app “${c.args[0] || ''}” not found`); await sys.apps.quit(id); });
def('store', { group: 'apps', aliases: ['appstore', 'brew', 'apt', 'apt-get', 'npm', 'pip', 'winget'], summary: 'App Store from the command line', usage: 'store search query\nstore install app\nstore remove app\nstore list\nstore update', examples: [['store search notes', ''], ['store install pomodoro', '']] }, async (c) => {
  let [sub, ...a] = c.args;
  if (c.name !== 'store' && c.name !== 'appstore') c.err(`${c.name}: in Nimbus, apps are installed from the App Store, running “store ${c.args.join(' ')}”\n`);
  sub = { add: 'install', i: 'install', rm: 'remove', uninstall: 'remove', ls: 'list', upgrade: 'update' }[sub] || sub;
  const cat = await sys.apps.catalog().catch((e) => { throw new Error('catalog unavailable: ' + e.message); });
  if (!sub || sub === 'list') { for (const x of cat) c.out(`${(sys.apps.get(x.id) && !sys.apps.isHidden(x.id) ? c.color('32', '✓') : ' ')} ${x.id.padEnd(16)} ${x.version.padEnd(8)} ${x.name} — ${x.desc || ''}\n`); return; }
  if (sub === 'search') { const q = a.join(' ').toLowerCase(); const hits = cat.filter((x) => (x.id + x.name + (x.desc || '') + (x.category || '')).toLowerCase().includes(q)); for (const x of hits) c.out(`${x.id.padEnd(16)} ${x.name} — ${x.desc || ''}\n`); return hits.length ? 0 : 1; }
  if (sub === 'install') { for (const id of a) { const e = cat.find((x) => x.id === id || x.name.toLowerCase() === id.toLowerCase()); if (!e) { c.err(`store: “${id}” is not in the catalog\n`); continue; } await sys.apps.installFromStore(e); c.out(`Installed: ${e.name} ${e.version}\n`); } return; }
  if (sub === 'remove') { for (const id of a) { const x = findApp(id); if (!x) { c.err(`store: “${id}” is not installed\n`); continue; } await sys.apps.uninstall(x); c.out(`Removed: ${id}\n`); } return; }
  if (sub === 'update') { const ups = await sys.apps.updatesAvailable(); if (!ups.length) { c.out('All apps are up to date\n'); return; } for (const e of ups) { await sys.apps.installFromStore(e); c.out(`Updated: ${e.name} → ${e.version}\n`); } return; }
  if (sub === 'info') { const e = cat.find((x) => x.id === a[0]); if (!e) return 1; c.out(JSON.stringify(e, null, 2) + '\n'); return; }
  throw new UsageError(`unknown subcommand ${sub}`);
});
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya' };
export const appSlug = (name) => [...name.toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
const SDK_TEMPLATE = (name) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${name}</title>
<style>
  body { padding: 20px; display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
</style></head>
<body>
<h1>${name}</h1>
<p>This is a Nimbus app template. Open index.html in the editor and change it however you like.</p>
<div class="row">
  <button class="primary" id="count">Clicks: 0</button>
  <button id="note">Notification</button>
  <button id="save">Save a file…</button>
</div>
<script>
  // nimbus.* is the system SDK. Help: man sdk (in Terminal) or Help → For Developers.
  let n = 0;
  nimbus.storage.get('count', 0).then((v) => { n = v; show(); });
  const show = () => { document.getElementById('count').textContent = 'Clicks: ' + n; };
  document.getElementById('count').onclick = () => { n++; show(); nimbus.storage.set('count', n); };
  document.getElementById('note').onclick = () => nimbus.notify('${name}', 'Hello from the app!').catch((e) => nimbus.toast(e.message));
  document.getElementById('save').onclick = () => nimbus.files.save('${name}.txt', 'Clicks: ' + n);
  nimbus.onTheme((t) => console.log('Theme:', t.dark ? 'dark' : 'light'));
</script>
</body></html>
`;
def('sdk', { group: 'dev', summary: 'Create and install your own Nimbus app', usage: 'sdk new Name [folder]\nsdk install folder\nsdk docs', desc: `A Nimbus app is a folder with manifest.json and index.html (plus scripts, styles and images, linked by relative paths such as app.js). The app runs in an isolated frame with no access to Nimbus storage or other apps, and talks to the system through the nimbus object (every method returns a Promise):
• nimbus.storage.get(key, default) / set(key, value) / remove(key) / keys() — the app's data (up to 5 MB).
• nimbus.files.open({accept, multiple}) and nimbus.files.save(name, data) — open and save dialogs; files.read / readText / write / list(path) need the “files” permission.
• nimbus.onOpen(f => …) — a file opened in the app from Finder (if its type is listed in handles).
• nimbus.notify(title, text) — needs the “notifications” permission; nimbus.toast(text).
• nimbus.clipboard.writeText(text) / readText() — reading needs the “clipboard” permission.
• nimbus.window.setTitle(text) / resize(w, h) / close(); nimbus.openUrl(link).
• nimbus.theme {dark, accent}, nimbus.onTheme(f), nimbus.app, nimbus.user; CSS variables --accent, --bg, --fg, --fg2, --fill, --line.
• nimbus.permissions.status(name) / request(name, reason).
manifest.json: id (Latin letters, digits, dot, hyphen), name, version, developer, desc, category, permissions (network, files, notifications, camera, microphone, location, clipboard), handles (file extensions), entry (index.html by default), icon, window {width, height}. Without the network permission the app can't make any internet requests.`, limit: 'Importing ES modules between the app\'s files isn\'t supported: use regular scripts (<script src="app.js">) or bundle the code into one file.', examples: [['sdk new Hello', 'creates ~/Developer/Hello'], ['sdk install ~/Developer/Hello', 'installs it'], ['launch privet', 'launches it']] }, async (c) => {
  const [sub, ...a] = c.args;
  if (sub === 'docs') { await sys.apps.launch('help', { topic: 'cmd:sdk' }); return; }
  if (sub === 'install') {
    if (!a[0]) throw new UsageError('app folder required');
    const app = await sys.apps.installFromFolder(c.resolve(a[0]));
    c.out(`Installed: ${app.name} (${app.id}). Launch: launch ${app.id}\n`); return;
  }
  if (sub === 'new') {
    const name = a[0]; if (!name) throw new UsageError('app name required');
    const dir = a[1] ? c.resolve(a[1]) : `${sys.fs.home()}/Developer/${name}`;
    if (await sys.fs.exists(dir)) throw new Error(`${dir} already exists`);
    await sys.fs.mkdirp(dir);
    const id = appSlug(name);
    await sys.fs.write(`${dir}/manifest.json`, JSON.stringify({ id, name, version: '1.0.0', developer: sys.users.current?.fullName || 'Me', desc: 'My app', category: 'utilities', permissions: ['notifications'], handles: [], entry: 'index.html', icon: 'icon.svg', window: { width: 520, height: 420 } }, null, 2) + '\n');
    await sys.fs.write(`${dir}/index.html`, SDK_TEMPLATE(name));
    await sys.fs.write(`${dir}/icon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#6366f1"/><text x="32" y="43" font-size="30" font-family="system-ui,sans-serif" font-weight="700" text-anchor="middle" fill="#fff">${name[0].toUpperCase().replace(/[<&]/g, '')}</text></svg>\n`);
    c.out(`Created ${dir}: manifest.json, index.html, icon.svg\nNext: edit ${dir}/index.html, then sdk install ${dir}\n`);
    if (!sys.settings.get('apps.allowUnsigned')) c.out(c.color('33', 'To install it, first allow apps from outside the App Store: sudo settings set apps.allowUnsigned true\n'));
    return;
  }
  throw new UsageError(sub ? `unknown subcommand ${sub}` : 'give a subcommand: new, install or docs');
});
def('softwareupdate', { group: 'system', aliases: ['update'], summary: 'Check for and install a Nimbus update', usage: 'softwareupdate [-l] [-i]', opts: [['-l', 'check'], ['-i', 'install']] }, async (c) => {
  const r = await sys.update.check({ quiet: true });
  const s = sys.update.status();
  c.out(s.available ? `Version ${s.latest?.version} is available${s.latest?.notes ? ':\n  • ' + s.latest.notes.join('\n  • ') : ''}\n` : `You have the latest version, ${s.current}\n`);
  if (c.args.includes('-i') && s.available) { await sys.update.install(); }
  void r;
});
def('windows', { group: 'apps', aliases: ['wmctrl'], summary: 'List windows and manage them', usage: 'windows\nwindows focus|close|min|max|full|center|left|right N', desc: 'N is a window number from the list.', examples: [['windows', ''], ['windows left 1', 'snap window 1 to the left half']] }, async (c) => {
  const W = sys.wm.wins;
  const [act, n] = c.args;
  if ((!act || act === '-l') && !W.length) { c.out('No open windows\n'); return; }
  if (!act || act === '-l') { W.forEach((w, k) => c.out(`${String(k + 1).padStart(2)}  ${(w.app?.id || '').padEnd(12)} desktop ${w.space + 1}  ${(w.minimized ? 'minimized' : w.state === 'normal' ? `${w.w}×${w.h}` : w.state).padEnd(12)} ${w === sys.wm.active ? c.color('1', w.title) : w.title}\n`)); return; }
  const w = W[Number(n) - 1]; if (!w) throw new UsageError('no window with that number');
  ({ focus: () => w.focus(), close: () => w.close(), min: () => w.minimize(), max: () => w.toggleMaximize(), full: () => w.setFullscreen(), center: () => w.center(), left: () => w.snap('left'), right: () => w.snap('right'), restore: () => w.restore() }[act] || (() => { throw new UsageError(`unknown action ${act}`); }))();
});
def('spaces', { group: 'apps', aliases: ['desktops'], summary: 'Desktops', usage: 'spaces [add | remove N | go N]' }, (c) => {
  const [a, n] = c.args; const wm = sys.wm;
  if (a === 'add') wm.addSpace(true); else if (a === 'remove') wm.removeSpace(Number(n) - 1); else if (a === 'go') wm.switchSpace(Number(n) - 1);
  c.out(`Desktops: ${wm.spaces.length}, current: ${wm.space + 1}\n`);
});
def('fullscreen', { group: 'apps', summary: 'Nimbus full-screen mode', usage: 'fullscreen' }, () => sys.shell.toggleFullscreen());

// ---------------------------------------------------------------- network
def('curl', { group: 'net', aliases: ['wget', 'http'], summary: 'Download a URL from the internet', usage: 'curl [-sSLIfv] [-o file] [-O] [-X method] [-H "Header: value"] [-d data] URL\nwget [-O file] URL', opts: [['-o file', 'save to a file'], ['-O', 'save under the name from the URL (like wget)'], ['-I', 'headers only'], ['-X METHOD', 'GET, POST, PUT, DELETE…'], ['-H', 'add a header'], ['-d DATA', 'request body (@file reads it from a file)'], ['-s', 'no progress meter'], ['-f', 'fail on HTTP status ≥ 400'], ['-v', 'verbose']], examples: [['curl https://api.github.com/zen', ''], ['wget https://example.com/file.pdf', 'to the current folder'], ['curl -s https://api.ipify.org?format=json | jq .ip', '']], limit: 'Requests come from the browser, so the site must allow CORS. Otherwise you get “the server refuses such requests”; the workaround is a proxy in Settings → Network or the Nimbus server mode. Raw TCP connections are not available.' }, async (c) => {
  const isWget = c.name === 'wget';
  const { flags, rest } = c.opts('o:OILX:H:d:sSfvqA:u:', { longs: { output: 'o', head: 'I', request: 'X', header: 'H', data: 'd', silent: 's', fail: 'f', verbose: 'v', location: 'L', 'user-agent': 'A' } });
  const url = rest[0]; if (!url) throw new UsageError('URL required');
  const headers = {};
  for (let k = 0; k < c.args.length; k++) if (c.args[k] === '-H' || c.args[k] === '--header') { const [n, ...v] = c.args[k + 1].split(':'); headers[n.trim()] = v.join(':').trim(); }
  let body; if (flags.d != null) body = flags.d.startsWith('@') ? await sys.fs.readText(c.resolve(flags.d.slice(1))) : flags.d;
  const method = flags.X || (flags.I ? 'HEAD' : body != null ? 'POST' : 'GET');
  if (body != null && !headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'application/x-www-form-urlencoded';
  const full = sys.net.resolveUrl(url) || url;
  if (flags.v) c.err(`> ${method} ${full}\n${Object.entries(headers).map(([k, v]) => `> ${k}: ${v}`).join('\n')}${Object.keys(headers).length ? '\n' : ''}`);
  const t0 = performance.now();
  const r = await sys.net.fetch(full, { method, headers, body, signal: c.signal }, { app: 'terminal' });
  if (flags.v || flags.I) { const hs = `HTTP ${r.status} ${r.statusText}\n${[...r.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n`; if (flags.I) { c.out(hs); return; } c.err(hs.replace(/^/gm, '< ')); }
  if (flags.f && r.status >= 400) { c.err(`curl: (22) the server responded ${r.status}\n`); return 22; }
  const outName = flags.o || (flags.O || isWget ? (isWget ? flags.O : null) || decodeURIComponent(new URL(full).pathname.split('/').pop() || 'index.html') : null);
  if (outName) {
    const blob = await r.blob();
    const p = c.resolve(outName);
    await sys.fs.write(p, blob);
    if (!flags.s && !flags.q) c.err(`${isWget ? '' : '  '}Saved: ${outName} (${humanSize(blob.size)}, ${((performance.now() - t0) / 1000).toFixed(1)} s)\n`);
    return;
  }
  const ct = r.headers.get('content-type') || '';
  if (/image|audio|video|octet|zip|pdf|font/.test(ct)) { c.err(`curl: binary response (${ct}). Save it: curl -o file ${url}\n`); return 1; }
  c.out(await r.text());
});
def('ping', { group: 'net', summary: 'Check that a site is reachable (HTTP)', usage: 'ping [-c N] host', limit: "A browser can't send ICMP packets. Nimbus measures the time of an HTTP request to the site: it shows reachability and latency, but the numbers are higher than a real ping." }, async (c) => {
  const { flags, rest } = c.opts('c:i:', { numeric: true });
  const host = rest[0]; if (!host) throw new UsageError('URL required');
  const n = Number(flags.c || flags.num || 4);
  c.out(`PING ${host} (HTTP): ${n} requests\n`);
  const res = [];
  for (let k = 0; k < n; k++) {
    c.check();
    const [ms] = await sys.net.ping(host, 1);
    res.push(ms);
    c.out(ms == null ? `request ${k + 1}: no response\n` : `response from ${host}: req=${k + 1} time=${ms.toFixed(1)} ms\n`);
    if (k < n - 1) await c.sleep(Number(flags.i || 1) * 1000);
  }
  const ok = res.filter((x) => x != null);
  c.out(`\n--- ${host} ---\n${n} sent, ${ok.length} received, ${Math.round((1 - ok.length / n) * 100)}% loss\n${ok.length ? `min/avg/max = ${Math.min(...ok).toFixed(1)}/${(ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1)}/${Math.max(...ok).toFixed(1)} ms\n` : ''}`);
  return ok.length ? 0 : 1;
});
def('nslookup', { group: 'net', aliases: ['dig', 'host'], summary: 'DNS lookup (over DNS-over-HTTPS)', usage: 'nslookup name [type]\ndig name [A|AAAA|MX|TXT|NS|CNAME]', examples: [['dig example.com MX', '']], limit: 'The query goes to a DoH server (Cloudflare or Google, chosen in Settings → Network), not to the system resolver.' }, async (c) => {
  const [name, type = 'A'] = c.args.filter((a) => !a.startsWith('+') && !a.startsWith('-'));
  if (!name) throw new UsageError('domain name required');
  const r = await sys.net.dns(name, type.toUpperCase());
  if (r.Status !== 0 || !r.Answer?.length) { c.out(`** ${name}: no ${type} records found (code ${r.Status})\n`); return 1; }
  const T = { 1: 'A', 5: 'CNAME', 2: 'NS', 15: 'MX', 16: 'TXT', 28: 'AAAA', 6: 'SOA', 257: 'CAA' };
  for (const a of r.Answer) c.out(`${a.name.padEnd(28)} ${String(a.TTL).padStart(6)}  ${(T[a.type] || a.type).toString().padEnd(6)} ${a.data}\n`);
});
def('ifconfig', { group: 'net', aliases: ['ip', 'ipconfig', 'networksetup', 'nmcli', 'iwconfig'], summary: 'Network status', usage: 'ifconfig', limit: "A browser doesn't reveal IP addresses, MAC or Wi‑Fi networks. Available: online/offline, connection type and rough speed (Chrome). Your public IP: myip." }, (c) => {
  const s = sys.net.state();
  c.out(`Network: ${s.online ? c.color('32', 'connected') : c.color('31', s.airplane ? 'Nimbus airplane mode' : 'no connection')}\n${s.type ? `Type: ${s.type}\n` : ''}${s.effectiveType ? `Quality: ${s.effectiveType}${s.downlink ? `, ≈${s.downlink} Mbit/s` : ''}${s.rtt != null ? `, latency ≈${s.rtt} ms` : ''}\n` : ''}${s.saveData ? 'Data saver: on\n' : ''}${s.proxy ? `Proxy: ${s.proxy}\n` : ''}Requests this session: ${sys.net.stats.requests}, errors: ${sys.net.stats.failed}\n${c.color('2', 'The browser does not reveal IP and MAC addresses; for the public IP, use myip')}\n`);
});
def('myip', { group: 'net', summary: 'Your public IP address', usage: 'myip', desc: 'Asks the public service api.ipify.org.' }, async (c) => { const r = await sys.net.fetch('https://api.ipify.org?format=json', {}, { app: 'terminal' }); c.out((await r.json()).ip + '\n'); });
def('netstat', { group: 'net', aliases: ['nettop'], summary: 'Recent Nimbus network requests', usage: 'netstat [-n N]' }, (c) => {
  const { flags } = c.opts('n:');
  if (!sys.net.log.length) { c.out("Nimbus apps haven't used the network yet this session\n"); return; }
  for (const e of sys.net.log.slice(0, Number(flags.n || 25))) c.out(`${new Date(e.t).toLocaleTimeString('en-US')}  ${(e.app || '').padEnd(10)} ${String(e.status || 'ERR').padEnd(4)} ${String(Math.round(e.ms || 0)).padStart(5)} ms  ${e.url}\n`);
});
def('speedtest', { group: 'net', summary: 'Measure the connection speed to the Nimbus server', usage: 'speedtest' }, async (c) => {
  c.out('Measuring latency and download speed…\n');
  const r = await sys.net.speedTest();
  c.out(`Server: ${r.server}\nLatency: ${r.latency.toFixed(0)} ms (jitter ${r.jitter.toFixed(0)} ms)\nDownload: ${r.mbps.toFixed(1)} Mbit/s\n`);
});
for (const [n, alt] of [['ssh', 'Nimbus server mode (sign in through the browser) or a third-party SSH client'], ['scp', 'the upload / download commands'], ['ftp', 'curl / wget to download files'], ['telnet', 'curl for an HTTP check'], ['traceroute', 'ping (HTTP) to check reachability'], ['nc', 'curl for HTTP requests']])
  def(n, { group: 'net', summary: `Not available in a browser (instead: ${alt})`, usage: n, limit: `A browser can't open arbitrary TCP/UDP connections, so Nimbus has no ${n}. Instead: ${alt}.` }, (c) => { c.err(`${n}: a browser can't open network connections of this kind.\n  Instead: ${alt}.\n`); return 1; });

// ---------------------------------------------------------------- developer & utilities
async function sandbox(c, kind, code) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.src = 'sandbox.html';
  frame.style.display = 'none';
  document.body.append(frame);
  try {
    return await new Promise((res, rej) => {
      const on = (e) => {
        if (e.source !== frame.contentWindow) return;
        const d = e.data || {};
        if (d.nimbus === 'ready') frame.contentWindow.postMessage({ nimbus: 'run', headless: true, kind, name: 'cmd', bytes: new TextEncoder().encode(code) }, '*');
        else if (d.nimbus === 'out') (d.cls === 'err' ? c.err : c.out)(d.text);
        else if (d.nimbus === 'exit') { removeEventListener('message', on); res(d.code); }
      };
      addEventListener('message', on);
      c.signal?.addEventListener('abort', () => { removeEventListener('message', on); rej(Object.assign(new Error('^C'), { code: 'EINTR' })); }, { once: true });
    });
  } finally { frame.remove(); }
}
def('js', { group: 'dev', aliases: ['node', 'deno'], summary: 'Run JavaScript in an isolated sandbox', usage: 'js -e "code"\njs file.js\ncommand | js', desc: 'The code runs in a sandbox with no access to Nimbus data. console.log prints to the terminal, and the value of the last return is shown.', examples: [['js -e "return [1,2,3].map(x => x * 2)"', ''], ['js script.js', '']] }, async (c) => {
  const code = c.args[0] === '-e' || c.args[0] === '-p' ? c.args.slice(1).join(' ') : c.args[0] ? await sys.fs.readText(c.resolve(c.args[0])) : c.stdin;
  if (!code.trim()) throw new UsageError('code required: js -e "…" or a file');
  return sandbox(c, 'js', c.args[0] === '-p' ? `return (${code})` : code);
});
def('python', { group: 'dev', aliases: ['python3', 'py'], summary: 'Run Python (Pyodide) in a sandbox', usage: 'python -c "code"\npython file.py', desc: 'Python 3 on WebAssembly (Pyodide). The first run downloads ~10 MB from a CDN. numpy, pandas and other packages bundled with Pyodide install automatically on import.', limit: "Python code has no access to Nimbus files or the network; input() isn't supported." }, async (c) => {
  const code = c.args[0] === '-c' ? c.args.slice(1).join(' ') : c.args[0] ? await sys.fs.readText(c.resolve(c.args[0])) : c.stdin;
  if (!code.trim()) throw new UsageError('code required: python -c "…" or a file');
  return sandbox(c, 'py', code);
});
def('bc', { group: 'dev', aliases: ['calc', 'expr'], summary: 'Calculator', usage: 'calc expression\necho "2^10" | bc', desc: 'Operators + - * / % ^, parentheses, functions sqrt, sin, cos, tan, ln, log, abs, round, constants pi, e. Numbers 0x.., 0b.., bitwise & | << >>.', examples: [['calc "2^32"', ''], ['calc "sqrt(2) * pi"', '']] }, async (c) => {
  const { evaluate, format } = await import('../expr.js');
  const src = c.args.filter((a) => a !== '-l' && a !== '-q').join(' ') || c.stdin;
  let st = 0;
  for (const line of splitLines(src)) { if (!line.trim() || line.trim() === 'quit') continue; try { c.out(format(evaluate(line.replace(/\bscale=\d+;?/, '')), 12) + '\n'); } catch (e) { c.err(`${c.name}: ${e.message}\n`); st = c.name === 'expr' ? 2 : 1; } }
  return st;
});
def('factor', { group: 'dev', summary: 'Factor a number into primes', usage: 'factor number…' }, (c) => {
  for (const a of c.args.length ? c.args : c.stdin.split(/\s+/).filter(Boolean)) {
    let n = BigInt(a); const f = [];
    for (let p = 2n; p * p <= n; p += p === 2n ? 1n : 2n) { while (n % p === 0n) { f.push(p); n /= p; } if (p > 10000000n) break; }
    if (n > 1n) f.push(n);
    c.out(`${a}: ${f.join(' ')}\n`);
  }
});
def('random', { group: 'dev', aliases: ['rand', 'dice'], summary: 'Random number', usage: 'random [min] max', examples: [['random 6', 'a die'], ['random 100 999', '']] }, (c) => { const [a, b] = c.args.map(Number); const lo = b != null ? a : 1, hi = b != null ? b : a || 100; c.out(String(lo + (crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo + 1))) + '\n'); });
def('uuidgen', { group: 'dev', aliases: ['uuid'], summary: 'Generate a UUID', usage: 'uuidgen [-n count]' }, (c) => { const { flags } = c.opts('n:'); for (let k = 0; k < Number(flags.n || 1); k++) c.out(crypto.randomUUID() + '\n'); });
def('pwgen', { group: 'security', aliases: ['password'], summary: 'Generate a strong password', usage: 'pwgen [-s] [-n] [length] [count]', opts: [['-s', 'with special characters'], ['-n', 'digits only (PIN)'], ['-w', 'from words (easy to remember)']], desc: 'Uses the cryptographic generator crypto.getRandomValues.' }, (c) => {
  const { flags, rest } = c.opts('snw');
  const len = Number(rest[0] || (flags.n ? 6 : flags.w ? 4 : 16)), count = Number(rest[1] || 1);
  const words = ['cloud', 'wind', 'river', 'mountain', 'leaf', 'sea', 'star', 'shore', 'city', 'sun', 'trail', 'stone', 'light', 'snow', 'whale', 'owl', 'bridge', 'sail', 'ray', 'island'];
  const set = flags.n ? '0123456789' : 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' + (flags.s ? '!@#$%^&*-_=+?' : '');
  const pick = (s) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  for (let k = 0; k < count; k++) c.out((flags.w ? Array.from({ length: len }, () => pick(words)).join('-') + '-' + pick('0123456789') + pick('0123456789') : Array.from({ length: len }, () => pick(set)).join('')) + '\n');
});
def('lorem', { group: 'dev', summary: 'Placeholder text', usage: 'lorem [paragraphs]' }, (c) => {
  const w = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat'.split(' ');
  const n = Math.min(50, Math.max(1, Number(c.args[0]) || 1));
  const sentence = () => { const s = Array.from({ length: 6 + Math.floor(Math.random() * 9) }, () => w[Math.floor(Math.random() * w.length)]); s[0] = s[0][0].toUpperCase() + s[0].slice(1); return s.join(' ') + '.'; };
  for (let p = 0; p < n; p++) c.out(Array.from({ length: 3 + Math.floor(Math.random() * 3) }, sentence).join(' ') + (p < n - 1 ? '\n\n' : '\n'));
});
def('morse', { group: 'fun', summary: 'Translate text into Morse code', usage: 'morse text' }, (c) => {
  const M = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', а: '.-', б: '-...', в: '.--', г: '--.', д: '-..', е: '.', ж: '...-', з: '--..', и: '..', й: '.---', к: '-.-', л: '.-..', м: '--', н: '-.', о: '---', п: '.--.', р: '.-.', с: '...', т: '-', у: '..-', ф: '..-.', х: '....', ц: '-.-.', ч: '---.', ш: '----', щ: '--.-', ъ: '--.--', ы: '-.--', ь: '-..-', э: '..-..', ю: '..--', я: '.-.-', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.' };
  c.out([...(c.args.join(' ') || c.stdin).toLowerCase()].map((ch) => (ch === ' ' ? '/' : M[ch] || '')).filter(Boolean).join(' ') + '\n');
});
const FORTUNES = ["The best code is the code you didn't have to write.", 'First make it work. Then make it clear. Then make it fast.', 'A backup you never tested is a hope, not a backup.', 'Complex is a lot of simple, put together badly.', 'A good variable name saves a comment.', 'If something can be automated, do it the second time, not the tenth.', 'Clouds are never in a hurry, and still end up everywhere.', 'A password of four random words is stronger than P@ssw0rd.'];
def('fortune', { group: 'fun', summary: 'Random wisdom', usage: 'fortune' }, (c) => c.out(FORTUNES[Math.floor(Math.random() * FORTUNES.length)] + '\n'));
def('cloudsay', { group: 'fun', aliases: ['cowsay'], summary: 'The Nimbus cloud says your text', usage: 'cloudsay text' }, (c) => {
  const t = c.args.join(' ') || c.stdin.trim() || 'Hello!';
  const lines = []; let cur = ''; for (const w of t.split(/\s+/)) { if ((cur + ' ' + w).trim().length > 38) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } lines.push(cur);
  const w = Math.max(...lines.map((l) => l.length));
  c.out(` ${'_'.repeat(w + 2)}\n${lines.map((l, k) => `${lines.length === 1 ? '<' : k === 0 ? '/' : k === lines.length - 1 ? '\\' : '|'} ${l.padEnd(w)} ${lines.length === 1 ? '>' : k === 0 ? '\\' : k === lines.length - 1 ? '/' : '|'}`).join('\n')}\n ${'-'.repeat(w + 2)}\n      \\\n       \\    .--.\n         .-(    ).\n        (___.__)__)\n`);
});
def('banner', { group: 'fun', aliases: ['figlet'], summary: 'Large lettering made of characters', usage: 'banner text' }, (c) => {
  const F = { A: ['  #  ', ' # # ', '#####', '#   #', '#   #'], B: ['#### ', '#   #', '#### ', '#   #', '#### '], C: [' ####', '#    ', '#    ', '#    ', ' ####'], D: ['#### ', '#   #', '#   #', '#   #', '#### '], E: ['#####', '#    ', '#### ', '#    ', '#####'], F: ['#####', '#    ', '#### ', '#    ', '#    '], G: [' ####', '#    ', '#  ##', '#   #', ' ####'], H: ['#   #', '#   #', '#####', '#   #', '#   #'], I: ['#####', '  #  ', '  #  ', '  #  ', '#####'], J: ['  ###', '    #', '    #', '#   #', ' ### '], K: ['#   #', '#  # ', '###  ', '#  # ', '#   #'], L: ['#    ', '#    ', '#    ', '#    ', '#####'], M: ['#   #', '## ##', '# # #', '#   #', '#   #'], N: ['#   #', '##  #', '# # #', '#  ##', '#   #'], O: [' ### ', '#   #', '#   #', '#   #', ' ### '], P: ['#### ', '#   #', '#### ', '#    ', '#    '], Q: [' ### ', '#   #', '# # #', '#  # ', ' ## #'], R: ['#### ', '#   #', '#### ', '#  # ', '#   #'], S: [' ####', '#    ', ' ### ', '    #', '#### '], T: ['#####', '  #  ', '  #  ', '  #  ', '  #  '], U: ['#   #', '#   #', '#   #', '#   #', ' ### '], V: ['#   #', '#   #', '#   #', ' # # ', '  #  '], W: ['#   #', '#   #', '# # #', '## ##', '#   #'], X: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'], Y: ['#   #', ' # # ', '  #  ', '  #  ', '  #  '], Z: ['#####', '   # ', '  #  ', ' #   ', '#####'], ' ': ['   ', '   ', '   ', '   ', '   '], '!': ['#', '#', '#', ' ', '#'], 0: [' ### ', '#  ##', '# # #', '##  #', ' ### '], 1: ['  #  ', ' ##  ', '  #  ', '  #  ', ' ### '], 2: [' ### ', '#   #', '  ## ', ' #   ', '#####'], 3: ['#### ', '    #', ' ### ', '    #', '#### '] };
  const t = (c.args.join(' ') || 'NIMBUS').toUpperCase().slice(0, 14);
  for (let r = 0; r < 5; r++) c.out([...t].map((ch) => (F[ch] || F[' '])[r]).join(' ') + '\n');
});
def('weather', { group: 'net', summary: 'Weather (wttr.in service)', usage: 'weather [city]', limit: 'The data comes from the third-party service wttr.in; if it is unavailable or blocks requests, the command reports an error.' }, async (c) => {
  const r = await sys.net.fetch(`https://wttr.in/${encodeURIComponent(c.args.join(' ') || '')}?format=3&lang=ru`, {}, { app: 'terminal' });
  c.out((await r.text()).trim() + '\n');
});
void getopts; void sprintf; void BUILTINS; void sleep;
