// File and folder commands, archives and file transfer. All of them go through the VFS, so permissions,
// Shield scanning, the Trash and Finder's undo history work the same as in the graphical apps.
import { def, UsageError } from './registry.js';
import { sys } from '../sys.js';
import { humanSize, basename, dirname, join, normPath, isInside, ext } from '../util.js';
import { patRe } from './shell.js';
import { splitLines } from './cmd-text.js';

const G = 'files';
const fmtTime = (t) => { const d = new Date(t), now = new Date(); const mon = d.toLocaleString('ru', { month: 'short' }).replace('.', '').slice(0, 3); return `${String(d.getDate()).padStart(2)} ${mon.padEnd(3)} ${Math.abs(now - d) < 180 * 864e5 ? d.toTimeString().slice(0, 5) : ' ' + d.getFullYear()}`; };
export const LS_COLORS = { dir: '1;34', app: '1;35', archive: '1;31', image: '35', video: '35', audio: '36', code: '32', exec: '1;32' };
export const colorOf = (e) => (e.type === 'dir' ? LS_COLORS.dir : e.kind === 'app' ? LS_COLORS.app : /^(nsh|sh)$/.test(ext(e.name)) ? LS_COLORS.exec : LS_COLORS[e.kind] || '');
const modeStr = (e) => (e.type === 'dir' ? 'd' : '-') + [6, 3, 0].map((s) => ((e.mode >> s) & 4 ? 'r' : '-') + ((e.mode >> s) & 2 ? 'w' : '-') + ((e.mode >> s) & 1 ? 'x' : '-')).join('');
const confirm = async (c, q) => { const a = await c.readLine(`${q} [y/N] `); return /^(y|yes|д|да)$/i.test((a || '').trim()); };
const cols = (c) => c.ui?.cols?.() || 80;
export function grid(names, width, widthOf = (s) => [...s].length) {
  if (!names.length) return '';
  const w = Math.max(...names.map((n) => widthOf(n.plain ?? n))) + 2;
  const per = Math.max(1, Math.floor(width / w)), rows = Math.ceil(names.length / per);
  const out = [];
  for (let r = 0; r < rows; r++) { let line = ''; for (let k = 0; k < per; k++) { const n = names[k * rows + r]; if (n == null) continue; const plain = n.plain ?? n; line += (n.text ?? n) + ' '.repeat(Math.max(0, w - widthOf(plain))); } out.push(line.trimEnd()); }
  return out.join('\n') + '\n';
}

