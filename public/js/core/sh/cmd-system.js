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
  nsh: { name: 'nsh', summary: 'Командная оболочка Nimbus', group: 'shell', usage: 'команда [аргументы] [| команда] [> файл]', desc: `Синтаксис близок к bash:
• Кавычки: "…" подставляет $переменные, '…' — нет, \\ экранирует символ.
• Переменные: имя=значение, $имя, \${имя:-по умолчанию}, \${#имя}, \${имя%шаблон}, \${имя/было/стало}, \${имя^^}. Специальные: $? $# $@ $1…$9 $$ $! $RANDOM $SECONDS.
• Подстановка: $(команда), \`команда\`, $((выражение)), {a,b,c}, {1..10}, ~, *, ?, [abc].
• Конвейеры и списки: a | b, a && b, a || b, a ; b, a & (в фоне), ! a.
• Перенаправления: > >> < 2> 2>&1 &> <<< и here-документы <<EOF.
• Условия: if/elif/else/fi, case … in … esac, test / [ ] / [[ ]].
• Циклы: for x in …; do …; done, while/until, break, continue.
• Функции: имя() { …; }, local, return. Псевдонимы: alias.
• Сценарии: файлы .nsh (или .sh). Запуск: ./script.nsh, nsh script.nsh или source script.nsh. При входе выполняется ~/.nshrc.
• Специальные файлы: /dev/null, /dev/clipboard (буфер обмена), /dev/stdout, /dev/stderr.
Клавиши: Tab — дополнение, ↑↓ — история, Ctrl+R — поиск в истории, Ctrl+C — прервать, Ctrl+L — очистить экран, Ctrl+A/E — начало/конец строки, Ctrl+U/K — удалить до начала/конца, Ctrl+W — удалить слово.`, limit: 'Конвейеры передают текст целиком, после завершения каждой команды, а не потоком. Массивы, trap, getopts и управление процессами POSIX (fg/bg с сигналами) не поддерживаются.' },
  nimbus: { name: 'nimbus', summary: 'Как устроен Nimbus и что умеет Терминал', group: 'system', usage: 'man nimbus', desc: 'Nimbus — операционная среда, работающая в браузере. Файлы хранятся в IndexedDB этого браузера (в серверном режиме — на сервере). Терминал управляет теми же файлами, приложениями, настройками, пользователями и службами, что и графический интерфейс: команды settings, apps, ps, kill, systemctl, shield, sudo, open. Всё, что требует настоящего железа (Wi‑Fi, Bluetooth, ядро ОС, сокеты), браузер не даёт — такие команды честно об этом сообщают и предлагают ближайшую замену.' },
  terminal: { name: 'terminal', summary: 'Окно Терминала: клавиши и возможности', group: 'shell', usage: 'man terminal', desc: `Ввод и редактирование:
• Enter — выполнить; незаконченная команда (открытая кавычка, if без fi, \\ в конце) продолжается на следующей строке с приглашением >.
• Tab — дополнить команду, путь, $переменную, параметр (-x), имя приложения или ключ настройки; если вариантов несколько — показать их.
• ↑ ↓ — история; Ctrl+R — поиск по истории (Ctrl+R ещё раз — более ранние совпадения, Enter — выполнить, Esc — отмена).
• !! — последняя команда, !n — команда номер n, !-2 — предпоследняя, !текст — последняя, начинающаяся с текста, !$ — последний аргумент, ^было^стало — исправить последнюю команду.
• Ctrl+C — прервать (или сбросить строку), Ctrl+D — выход на пустой строке, Ctrl+L — очистить экран, Ctrl+A/E — в начало/конец, Ctrl+U/K — удалить до начала/конца, Ctrl+W — удалить слово, Ctrl+Y — вставить удалённое.
• Вставка нескольких строк выполняет их по очереди.
Окно: ⌘T (Ctrl+Shift+T) — вкладка, ⌘N — окно, ⌘K — очистить прокрутку, ⌘+ / ⌘− / ⌘0 — размер шрифта, ⌘1…9 — перейти на вкладку. Тема, курсор, шрифт и приглашение — в меню «Вид» и в Настройках (команда: settings list terminal).
На iPad внизу есть панель клавиш: esc, tab, ctrl (нажмите, затем букву — например ctrl, затем c), стрелки и символы, которых нет на экранной клавиатуре.
Приглашение задаётся настройкой terminal.prompt или переменной PS1: \\u — пользователь, \\h — компьютер, \\w — папка, \\W — её имя, \\$ — $ или # под sudo, \\t — время, \\n — новая строка, \\e[…m — цвет.`, limit: 'Полноэкранные программы (vim, less, mc) не поддерживаются: файлы открываются в Текстовом редакторе (edit файл), длинный вывод листается прокруткой.' },
};
def('man', { group: 'shell', aliases: ['info'], summary: 'Справочная страница команды', usage: 'man команда\nman nsh — синтаксис оболочки\nman nimbus — об устройстве системы', examples: [['man grep', ''], ['man nsh', '']] }, (c) => {
  const n = c.args.find((a) => !/^-|^\d$/.test(a));
  if (!n) throw new UsageError('какую страницу открыть? Например: man ls. Список команд: help');
  const d = TOPICS[n] || docOf(n);
  if (!d) { const s = suggest(n, [...allDocs().keys()]); c.err(`man: нет справки для «${n}»${s.length ? `. Возможно: ${s.join(', ')}` : ''}. Поиск: apropos ${n}\n`); return 1; }
  c.out(manPage(d, { color: c.tty }) + (d.builtin ? '\n    (встроенная команда оболочки)\n' : '\n'));
});
def('commands', { group: 'shell', summary: 'Все команды по разделам', usage: 'commands [раздел]' }, (c) => {
  const docs = allDocs();
  const want = c.args[0];
  c.out(c.color('1', `Nimbus Terminal — ${docs.size} команд. Подробно: man <команда>, синтаксис: man nsh, поиск: apropos <слово>`) + '\n');
  for (const [g, title] of Object.entries(GROUPS)) {
    if (want && g !== want && !title.toLowerCase().includes(want.toLowerCase())) continue;
    const list = [...docs.values()].filter((d) => d.group === g).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) continue;
    c.out('\n' + c.color('1;34', title) + c.color('2', ` (${list.length})`) + '\n');
    if (want) for (const d of list) c.out(`  ${d.name.padEnd(14)} ${d.summary}\n`);
    else c.out(grid(list.map((d) => '  ' + d.name), c.ui?.cols?.() || 80));
  }
});
def('apropos', { group: 'shell', aliases: ['whatis'], summary: 'Найти команду по описанию', usage: 'apropos слово', examples: [['apropos архив', ''], ['whatis grep', 'краткое описание']] }, (c) => {
  if (!c.args.length) throw new UsageError('что искать?');
  if (c.name === 'whatis') { for (const n of c.args) { const d = docOf(n); c.out(d ? `${n} — ${d.summary}\n` : `${n}: ничего не найдено\n`); } return; }
  const q = c.args.join(' ').toLowerCase();
  const hits = [...allDocs().values()].filter((d) => (d.name + ' ' + d.summary + ' ' + (d.desc || '')).toLowerCase().includes(q));
  for (const d of hits) c.out(`${c.color('1', d.name.padEnd(14))} ${d.summary}\n`);
  if (!hits.length) { c.err(`apropos: ничего не найдено по «${q}»\n`); return 1; }
});
def('tldr', { group: 'shell', summary: 'Короткие примеры использования команды', usage: 'tldr команда' }, (c) => {
  const d = docOf(c.args[0] || '');
  if (!d) throw new UsageError('нужно имя команды');
  c.out(c.color('1', d.name) + ' — ' + d.summary + '\n\n');
  for (const [e, x] of d.examples || []) c.out(`${x ? c.color('2', '• ' + x) + '\n' : ''}  ${c.color('32', e)}\n`);
  if (!d.examples?.length) c.out(`  ${d.usage}\n`);
});
def('clear', { group: 'shell', aliases: ['cls', 'reset'], summary: 'Очистить экран терминала', usage: 'clear' }, (c) => { c.ui?.clear?.(); });
def('env', { group: 'shell', aliases: ['printenv'], summary: 'Переменные окружения', usage: 'env [ИМЯ=значение… команда]\nprintenv [ИМЯ]' }, async (c) => {
  const set = []; let k = 0;
  for (; k < c.args.length && /^[A-Za-z_]\w*=/.test(c.args[k]); k++) set.push(c.args[k]);
  if (c.args[k] && c.name === 'env') { const sh = c.sh.child(); for (const a of set) { const [n, ...v] = a.split('='); sh.set(n, v.join('='), { exp: true }); } return sh.call(c.args.slice(k), { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); }
  if (c.name === 'printenv' && c.args[0]) { const v = c.env[c.args[0]]; if (v == null) return 1; c.out(v + '\n'); return; }
  for (const [n, v] of Object.entries(c.env).sort()) c.out(`${n}=${v}\n`);
});
def('sleep', { group: 'shell', summary: 'Подождать', usage: 'sleep секунды[s|m|h]', examples: [['sleep 5 && say готово', '']] }, async (c) => {
  const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(c.args[0] || '');
  if (!m) throw new UsageError('нужно время, например 5, 1.5, 2m');
  await c.sleep(Number(m[1]) * { '': 1000, s: 1000, m: 60000, h: 3600000 }[m[2]]);
});
def('nsh', { group: 'shell', aliases: ['sh', 'bash', 'zsh'], summary: 'Запустить сценарий или команду в новой оболочке', usage: 'nsh [-c команда] [сценарий [арг…]]', examples: [['nsh backup.nsh', ''], ['nsh -c "echo $((2+2))"', '']] }, async (c) => {
  if (c.args[0] === '-c') return c.sh.child().run(c.args.slice(1).join(' '), { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
  if (!c.args[0]) { c.err(`${c.name}: вы уже в оболочке nsh. Справка: man nsh\n`); return 0; }
  return c.sh.runScript(c.resolve(c.args[0]), c.args.slice(1), { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
});
def('watch', { group: 'shell', summary: 'Повторять команду и показывать результат', usage: 'watch [-n секунды] команда', desc: 'Обновляет вывод на месте, пока не нажать Ctrl+C.', examples: [['watch -n 2 ps', '']] }, async (c) => {
  const { flags, rest } = c.opts('n:t', { stopAtFirst: true });
  if (!rest.length) throw new UsageError('нужна команда');
  const every = Number(flags.n || 2) * 1000;
  for (;;) {
    const out = await c.capture(rest.join(' '));
    const head = flags.t ? '' : `Каждые ${every / 1000} с: ${rest.join(' ')}    ${new Date().toLocaleTimeString('ru')}\n\n`;
    if (c.ui?.live) c.ui.live(head + out); else c.out(head + out);
    await c.sleep(every);
  }
});
def('repeat', { group: 'shell', summary: 'Выполнить команду N раз', usage: 'repeat N команда' }, async (c) => {
  const [n, ...cmd] = c.args; let st = 0;
  for (let k = 0; k < Number(n); k++) { c.check(); st = await c.sh.call(cmd, { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); }
  return st;
});
def('timeout', { group: 'shell', summary: 'Прервать команду, если она идёт дольше', usage: 'timeout секунды команда' }, async (c) => {
  const [s, ...cmd] = c.args;
  const ctrl = new AbortController();
  c.signal?.addEventListener('abort', () => ctrl.abort());
  const t = setTimeout(() => ctrl.abort(), Number(s) * 1000);
  try { return await c.sh.call(cmd, { out: c.out, err: c.err, tty: c.tty, signal: ctrl.signal }); }
  catch (e) { if (ctrl.signal.aborted && !c.signal?.aborted) { c.err(`timeout: время вышло (${s} с)\n`); return 124; } throw e; }
  finally { clearTimeout(t); }
});

// ---------------------------------------------------------------- date & time
const fmtDate = (d, f, utc) => {
  const g = (k) => (utc ? d['getUTC' + k]() : d['get' + k]());
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const days = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return f.replace(/%([YmdHMSjaAbBeyZsFTRDuVpIn%])/g, (_, k) => ({ Y: g('FullYear'), y: p(g('FullYear') % 100), m: p(g('Month') + 1), d: p(g('Date')), e: String(g('Date')).padStart(2), H: p(g('Hours')), I: p(g('Hours') % 12 || 12), p: g('Hours') < 12 ? 'AM' : 'PM', M: p(g('Minutes')), S: p(g('Seconds')), j: p(Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5), 3), a: days[g('Day')].slice(0, 2), A: days[g('Day')], b: months[g('Month')].slice(0, 3), B: months[g('Month')], Z: utc ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone, s: Math.floor(d / 1000), F: `${g('FullYear')}-${p(g('Month') + 1)}-${p(g('Date'))}`, T: `${p(g('Hours'))}:${p(g('Minutes'))}:${p(g('Seconds'))}`, R: `${p(g('Hours'))}:${p(g('Minutes'))}`, D: `${p(g('Month') + 1)}/${p(g('Date'))}/${p(g('FullYear') % 100)}`, u: g('Day') || 7, V: p(isoWeek(d)), n: '\n', '%': '%' }[k]));
};
const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
def('date', { group: 'system', summary: 'Текущие дата и время', usage: 'date [-u] [-d ДАТА] [+ФОРМАТ]', opts: [['-u', 'в UTC'], ['-d ДАТА', 'показать указанную дату (ISO, «@секунды»)'], ['-I', 'формат ISO 8601'], ['+ФОРМАТ', '%Y %m %d %H %M %S %A %B %j %V %s %F %T %Z…']], examples: [['date +%F', '2026-12-17'], ['date -d @0', 'начало эпохи Unix']], limit: 'Системное время задаёт устройство; изменить его из браузера нельзя. Часовой пояс Nimbus меняется в Настройках → Дата и время.' }, (c) => {
  const { flags, rest } = c.opts('ud:IR');
  const d = flags.d ? (flags.d.startsWith('@') ? new Date(Number(flags.d.slice(1)) * 1000) : new Date(flags.d)) : new Date();
  if (isNaN(d)) throw new UsageError(`неверная дата «${flags.d}»`);
  if (rest[0]?.startsWith('+')) { c.out(fmtDate(d, rest[0].slice(1), flags.u) + '\n'); return; }
  if (flags.I) { c.out(d.toISOString().slice(0, 10) + '\n'); return; }
  if (flags.R) { c.out(d.toUTCString() + '\n'); return; }
  const tz = sys.settings?.get?.('time.zone');
  c.out(d.toLocaleString('ru', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: flags.u ? 'UTC' : tz && tz !== 'auto' ? tz : undefined, timeZoneName: 'short' }) + '\n');
});
def('cal', { group: 'system', aliases: ['ncal'], summary: 'Календарь на месяц или год', usage: 'cal [-3] [[месяц] год]' }, (c) => {
  const { flags, rest } = c.opts('3ym');
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  if (rest.length === 1) { y = Number(rest[0]); m = null; } else if (rest.length === 2) { m = Number(rest[0]) - 1; y = Number(rest[1]); }
  const month = (yy, mm) => {
    const title = new Date(yy, mm, 1).toLocaleString('ru', { month: 'long', year: 'numeric' }).replace(' г.', '');
    const lines = [title.padStart(Math.floor((20 + title.length) / 2)).padEnd(20), 'Пн Вт Ср Чт Пт Сб Вс'];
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
def('uptime', { group: 'system', summary: 'Сколько работает система и нагрузка', usage: 'uptime' }, (c) => {
  const up = performance.now();
  c.out(`${new Date().toLocaleTimeString('ru')}  работает ${duration(up)},  пользователь: ${sys.users.current?.name || '—'},  нагрузка: ${Math.round(sys.proc.load.cpu || 0)}%  ${sys.proc.load.fps || 0} кадр/с\n`);
});

// ---------------------------------------------------------------- who am I
def('whoami', { group: 'security', summary: 'Имя текущего пользователя', usage: 'whoami' }, (c) => c.out((c.env.SUDO_USER ? 'root' : sys.users.current?.name || 'root') + '\n'));
def('id', { group: 'security', summary: 'Пользователь, роль и права', usage: 'id [пользователь]' }, (c) => {
  const u = c.args[0] ? sys.users.get(c.args[0]) : sys.users.current;
  if (!u) throw new Error(`${c.args[0]}: нет такого пользователя`);
  const role = sys.users.raw(u.name)?.role || 'standard';
  c.out(`uid=${u.name} (${u.fullName}) роль=${role}${role === 'admin' ? ' группы=admin,staff' : ' группы=staff'}${u.name === sys.users.current?.name && sys.users.isElevated() ? ' (повышены через sudo)' : ''}\n`);
});
def('groups', { group: 'security', summary: 'Группы пользователя', usage: 'groups [пользователь]' }, (c) => { const u = sys.users.raw(c.args[0] || sys.users.current?.name); c.out((u?.role === 'admin' ? 'admin staff' : 'staff') + '\n'); });
def('users', { group: 'security', summary: 'Учётные записи этого компьютера', usage: 'users [-l]' }, (c) => {
  const list = sys.users.list();
  if (!c.args.includes('-l')) { c.out(list.map((u) => u.name).join(' ') + '\n'); return; }
  for (const u of list) c.out(`${u.name.padEnd(14)} ${u.fullName.padEnd(22)} ${(u.role === 'admin' ? 'администратор' : u.role === 'guest' ? 'гость' : 'обычный').padEnd(14)} ${u.disabled ? 'отключена' : ''}${u.lastLogin ? 'вход ' + new Date(u.lastLogin).toLocaleString('ru') : ''}\n`);
});
def('who', { group: 'security', aliases: ['w'], summary: 'Кто сейчас вошёл', usage: 'who' }, (c) => { const u = sys.users.current; c.out(`${u?.name || 'root'}  console  ${new Date(Date.now() - performance.now()).toLocaleString('ru')}\n`); });
def('last', { group: 'security', aliases: ['faillog'], summary: 'Журнал входов и неудачных попыток', usage: 'last [-n N]' }, async (c) => {
  const { flags } = c.opts('n:');
  const h = (await sys.kv.get('auth.history', [])).slice(-Number(flags.n || 20)).reverse();
  if (!h.length) c.out('Журнал входов пуст\n');
  for (const e of h) c.out(`${(e.user || '').padEnd(12)} ${new Date(e.t).toLocaleString('ru').padEnd(22)} ${e.ok ? c.color('32', 'успешно') : c.color('31', 'неверный пароль')}${e.kind ? ' · ' + e.kind : ''}\n`);
});
def('sudo', { group: 'security', summary: 'Выполнить команду с правами администратора', usage: 'sudo [-k] [-v] команда [арг…]', desc: 'Спрашивает пароль администратора; после ввода права действуют несколько минут (как в macOS). Пароль проверяется той же системой, что и экран входа, включая защиту от подбора.', opts: [['-k', 'сбросить повышенные права'], ['-v', 'только ввести пароль']], examples: [['sudo chown anna Общий.txt', ''], ['sudo -k', '']] }, async (c) => {
  const { flags, rest } = c.opts('kvs', { stopAtFirst: true });
  if (flags.k) { sys.users.dropElevation(); return 0; }
  if (!sys.users.isElevated()) {
    const me = sys.users.current;
    const admin = sys.users.isAdmin() ? me.name : sys.users.admins()[0]?.name;
    if (!admin) throw new Error('в системе нет администратора');
    for (let tries = 0; tries < 3; tries++) {
      const pw = await c.readLine(`[sudo] пароль ${admin === me.name ? 'для ' + admin : 'администратора ' + admin}: `, { secret: true });
      if (pw == null) return 1;
      const r = await sys.users.elevate(pw, admin).catch((e) => ({ ok: false, error: e }));
      if (r === true || r?.ok) break;
      c.err(r?.error?.code === 'ELOCKED' || r?.lockedMs ? 'sudo: вход временно заблокирован после неудачных попыток\n' : 'Неверный пароль, попробуйте ещё раз.\n');
      if (r?.lockedMs || tries === 2) { c.err('sudo: 3 неверные попытки\n'); return 1; }
    }
    if (!sys.users.isElevated()) return 1;
  }
  if (flags.v || !rest.length) return 0;
  sys.log.notice('sudo', `${sys.users.current?.name}: ${rest.join(' ')}`);
  const sh = c.sh.child();
  sh.set('SUDO_USER', sys.users.current?.name || '', { exp: true }); sh.set('USER', 'root', { exp: true });
  return sh.call(rest, { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
});
def('su', { group: 'security', summary: 'Сменить пользователя', usage: 'su [пользователь]', desc: 'Открывает экран входа для другого пользователя; текущий сеанс сохраняется.' }, () => { sys.shell.lock('switch'); });
def('passwd', { group: 'security', summary: 'Сменить пароль', usage: 'passwd [пользователь]' }, async (c) => {
  const name = c.args[0] || sys.users.current.name;
  const self = name === sys.users.current.name;
  const cur = self ? await c.readLine('Текущий пароль: ', { secret: true }) : null;
  if (self && cur == null) return 1;
  const a = await c.readLine('Новый пароль: ', { secret: true });
  const b = await c.readLine('Повторите новый пароль: ', { secret: true });
  if (a == null || a !== b) { c.err('passwd: пароли не совпадают\n'); return 1; }
  const { passwordStrength } = await import('../users.js');
  const s = passwordStrength(a);
  if (s.score < 2) c.err(`passwd: слабый пароль${s.hint ? ' — ' + s.hint : ''}\n`);
  await (self ? sys.users.setPassword(name, a, cur) : sys.users.withAdmin(() => sys.users.setPassword(name, a), 'смена пароля пользователя ' + name));
  c.out('Пароль изменён\n');
});
def('useradd', { group: 'security', aliases: ['adduser'], summary: 'Создать пользователя', usage: 'useradd [-a] [-n "Полное имя"] логин', opts: [['-a', 'администратор'], ['-g', 'гость'], ['-n ИМЯ', 'полное имя']] }, async (c) => {
  const { flags, rest } = c.opts('agn:');
  const name = rest[0]; if (!name) throw new UsageError('нужен логин');
  const pw = await c.readLine(`Пароль для ${name}: `, { secret: true });
  if (!pw) return 1;
  if ((await c.readLine('Повторите пароль: ', { secret: true })) !== pw) { c.err('useradd: пароли не совпадают\n'); return 1; }
  await sys.users.withAdmin(() => sys.users.create({ name, fullName: flags.n || name, password: pw, role: flags.a ? 'admin' : flags.g ? 'guest' : 'standard' }), 'создание пользователя');
  c.out(`Создан пользователь ${name}\n`);
});
def('userdel', { group: 'security', summary: 'Удалить пользователя', usage: 'userdel [-k] логин', opts: [['-k', 'сохранить домашнюю папку']] }, async (c) => {
  const { flags, rest } = c.opts('kr');
  if (!rest[0]) throw new UsageError('нужен логин');
  if (!(await conf(c, `Удалить пользователя ${rest[0]}${flags.k ? '' : ' вместе с его файлами'}?`))) return 1;
  await sys.users.withAdmin(() => sys.users.remove(rest[0], { deleteHome: !flags.k }), 'удаление пользователя');
});
def('usermod', { group: 'security', summary: 'Изменить роль или имя пользователя', usage: 'usermod [-r admin|standard|guest] [-n "Имя"] [-L|-U] логин', opts: [['-r РОЛЬ', 'роль'], ['-n ИМЯ', 'полное имя'], ['-L / -U', 'отключить / включить учётную запись']] }, async (c) => {
  const { flags, rest } = c.opts('r:n:LU');
  const patch = {}; if (flags.r) patch.role = flags.r; if (flags.n) patch.fullName = flags.n; if (flags.L) patch.disabled = true; if (flags.U) patch.disabled = false;
  await sys.users.withAdmin(() => sys.users.update(rest[0], patch), 'изменение пользователя');
});
def('lock', { group: 'security', aliases: ['lockscreen'], summary: 'Заблокировать экран', usage: 'lock' }, () => { sys.shell.lock(); });
def('logout', { group: 'security', summary: 'Выйти из учётной записи', usage: 'logout' }, () => { sys.shell.logout(); });

// ---------------------------------------------------------------- Shield antivirus
def('shield', { group: 'security', aliases: ['scan', 'av'], summary: 'Антивирус Shield: проверка файлов и карантин', usage: 'shield scan [путь…]\nshield quarantine\nshield restore ID\nshield delete ID\nshield status', desc: 'Проверка по базе сигнатур (SHA-256), по содержимому (макросы, скрипты, двойные расширения, исполняемые файлы под видом документов) и по архивам. Подозрительные файлы при сохранении попадают в карантин.', examples: [['shield scan ~/Downloads', ''], ['shield quarantine', '']] }, async (c) => {
  let [sub, ...a] = c.args;
  if (c.name === 'scan') { a = c.args; sub = 'scan'; }
  sub = sub || 'status';
  if (sub === 'status') {
    const { ENGINE_VERSION, KNOWN_BAD } = await import('../../scanner.js');
    c.out(`Shield ${ENGINE_VERSION} · сигнатур: ${KNOWN_BAD.size} · защита в реальном времени: ${sys.fs.realtime() ? c.color('32', 'включена') : c.color('31', 'выключена')} · в карантине: ${(await sys.fs.quarantine()).length}\n`);
    return;
  }
  if (sub === 'quarantine' || sub === 'q') { const q = await sys.fs.quarantine(); if (!q.length) c.out('Карантин пуст\n'); for (const x of q) c.out(`${String(x.id).slice(0, 8)}  ${new Date(x.t || x.date || Date.now()).toLocaleString('ru')}  ${x.path}  ${c.color('31', (x.threats || []).map((t) => t.name).join(', '))}\n`); return; }
  if (sub === 'restore' || sub === 'delete') {
    const q = await sys.fs.quarantine(); const it = q.find((x) => String(x.id).startsWith(a[0] || '-'));
    if (!it) throw new Error(`${a[0]}: нет такой записи в карантине`);
    if (sub === 'restore') { if (!(await conf(c, `Файл признан опасным (${(it.threats || []).map((t) => t.name).join(', ')}). Всё равно восстановить?`))) return 1; c.out(`Восстановлено: ${await sys.fs.restoreQuarantined(it.id)}\n`); }
    else { await sys.fs.purgeQuarantined(it.id); c.out('Удалено навсегда\n'); }
    return;
  }
  if (sub !== 'scan') throw new UsageError(`неизвестная подкоманда ${sub}`);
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
      if (r.verdict !== 'clean') { bad++; c.out(`${r.verdict === 'malicious' ? c.color('1;31', 'УГРОЗА') : c.color('33', 'подозрение')}  ${e.path}\n${r.threats.map((x) => `        ${x.name}: ${x.detail}`).join('\n')}\n`); }
    }
  }
  c.out(`\nПроверено файлов: ${files}, найдено угроз: ${bad}\n`);
  sys.log.notice('shield', `Проверка из Терминала: ${files} файлов, угроз: ${bad}`);
  return bad ? 1 : 0;
});
def('perms', { group: 'security', summary: 'Разрешения приложений', usage: 'perms [приложение]\nperms set приложение разрешение granted|denied|ask', examples: [['perms browser', ''], ['perms set notes notifications denied', '']] }, async (c) => {
  const { PERMS } = await import('../perms.js');
  if (c.args[0] === 'set') { const [, app, perm, state] = c.args; if (!PERMS[perm]) throw new UsageError(`неизвестное разрешение. Есть: ${Object.keys(PERMS).join(', ')}`); await sys.perms.set(findApp(app) || app, perm, state); return; }
  const apps = c.args[0] ? [sys.apps.get(findApp(c.args[0]))].filter(Boolean) : sys.apps.all();
  for (const a of apps) { const row = Object.keys(PERMS).map((p) => [p, sys.perms.status(a.id, p)]).filter(([, s]) => s && s !== 'unset' && s !== 'ask'); if (row.length || c.args[0]) c.out(`${c.color('1', a.name)}: ${row.map(([p, s]) => `${PERMS[p].name || p}=${s === 'granted' ? c.color('32', 'да') : c.color('31', 'нет')}`).join(', ') || 'нет решений'}\n`); }
});

// ---------------------------------------------------------------- system info
def('hostname', { group: 'system', summary: 'Имя компьютера', usage: 'hostname [новое-имя]' }, async (c) => { if (c.args[0]) { await sys.users.withAdmin(() => sys.settings.set('system.hostname', c.args[0]), 'смена имени компьютера'); return; } c.out((sys.settings.get('system.hostname') || 'nimbus') + '\n'); });
def('uname', { group: 'system', summary: 'Сведения о системе', usage: 'uname [-a] [-s] [-r] [-m] [-n]' }, (c) => {
  const { flags } = c.opts('asrmnvop');
  const ua = navigator.userAgent;
  const parts = { s: 'Nimbus', n: sys.settings.get('system.hostname') || 'nimbus', r: sys.version, v: `сборка ${sys.build} (${sys.mode === 'server' ? 'сервер' : 'локальный'})`, m: /arm|aarch64|iPad|iPhone|Mac/.test(ua) && navigator.maxTouchPoints > 1 ? 'arm64' : /x86_64|Win64|x64|amd64/i.test(ua) ? 'x86_64' : 'unknown', o: 'Nimbus/Web' };
  const keys = flags.a ? ['s', 'n', 'r', 'v', 'm', 'o'] : Object.keys(parts).filter((k) => flags[k]);
  c.out((keys.length ? keys : ['s']).map((k) => parts[k]).join(' ') + '\n');
});
def('arch', { group: 'system', summary: 'Архитектура', usage: 'arch' }, (c) => c.sh.call(['uname', '-m'], c));
def('nproc', { group: 'system', summary: 'Число ядер процессора', usage: 'nproc' }, (c) => c.out((navigator.hardwareConcurrency || 1) + '\n'));
def('free', { group: 'system', summary: 'Память', usage: 'free [-h]', limit: 'Браузер сообщает только приблизительный объём памяти устройства (navigator.deviceMemory) и, в Chrome, размер кучи JavaScript. Safari не сообщает ничего из этого.' }, (c) => {
  const h = c.args.includes('-h');
  const f = (n) => (n == null ? 'н/д' : h ? humanSize(n) : String(Math.round(n / 1024)));
  const dev = navigator.deviceMemory ? navigator.deviceMemory * 2 ** 30 : null, m = performance.memory;
  c.out(`${''.padEnd(12)}${'всего'.padStart(12)}${'занято'.padStart(12)}${'свободно'.padStart(12)}\n`);
  c.out(`${'Устройство:'.padEnd(12)}${f(dev).padStart(12)}${'н/д'.padStart(12)}${'н/д'.padStart(12)}\n`);
  c.out(`${'Nimbus JS:'.padEnd(12)}${f(m?.jsHeapSizeLimit).padStart(12)}${f(m?.usedJSHeapSize).padStart(12)}${f(m ? m.jsHeapSizeLimit - m.usedJSHeapSize : null).padStart(12)}\n`);
});
def('neofetch', { group: 'system', aliases: ['fastfetch', 'sysinfo', 'sw_vers'], summary: 'Сводка о системе с логотипом', usage: 'neofetch' }, async (c) => {
  const art = ['      .--.      ', '   .-(    ).    ', '  (___.__)__)   ', '                ', '   N I M B U S  '];
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const u = sys.users.current;
  const info = [
    c.color('1;36', `${u?.name || 'root'}@${sys.settings.get('system.hostname') || 'nimbus'}`), '─'.repeat(22),
    `${c.color('1;36', 'ОС')}: Nimbus ${sys.version} (${sys.build})`, `${c.color('1;36', 'Режим')}: ${sys.mode === 'server' ? 'сервер' : 'локальный, данные в браузере'}`,
    `${c.color('1;36', 'Браузер')}: ${(/(Edg|Chrome|Firefox|Version)\/([\d.]+)/.exec(navigator.userAgent) || [, 'неизвестно', ''])[1].replace('Version', 'Safari')} ${(/(Edg|Chrome|Firefox|Version)\/([\d.]+)/.exec(navigator.userAgent) || [])[2] || ''}`,
    `${c.color('1;36', 'Работает')}: ${duration(performance.now())}`, `${c.color('1;36', 'Оболочка')}: nsh ${sys.version}`,
    `${c.color('1;36', 'Экран')}: ${screen.width}×${screen.height} @${devicePixelRatio}x`, `${c.color('1;36', 'Тема')}: ${sys.theme.dark ? 'тёмная' : 'светлая'}, акцент ${sys.settings.get('appearance.accent')}`,
    `${c.color('1;36', 'Ядра')}: ${navigator.hardwareConcurrency || '?'}`, `${c.color('1;36', 'Хранилище')}: ${est ? `${humanSize(est.usage)} / ${humanSize(est.quota)}` : 'н/д'}`,
    `${c.color('1;36', 'Приложения')}: ${sys.apps.all().length}, процессов: ${sys.proc.list().length}`,
  ];
  for (let k = 0; k < info.length; k++) c.out(c.color('1;34', art[k] || ' '.repeat(16)) + '  ' + info[k] + '\n');
});
def('ps', { group: 'system', summary: 'Список процессов', usage: 'ps [-a] [-x]', desc: 'Процессы Nimbus: приложения, службы и задачи. CPU — доля времени главного потока браузера.', examples: [['ps | grep terminal', '']] }, (c) => {
  c.out(`${'PID'.padStart(6)}  ${'ПОЛЬЗ.'.padEnd(10)} ${'%CPU'.padStart(5)}  ${'СОСТ.'.padEnd(10)} ${'ВРЕМЯ'.padStart(9)}  КОМАНДА\n`);
  for (const p of sys.proc.list().sort((a, b) => a.pid - b.pid)) c.out(`${String(p.pid).padStart(6)}  ${String(p.user).padEnd(10)} ${(p.cpuPct || 0).toFixed(1).padStart(5)}  ${({ running: 'работает', suspended: 'заморожен', zombie: 'завершён' }[p.state] || p.state).padEnd(10)} ${duration(Date.now() - p.started).padStart(9)}  ${p.name}${p.kind === 'service' ? c.color('2', ' [служба]') : ''}\n`);
});
def('top', { group: 'system', aliases: ['htop'], summary: 'Процессы и нагрузка в реальном времени', usage: 'top [-n обновлений]', desc: 'Обновляется каждую секунду, пока не нажать Ctrl+C или q. Подробнее — Диспетчер задач.' }, async (c) => {
  const { flags } = c.opts('n:d:');
  for (let k = 0; !flags.n || k < Number(flags.n); k++) {
    const L = sys.proc.load, m = performance.memory;
    const procs = sys.proc.list().sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0)).slice(0, 20);
    const txt = `Nimbus top — ${new Date().toLocaleTimeString('ru')}  работает ${duration(performance.now())}\nЗагрузка: ${Math.round(L.cpu || 0)}%  Кадров/с: ${L.fps || 0}  Процессов: ${sys.proc.list().length}${m ? `  Память JS: ${humanSize(m.usedJSHeapSize)}` : ''}  Окон: ${sys.wm?.wins.length || 0}\n\n${'PID'.padStart(6)} ${'%CPU'.padStart(6)} ${'ПРОБУЖД.'.padStart(9)}  КОМАНДА\n` + procs.map((p) => `${String(p.pid).padStart(6)} ${(p.cpuPct || 0).toFixed(1).padStart(6)} ${String(p.wakeups).padStart(9)}  ${p.name}`).join('\n') + '\n';
    if (c.ui?.live && c.tty) c.ui.live(txt); else { c.out(txt); if (!flags.n) break; }
    await c.sleep(Number(flags.d || 1) * 1000);
  }
});
async function killProcs(c, procs, sig) { let st = 0; for (const p of procs) { const ok = await sys.proc.kill(p.pid, sig).catch((e) => { c.err(`kill: ${p.pid}: ${e.message}\n`); return false; }); if (ok === false) st = 1; } return st; }
def('kill', { group: 'system', summary: 'Завершить процесс по номеру', usage: 'kill [-9|-KILL|-STOP|-CONT] PID…\nkill -l', desc: 'TERM — вежливо закрыть (приложение может спросить о несохранённых данных), KILL — немедленно, STOP/CONT — заморозить/разморозить. %N — фоновая задача терминала.' }, async (c) => {
  if (c.args[0] === '-l') { c.out('TERM KILL STOP CONT\n'); return; }
  let sig = 'TERM'; const a = [...c.args];
  if (a[0]?.startsWith('-')) { const s = a.shift().slice(1).toUpperCase(); sig = { 9: 'KILL', 15: 'TERM', 19: 'STOP', 18: 'CONT' }[s] || s.replace(/^SIG/, ''); }
  if (!['TERM', 'KILL', 'STOP', 'CONT'].includes(sig)) throw new UsageError(`неизвестный сигнал ${sig}`);
  let st = 0;
  for (const x of a) {
    if (x.startsWith('%')) { const j = c.sh.jobs.find((y) => String(y.id) === x.slice(1)); if (j) { j.ctrl.abort(); continue; } c.err(`kill: ${x}: нет такой задачи\n`); st = 1; continue; }
    const p = sys.proc.get(x);
    if (!p) { c.err(`kill: (${x}) — нет такого процесса\n`); st = 1; continue; }
    if (p.critical) { c.err(`kill: ${x}: ${p.name} — системный процесс, его нельзя завершить\n`); st = 1; continue; }
    st |= await killProcs(c, [p], sig);
  }
  return st;
});
def('killall', { group: 'system', aliases: ['pkill'], summary: 'Завершить процессы по имени', usage: 'killall [-9] имя', examples: [['killall browser', '']] }, async (c) => {
  const a = [...c.args]; let sig = 'TERM'; if (a[0] === '-9' || a[0] === '-KILL') { a.shift(); sig = 'KILL'; }
  const q = (a[0] || '').toLowerCase(); if (!q) throw new UsageError('нужно имя');
  const id = findApp(q);
  const procs = sys.proc.list().filter((p) => !p.critical && (p.appId === id || p.name.toLowerCase() === q || (c.name === 'pkill' && p.name.toLowerCase().includes(q))));
  if (!procs.length) { c.err(`${c.name}: нет процессов «${a[0]}»\n`); return 1; }
  return killProcs(c, procs, sig);
});
def('pgrep', { group: 'system', aliases: ['pidof'], summary: 'Номера процессов по имени', usage: 'pgrep имя' }, (c) => {
  const q = (c.args[0] || '').toLowerCase(); const ps = sys.proc.list().filter((p) => p.name.toLowerCase().includes(q) || p.appId === q);
  c.out(ps.map((p) => p.pid).join(c.name === 'pidof' ? ' ' : '\n') + (ps.length ? '\n' : '')); return ps.length ? 0 : 1;
});
def('systemctl', { group: 'system', aliases: ['launchctl', 'service', 'services'], summary: 'Управление системными службами', usage: 'systemctl [list|status|start|stop|restart] [служба]', desc: 'Службы Nimbus: notifyd (уведомления и будильники), powerd (энергосбережение), shieldd (антивирус в реальном времени), updated (обновления), trashd (очистка Корзины), sessiond (сохранение сеанса).', examples: [['systemctl', ''], ['sudo systemctl restart updated', '']] }, async (c) => {
  let [sub = 'list', name] = c.args;
  if (c.name === 'service' && name) [sub, name] = [name, sub];
  const S = sys.proc.services;
  if (sub === 'list' || sub === 'list-units') { for (const s of S.values()) c.out(`${s.state === 'running' ? c.color('32', '●') : c.color('2', '○')} ${s.name.padEnd(10)} ${(s.state === 'running' ? 'работает' : 'остановлена').padEnd(12)} ${s.desc}\n`); return; }
  if (sub === 'status' && !name) { for (const x of S.values()) c.out(`${x.state === 'running' ? c.color('32', '●') : '○'} ${x.name.padEnd(10)} ${x.state === 'running' ? 'работает' : 'остановлена'}\n`); return; }
  const s = S.get(name);
  if (!s) throw new UsageError(`нет службы «${name || ''}». Список: systemctl list`);
  if (sub === 'status') { c.out(`${s.state === 'running' ? c.color('32', '●') : '○'} ${s.name} — ${s.desc}\n   Состояние: ${s.state === 'running' ? 'работает' : 'остановлена'}${s.proc ? `, PID ${s.proc.pid}, с ${new Date(s.proc.started).toLocaleTimeString('ru')}` : ''}${s.critical ? '\n   Критическая служба: остановить нельзя' : ''}\n`); return; }
  if (!['start', 'stop', 'restart'].includes(sub)) throw new UsageError(`неизвестное действие ${sub}`);
  await sys.users.withAdmin(() => sys.proc[sub](name), `${sub} ${name}`);
  c.out(`${name}: ${{ start: 'запущена', stop: 'остановлена', restart: 'перезапущена' }[sub]}\n`);
});
def('journalctl', { group: 'system', aliases: ['log', 'dmesg', 'syslog'], summary: 'Системный журнал', usage: 'journalctl [-n N] [-p уровень] [-u источник] [-g текст] [-f]', opts: [['-n N', 'последние N записей'], ['-p уровень', 'debug, info, notice, warn, error'], ['-u источник', 'например auth, shield, kernel'], ['-g текст', 'поиск'], ['-f', 'следить за новыми записями (Ctrl+C — выход)']], examples: [['journalctl -p warn', 'предупреждения и ошибки'], ['journalctl -u auth', 'входы и sudo']] }, async (c) => {
  const { flags } = c.opts('n:p:u:g:fr');
  const col = { debug: '2', info: '', notice: '36', warn: '33', error: '1;31' };
  const line = (e) => `${new Date(e.t).toLocaleString('ru')} ${c.color('35', (e.source || '').padEnd(8))} ${c.color(col[e.level] || '', e.message)}\n`;
  const list = sys.log.query({ level: flags.p, source: flags.u, grep: flags.g, limit: Number(flags.n || (c.name === 'dmesg' ? 50 : 200)) });
  for (const e of flags.r ? [...list].reverse() : list) c.out(line(e));
  if (!flags.f) return;
  const off = sys.bus.on('log', (e) => { if ((!flags.u || e.source === flags.u) && (!flags.g || e.message.includes(flags.g))) c.out(line(e)); });
  try { await new Promise((_, rej) => c.signal?.addEventListener('abort', () => rej(new (class extends Error {})('^C')), { once: true })); } catch {} finally { off(); }
});
def('logger', { group: 'system', summary: 'Записать сообщение в журнал', usage: 'logger [-p уровень] сообщение' }, (c) => { const { flags, rest } = c.opts('p:t:'); sys.log.write(flags.p || 'notice', flags.t || 'user', rest.join(' ') || c.stdin.trim()); });

// ---------------------------------------------------------------- power & session
def('shutdown', { group: 'system', aliases: ['poweroff', 'halt'], summary: 'Завершить работу Nimbus', usage: 'shutdown [-r] [now]', limit: 'Выключить само устройство браузер не может: Nimbus сохраняет сеанс и закрывается.' }, (c) => { if (c.args.includes('-r')) return c.sh.call(['reboot'], c); sys.shell.shutdown(); });
def('reboot', { group: 'system', aliases: ['restart'], summary: 'Перезапустить Nimbus', usage: 'reboot' }, () => { sys.shell.restart(); });
def('pmset', { group: 'system', aliases: ['powercfg'], summary: 'Режим питания и батарея', usage: 'pmset [-g] | sleepnow | displaysleepnow | mode обычный|saver|performance', examples: [['pmset -g', ''], ['pmset sleepnow', 'заставка и блокировка']] }, async (c) => {
  const a = c.args[0];
  if (a === 'sleepnow' || a === 'displaysleepnow') { sys.power.sleep(); return; }
  if (a === 'mode') { const m = { обычный: 'balanced', balanced: 'balanced', saver: 'saver', экономия: 'saver', performance: 'performance', производительность: 'performance' }[c.args[1]]; if (!m) throw new UsageError('режимы: balanced, saver, performance'); await sys.settings.set('power.mode', m); return; }
  const b = sys.power.batteryInfo();
  c.out(`Режим питания: ${sys.power.mode}\nНе спать: ${sys.settings.get('power.keepAwake') ? 'да' : 'нет'}\nБатарея: ${b ? `${Math.round(b.level * 100)}% ${b.charging ? '(заряжается)' : ''}` : 'браузер не сообщает (Safari и Firefox скрывают уровень заряда)'}\n`);
});
def('battery', { group: 'system', summary: 'Уровень заряда батареи', usage: 'battery', limit: 'Battery Status API есть только в Chrome/Edge; Safari и Firefox уровень заряда не сообщают.' }, (c) => { const b = sys.power.batteryInfo(); if (!b) { c.err('battery: браузер не сообщает уровень заряда\n'); return 1; } c.out(`${Math.round(b.level * 100)}%${b.charging ? ', заряжается' : ''}${isFinite(b.dischargingTime) && !b.charging ? `, осталось ≈ ${duration(b.dischargingTime * 1000)}` : ''}\n`); });
def('caffeinate', { group: 'system', summary: 'Не давать экрану гаснуть', usage: 'caffeinate [-t секунды] [команда]', desc: 'Использует Screen Wake Lock API. Без аргументов — пока не нажать Ctrl+C.' }, async (c) => {
  const { flags, rest } = c.opts('t:dis', { stopAtFirst: true });
  if (!sys.power.wakeSupported) { c.err('caffeinate: браузер не поддерживает Wake Lock\n'); return 1; }
  await sys.power.setKeepAwake(true);
  c.err('Экран не будет гаснуть. Ctrl+C — отменить.\n');
  try { if (rest.length) return await c.sh.call(rest, { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); await c.sleep(flags.t ? Number(flags.t) * 1000 : 1e9); }
  finally { await sys.power.setKeepAwake(false); }
});

// ---------------------------------------------------------------- settings & appearance
def('settings', { group: 'system', aliases: ['defaults', 'gsettings'], summary: 'Прочитать и изменить любую настройку', usage: 'settings list [префикс]\nsettings get ключ\nsettings set ключ значение\nsettings reset [префикс]\nsettings open [раздел]', desc: 'Те же настройки, что в приложении «Настройки». Значение проверяется по схеме: тип, диапазон, допустимые варианты. Системные ключи требуют sudo.', examples: [['settings list appearance', ''], ['settings set appearance.theme dark', ''], ['settings set dock.size 56', ''], ['settings open display', '']] }, async (c) => {
  const [sub = 'list', key, ...rest] = c.args;
  const S = sys.settings, sdef = (k) => { try { return S.def(k); } catch { return null; } };
  if (sub === 'list' || sub === 'read' && !sdef(key)) { for (const s of S.list(key || '')) c.out(`${c.color(S.isDefault(s.key) ? '' : '1', s.key.padEnd(30))} ${JSON.stringify(s.value)}${c.tty ? c.color('2', `  (${s.type}${s.options ? ': ' + s.options.join('|') : s.min != null ? `: ${s.min}…${s.max}` : ''})`) : ''}\n`); return; }
  if (sub === 'get' || sub === 'read') { const d = sdef(key); if (!d) throw new UsageError(`нет настройки «${key}». Список: settings list`); c.out(JSON.stringify(S.get(key)) + '\n'); return; }
  if (sub === 'set' || sub === 'write') {
    const d = sdef(key); if (!d) { const s = suggest(key, S.list().map((x) => x.key)); throw new UsageError(`нет настройки «${key}»${s.length ? `. Возможно: ${s.join(', ')}` : ''}`); }
    const raw = rest.join(' ');
    let v = raw;
    if (d.type === 'bool') v = /^(1|true|on|yes|да|вкл)$/i.test(raw) ? true : /^(0|false|off|no|нет|выкл)$/i.test(raw) ? false : (() => { throw new UsageError('ожидалось true или false'); })();
    else if (d.type === 'int' || d.type === 'number') v = Number(raw);
    else if (d.type === 'list' || d.type === 'object') { try { v = JSON.parse(raw); } catch { throw new UsageError('ожидалось значение в формате JSON'); } }
    try { await S.set(key, v); } catch (e) { if (e.needAdmin || e.code === 'EPERM') await sys.users.withAdmin(() => S.set(key, v), 'изменение системной настройки'); else throw e; }
    c.out(`${key} = ${JSON.stringify(S.get(key))}\n`);
    return;
  }
  if (sub === 'reset' || sub === 'delete') { if (!(await conf(c, `Сбросить настройки${key ? ` «${key}»` : ' (все)'} к значениям по умолчанию?`))) return 1; await S.reset(key || ''); return; }
  if (sub === 'open') { await sys.apps.launch('settings', key ? { pane: key } : {}); return; }
  if (sub === 'export') { c.out(JSON.stringify(S.export(), null, 2) + '\n'); return; }
  throw new UsageError(`неизвестная подкоманда ${sub}`);
});
const setQuick = (key, map) => async (c) => { const v = c.args[0]; if (!v) { c.out(sys.settings.get(key) + '\n'); return; } const val = map ? map[v] ?? v : v; await sys.settings.set(key, val); };
def('theme', { group: 'system', summary: 'Светлая, тёмная или автоматическая тема', usage: 'theme [light|dark|auto]' }, setQuick('appearance.theme', { светлая: 'light', тёмная: 'dark', темная: 'dark', авто: 'auto' }));
def('accent', { group: 'system', summary: 'Цвет акцента', usage: 'accent [имя|#rrggbb]' }, setQuick('appearance.accent'));
def('wallpaper', { group: 'system', summary: 'Обои рабочего стола', usage: 'wallpaper [имя | файл-изображения]', examples: [['wallpaper ~/Pictures/море.jpg', '']] }, async (c) => {
  const { WALLPAPERS } = await import('../theme.js');
  const v = c.args[0];
  if (!v) { c.out(`Сейчас: ${sys.settings.get('appearance.wallpaper')}\nДоступны: ${Object.keys(WALLPAPERS).join(', ')} или путь к картинке\n`); return; }
  if (WALLPAPERS[v]) { await sys.settings.set('appearance.wallpaper', v); return; }
  const p = c.resolve(v); await sys.fs.stat(p); await sys.settings.set('appearance.wallpaper', 'file:' + p);
});
def('brightness', { group: 'system', summary: 'Яркость Nimbus', usage: 'brightness [0-100]', limit: 'Аппаратную подсветку экрана браузер менять не может; Nimbus затемняет изображение поверх.' }, setQuick('display.brightness'));
def('volume', { group: 'system', aliases: ['osascript'], summary: 'Громкость звуков Nimbus', usage: 'volume [0-100 | mute | unmute]' }, async (c) => {
  if (c.name === 'osascript') { c.err('osascript: AppleScript недоступен. Для громкости используйте volume, для уведомлений — notify, для речи — say.\n'); return 1; }
  const v = c.args[0];
  if (!v) { c.out(`${sys.settings.get('sound.volume')}%${sys.settings.get('sound.muted') ? ' (без звука)' : ''}\n`); return; }
  if (v === 'mute' || v === 'unmute') { await sys.settings.set('sound.muted', v === 'mute'); return; }
  await sys.settings.set('sound.volume', Math.max(0, Math.min(100, Number(v))));
});
def('dnd', { group: 'system', aliases: ['focus'], summary: 'Не беспокоить', usage: 'dnd [on [минуты] | off]' }, (c) => {
  const [a, m] = c.args;
  if (a === 'on') sys.notify.setFocus(m ? Number(m) : 0); else if (a === 'off') sys.notify.setFocus(null);
  c.out(`Не беспокоить: ${sys.notify.dndActive() ? 'включено' : 'выключено'}\n`);
});
def('notify', { group: 'apps', aliases: ['notify-send'], summary: 'Показать уведомление', usage: 'notify [-t заголовок] [-s] текст…', opts: [['-t ЗАГОЛОВОК', 'заголовок'], ['-s', 'со звуком'], ['-u', 'срочное (видно даже при «Не беспокоить»)']], examples: [['long-task && notify "Готово"', '']] }, (c) => {
  const { flags, rest } = c.opts('t:su');
  sys.notify.post({ app: 'terminal', title: flags.t || 'Терминал', body: rest.join(' ') || c.stdin.trim(), sound: !!flags.s, urgent: !!flags.u });
});
def('notifications', { group: 'apps', summary: 'История уведомлений', usage: 'notifications [-c]', opts: [['-c', 'очистить']] }, (c) => {
  if (c.args[0] === '-c') { sys.notify.clear(); return; }
  for (const n of sys.notify.history.slice(0, 30)) c.out(`${new Date(n.t).toLocaleString('ru')}  ${c.color('1', n.title)}${n.body ? ' — ' + n.body : ''}\n`);
});
def('remind', { group: 'apps', aliases: ['at'], summary: 'Напомнить через время или в указанное время', usage: 'remind 10m текст\nremind 18:30 текст\nremind -l', examples: [['remind 25m Перерыв', ''], ['remind 9:00 Созвон', 'сегодня или завтра в 9:00']] }, async (c) => {
  if (c.args[0] === '-l') { for (const s of sys.notify.scheduled) c.out(`${new Date(s.at).toLocaleString('ru')}  ${s.title}${s.body ? ' — ' + s.body : ''}\n`); return; }
  const [when, ...text] = c.args;
  let at;
  const m = /^(\d+)(s|m|h|d)?$/.exec(when || ''), t = /^(\d{1,2}):(\d{2})$/.exec(when || '');
  if (m) at = Date.now() + Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2] || 'm'];
  else if (t) { const d = new Date(); d.setHours(+t[1], +t[2], 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); at = +d; }
  else throw new UsageError('укажите время: 10m, 2h, 18:30');
  await sys.notify.schedule({ at, app: 'terminal', title: text.join(' ') || 'Напоминание', sound: true });
  c.out(`Напомню ${new Date(at).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}\n`);
});
def('say', { group: 'apps', aliases: ['speak'], summary: 'Произнести текст вслух', usage: 'say [-v голос] текст…', opts: [['-v ГОЛОС', 'имя голоса (список: say -v ?)']] }, async (c) => {
  const { flags, rest } = c.opts('v:r:');
  if (flags.v === '?') { for (const v of sys.speech.voices()) c.out(`${v.name.padEnd(30)} ${v.lang}\n`); return; }
  const text = rest.join(' ') || c.stdin;
  if (!text.trim()) throw new UsageError('что сказать?');
  if (!('speechSynthesis' in globalThis)) throw new Error('синтез речи не поддерживается браузером');
  await new Promise((res) => { const u = new SpeechSynthesisUtterance(text); const v = flags.v && sys.speech.voices().find((x) => x.name.toLowerCase().includes(flags.v.toLowerCase())); if (v) u.voice = v; u.lang = v?.lang || 'ru-RU'; if (flags.r) u.rate = Number(flags.r) / 175; u.onend = res; u.onerror = res; c.signal?.addEventListener('abort', () => { speechSynthesis.cancel(); res(); }); speechSynthesis.speak(u); });
});
def('beep', { group: 'apps', aliases: ['afplay', 'play'], summary: 'Сигнал или звук системы', usage: 'beep [звук]\nafplay файл', desc: 'Звуки: glass, pop, chime, bell, pulse. afplay проигрывает аудиофайл из Nimbus.' }, async (c) => {
  const a = c.args[0];
  if (c.name !== 'beep' && a) { const url = await sys.fs.url(c.resolve(a)); const au = new Audio(url); sys.sound.attach(au); await au.play(); await new Promise((r) => { au.onended = r; c.signal?.addEventListener('abort', () => { au.pause(); r(); }); }); return; }
  sys.sound.play(a || 'pop');
});
def('pbcopy', { group: 'apps', aliases: ['clip'], summary: 'Скопировать ввод в буфер обмена', usage: 'команда | pbcopy', examples: [['pwd | pbcopy', '']] }, async (c) => { await sys.clipboard.copyText(c.args.length ? c.args.join(' ') : c.stdin, 'terminal'); });
def('pbpaste', { group: 'apps', summary: 'Вставить из буфера обмена', usage: 'pbpaste', limit: 'Safari может попросить подтвердить вставку — нажмите «Вставить».' }, async (c) => { c.out(await sys.clipboard.readText()); });
def('clipboard', { group: 'apps', summary: 'История буфера обмена', usage: 'clipboard [-c]' }, (c) => { if (c.args[0] === '-c') { sys.clipboard.clearHistory(); return; } sys.clipboard.history.forEach((x, k) => c.out(`${String(k + 1).padStart(3)}  ${String(x.text ?? x).replace(/\n/g, '⏎').slice(0, 70)}\n`)); });
def('screenshot', { group: 'apps', aliases: ['screencapture'], summary: 'Снимок экрана Nimbus', usage: 'screenshot', desc: 'Открывает приложение «Снимок экрана».' }, () => sys.apps.launch('screenshot'));

// ---------------------------------------------------------------- apps & windows
def('apps', { group: 'apps', summary: 'Установленные приложения', usage: 'apps [-l]', examples: [['apps', ''], ['apps -l', 'с версиями и категориями']] }, (c) => {
  const list = sys.apps.all();
  if (!c.args.includes('-l') && c.tty) { c.out(grid(list.map((a) => ({ text: c.color(sys.apps.running(a.id).length ? '1;32' : '', a.id), plain: a.id })), c.ui?.cols?.() || 80)); c.out(c.color('2', 'Зелёным — запущенные. Подробнее: apps -l, запустить: open -a <имя>') + '\n'); return; }
  for (const a of list) c.out(`${a.id.padEnd(14)} ${a.name.padEnd(22)} ${(a.version || '').padEnd(8)} ${a.builtin ? 'встроенное' : 'стороннее'}${sys.apps.running(a.id).length ? c.color('32', '  ● запущено') : ''}\n`);
});
def('launch', { group: 'apps', aliases: ['run'], summary: 'Запустить приложение', usage: 'launch приложение', examples: [['launch calculator', '']] }, async (c) => { const id = findApp(c.args[0] || ''); if (!id) throw new Error(`приложение «${c.args[0] || ''}» не найдено. Список: apps`); await sys.apps.launch(id); });
def('quit', { group: 'apps', summary: 'Закрыть приложение', usage: 'quit приложение' }, async (c) => { const id = findApp(c.args[0] || ''); if (!id) throw new Error(`приложение «${c.args[0] || ''}» не найдено`); await sys.apps.quit(id); });
def('store', { group: 'apps', aliases: ['appstore', 'brew', 'apt', 'apt-get', 'npm', 'pip', 'winget'], summary: 'App Store из командной строки', usage: 'store search запрос\nstore install приложение\nstore remove приложение\nstore list\nstore update', examples: [['store search заметки', ''], ['store install pomodoro', '']] }, async (c) => {
  let [sub, ...a] = c.args;
  if (c.name !== 'store' && c.name !== 'appstore') c.err(`${c.name}: в Nimbus приложения ставятся из App Store — выполняю «store ${c.args.join(' ')}»\n`);
  sub = { add: 'install', i: 'install', rm: 'remove', uninstall: 'remove', ls: 'list', upgrade: 'update' }[sub] || sub;
  const cat = await sys.apps.catalog().catch((e) => { throw new Error('каталог недоступен: ' + e.message); });
  if (!sub || sub === 'list') { for (const x of cat) c.out(`${(sys.apps.get(x.id) && !sys.apps.isHidden(x.id) ? c.color('32', '✓') : ' ')} ${x.id.padEnd(16)} ${x.version.padEnd(8)} ${x.name} — ${x.desc || ''}\n`); return; }
  if (sub === 'search') { const q = a.join(' ').toLowerCase(); const hits = cat.filter((x) => (x.id + x.name + (x.desc || '') + (x.category || '')).toLowerCase().includes(q)); for (const x of hits) c.out(`${x.id.padEnd(16)} ${x.name} — ${x.desc || ''}\n`); return hits.length ? 0 : 1; }
  if (sub === 'install') { for (const id of a) { const e = cat.find((x) => x.id === id || x.name.toLowerCase() === id.toLowerCase()); if (!e) { c.err(`store: «${id}» нет в каталоге\n`); continue; } await sys.apps.installFromStore(e); c.out(`Установлено: ${e.name} ${e.version}\n`); } return; }
  if (sub === 'remove') { for (const id of a) { const x = findApp(id); if (!x) { c.err(`store: «${id}» не установлено\n`); continue; } await sys.apps.uninstall(x); c.out(`Удалено: ${id}\n`); } return; }
  if (sub === 'update') { const ups = await sys.apps.updatesAvailable(); if (!ups.length) { c.out('Все приложения обновлены\n'); return; } for (const e of ups) { await sys.apps.installFromStore(e); c.out(`Обновлено: ${e.name} → ${e.version}\n`); } return; }
  if (sub === 'info') { const e = cat.find((x) => x.id === a[0]); if (!e) return 1; c.out(JSON.stringify(e, null, 2) + '\n'); return; }
  throw new UsageError(`неизвестная подкоманда ${sub}`);
});
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya' };
export const appSlug = (name) => [...name.toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
const SDK_TEMPLATE = (name) => `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>${name}</title>
<style>
  body { padding: 20px; display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
</style></head>
<body>
<h1>${name}</h1>
<p>Это шаблон приложения Nimbus. Откройте index.html в редакторе и меняйте как хотите.</p>
<div class="row">
  <button class="primary" id="count">Нажато: 0</button>
  <button id="note">Уведомление</button>
  <button id="save">Сохранить файл…</button>
</div>
<script>
  // nimbus.* — SDK системы. Справка: man sdk (в Терминале) или Справка → Для разработчиков.
  let n = 0;
  nimbus.storage.get('count', 0).then((v) => { n = v; show(); });
  const show = () => { document.getElementById('count').textContent = 'Нажато: ' + n; };
  document.getElementById('count').onclick = () => { n++; show(); nimbus.storage.set('count', n); };
  document.getElementById('note').onclick = () => nimbus.notify('${name}', 'Привет из приложения!').catch((e) => nimbus.toast(e.message));
  document.getElementById('save').onclick = () => nimbus.files.save('${name}.txt', 'Нажато раз: ' + n);
  nimbus.onTheme((t) => console.log('Тема:', t.dark ? 'тёмная' : 'светлая'));
</script>
</body></html>
`;
def('sdk', { group: 'dev', summary: 'Создать и установить своё приложение Nimbus', usage: 'sdk new Название [папка]\nsdk install папка\nsdk docs', desc: `Приложение Nimbus — папка с manifest.json и index.html (плюс скрипты, стили, картинки; ссылки на них — относительные, например app.js). Приложение работает в изолированном фрейме без доступа к хранилищу Nimbus и к другим приложениям, а с системой говорит через объект nimbus (все методы возвращают Promise):
• nimbus.storage.get(ключ, по_умолчанию) / set(ключ, значение) / remove(ключ) / keys() — данные приложения (до 5 МБ).
• nimbus.files.open({accept, multiple}) и nimbus.files.save(имя, данные) — диалоги открытия и сохранения; files.read / readText / write / list(путь) — нужно разрешение «files».
• nimbus.onOpen(f => …) — файл, открытый в приложении из Finder (если тип указан в handles).
• nimbus.notify(заголовок, текст) — разрешение «notifications»; nimbus.toast(текст).
• nimbus.clipboard.writeText(текст) / readText() — для чтения нужно разрешение «clipboard».
• nimbus.window.setTitle(текст) / resize(ш, в) / close(); nimbus.openUrl(ссылка).
• nimbus.theme {dark, accent}, nimbus.onTheme(f), nimbus.app, nimbus.user; CSS-переменные --accent, --bg, --fg, --fg2, --fill, --line.
• nimbus.permissions.status(имя) / request(имя, причина).
manifest.json: id (латиница, цифры, точка, дефис), name, version, developer, desc, category, permissions (network, files, notifications, camera, microphone, location, clipboard), handles (расширения файлов), entry (по умолчанию index.html), icon, window {width, height}. Без разрешения network приложению запрещены любые запросы в интернет.`, limit: 'Импорт ES-модулей между файлами приложения не поддерживается: используйте обычные скрипты (<script src="app.js">) или соберите код в один файл.', examples: [['sdk new Привет', 'создаст ~/Developer/Привет'], ['sdk install ~/Developer/Привет', 'установит его'], ['launch privet', 'запустит']] }, async (c) => {
  const [sub, ...a] = c.args;
  if (sub === 'docs') { await sys.apps.launch('help', { topic: 'cmd:sdk' }); return; }
  if (sub === 'install') {
    if (!a[0]) throw new UsageError('нужна папка приложения');
    const app = await sys.apps.installFromFolder(c.resolve(a[0]));
    c.out(`Установлено: ${app.name} (${app.id}). Запуск: launch ${app.id}\n`); return;
  }
  if (sub === 'new') {
    const name = a[0]; if (!name) throw new UsageError('нужно название приложения');
    const dir = a[1] ? c.resolve(a[1]) : `${sys.fs.home()}/Developer/${name}`;
    if (await sys.fs.exists(dir)) throw new Error(`${dir} уже существует`);
    await sys.fs.mkdirp(dir);
    const id = appSlug(name);
    await sys.fs.write(`${dir}/manifest.json`, JSON.stringify({ id, name, version: '1.0.0', developer: sys.users.current?.fullName || 'Я', desc: 'Моё приложение', category: 'utilities', permissions: ['notifications'], handles: [], entry: 'index.html', icon: 'icon.svg', window: { width: 520, height: 420 } }, null, 2) + '\n');
    await sys.fs.write(`${dir}/index.html`, SDK_TEMPLATE(name));
    await sys.fs.write(`${dir}/icon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="#6366f1"/><text x="32" y="43" font-size="30" font-family="system-ui,sans-serif" font-weight="700" text-anchor="middle" fill="#fff">${name[0].toUpperCase().replace(/[<&]/g, '')}</text></svg>\n`);
    c.out(`Создано ${dir}: manifest.json, index.html, icon.svg\nДальше: edit ${dir}/index.html, затем sdk install ${dir}\n`);
    if (!sys.settings.get('apps.allowUnsigned')) c.out(c.color('33', 'Для установки сначала разрешите приложения не из App Store: sudo settings set apps.allowUnsigned true\n'));
    return;
  }
  throw new UsageError(sub ? `неизвестная подкоманда ${sub}` : 'укажите подкоманду: new, install или docs');
});
def('softwareupdate', { group: 'system', aliases: ['update'], summary: 'Проверить и установить обновление Nimbus', usage: 'softwareupdate [-l] [-i]', opts: [['-l', 'проверить'], ['-i', 'установить']] }, async (c) => {
  const r = await sys.update.check({ quiet: true });
  const s = sys.update.status();
  c.out(s.available ? `Доступна версия ${s.latest?.version}${s.latest?.notes ? ':\n  • ' + s.latest.notes.join('\n  • ') : ''}\n` : `Установлена последняя версия ${s.current}\n`);
  if (c.args.includes('-i') && s.available) { await sys.update.install(); }
  void r;
});
def('windows', { group: 'apps', aliases: ['wmctrl'], summary: 'Список окон и управление ими', usage: 'windows\nwindows focus|close|min|max|full|center|left|right N', desc: 'N — номер окна из списка.', examples: [['windows', ''], ['windows left 1', 'прикрепить окно 1 к левой половине']] }, async (c) => {
  const W = sys.wm.wins;
  const [act, n] = c.args;
  if ((!act || act === '-l') && !W.length) { c.out('Нет открытых окон\n'); return; }
  if (!act || act === '-l') { W.forEach((w, k) => c.out(`${String(k + 1).padStart(2)}  ${(w.app?.id || '').padEnd(12)} стол ${w.space + 1}  ${(w.minimized ? 'свёрнуто' : w.state === 'normal' ? `${w.w}×${w.h}` : w.state).padEnd(12)} ${w === sys.wm.active ? c.color('1', w.title) : w.title}\n`)); return; }
  const w = W[Number(n) - 1]; if (!w) throw new UsageError('нет окна с таким номером');
  ({ focus: () => w.focus(), close: () => w.close(), min: () => w.minimize(), max: () => w.toggleMaximize(), full: () => w.setFullscreen(), center: () => w.center(), left: () => w.snap('left'), right: () => w.snap('right'), restore: () => w.restore() }[act] || (() => { throw new UsageError(`неизвестное действие ${act}`); }))();
});
def('spaces', { group: 'apps', aliases: ['desktops'], summary: 'Рабочие столы', usage: 'spaces [add | remove N | go N]' }, (c) => {
  const [a, n] = c.args; const wm = sys.wm;
  if (a === 'add') wm.addSpace(true); else if (a === 'remove') wm.removeSpace(Number(n) - 1); else if (a === 'go') wm.switchSpace(Number(n) - 1);
  c.out(`Рабочих столов: ${wm.spaces.length}, текущий: ${wm.space + 1}\n`);
});
def('fullscreen', { group: 'apps', summary: 'Полноэкранный режим Nimbus', usage: 'fullscreen' }, () => sys.shell.toggleFullscreen());

// ---------------------------------------------------------------- network
def('curl', { group: 'net', aliases: ['wget', 'http'], summary: 'Загрузить адрес из интернета', usage: 'curl [-sSLIfv] [-o файл] [-O] [-X метод] [-H "Заголовок: знач"] [-d данные] URL\nwget [-O файл] URL', opts: [['-o файл', 'сохранить в файл'], ['-O', 'сохранить под именем из адреса (как wget)'], ['-I', 'только заголовки'], ['-X МЕТОД', 'GET, POST, PUT, DELETE…'], ['-H', 'добавить заголовок'], ['-d ДАННЫЕ', 'тело запроса (@файл — из файла)'], ['-s', 'без индикатора'], ['-f', 'ошибка при HTTP-статусе ≥ 400'], ['-v', 'подробно']], examples: [['curl https://api.github.com/zen', ''], ['wget https://example.com/file.pdf', 'в текущую папку'], ['curl -s https://api.ipify.org?format=json | jq .ip', '']], limit: 'Запросы идут из браузера, поэтому сайт должен разрешать CORS. Иначе — «сервер запрещает такие запросы»; обходной путь — прокси в Настройках → Сеть или серверный режим Nimbus. Сырые TCP-соединения недоступны.' }, async (c) => {
  const isWget = c.name === 'wget';
  const { flags, rest } = c.opts('o:OILX:H:d:sSfvqA:u:', { longs: { output: 'o', head: 'I', request: 'X', header: 'H', data: 'd', silent: 's', fail: 'f', verbose: 'v', location: 'L', 'user-agent': 'A' } });
  const url = rest[0]; if (!url) throw new UsageError('нужен адрес');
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
  if (flags.f && r.status >= 400) { c.err(`curl: (22) сервер ответил ${r.status}\n`); return 22; }
  const outName = flags.o || (flags.O || isWget ? (isWget ? flags.O : null) || decodeURIComponent(new URL(full).pathname.split('/').pop() || 'index.html') : null);
  if (outName) {
    const blob = await r.blob();
    const p = c.resolve(outName);
    await sys.fs.write(p, blob);
    if (!flags.s && !flags.q) c.err(`${isWget ? '' : '  '}Сохранено: ${outName} (${humanSize(blob.size)}, ${((performance.now() - t0) / 1000).toFixed(1)} с)\n`);
    return;
  }
  const ct = r.headers.get('content-type') || '';
  if (/image|audio|video|octet|zip|pdf|font/.test(ct)) { c.err(`curl: ответ двоичный (${ct}). Сохраните его: curl -o файл ${url}\n`); return 1; }
  c.out(await r.text());
});
def('ping', { group: 'net', summary: 'Проверить доступность сайта (HTTP)', usage: 'ping [-c N] адрес', limit: 'ICMP-пакеты из браузера отправлять нельзя. Nimbus измеряет время HTTP-запроса к сайту — это показывает доступность и задержку, но значения больше, чем у настоящего ping.' }, async (c) => {
  const { flags, rest } = c.opts('c:i:', { numeric: true });
  const host = rest[0]; if (!host) throw new UsageError('нужен адрес');
  const n = Number(flags.c || flags.num || 4);
  c.out(`PING ${host} (HTTP): ${n} запросов\n`);
  const res = [];
  for (let k = 0; k < n; k++) {
    c.check();
    const [ms] = await sys.net.ping(host, 1);
    res.push(ms);
    c.out(ms == null ? `запрос ${k + 1}: нет ответа\n` : `ответ от ${host}: запрос=${k + 1} время=${ms.toFixed(1)} мс\n`);
    if (k < n - 1) await c.sleep(Number(flags.i || 1) * 1000);
  }
  const ok = res.filter((x) => x != null);
  c.out(`\n--- ${host} ---\n${n} отправлено, ${ok.length} получено, ${Math.round((1 - ok.length / n) * 100)}% потерь\n${ok.length ? `мин/сред/макс = ${Math.min(...ok).toFixed(1)}/${(ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1)}/${Math.max(...ok).toFixed(1)} мс\n` : ''}`);
  return ok.length ? 0 : 1;
});
def('nslookup', { group: 'net', aliases: ['dig', 'host'], summary: 'DNS-запрос (через DNS-over-HTTPS)', usage: 'nslookup имя [тип]\ndig имя [A|AAAA|MX|TXT|NS|CNAME]', examples: [['dig example.com MX', '']], limit: 'Запрос идёт через DoH-сервер (Cloudflare или Google — выбор в Настройках → Сеть), а не через системный резолвер.' }, async (c) => {
  const [name, type = 'A'] = c.args.filter((a) => !a.startsWith('+') && !a.startsWith('-'));
  if (!name) throw new UsageError('нужно доменное имя');
  const r = await sys.net.dns(name, type.toUpperCase());
  if (r.Status !== 0 || !r.Answer?.length) { c.out(`** ${name}: записей ${type} не найдено (код ${r.Status})\n`); return 1; }
  const T = { 1: 'A', 5: 'CNAME', 2: 'NS', 15: 'MX', 16: 'TXT', 28: 'AAAA', 6: 'SOA', 257: 'CAA' };
  for (const a of r.Answer) c.out(`${a.name.padEnd(28)} ${String(a.TTL).padStart(6)}  ${(T[a.type] || a.type).toString().padEnd(6)} ${a.data}\n`);
});
def('ifconfig', { group: 'net', aliases: ['ip', 'ipconfig', 'networksetup', 'nmcli', 'iwconfig'], summary: 'Состояние сети', usage: 'ifconfig', limit: 'Браузер не раскрывает IP-адреса, MAC и Wi‑Fi сети. Доступно: онлайн/офлайн, тип и примерная скорость соединения (Chrome). Свой внешний IP: myip.' }, (c) => {
  const s = sys.net.state();
  c.out(`Сеть: ${s.online ? c.color('32', 'подключено') : c.color('31', s.airplane ? 'авиарежим Nimbus' : 'нет соединения')}\n${s.type ? `Тип: ${s.type}\n` : ''}${s.effectiveType ? `Качество: ${s.effectiveType}${s.downlink ? `, ≈${s.downlink} Мбит/с` : ''}${s.rtt != null ? `, задержка ≈${s.rtt} мс` : ''}\n` : ''}${s.saveData ? 'Экономия трафика: включена\n' : ''}${s.proxy ? `Прокси: ${s.proxy}\n` : ''}Запросов за сеанс: ${sys.net.stats.requests}, ошибок: ${sys.net.stats.failed}\n${c.color('2', 'IP и MAC-адреса браузер не раскрывает; внешний IP — команда myip')}\n`);
});
def('myip', { group: 'net', summary: 'Ваш внешний IP-адрес', usage: 'myip', desc: 'Спрашивает публичный сервис api.ipify.org.' }, async (c) => { const r = await sys.net.fetch('https://api.ipify.org?format=json', {}, { app: 'terminal' }); c.out((await r.json()).ip + '\n'); });
def('netstat', { group: 'net', aliases: ['nettop'], summary: 'Последние сетевые запросы Nimbus', usage: 'netstat [-n N]' }, (c) => {
  const { flags } = c.opts('n:');
  if (!sys.net.log.length) { c.out('За этот сеанс приложения Nimbus ещё не обращались к сети\n'); return; }
  for (const e of sys.net.log.slice(0, Number(flags.n || 25))) c.out(`${new Date(e.t).toLocaleTimeString('ru')}  ${(e.app || '').padEnd(10)} ${String(e.status || 'ERR').padEnd(4)} ${String(Math.round(e.ms || 0)).padStart(5)} мс  ${e.url}\n`);
});
def('speedtest', { group: 'net', summary: 'Измерить скорость соединения с сервером Nimbus', usage: 'speedtest' }, async (c) => {
  c.out('Измеряю задержку и скорость загрузки…\n');
  const r = await sys.net.speedTest();
  c.out(`Сервер: ${r.server}\nЗадержка: ${r.latency.toFixed(0)} мс (джиттер ${r.jitter.toFixed(0)} мс)\nЗагрузка: ${r.mbps.toFixed(1)} Мбит/с\n`);
});
for (const [n, alt] of [['ssh', 'серверный режим Nimbus (вход через браузер) или сторонний SSH-клиент'], ['scp', 'команды upload / download'], ['ftp', 'curl / wget для загрузки файлов'], ['telnet', 'curl для HTTP-проверки'], ['traceroute', 'ping (HTTP) для проверки доступности'], ['nc', 'curl для HTTP-запросов']])
  def(n, { group: 'net', summary: `Недоступно в браузере (замена: ${alt})`, usage: n, limit: `Браузер не может открывать произвольные TCP/UDP-соединения, поэтому ${n} в Nimbus нет. Замена: ${alt}.` }, (c) => { c.err(`${n}: браузер не даёт открывать сетевые соединения такого типа.\n  Замена: ${alt}.\n`); return 1; });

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
def('js', { group: 'dev', aliases: ['node', 'deno'], summary: 'Выполнить JavaScript в изолированной песочнице', usage: 'js -e "код"\njs файл.js\nкоманда | js', desc: 'Код выполняется в песочнице без доступа к данным Nimbus. console.log печатает в терминал, значение последнего return выводится.', examples: [['js -e "return [1,2,3].map(x => x * 2)"', ''], ['js script.js', '']] }, async (c) => {
  const code = c.args[0] === '-e' || c.args[0] === '-p' ? c.args.slice(1).join(' ') : c.args[0] ? await sys.fs.readText(c.resolve(c.args[0])) : c.stdin;
  if (!code.trim()) throw new UsageError('нужен код: js -e "…" или файл');
  return sandbox(c, 'js', c.args[0] === '-p' ? `return (${code})` : code);
});
def('python', { group: 'dev', aliases: ['python3', 'py'], summary: 'Выполнить Python (Pyodide) в песочнице', usage: 'python -c "код"\npython файл.py', desc: 'Python 3 на WebAssembly (Pyodide). Первый запуск загружает ~10 МБ из CDN. Пакеты numpy, pandas и другие из комплекта Pyodide ставятся автоматически по import.', limit: 'Нет доступа к файлам Nimbus и сети из Python-кода; input() не поддерживается.' }, async (c) => {
  const code = c.args[0] === '-c' ? c.args.slice(1).join(' ') : c.args[0] ? await sys.fs.readText(c.resolve(c.args[0])) : c.stdin;
  if (!code.trim()) throw new UsageError('нужен код: python -c "…" или файл');
  return sandbox(c, 'py', code);
});
def('bc', { group: 'dev', aliases: ['calc', 'expr'], summary: 'Калькулятор', usage: 'calc выражение\necho "2^10" | bc', desc: 'Операции + - * / % ^, скобки, функции sqrt, sin, cos, tan, ln, log, abs, round, константы pi, e. Числа 0x.., 0b.., побитовые & | << >>.', examples: [['calc "2^32"', ''], ['calc "sqrt(2) * pi"', '']] }, async (c) => {
  const { evaluate, format } = await import('../expr.js');
  const src = c.args.filter((a) => a !== '-l' && a !== '-q').join(' ') || c.stdin;
  let st = 0;
  for (const line of splitLines(src)) { if (!line.trim() || line.trim() === 'quit') continue; try { c.out(format(evaluate(line.replace(/\bscale=\d+;?/, '')), 12) + '\n'); } catch (e) { c.err(`${c.name}: ${e.message}\n`); st = c.name === 'expr' ? 2 : 1; } }
  return st;
});
def('factor', { group: 'dev', summary: 'Разложить число на простые множители', usage: 'factor число…' }, (c) => {
  for (const a of c.args.length ? c.args : c.stdin.split(/\s+/).filter(Boolean)) {
    let n = BigInt(a); const f = [];
    for (let p = 2n; p * p <= n; p += p === 2n ? 1n : 2n) { while (n % p === 0n) { f.push(p); n /= p; } if (p > 10000000n) break; }
    if (n > 1n) f.push(n);
    c.out(`${a}: ${f.join(' ')}\n`);
  }
});
def('random', { group: 'dev', aliases: ['rand', 'dice'], summary: 'Случайное число', usage: 'random [мин] макс', examples: [['random 6', 'кубик'], ['random 100 999', '']] }, (c) => { const [a, b] = c.args.map(Number); const lo = b != null ? a : 1, hi = b != null ? b : a || 100; c.out(String(lo + (crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo + 1))) + '\n'); });
def('uuidgen', { group: 'dev', aliases: ['uuid'], summary: 'Сгенерировать UUID', usage: 'uuidgen [-n количество]' }, (c) => { const { flags } = c.opts('n:'); for (let k = 0; k < Number(flags.n || 1); k++) c.out(crypto.randomUUID() + '\n'); });
def('pwgen', { group: 'security', aliases: ['password'], summary: 'Сгенерировать надёжный пароль', usage: 'pwgen [-s] [-n] [длина] [количество]', opts: [['-s', 'со спецсимволами'], ['-n', 'только цифры (PIN)'], ['-w', 'из слов (легко запомнить)']], desc: 'Используется криптографический генератор crypto.getRandomValues.' }, (c) => {
  const { flags, rest } = c.opts('snw');
  const len = Number(rest[0] || (flags.n ? 6 : flags.w ? 4 : 16)), count = Number(rest[1] || 1);
  const words = ['облако', 'ветер', 'река', 'гора', 'лист', 'море', 'звезда', 'берег', 'город', 'солнце', 'тропа', 'камень', 'свет', 'снег', 'кит', 'сова', 'мост', 'парус', 'луч', 'остров'];
  const set = flags.n ? '0123456789' : 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' + (flags.s ? '!@#$%^&*-_=+?' : '');
  const pick = (s) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  for (let k = 0; k < count; k++) c.out((flags.w ? Array.from({ length: len }, () => pick(words)).join('-') + '-' + pick('0123456789') + pick('0123456789') : Array.from({ length: len }, () => pick(set)).join('')) + '\n');
});
def('lorem', { group: 'dev', summary: 'Текст-заполнитель', usage: 'lorem [абзацев]' }, (c) => {
  const w = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat'.split(' ');
  const n = Math.min(50, Math.max(1, Number(c.args[0]) || 1));
  const sentence = () => { const s = Array.from({ length: 6 + Math.floor(Math.random() * 9) }, () => w[Math.floor(Math.random() * w.length)]); s[0] = s[0][0].toUpperCase() + s[0].slice(1); return s.join(' ') + '.'; };
  for (let p = 0; p < n; p++) c.out(Array.from({ length: 3 + Math.floor(Math.random() * 3) }, sentence).join(' ') + (p < n - 1 ? '\n\n' : '\n'));
});
def('morse', { group: 'fun', summary: 'Перевести текст в азбуку Морзе', usage: 'morse текст' }, (c) => {
  const M = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', а: '.-', б: '-...', в: '.--', г: '--.', д: '-..', е: '.', ж: '...-', з: '--..', и: '..', й: '.---', к: '-.-', л: '.-..', м: '--', н: '-.', о: '---', п: '.--.', р: '.-.', с: '...', т: '-', у: '..-', ф: '..-.', х: '....', ц: '-.-.', ч: '---.', ш: '----', щ: '--.-', ъ: '--.--', ы: '-.--', ь: '-..-', э: '..-..', ю: '..--', я: '.-.-', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.' };
  c.out([...(c.args.join(' ') || c.stdin).toLowerCase()].map((ch) => (ch === ' ' ? '/' : M[ch] || '')).filter(Boolean).join(' ') + '\n');
});
const FORTUNES = ['Лучший код — тот, который не пришлось писать.', 'Сначала сделай, чтобы работало. Потом — чтобы было понятно. Потом — чтобы быстро.', 'Резервная копия, которую не проверяли, — это надежда, а не копия.', 'Сложное — это много простого, сложенного неудачно.', 'Хорошее имя переменной экономит комментарий.', 'Если что-то можно автоматизировать, это стоит сделать во второй раз, а не в десятый.', 'Облака не спешат — и всё равно оказываются везде.', 'Пароль из четырёх случайных слов надёжнее, чем P@ssw0rd.'];
def('fortune', { group: 'fun', summary: 'Случайная мудрость', usage: 'fortune' }, (c) => c.out(FORTUNES[Math.floor(Math.random() * FORTUNES.length)] + '\n'));
def('cloudsay', { group: 'fun', aliases: ['cowsay'], summary: 'Облако Nimbus говорит ваш текст', usage: 'cloudsay текст' }, (c) => {
  const t = c.args.join(' ') || c.stdin.trim() || 'Привет!';
  const lines = []; let cur = ''; for (const w of t.split(/\s+/)) { if ((cur + ' ' + w).trim().length > 38) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } lines.push(cur);
  const w = Math.max(...lines.map((l) => l.length));
  c.out(` ${'_'.repeat(w + 2)}\n${lines.map((l, k) => `${lines.length === 1 ? '<' : k === 0 ? '/' : k === lines.length - 1 ? '\\' : '|'} ${l.padEnd(w)} ${lines.length === 1 ? '>' : k === 0 ? '\\' : k === lines.length - 1 ? '/' : '|'}`).join('\n')}\n ${'-'.repeat(w + 2)}\n      \\\n       \\    .--.\n         .-(    ).\n        (___.__)__)\n`);
});
def('banner', { group: 'fun', aliases: ['figlet'], summary: 'Крупная надпись из символов', usage: 'banner текст' }, (c) => {
  const F = { A: ['  #  ', ' # # ', '#####', '#   #', '#   #'], B: ['#### ', '#   #', '#### ', '#   #', '#### '], C: [' ####', '#    ', '#    ', '#    ', ' ####'], D: ['#### ', '#   #', '#   #', '#   #', '#### '], E: ['#####', '#    ', '#### ', '#    ', '#####'], F: ['#####', '#    ', '#### ', '#    ', '#    '], G: [' ####', '#    ', '#  ##', '#   #', ' ####'], H: ['#   #', '#   #', '#####', '#   #', '#   #'], I: ['#####', '  #  ', '  #  ', '  #  ', '#####'], J: ['  ###', '    #', '    #', '#   #', ' ### '], K: ['#   #', '#  # ', '###  ', '#  # ', '#   #'], L: ['#    ', '#    ', '#    ', '#    ', '#####'], M: ['#   #', '## ##', '# # #', '#   #', '#   #'], N: ['#   #', '##  #', '# # #', '#  ##', '#   #'], O: [' ### ', '#   #', '#   #', '#   #', ' ### '], P: ['#### ', '#   #', '#### ', '#    ', '#    '], Q: [' ### ', '#   #', '# # #', '#  # ', ' ## #'], R: ['#### ', '#   #', '#### ', '#  # ', '#   #'], S: [' ####', '#    ', ' ### ', '    #', '#### '], T: ['#####', '  #  ', '  #  ', '  #  ', '  #  '], U: ['#   #', '#   #', '#   #', '#   #', ' ### '], V: ['#   #', '#   #', '#   #', ' # # ', '  #  '], W: ['#   #', '#   #', '# # #', '## ##', '#   #'], X: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'], Y: ['#   #', ' # # ', '  #  ', '  #  ', '  #  '], Z: ['#####', '   # ', '  #  ', ' #   ', '#####'], ' ': ['   ', '   ', '   ', '   ', '   '], '!': ['#', '#', '#', ' ', '#'], 0: [' ### ', '#  ##', '# # #', '##  #', ' ### '], 1: ['  #  ', ' ##  ', '  #  ', '  #  ', ' ### '], 2: [' ### ', '#   #', '  ## ', ' #   ', '#####'], 3: ['#### ', '    #', ' ### ', '    #', '#### '] };
  const t = (c.args.join(' ') || 'NIMBUS').toUpperCase().slice(0, 14);
  for (let r = 0; r < 5; r++) c.out([...t].map((ch) => (F[ch] || F[' '])[r]).join(' ') + '\n');
});
def('weather', { group: 'net', summary: 'Погода (сервис wttr.in)', usage: 'weather [город]', limit: 'Данные берутся у стороннего сервиса wttr.in; если он недоступен или блокирует запросы, команда сообщит об ошибке.' }, async (c) => {
  const r = await sys.net.fetch(`https://wttr.in/${encodeURIComponent(c.args.join(' ') || '')}?format=3&lang=ru`, {}, { app: 'terminal' });
  c.out((await r.text()).trim() + '\n');
});
void getopts; void sprintf; void BUILTINS; void sleep;