def('ls', { group: G, summary: 'Список файлов в папке', usage: 'ls [-laAhRtSrd1F] [папка или файл…]', opts: [['-l', 'подробно: права, владелец, размер, дата'], ['-a / -A', 'показать скрытые (с точкой); -A без . и ..'], ['-h', 'размеры в КБ/МБ'], ['-t / -S', 'по дате / по размеру'], ['-r', 'в обратном порядке'], ['-R', 'рекурсивно'], ['-d', 'саму папку, а не содержимое'], ['-1', 'по одному в строке'], ['-F', 'добавить / к папкам']], examples: [['ls -lah ~/Downloads', ''], ['ls -t | head -5', 'пять последних изменённых']] }, async (c) => {
  const { flags, rest } = c.opts('laAhRtSrd1FGX', { longs: { all: 'a', human: 'h', color: 'G' } });
  const targets = rest.length ? rest : ['.'];
  let st = 0, first = true;
  const show = async (label, items, isDir) => {
    if (!flags.a && !flags.A) items = items.filter((e) => !e.name.startsWith('.'));
    items.sort((a, b) => flags.t ? b.mtime - a.mtime : flags.S ? (b.size || 0) - (a.size || 0) : flags.X ? ext(a.name).localeCompare(ext(b.name)) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name, 'ru', { numeric: true }));
    if (flags.r) items.reverse();
    if (label && (targets.length > 1 || flags.R)) c.out(`${first ? '' : '\n'}${label}:\n`);
    first = false;
    const name = (e) => c.color(colorOf(e), e.name) + (flags.F && e.type === 'dir' ? '/' : '');
    if (flags.l) {
      if (isDir) c.out(`итого ${humanSize(items.reduce((s, e) => s + (e.size || 0), 0))}\n`);
      const ow = Math.max(4, ...items.map((e) => e.owner.length)), sw = Math.max(1, ...items.map((e) => (flags.h ? humanSize(e.size ?? 0) : String(e.size ?? 0)).length));
      for (const e of items) c.out(`${modeStr(e)}${e.tags?.length ? '@' : ' '} ${e.owner.padEnd(ow)}  ${(e.type === 'dir' ? '-' : flags.h ? humanSize(e.size) : String(e.size ?? 0)).padStart(sw)}  ${fmtTime(e.mtime)}  ${name(e)}${e.readonly ? c.color('2', ' (только чтение)') : ''}\n`);
    } else if (flags[1] || !c.tty) c.out(items.map((e) => name(e) + '\n').join(''));
    else c.out(grid(items.map((e) => ({ text: name(e), plain: e.name + (flags.F && e.type === 'dir' ? '/' : '') })), cols(c)));
    if (flags.R) for (const e of items) if (e.type === 'dir') { c.check(); await show(join(label, e.name), await sys.fs.list(e.path, { hidden: true }).catch(() => []), true); }
  };
  const files = [];
  for (const t of targets) {
    let e;
    try { e = await sys.fs.stat(c.resolve(t)); } catch (x) { c.err(`ls: ${t}: ${x.message.replace(/: .*$/, '')}\n`); st = 1; continue; }
    if (e.type === 'dir' && !flags.d) continue;
    files.push({ ...e, name: t === '.' ? '.' : (flags.d ? t : t) });
  }
  if (files.length) await show('', files, false);
  for (const t of targets) {
    const p = c.resolve(t);
    const e = await sys.fs.stat(p).catch(() => null);
    if (!e || e.type !== 'dir' || flags.d) continue;
    try { await show(t, await sys.fs.list(p, { hidden: true }), true); } catch (x) { c.err(`ls: ${t}: ${x.message}\n`); st = 1; }
  }
  return st;
});
def('dir', { group: G, summary: 'То же, что ls -l (для привыкших к Windows)', usage: 'dir [папка]' }, (c) => c.sh.call(['ls', '-lh', ...c.args], c));
def('ll', { group: G, summary: 'То же, что ls -lah', usage: 'll [папка]' }, (c) => c.sh.call(['ls', '-lah', ...c.args], c));
def('tree', { group: G, summary: 'Дерево папок', usage: 'tree [-a] [-d] [-L уровни] [папка]', opts: [['-a', 'показать скрытые'], ['-d', 'только папки'], ['-L N', 'глубина'], ['-s', 'показать размеры']] }, async (c) => {
  const { flags, rest } = c.opts('adL:sh');
  const root = c.resolve(rest[0] || '.');
  let dirs = 0, files = 0;
  c.out(c.color(LS_COLORS.dir, rest[0] || '.') + '\n');
  const walk = async (p, pre, depth) => {
    if (flags.L && depth > Number(flags.L)) return;
    let items = (await sys.fs.list(p, { hidden: true }).catch(() => [])).filter((e) => (flags.a || !e.name.startsWith('.')) && (!flags.d || e.type === 'dir'));
    items.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (let k = 0; k < items.length; k++) {
      c.check();
      const e = items[k], last = k === items.length - 1;
      c.out(`${pre}${last ? '└── ' : '├── '}${flags.s ? `[${humanSize(e.size || 0).padStart(7)}]  ` : ''}${c.color(colorOf(e), e.name)}\n`);
      if (e.type === 'dir') { dirs++; await walk(e.path, pre + (last ? '    ' : '│   '), depth + 1); } else files++;
    }
  };
  await walk(root, '', 1);
  c.out(`\n${dirs} папок${flags.d ? '' : `, ${files} файлов`}\n`);
});
def('mkdir', { group: G, summary: 'Создать папку', usage: 'mkdir [-p] [-v] папка…', opts: [['-p', 'создать и все недостающие родительские папки'], ['-v', 'сообщать о каждой созданной']], examples: [['mkdir -p Проекты/2027/Январь', '']] }, async (c) => {
  const { flags, rest } = c.opts('pvm:');
  if (!rest.length) throw new UsageError('нужно имя папки');
  let st = 0;
  for (const d of rest) {
    try { if (flags.p) await sys.fs.mkdirp(c.resolve(d)); else await sys.fs.mkdir(c.resolve(d)); if (flags.v) c.out(`создана папка «${d}»\n`); }
    catch (e) { c.err(`mkdir: ${d}: ${e.message.replace(/:.*$/, '')}${e.code === 'ENOENT' ? ' (используйте -p, чтобы создать родительские папки)' : ''}\n`); st = 1; }
  }
  return st;
});
def('rmdir', { group: G, summary: 'Удалить пустую папку', usage: 'rmdir папка…' }, async (c) => {
  let st = 0;
  for (const d of c.args) { const p = c.resolve(d); try { if ((await sys.fs.list(p, { hidden: true })).length) throw Object.assign(new Error('папка не пуста'), { code: 'ENOTEMPTY' }); await sys.fs.remove(p); } catch (e) { c.err(`rmdir: ${d}: ${e.message}\n`); st = 1; } }
  return st;
});
def('touch', { group: G, summary: 'Создать пустой файл или обновить дату изменения', usage: 'touch файл…' }, async (c) => {
  if (!c.args.length) throw new UsageError('нужно имя файла');
  for (const f of c.args) await sys.fs.touch(c.resolve(f));
});
def('rm', { group: G, summary: 'Удалить файлы навсегда (минуя Корзину)', usage: 'rm [-rfiv] файл…', desc: 'Удаляет без возможности восстановления. Чтобы переместить в Корзину, используйте trash.', opts: [['-r', 'удалять папки с содержимым'], ['-f', 'не спрашивать и не сообщать об отсутствующих файлах'], ['-i', 'спрашивать перед каждым удалением'], ['-v', 'сообщать об удалённом']], examples: [['rm old.txt', ''], ['rm -r Черновики', ''], ['trash old.txt', 'безопасная альтернатива']] }, async (c) => {
  const { flags, rest } = c.opts('rRfiv', { longs: { recursive: 'r', force: 'f' } });
  if (!rest.length && !flags.f) throw new UsageError('нужно имя файла');
  let st = 0;
  for (const f of rest) {
    c.check();
    const p = c.resolve(f);
    const e = await sys.fs.stat(p).catch(() => null);
    if (!e) { if (!flags.f) { c.err(`rm: ${f}: Нет такого файла или папки\n`); st = 1; } continue; }
    if (e.type === 'dir' && !(flags.r || flags.R)) { c.err(`rm: ${f}: это папка (используйте rm -r или rmdir)\n`); st = 1; continue; }
    if (p === '/' || p === c.home) { c.err(`rm: ${f}: отказано — это ${p === '/' ? 'корень диска' : 'домашняя папка'}\n`); st = 1; continue; }
    if (flags.i && !(await confirm(c, `rm: удалить ${e.type === 'dir' ? 'папку' : 'файл'} «${f}»?`))) continue;
    try { await sys.fs.remove(p); if (flags.v) c.out(`удалено: ${f}\n`); } catch (x) { c.err(`rm: ${f}: ${x.message}\n`); st = 1; }
  }
  return st;
});
async function copyOrMove(c, move) {
  const name = move ? 'mv' : 'cp';
  const { flags, rest } = c.opts(move ? 'finvb' : 'rRfinvp', { longs: { recursive: 'r', force: 'f' } });
  if (rest.length < 2) throw new UsageError('нужны источник и назначение');
  const dest = c.resolve(rest.pop());
  const dstat = await sys.fs.stat(dest).catch(() => null);
  if (rest.length > 1 && dstat?.type !== 'dir') throw new Error(`${dest}: назначение должно быть папкой, если источников несколько`);
  let st = 0;
  for (const s of rest) {
    c.check();
    const from = c.resolve(s);
    const fe = await sys.fs.stat(from).catch(() => null);
    if (!fe) { c.err(`${name}: ${s}: Нет такого файла или папки\n`); st = 1; continue; }
    if (!move && fe.type === 'dir' && !(flags.r || flags.R)) { c.err(`${name}: ${s}: это папка (используйте cp -r)\n`); st = 1; continue; }
    const to = dstat?.type === 'dir' ? join(dest, basename(from)) : dest;
    const exists = await sys.fs.exists(to);
    if (exists && flags.n) continue;
    if (exists && flags.i && !(await confirm(c, `${name}: заменить «${to}»?`))) continue;
    if (exists && flags.b) await sys.fs.move(to, to + '~', { overwrite: true });
    try { await (move ? sys.fs.move(from, to, { overwrite: true }) : sys.fs.copy(from, to, { overwrite: true })); if (flags.v) c.out(`«${s}» -> «${to}»\n`); }
    catch (x) { c.err(`${name}: ${s}: ${x.message}\n`); st = 1; }
  }
  return st;
}
def('cp', { group: G, summary: 'Копировать файлы и папки', usage: 'cp [-rinv] источник… назначение', opts: [['-r', 'копировать папки'], ['-i', 'спрашивать перед заменой'], ['-n', 'не заменять существующие'], ['-v', 'сообщать о каждом файле']], examples: [['cp отчёт.txt отчёт-копия.txt', ''], ['cp -r Проект ~/Desktop/', '']] }, (c) => copyOrMove(c, false));
def('mv', { group: G, summary: 'Переместить или переименовать', usage: 'mv [-inv] источник… назначение', opts: [['-i', 'спрашивать перед заменой'], ['-n', 'не заменять существующие'], ['-v', 'сообщать'], ['-b', 'сохранить заменяемый файл как имя~']], examples: [['mv черновик.txt финал.txt', 'переименовать'], ['mv *.jpg ~/Pictures/', '']] }, (c) => copyOrMove(c, true));
def('rename', { group: G, summary: 'Массовое переименование по выражению sed', usage: "rename 's/шаблон/замена/' файл…", examples: [["rename 's/IMG_/Фото-/' *.jpg", '']] }, async (c) => {
  const [expr, ...files] = c.args;
  const m = /^s(.)(.*?)\1(.*?)\1([gi]*)$/.exec(expr || '');
  if (!m) throw new UsageError("нужно выражение вида 's/что/на что/'");
  const re = new RegExp(m[2], m[4]);
  for (const f of files) { const n = basename(f).replace(re, m[3]); if (n !== basename(f)) { await sys.fs.rename(c.resolve(f), n); c.out(`${f} -> ${n}\n`); } }
});
def('ln', { group: G, summary: 'Ссылки не поддерживаются', usage: 'ln [-s] цель имя', limit: 'Файловая система Nimbus хранится в IndexedDB браузера и не поддерживает жёсткие и символические ссылки. Замены: добавьте папку в боковую панель Finder (Избранное) или создайте псевдоним команды через alias.' }, (c) => { c.err('ln: ссылки не поддерживаются файловой системой Nimbus.\n  Замена: перетащите папку в «Избранное» Finder или используйте alias для команд.\n'); return 1; });
def('stat', { group: G, summary: 'Подробные сведения о файле', usage: 'stat [-c ФОРМАТ] файл…', opts: [['-c ФОРМАТ', '%n имя, %s размер, %F тип, %U владелец, %a права (восьмерично), %A права (rwx), %Y дата (секунды)']] }, async (c) => {
  const { flags, rest } = c.opts('c:');
  for (const f of rest) {
    const e = await sys.fs.stat(c.resolve(f));
    if (flags.c) { c.out(flags.c.replace(/%([nsFUaAYyw])/g, (_, k) => ({ n: f, s: e.size ?? 0, F: e.type === 'dir' ? 'папка' : 'файл', U: e.owner, a: e.mode.toString(8), A: modeStr(e), Y: Math.floor(e.mtime / 1000), y: new Date(e.mtime).toISOString(), w: new Date(e.ctime).toISOString() }[k])) + '\n'); continue; }
    c.out(`  Файл: ${e.path}\n  Тип: ${e.kindName}${e.mime ? ` (${e.mime})` : ''}\nРазмер: ${e.size ?? 0} байт (${humanSize(e.size ?? 0)})\n Права: ${e.mode.toString(8).padStart(4, '0')} ${modeStr(e)}  Владелец: ${e.owner}\n  Том: ${e.mount}${e.readonly ? ' (только чтение)' : ''}\nИзменён: ${new Date(e.mtime).toLocaleString('ru')}\n Создан: ${new Date(e.ctime).toLocaleString('ru')}\n${e.tags.length ? ` Теги: ${e.tags.join(', ')}\n` : ''}`);
  }
});
def('file', { group: G, summary: 'Определить тип файла по содержимому', usage: 'file файл…' }, async (c) => {
  const { sniff } = await import('../../scanner.js');
  const DESC = { pe: 'исполняемый файл Windows (PE)', elf: 'исполняемый файл Linux (ELF)', macho: 'исполняемый файл macOS (Mach-O)', zip: 'ZIP-архив (или документ Office/ePub)', pdf: 'документ PDF', png: 'изображение PNG', jpg: 'изображение JPEG', gif: 'изображение GIF', ole: 'документ Office старого формата (OLE)', shebang: 'сценарий с #!' };
  for (const f of c.args) {
    const p = c.resolve(f); const e = await sys.fs.stat(p);
    if (e.type === 'dir') { c.out(`${f}: папка\n`); continue; }
    const b = new Uint8Array(await (await sys.fs.read(p)).slice(0, 4096).arrayBuffer());
    const t = sniff(b);
    let d = DESC[t];
    if (!d) { const txt = !b.includes(0); d = !b.length ? 'пустой файл' : txt ? `текст ${/[\u0400-\u04ff]/.test(new TextDecoder().decode(b)) ? 'UTF-8 (кириллица)' : 'UTF-8'}${new TextDecoder().decode(b).includes('\r\n') ? ', переводы строк CRLF' : ''}` : `двоичные данные (${e.kindName})`; }
    c.out(`${f}: ${d}\n`);
  }
});
def('du', { group: G, summary: 'Сколько места занимают папки', usage: 'du [-sh] [-a] [-d N] [-c] [папка…]', opts: [['-s', 'только итог для каждого аргумента'], ['-h', 'в КБ/МБ/ГБ'], ['-a', 'показать и файлы'], ['-d N', 'глубина'], ['-c', 'общий итог']], examples: [['du -sh ~/*', 'размер каждой папки в домашней']] }, async (c) => {
  const { flags, rest } = c.opts('shad:ck');
  const fmt = (n) => (flags.h ? humanSize(n) : String(Math.ceil(n / 1024)));
  let total = 0;
  for (const t of rest.length ? rest : ['.']) {
    c.check();
    const p = c.resolve(t);
    if (flags.s || (await sys.fs.stat(p)).type === 'file') { const u = await sys.fs.du(p); total += u.bytes; c.out(`${fmt(u.bytes).padEnd(8)}${t}\n`); continue; }
    const all = await sys.fs.walk(p, { hidden: true });
    const sizes = new Map();
    for (const e of all) if (e.type === 'file') { let d = dirname(e.path); while (isInside(d, p)) { sizes.set(d, (sizes.get(d) || 0) + (e.size || 0)); if (d === p) break; d = dirname(d); } }
    const depth = (x) => (x === p ? 0 : x.slice(p.length).split('/').filter(Boolean).length);
    const rel = (x) => (x === p ? t : join(t, x.slice(p.length + (p === '/' ? 0 : 1))));
    const rows = [...(flags.a ? all.filter((e) => e.type === 'file').map((e) => [e.path, e.size || 0]) : []), ...[...sizes]].filter(([x]) => flags.d == null || depth(x) <= Number(flags.d)).sort((a, b) => b[0].length - a[0].length);
    for (const [x, n] of rows) c.out(`${fmt(n).padEnd(8)}${rel(x)}\n`);
    total += sizes.get(p) || 0;
  }
  if (flags.c) c.out(`${fmt(total).padEnd(8)}итого\n`);
});
def('df', { group: G, summary: 'Свободное место на томах', usage: 'df [-h]', desc: 'Показывает тома Nimbus и квоту хранилища, которую браузер выделил сайту.' }, async (c) => {
  const { flags } = c.opts('hHT');
  const fmt = (n) => (n == null ? '—' : flags.h || flags.H ? humanSize(n) : String(Math.round(n / 1024)));
  const est = await navigator.storage?.estimate?.().catch(() => null);
  c.out(`${'Том'.padEnd(14)}${(flags.h ? 'Размер' : '1К-блоков').padStart(10)}${'Занято'.padStart(10)}${'Свободно'.padStart(10)}${'%'.padStart(5)}  Точка\n`);
  for (const m of sys.fs.mounts) {
    if (m.virtual) continue;
    const u = await m.backend.usage?.().catch(() => null) || {};
    const size = m.point === '/' ? est?.quota : u.quota ?? null, used = u.used ?? 0;
    c.out(`${(m.name || m.point).padEnd(14)}${fmt(size).padStart(10)}${fmt(used).padStart(10)}${fmt(size != null ? size - (est?.usage ?? used) : null).padStart(10)}${(size ? Math.round(used / size * 100) + '%' : '—').padStart(5)}  ${m.point}\n`);
  }
});
def('mount', { group: G, aliases: ['lsblk'], summary: 'Подключённые тома', usage: 'mount' }, (c) => {
  for (const m of sys.fs.mounts) c.out(`${(m.name || m.point).padEnd(16)} на ${m.point.padEnd(16)} (${m.backend.constructor.name.replace('Backend', '').toLowerCase()}${m.readonly ? ', только чтение' : ''}${m.virtual ? ', виртуальный' : ''})\n`);
});
// ---- find
def('find', { group: G, summary: 'Найти файлы по имени, типу, размеру, дате', usage: 'find [папка…] [условия] [действие]', desc: 'Условия: -name ШАБЛОН, -iname, -path, -type f|d, -size [+-]N[kMG], -mtime [+-]дней, -mmin [+-]минут, -newer файл, -empty, -maxdepth N, -mindepth N, -tag ЦВЕТ. Логика: ! или -not, -o, -a (по умолчанию). Действия: -print (по умолчанию), -ls, -delete, -exec команда {} \\;', examples: [['find ~ -name "*.pdf" -size +1M', 'PDF больше мегабайта'], ['find . -type f -mtime -1', 'изменённые за сутки'], ["find /tmp -name '*.log' -delete", ''], ['find . -name "*.txt" -exec wc -l {} \\;', '']] }, async (c) => {
  const a = c.args; const roots = [];
  let k = 0;
  while (k < a.length && !a[k].startsWith('-') && a[k] !== '!' && a[k] !== '(') roots.push(a[k++]);
  if (!roots.length) roots.push('.');
  const terms = a.slice(k);
  let maxd = Infinity, mind = 0; const actions = [];
  // parse expression into OR-of-AND groups
  const groups = [[]]; let neg = false;
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i], v = terms[i + 1];
    const add = (fn) => { groups[groups.length - 1].push(neg ? (e) => !fn(e) : fn); neg = false; };
    switch (t) {
      case '!': case '-not': neg = true; break;
      case '-o': case '-or': groups.push([]); break;
      case '-a': case '-and': break;
      case '-name': { const re = patRe(v); add((e) => re.test(e.name)); i++; break; }
      case '-iname': { const re = new RegExp(patRe(v).source, 'i'); add((e) => re.test(e.name)); i++; break; }
      case '-path': case '-wholename': { const re = patRe(v); add((e) => re.test(e.rel)); i++; break; }
      case '-regex': { const re = new RegExp(v); add((e) => re.test(e.rel)); i++; break; }
      case '-type': add((e) => (v === 'd' ? e.type === 'dir' : v === 'f' ? e.type === 'file' : false)); i++; break;
      case '-size': { const m = /^([+-]?)(\d+(?:\.\d+)?)([ckMG]?)$/.exec(v); if (!m) throw new UsageError(`-size: неверное значение ${v}`); const n = Number(m[2]) * { '': 512, c: 1, k: 1024, M: 1048576, G: 1073741824 }[m[3]]; add((e) => e.type === 'file' && (m[1] === '+' ? e.size > n : m[1] === '-' ? e.size < n : Math.ceil(e.size / ({ '': 512, c: 1, k: 1024, M: 1048576, G: 1073741824 }[m[3]])) === Number(m[2]))); i++; break; }
      case '-mtime': case '-mmin': { const unit = t === '-mtime' ? 864e5 : 6e4; const m = /^([+-]?)(\d+)$/.exec(v); const n = Number(m[2]); add((e) => { const age = (Date.now() - e.mtime) / unit; return m[1] === '+' ? age > n : m[1] === '-' ? age < n : Math.floor(age) === n; }); i++; break; }
      case '-newer': { const ref = await sys.fs.stat(c.resolve(v)); add((e) => e.mtime > ref.mtime); i++; break; }
      case '-empty': add((e) => (e.type === 'file' ? !e.size : e.empty)); break;
      case '-tag': add((e) => e.tags?.includes(v)); i++; break;
      case '-maxdepth': maxd = Number(v); i++; break;
      case '-mindepth': mind = Number(v); i++; break;
      case '-print': actions.push({ k: 'print' }); break;
      case '-ls': actions.push({ k: 'ls' }); break;
      case '-delete': actions.push({ k: 'delete' }); break;
      case '-exec': case '-ok': { const j = terms.indexOf(';', i); const j2 = terms.indexOf('+', i); const end = j >= 0 ? j : j2; if (end < 0) throw new UsageError('-exec должен заканчиваться на \\; или +'); actions.push({ k: 'exec', cmd: terms.slice(i + 1, end), batch: terms[end] === '+', ask: t === '-ok' }); i = end; break; }
      default: throw new UsageError(`неизвестное условие ${t}`);
    }
  }
  const match = (e) => groups.some((g) => g.every((f) => f(e)));
  if (!actions.length) actions.push({ k: 'print' });
  let st = 0; const batch = [];
  for (const r of roots) {
    const p = c.resolve(r);
    const rootE = await sys.fs.stat(p).catch((x) => { c.err(`find: ${r}: ${x.message}\n`); st = 1; return null; });
    if (!rootE) continue;
    const all = rootE.type === 'dir' ? await sys.fs.walk(p, { hidden: true }) : [];
    const dirsWithKids = new Set(all.map((e) => dirname(e.path)));
    const list = [{ ...rootE, depth: 0 }, ...all.map((e) => ({ ...e, depth: e.path.slice(p.length).split('/').filter(Boolean).length }))];
    const del = [];
    for (const e of list) {
      c.check();
      if (e.depth > maxd || e.depth < mind) continue;
      e.rel = e.path === p ? r : (r === '/' ? '' : r.replace(/\/$/, '')) + '/' + e.path.slice(p.length).replace(/^\//, '');
      e.empty = e.type === 'dir' && !dirsWithKids.has(e.path);
      if (!match(e)) continue;
      for (const act of actions) {
        if (act.k === 'print') c.out(e.rel + '\n');
        else if (act.k === 'ls') c.out(`${modeStr(e)} ${e.owner.padEnd(8)} ${String(e.size ?? 0).padStart(9)} ${fmtTime(e.mtime)} ${e.rel}\n`);
        else if (act.k === 'delete') del.push(e);
        else if (act.k === 'exec') {
          if (act.batch) { batch.push({ act, rel: e.rel }); continue; }
          if (act.ask && !(await confirm(c, `< ${act.cmd.join(' ')} ${e.rel} >?`))) continue;
          const s = await c.sh.call(act.cmd.map((x) => x.split('{}').join(e.rel)), { out: c.out, err: c.err, tty: c.tty, signal: c.signal });
          if (s) st = 1;
        }
      }
    }
    for (const e of del.sort((a, b) => b.depth - a.depth)) await sys.fs.remove(e.path).catch((x) => { c.err(`find: ${e.rel}: ${x.message}\n`); st = 1; });
  }
  if (batch.length) { const act = batch[0].act; const i = act.cmd.indexOf('{}'); await c.sh.call([...act.cmd.slice(0, i), ...batch.map((b) => b.rel), ...act.cmd.slice(i + 1)], { out: c.out, err: c.err, tty: c.tty, signal: c.signal }); }
  return st;
});
def('mdfind', { group: G, aliases: ['locate', 'search'], summary: 'Быстрый поиск файлов по имени и содержимому (как Spotlight)', usage: 'mdfind [-onlyin папка] [-name] [-kind ТИП] запрос', opts: [['-onlyin папка', 'искать только в этой папке'], ['-name', 'только по имени, без содержимого'], ['-kind ТИП', 'image, video, audio, text, code, document, archive, dir']], examples: [['mdfind отпуск', ''], ['mdfind -kind image -onlyin ~/Pictures море', '']] }, async (c) => {
  let root = c.home, content = true, kind = null; const q = [];
  for (let k = 0; k < c.args.length; k++) { const a = c.args[k]; if (a === '-onlyin') root = c.resolve(c.args[++k]); else if (a === '-name') content = false; else if (a === '-kind') kind = c.args[++k]; else q.push(a); }
  if (!q.length && !kind) throw new UsageError('нужен запрос');
  const res = await sys.fs.search(q.join(' '), { root, content, kind, limit: 300 });
  for (const e of res) c.out(e.path + (e.contentHit ? c.color('2', '  (в тексте)') : '') + '\n');
  return res.length ? 0 : 1;
});
def('basename', { group: G, summary: 'Имя файла без пути', usage: 'basename путь [суффикс]' }, (c) => { const [p, suf] = c.args; if (p == null) throw new UsageError('нужен путь'); let b = p === '/' ? '/' : p.replace(/\/+$/, '').split('/').pop(); if (suf && b.endsWith(suf) && b !== suf) b = b.slice(0, -suf.length); c.out(b + '\n'); });
def('dirname', { group: G, summary: 'Путь к папке файла', usage: 'dirname путь' }, (c) => { const p = c.args[0]; if (p == null) throw new UsageError('нужен путь'); const d = p.replace(/\/+$/, '').replace(/\/[^/]*$/, ''); c.out((p.startsWith('/') ? d || '/' : d === p.replace(/\/+$/, '') ? '.' : d || '/') + '\n'); });
def('realpath', { group: G, aliases: ['readlink'], summary: 'Полный путь', usage: 'realpath путь…' }, (c) => { for (const p of c.args.filter((x) => !x.startsWith('-'))) c.out(c.resolve(p) + '\n'); });
def('chmod', { group: G, summary: 'Изменить права доступа', usage: 'chmod [-R] РЕЖИМ файл…', desc: 'РЕЖИМ — восьмеричный (644, 755) или символьный: [ugoa][+-=][rwx], через запятую. Права проверяются при каждом чтении и записи в Nimbus.', examples: [['chmod 600 secret.txt', 'только владелец'], ['chmod +x script.nsh', ''], ['chmod -R go-w Проект', '']] }, async (c) => {
  const { flags, rest } = c.opts('Rv');
  const [mode, ...files] = rest;
  if (!mode || !files.length) throw new UsageError('нужны режим и файл');
  const apply = (cur) => {
    if (/^[0-7]{3,4}$/.test(mode)) return parseInt(mode, 8);
    let m = cur;
    for (const part of mode.split(',')) {
      const x = /^([ugoa]*)([-+=])([rwx]*)$/.exec(part);
      if (!x) throw new UsageError(`неверный режим «${part}»`);
      const who = x[1] || 'a', bits = (x[3].includes('r') ? 4 : 0) | (x[3].includes('w') ? 2 : 0) | (x[3].includes('x') ? 1 : 0);
      let mask = 0; for (const w of who === 'a' ? 'ugo' : who) mask |= bits << { u: 6, g: 3, o: 0 }[w];
      let clear = 0; for (const w of who === 'a' ? 'ugo' : who) clear |= 7 << { u: 6, g: 3, o: 0 }[w];
      m = x[2] === '+' ? m | mask : x[2] === '-' ? m & ~mask : (m & ~clear) | mask;
    }
    return m;
  };
  for (const f of files) {
    const p = c.resolve(f);
    const targets = [await sys.fs.stat(p), ...(flags.R ? await sys.fs.walk(p, { hidden: true }).catch(() => []) : [])];
    for (const e of targets) { const nm = apply(e.mode); await sys.fs.chmod(e.path, nm); if (flags.v) c.out(`${e.path}: ${e.mode.toString(8)} -> ${nm.toString(8)}\n`); }
  }
});
def('chown', { group: G, summary: 'Сменить владельца (нужен sudo)', usage: 'chown [-R] пользователь файл…' }, async (c) => {
  const { flags, rest } = c.opts('R');
  const [owner, ...files] = rest;
  if (!owner || !files.length) throw new UsageError('нужны пользователь и файл');
  for (const f of files) { const p = c.resolve(f); await sys.fs.chown(p, owner.split(':')[0]); if (flags.R) for (const e of await sys.fs.walk(p, { hidden: true })) await sys.fs.chown(e.path, owner.split(':')[0]); }
});
const TAGS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
def('tag', { group: G, summary: 'Цветные теги файлов (как в Finder)', usage: 'tag ls файл…\ntag add ЦВЕТ файл…\ntag rm ЦВЕТ файл…\ntag find ЦВЕТ', desc: `Цвета: ${TAGS.join(', ')}. Теги видны в Finder и в поиске.`, examples: [['tag add red отчёт.pdf', ''], ['tag find red', '']] }, async (c) => {
  const [sub, ...a] = c.args;
  if (sub === 'ls' || !sub) { for (const f of a.length ? a : ['.']) { const e = await sys.fs.stat(c.resolve(f)); c.out(`${f}: ${e.tags.join(', ') || '—'}\n`); } return; }
  if (sub === 'find') { const res = await sys.fs.search('', { root: c.home, tag: a[0] }); for (const e of res) c.out(e.path + '\n'); return res.length ? 0 : 1; }
  const [color, ...files] = a;
  if (!TAGS.includes(color)) throw new UsageError(`неизвестный цвет «${color}». Доступны: ${TAGS.join(', ')}`);
  for (const f of files) { const p = c.resolve(f); const e = await sys.fs.stat(p); await sys.fs.setTags(p, sub === 'add' ? [...e.tags, color] : e.tags.filter((t) => t !== color)); }
});
def('trash', { group: G, summary: 'Переместить в Корзину / работа с Корзиной', usage: 'trash файл…\ntrash -l\ntrash -e\ntrash -r имя', opts: [['-l', 'показать содержимое Корзины'], ['-e', 'очистить Корзину'], ['-r имя', 'вернуть объект на прежнее место']], examples: [['trash old-*.txt', ''], ['trash -l', ''], ['trash -r "Черновик.txt"', 'вернуть']] }, async (c) => {
  const { flags, rest } = c.opts('ler:');
  if (flags.l) { const items = await sys.fs.trashList(); if (!items.length) c.out('Корзина пуста\n'); for (const i of items) c.out(`${fmtTime(i.deleted)}  ${humanSize(i.size || 0).padStart(8)}  ${i.name}${i.from ? c.color('2', '  ← ' + i.from) : ''}\n`); return; }
  if (flags.e) { const items = await sys.fs.trashList(); if (!items.length) { c.out('Корзина уже пуста\n'); return; } if (c.tty && !(await confirm(c, `Удалить навсегда ${items.length} объектов из Корзины?`))) return 1; const n = await sys.fs.emptyTrash(); c.out(`Удалено навсегда: ${n}\n`); return; }
  if (flags.r) { const to = await sys.fs.putBack(flags.r); c.out(`Возвращено: ${to}\n`); return; }
  if (!rest.length) throw new UsageError('нужно имя файла');
  let st = 0;
  for (const f of rest) { try { await sys.fs.trash(c.resolve(f)); } catch (e) { c.err(`trash: ${f}: ${e.message}\n`); st = 1; } }
  return st;
});
def('untrash', { group: G, aliases: ['putback'], summary: 'Вернуть объект из Корзины', usage: 'untrash имя…' }, async (c) => { for (const n of c.args) c.out(`Возвращено: ${await sys.fs.putBack(n)}\n`); });
def('undo', { group: G, summary: 'Отменить последнюю файловую операцию (как ⌘Z в Finder)', usage: 'undo' }, async (c) => {
  const h = await sys.fs.undo();
  if (!h) { c.err('undo: нечего отменять\n'); return 1; }
  c.out(`Отменено: ${{ move: 'перемещение', rename: 'переименование', copy: 'копирование', trash: 'удаление в Корзину', mkdir: 'создание папки', create: 'создание файла' }[h.op]} ${h.from || h.path || ''}${h.to ? ' → ' + h.to : ''}\n`);
});
def('fshistory', { group: G, summary: 'История файловых операций', usage: 'fshistory [n]' }, (c) => {
  const n = Number(c.args[0] || 20);
  for (const h of sys.fs.history.slice(-n)) c.out(`${new Date(h.t).toLocaleTimeString('ru')}  ${h.op.padEnd(7)} ${h.from || h.path || ''}${h.to ? ' → ' + h.to : ''}${h.undone ? c.color('2', ' (отменено)') : ''}\n`);
});
def('recent', { group: G, summary: 'Недавние файлы', usage: 'recent' }, async (c) => { for (const p of await sys.fs.recent()) c.out(p + '\n'); });
def('mktemp', { group: G, summary: 'Создать временный файл или папку в /tmp', usage: 'mktemp [-d]' }, async (c) => {
  const p = `/tmp/tmp.${Math.random().toString(36).slice(2, 10)}`;
  if (c.args.includes('-d')) await sys.fs.mkdir(p); else await sys.fs.writeText(p, '');
  c.out(p + '\n');
});
def('truncate', { group: G, summary: 'Изменить размер файла', usage: 'truncate -s РАЗМЕР файл…' }, async (c) => {
  const { flags, rest } = c.opts('s:');
  if (flags.s == null) throw new UsageError('нужен -s РАЗМЕР');
  for (const f of rest) { const p = c.resolve(f); const b = await sys.fs.read(p).catch(() => new Blob([])); const n = Number(flags.s); await sys.fs.write(p, n <= b.size ? b.slice(0, n) : new Blob([b, new Uint8Array(n - b.size)])); }
});
def('split', { group: G, summary: 'Разрезать файл на части', usage: 'split [-l строк | -b байт] файл [префикс]' }, async (c) => {
  const { flags, rest } = c.opts('l:b:');
  const [f, prefix = 'x'] = rest;
  const p = c.resolve(f);
  const parts = [];
  if (flags.b) { const blob = await sys.fs.read(p); const n = Number(flags.b); for (let k = 0; k < blob.size; k += n) parts.push(blob.slice(k, k + n)); }
  else { const lines = splitLines(await sys.fs.readText(p)); const n = Number(flags.l || 1000); for (let k = 0; k < lines.length; k += n) parts.push(new Blob([lines.slice(k, k + n).join('\n') + '\n'])); }
  for (let k = 0; k < parts.length; k++) await sys.fs.write(c.resolve(prefix + String.fromCharCode(97 + Math.floor(k / 26)) + String.fromCharCode(97 + (k % 26))), parts[k]);
  c.err(`split: ${parts.length} частей\n`);
});
def('write', { group: G, summary: 'Записать текст в файл', usage: 'write файл текст…', examples: [['write заметка.txt Купить хлеб', '']] }, async (c) => { const [f, ...t] = c.args; if (!f) throw new UsageError('нужно имя файла'); await sys.fs.writeText(c.resolve(f), (t.length ? t.join(' ') + '\n' : c.stdin)); });
def('open', { group: 'apps', summary: 'Открыть файл, папку, приложение или адрес', usage: 'open [-a приложение] [-R] файл | папка | URL', opts: [['-a ПРИЛОЖЕНИЕ', 'открыть указанным приложением (или просто запустить его)'], ['-R', 'показать файл в Finder'], ['-e', 'открыть в TextEdit']], examples: [['open .', 'текущая папка в Finder'], ['open фото.jpg', ''], ['open -a calculator', ''], ['open https://example.com', 'в Браузере']] }, async (c) => {
  const { flags, rest } = c.opts('a:Re');
  const app = flags.e ? 'textedit' : flags.a ? findApp(flags.a) : null;
  if (flags.a && !app) throw new Error(`приложение «${flags.a}» не найдено. Список: apps`);
  if (!rest.length) { if (app) { await sys.apps.launch(app); return; } throw new UsageError('что открыть?'); }
  for (const t of rest) {
    if (/^[a-z][\w+.-]*:\/\//i.test(t) || (/^[\w-]+\.[a-z]{2,}(\/|$)/i.test(t) && !(await sys.fs.exists(c.resolve(t))))) { await sys.apps.launch(app || 'browser', { url: t }); continue; }
    const p = c.resolve(t);
    const e = await sys.fs.stat(p);
    if (flags.R) { await sys.apps.launch('finder', { path: dirname(p), select: p }); continue; }
    if (app) await sys.apps.open(p, { with: app }); else await sys.apps.open(p);
    void e;
  }
});
export function findApp(q) {
  q = String(q).toLowerCase().replace(/\.app$/, '');
  const all = sys.apps.all();
  return (all.find((a) => a.id === q) || all.find((a) => a.name.toLowerCase() === q) || all.find((a) => a.name.toLowerCase().startsWith(q)))?.id || null;
}
def('edit', { group: 'apps', aliases: ['nano', 'vi', 'vim', 'code', 'notepad'], summary: 'Открыть файл в TextEdit', usage: 'edit файл', desc: 'Создаёт файл, если его нет, и открывает в TextEdit.', limit: 'Полноэкранные консольные редакторы (nano, vim) в Nimbus не встроены: вместо них открывается TextEdit — с подсветкой синтаксиса, поиском и заменой.' }, async (c) => {
  if (c.name !== 'edit' && c.name !== 'code' && c.name !== 'notepad') c.err(`${c.name}: консольный редактор недоступен — открываю в TextEdit\n`);
  for (const f of c.args.length ? c.args : ['Без названия.txt']) { const p = c.resolve(f); if (!(await sys.fs.exists(p))) await sys.fs.writeText(p, ''); await sys.apps.open(p, { with: 'textedit' }); }
});
def('ql', { group: 'apps', aliases: ['qlmanage', 'preview'], summary: 'Быстрый просмотр файла (Quick Look)', usage: 'ql файл…' }, async (c) => {
  const entries = []; for (const f of c.args) entries.push(await sys.fs.stat(c.resolve(f)));
  if (!entries.length) throw new UsageError('нужен файл');
  const { quickLook } = await import('../../shell/quicklook.js');
  quickLook(entries, 0);
});
def('reveal', { group: 'apps', summary: 'Показать в Finder', usage: 'reveal [файл]' }, (c) => c.sh.call(['open', '-R', c.args[0] || '.'], c));
// ---- transfer to/from the real device
def('download', { group: G, summary: 'Сохранить файл из Nimbus на устройство', usage: 'download файл…', desc: 'Папки упаковываются в ZIP. На iPad файл попадёт в «Файлы → Загрузки».' }, async (c) => {
  const { zipCreate } = await import('../archive.js');
  for (const f of c.args) {
    const p = c.resolve(f); const e = await sys.fs.stat(p);
    let blob = e.type === 'dir' ? null : await sys.fs.read(p);
    if (e.type === 'dir') { const files = []; for (const x of await sys.fs.walk(p, { hidden: true })) files.push({ name: x.path.slice(p.length + 1), dir: x.type === 'dir', data: x.type === 'dir' ? null : await sys.fs.read(x.path), mtime: x.mtime }); blob = await zipCreate(files); }
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = e.type === 'dir' ? e.name + '.zip' : e.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    c.out(`Скачивание: ${a.download} (${humanSize(blob.size)})\n`);
  }
});
def('upload', { group: G, summary: 'Загрузить файлы с устройства в текущую папку', usage: 'upload [папка]', limit: 'Браузер открывает окно выбора файлов только в ответ на действие пользователя. Если окно не появилось, используйте кнопку «Загрузить» в Finder.' }, async (c) => {
  const dir = c.resolve(c.args[0] || '.');
  const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
  const files = await new Promise((res) => { input.onchange = () => res([...input.files]); input.oncancel = () => res([]); c.signal?.addEventListener('abort', () => res([])); input.click(); });
  if (!files.length) { c.err('upload: файлы не выбраны\n'); return 1; }
  for (const f of files) { const to = await sys.fs.freeName(dir, f.name); await sys.fs.write(to, f); c.out(`загружен ${basename(to)} (${humanSize(f.size)})\n`); }
});
// ---- archives
async function collect(c, paths) {
  const files = [];
  for (const t of paths) {
    const p = c.resolve(t); const e = await sys.fs.stat(p);
    const base = dirname(p);
    if (e.type === 'file') { files.push({ name: basename(p), data: await sys.fs.read(p), mtime: e.mtime }); continue; }
    files.push({ name: basename(p), dir: true, mtime: e.mtime });
    for (const x of await sys.fs.walk(p, { hidden: true })) files.push({ name: x.path.slice(base.length + (base === '/' ? 0 : 1)), dir: x.type === 'dir', data: x.type === 'dir' ? null : await sys.fs.read(x.path), mtime: x.mtime });
  }
  return files;
}
async function extractTo(c, arc, dir, { list, verbose, only } = {}) {
  let n = 0;
  for (const e of arc.entries) {
    if (only?.length && !only.some((o) => e.name === o || e.name.startsWith(o.replace(/\/?$/, '/')))) continue;
    if (list) { c.out(`${String(e.size ?? 0).padStart(10)}  ${new Date(e.mtime || Date.now()).toLocaleDateString('ru')}  ${e.name}\n`); continue; }
    const name = e.name.replace(/^\/+/, '');
    if (name.split('/').includes('..')) { c.err(`пропущен опасный путь: ${e.name}\n`); continue; }
    const to = join(dir, name);
    if (e.dir) { await sys.fs.mkdirp(to); continue; }
    await sys.fs.mkdirp(dirname(to));
    try { await sys.fs.write(to, new Blob([await arc.extract(e)])); n++; if (verbose) c.out(`  ${name}\n`); }
    catch (x) { c.err(`${e.name}: ${x.message}\n`); }
  }
  return n;
}
def('zip', { group: 'archive', summary: 'Упаковать файлы и папки в ZIP', usage: 'zip [-r] [-0] архив.zip файл…', opts: [['-r', 'включать папки (в Nimbus всегда включены)'], ['-0', 'без сжатия']], examples: [['zip -r проект.zip Проект', '']] }, async (c) => {
  const { flags, rest } = c.opts('r0qv9');
  const [out, ...src] = rest;
  if (!out || !src.length) throw new UsageError('нужны имя архива и файлы');
  const { zipCreate } = await import('../archive.js');
  const files = await collect(c, src);
  const blob = await zipCreate(files, { level: flags[0] ? 'store' : 'deflate' });
  await sys.fs.write(c.resolve(out.endsWith('.zip') ? out : out + '.zip'), blob);
  c.out(`Упаковано: ${files.filter((f) => !f.dir).length} файлов → ${out} (${humanSize(blob.size)})\n`);
});
def('unzip', { group: 'archive', summary: 'Распаковать ZIP', usage: 'unzip [-l] [-d папка] архив.zip [файлы…]', opts: [['-l', 'только показать содержимое'], ['-d папка', 'куда распаковать']] }, async (c) => {
  const { flags, rest } = c.opts('ld:oqv');
  const [f, ...only] = rest;
  if (!f) throw new UsageError('нужен архив');
  const { openArchive } = await import('../archive.js');
  const arc = await openArchive(f, await sys.fs.read(c.resolve(f)));
  const dir = flags.d ? c.resolve(flags.d) : c.cwd;
  if (!flags.l) await sys.fs.mkdirp(dir);
  const n = await extractTo(c, arc, dir, { list: flags.l, verbose: !flags.q, only });
  if (!flags.l) c.out(`Распаковано файлов: ${n}\n`);
});
def('tar', { group: 'archive', summary: 'Архивы TAR и TAR.GZ', usage: 'tar -c[z]f архив.tar[.gz] файл…\ntar -x[z]f архив [-C папка]\ntar -tf архив', opts: [['-c', 'создать'], ['-x', 'распаковать'], ['-t', 'показать содержимое'], ['-z', 'сжатие gzip'], ['-f файл', 'имя архива'], ['-C папка', 'куда распаковать'], ['-v', 'подробно']], examples: [['tar -czf backup.tar.gz Documents', ''], ['tar -xzf backup.tar.gz -C /tmp', '']] }, async (c) => {
  const args = [...c.args]; if (args[0] && /^[cxtzvf]+$/.test(args[0])) args[0] = '-' + args[0];
  const { flags, rest } = (await import('./registry.js')).getopts(args, 'cxtzvf:C:j');
  const A = await import('../archive.js');
  if (!flags.f) throw new UsageError('нужен -f архив');
  if (flags.c) {
    const files = await collect(c, rest);
    let blob = await A.tarCreate(files);
    if (flags.z || /\.(tgz|gz)$/.test(flags.f)) blob = new Blob([await A.gzip(new Uint8Array(await blob.arrayBuffer()))], { type: 'application/gzip' });
    await sys.fs.write(c.resolve(flags.f), blob);
    if (flags.v) files.forEach((f) => c.out(f.name + '\n'));
    return;
  }
  const arc = await A.openArchive(flags.f, await sys.fs.read(c.resolve(flags.f)));
  if (flags.t) { for (const e of arc.entries) c.out((flags.v ? `${String(e.size).padStart(10)}  ` : '') + e.name + '\n'); return; }
  if (flags.x) { const dir = c.resolve(flags.C || '.'); await sys.fs.mkdirp(dir); await extractTo(c, arc, dir, { verbose: flags.v, only: rest }); return; }
  throw new UsageError('укажите -c, -x или -t');
});
def('gzip', { group: 'archive', summary: 'Сжать файл в .gz', usage: 'gzip [-k] файл…', opts: [['-k', 'сохранить исходный файл']] }, async (c) => {
  const { flags, rest } = c.opts('kdcv');
  const A = await import('../archive.js');
  for (const f of rest) {
    const p = c.resolve(f); const u8 = new Uint8Array(await (await sys.fs.read(p)).arrayBuffer());
    if (flags.d) { await sys.fs.write(p.replace(/\.gz$/, ''), new Blob([await A.gunzip(u8)])); if (!flags.k) await sys.fs.remove(p); continue; }
    const z = await A.gzip(u8); await sys.fs.write(p + '.gz', new Blob([z])); if (!flags.k) await sys.fs.remove(p);
    if (c.tty || flags.v) c.err(z.length >= u8.length ? `${f}: файл слишком мал, сжатие не уменьшило размер\n` : `${f}: сжато на ${Math.round((1 - z.length / u8.length) * 100)}%\n`);
  }
});
def('gunzip', { group: 'archive', summary: 'Распаковать .gz', usage: 'gunzip [-k] файл.gz…' }, (c) => c.sh.call(['gzip', '-d', ...c.args], c));
def('zcat', { group: 'archive', summary: 'Показать содержимое .gz без распаковки', usage: 'zcat файл.gz' }, async (c) => { const A = await import('../archive.js'); for (const f of c.args) c.out(new TextDecoder().decode(await A.gunzip(new Uint8Array(await (await sys.fs.read(c.resolve(f))).arrayBuffer())))); });
