// File and folder commands, archives and file transfer. All of them go through the VFS, so permissions,
// Shield scanning, the Trash and Finder's undo history work the same as in the graphical apps.
import { def, UsageError } from './registry.js';
import { sys } from '../sys.js';
import { humanSize, basename, dirname, join, normPath, isInside, ext } from '../util.js';
import { patRe } from './shell.js';
import { splitLines } from './cmd-text.js';

const G = 'files';
const fmtTime = (t) => { const d = new Date(t), now = new Date(); const mon = d.toLocaleString('en-US', { month: 'short' }).replace('.', '').slice(0, 3); return `${String(d.getDate()).padStart(2)} ${mon.padEnd(3)} ${Math.abs(now - d) < 180 * 864e5 ? d.toTimeString().slice(0, 5) : ' ' + d.getFullYear()}`; };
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

def('ls', { group: G, summary: 'List files in a folder', usage: 'ls [-laAhRtSrd1F] [folder or file…]', opts: [['-l', 'long format: permissions, owner, size, date'], ['-a / -A', 'show hidden (dot) files; -A without . and ..'], ['-h', 'sizes in KB/MB'], ['-t / -S', 'by date / by size'], ['-r', 'in reverse order'], ['-R', 'recursively'], ['-d', 'the folder itself, not its contents'], ['-1', 'one per line'], ['-F', 'append / to folders']], examples: [['ls -lah ~/Downloads', ''], ['ls -t | head -5', 'the five most recently changed']] }, async (c) => {
  const { flags, rest } = c.opts('laAhRtSrd1FGX', { longs: { all: 'a', human: 'h', color: 'G' } });
  const targets = rest.length ? rest : ['.'];
  let st = 0, first = true;
  const show = async (label, items, isDir) => {
    if (!flags.a && !flags.A) items = items.filter((e) => !e.name.startsWith('.'));
    items.sort((a, b) => flags.t ? b.mtime - a.mtime : flags.S ? (b.size || 0) - (a.size || 0) : flags.X ? ext(a.name).localeCompare(ext(b.name)) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name, 'en-US', { numeric: true }));
    if (flags.r) items.reverse();
    if (label && (targets.length > 1 || flags.R)) c.out(`${first ? '' : '\n'}${label}:\n`);
    first = false;
    const name = (e) => c.color(colorOf(e), e.name) + (flags.F && e.type === 'dir' ? '/' : '');
    if (flags.l) {
      if (isDir) c.out(`total ${humanSize(items.reduce((s, e) => s + (e.size || 0), 0))}\n`);
      const ow = Math.max(4, ...items.map((e) => e.owner.length)), sw = Math.max(1, ...items.map((e) => (flags.h ? humanSize(e.size ?? 0) : String(e.size ?? 0)).length));
      for (const e of items) c.out(`${modeStr(e)}${e.tags?.length ? '@' : ' '} ${e.owner.padEnd(ow)}  ${(e.type === 'dir' ? '-' : flags.h ? humanSize(e.size) : String(e.size ?? 0)).padStart(sw)}  ${fmtTime(e.mtime)}  ${name(e)}${e.readonly ? c.color('2', ' (read-only)') : ''}\n`);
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
def('dir', { group: G, summary: 'Same as ls -l (for Windows habits)', usage: 'dir [folder]' }, (c) => c.sh.call(['ls', '-lh', ...c.args], c));
def('ll', { group: G, summary: 'Same as ls -lah', usage: 'll [folder]' }, (c) => c.sh.call(['ls', '-lah', ...c.args], c));
def('tree', { group: G, summary: 'Folder tree', usage: 'tree [-a] [-d] [-L levels] [folder]', opts: [['-a', 'show hidden'], ['-d', 'folders only'], ['-L N', 'depth'], ['-s', 'show sizes']] }, async (c) => {
  const { flags, rest } = c.opts('adL:sh');
  const root = c.resolve(rest[0] || '.');
  let dirs = 0, files = 0;
  c.out(c.color(LS_COLORS.dir, rest[0] || '.') + '\n');
  const walk = async (p, pre, depth) => {
    if (flags.L && depth > Number(flags.L)) return;
    let items = (await sys.fs.list(p, { hidden: true }).catch(() => [])).filter((e) => (flags.a || !e.name.startsWith('.')) && (!flags.d || e.type === 'dir'));
    items.sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
    for (let k = 0; k < items.length; k++) {
      c.check();
      const e = items[k], last = k === items.length - 1;
      c.out(`${pre}${last ? '└── ' : '├── '}${flags.s ? `[${humanSize(e.size || 0).padStart(7)}]  ` : ''}${c.color(colorOf(e), e.name)}\n`);
      if (e.type === 'dir') { dirs++; await walk(e.path, pre + (last ? '    ' : '│   '), depth + 1); } else files++;
    }
  };
  await walk(root, '', 1);
  c.out(`\n${dirs} folders${flags.d ? '' : `, ${files} files`}\n`);
});
def('mkdir', { group: G, summary: 'Create a folder', usage: 'mkdir [-p] [-v] folder…', opts: [['-p', 'also create any missing parent folders'], ['-v', 'report each folder created']], examples: [['mkdir -p Projects/2027/January', '']] }, async (c) => {
  const { flags, rest } = c.opts('pvm:');
  if (!rest.length) throw new UsageError('folder name required');
  let st = 0;
  for (const d of rest) {
    try { if (flags.p) await sys.fs.mkdirp(c.resolve(d)); else await sys.fs.mkdir(c.resolve(d)); if (flags.v) c.out(`created folder “${d}”\n`); }
    catch (e) { c.err(`mkdir: ${d}: ${e.message.replace(/:.*$/, '')}${e.code === 'ENOENT' ? ' (use -p to create the parent folders)' : ''}\n`); st = 1; }
  }
  return st;
});
def('rmdir', { group: G, summary: 'Remove an empty folder', usage: 'rmdir folder…' }, async (c) => {
  let st = 0;
  for (const d of c.args) { const p = c.resolve(d); try { if ((await sys.fs.list(p, { hidden: true })).length) throw Object.assign(new Error('the folder is not empty'), { code: 'ENOTEMPTY' }); await sys.fs.remove(p); } catch (e) { c.err(`rmdir: ${d}: ${e.message}\n`); st = 1; } }
  return st;
});
def('touch', { group: G, summary: 'Create an empty file or update its modification date', usage: 'touch file…' }, async (c) => {
  if (!c.args.length) throw new UsageError('file name required');
  for (const f of c.args) await sys.fs.touch(c.resolve(f));
});
def('rm', { group: G, summary: 'Delete files permanently (bypassing the Trash)', usage: 'rm [-rfiv] file…', desc: 'Deletes permanently. To move items to the Trash, use trash.', opts: [['-r', 'delete folders with their contents'], ['-f', "don't ask and don't report missing files"], ['-i', 'ask before each deletion'], ['-v', 'report what was deleted']], examples: [['rm old.txt', ''], ['rm -r Drafts', ''], ['trash old.txt', 'a safe alternative']] }, async (c) => {
  const { flags, rest } = c.opts('rRfiv', { longs: { recursive: 'r', force: 'f' } });
  if (!rest.length && !flags.f) throw new UsageError('file name required');
  let st = 0;
  for (const f of rest) {
    c.check();
    const p = c.resolve(f);
    const e = await sys.fs.stat(p).catch(() => null);
    if (!e) { if (!flags.f) { c.err(`rm: ${f}: No such file or folder\n`); st = 1; } continue; }
    if (e.type === 'dir' && !(flags.r || flags.R)) { c.err(`rm: ${f}: is a folder (use rm -r or rmdir)\n`); st = 1; continue; }
    if (p === '/' || p === c.home) { c.err(`rm: ${f}: refused, this is ${p === '/' ? 'the disk root' : 'a home folder'}\n`); st = 1; continue; }
    if (flags.i && !(await confirm(c, `rm: delete the ${e.type === 'dir' ? 'folder' : 'file'} “${f}”?`))) continue;
    try { await sys.fs.remove(p); if (flags.v) c.out(`deleted: ${f}\n`); } catch (x) { c.err(`rm: ${f}: ${x.message}\n`); st = 1; }
  }
  return st;
});
async function copyOrMove(c, move) {
  const name = move ? 'mv' : 'cp';
  const { flags, rest } = c.opts(move ? 'finvb' : 'rRfinvp', { longs: { recursive: 'r', force: 'f' } });
  if (rest.length < 2) throw new UsageError('source and destination required');
  const dest = c.resolve(rest.pop());
  const dstat = await sys.fs.stat(dest).catch(() => null);
  if (rest.length > 1 && dstat?.type !== 'dir') throw new Error(`${dest}: with several sources, the destination must be a folder`);
  let st = 0;
  for (const s of rest) {
    c.check();
    const from = c.resolve(s);
    const fe = await sys.fs.stat(from).catch(() => null);
    if (!fe) { c.err(`${name}: ${s}: No such file or folder\n`); st = 1; continue; }
    if (!move && fe.type === 'dir' && !(flags.r || flags.R)) { c.err(`${name}: ${s}: is a folder (use cp -r)\n`); st = 1; continue; }
    const to = dstat?.type === 'dir' ? join(dest, basename(from)) : dest;
    const exists = await sys.fs.exists(to);
    if (exists && flags.n) continue;
    if (exists && flags.i && !(await confirm(c, `${name}: replace “${to}”?`))) continue;
    if (exists && flags.b) await sys.fs.move(to, to + '~', { overwrite: true });
    try { await (move ? sys.fs.move(from, to, { overwrite: true }) : sys.fs.copy(from, to, { overwrite: true })); if (flags.v) c.out(`«${s}» -> «${to}»\n`); }
    catch (x) { c.err(`${name}: ${s}: ${x.message}\n`); st = 1; }
  }
  return st;
}
def('cp', { group: G, summary: 'Copy files and folders', usage: 'cp [-rinv] source… destination', opts: [['-r', 'copy folders'], ['-i', 'ask before replacing'], ['-n', "don't replace existing files"], ['-v', 'report each file']], examples: [['cp report.txt report-copy.txt', ''], ['cp -r Project ~/Desktop/', '']] }, (c) => copyOrMove(c, false));
def('mv', { group: G, summary: 'Move or rename', usage: 'mv [-inv] source… destination', opts: [['-i', 'ask before replacing'], ['-n', "don't replace existing files"], ['-v', 'report'], ['-b', 'keep the replaced file as name~']], examples: [['mv draft.txt final.txt', 'rename'], ['mv *.jpg ~/Pictures/', '']] }, (c) => copyOrMove(c, true));
def('rename', { group: G, summary: 'Rename many files with a sed expression', usage: "rename 's/pattern/replacement/' file…", examples: [["rename 's/IMG_/Photo-/' *.jpg", '']] }, async (c) => {
  const [expr, ...files] = c.args;
  const m = /^s(.)(.*?)\1(.*?)\1([gi]*)$/.exec(expr || '');
  if (!m) throw new UsageError("an expression like 's/what/with/' is required");
  const re = new RegExp(m[2], m[4]);
  for (const f of files) { const n = basename(f).replace(re, m[3]); if (n !== basename(f)) { await sys.fs.rename(c.resolve(f), n); c.out(`${f} -> ${n}\n`); } }
});
def('ln', { group: G, summary: 'Links are not supported', usage: 'ln [-s] target name', limit: "The Nimbus file system lives in the browser's IndexedDB and doesn't support hard or symbolic links. Instead: add the folder to the Finder sidebar (Favorites) or create a command alias with alias." }, (c) => { c.err('ln: links are not supported by the Nimbus file system.\n  Instead: drag the folder to Favorites in Finder, or use alias for commands.\n'); return 1; });
def('stat', { group: G, summary: 'Detailed information about a file', usage: 'stat [-c FORMAT] file…', opts: [['-c FORMAT', '%n name, %s size, %F type, %U owner, %a permissions (octal), %A permissions (rwx), %Y date (seconds)']] }, async (c) => {
  const { flags, rest } = c.opts('c:');
  for (const f of rest) {
    const e = await sys.fs.stat(c.resolve(f));
    if (flags.c) { c.out(flags.c.replace(/%([nsFUaAYyw])/g, (_, k) => ({ n: f, s: e.size ?? 0, F: e.type === 'dir' ? 'folder' : 'file', U: e.owner, a: e.mode.toString(8), A: modeStr(e), Y: Math.floor(e.mtime / 1000), y: new Date(e.mtime).toISOString(), w: new Date(e.ctime).toISOString() }[k])) + '\n'); continue; }
    c.out(`  File: ${e.path}\n  Type: ${e.kindName}${e.mime ? ` (${e.mime})` : ''}\n  Size: ${e.size ?? 0} bytes (${humanSize(e.size ?? 0)})\n Perms: ${e.mode.toString(8).padStart(4, '0')} ${modeStr(e)}  Owner: ${e.owner}\nVolume: ${e.mount}${e.readonly ? ' (read-only)' : ''}\nModify: ${new Date(e.mtime).toLocaleString('en-US')}\nCreate: ${new Date(e.ctime).toLocaleString('en-US')}\n${e.tags.length ? `  Tags: ${e.tags.join(', ')}\n` : ''}`);
  }
});
def('file', { group: G, summary: 'Determine the file type from its contents', usage: 'file file…' }, async (c) => {
  const { sniff } = await import('../../scanner.js');
  const DESC = { pe: 'Windows executable (PE)', elf: 'Linux executable (ELF)', macho: 'macOS executable (Mach-O)', zip: 'ZIP archive (or an Office/ePub document)', pdf: 'PDF document', png: 'PNG image', jpg: 'JPEG image', gif: 'GIF image', ole: 'old-format Office document (OLE)', shebang: 'script with #!' };
  for (const f of c.args) {
    const p = c.resolve(f); const e = await sys.fs.stat(p);
    if (e.type === 'dir') { c.out(`${f}: folder\n`); continue; }
    const b = new Uint8Array(await (await sys.fs.read(p)).slice(0, 4096).arrayBuffer());
    const t = sniff(b);
    let d = DESC[t];
    if (!d) { const txt = !b.includes(0); d = !b.length ? 'empty file' : txt ? `text ${/[\u0400-\u04ff]/.test(new TextDecoder().decode(b)) ? 'UTF-8 (Cyrillic)' : 'UTF-8'}${new TextDecoder().decode(b).includes('\r\n') ? ', CRLF line endings' : ''}` : `binary data (${e.kindName})`; }
    c.out(`${f}: ${d}\n`);
  }
});
def('du', { group: G, summary: 'How much space folders take', usage: 'du [-sh] [-a] [-d N] [-c] [folder…]', opts: [['-s', 'only a total for each argument'], ['-h', 'in KB/MB/GB'], ['-a', 'show files too'], ['-d N', 'depth'], ['-c', 'grand total']], examples: [['du -sh ~/*', 'size of each folder in your home']] }, async (c) => {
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
  if (flags.c) c.out(`${fmt(total).padEnd(8)}total\n`);
});
def('df', { group: G, summary: 'Free space on volumes', usage: 'df [-h]', desc: 'Shows Nimbus volumes and the storage quota the browser gave the site.' }, async (c) => {
  const { flags } = c.opts('hHT');
  const fmt = (n) => (n == null ? '—' : flags.h || flags.H ? humanSize(n) : String(Math.round(n / 1024)));
  const est = await navigator.storage?.estimate?.().catch(() => null);
  c.out(`${'Volume'.padEnd(14)}${(flags.h ? 'Size' : '1K-blocks').padStart(10)}${'Used'.padStart(10)}${'Avail'.padStart(10)}${'%'.padStart(5)}  Mounted on\n`);
  for (const m of sys.fs.mounts) {
    if (m.virtual) continue;
    const u = await m.backend.usage?.().catch(() => null) || {};
    const size = m.point === '/' ? est?.quota : u.quota ?? null, used = u.used ?? 0;
    c.out(`${(m.name || m.point).padEnd(14)}${fmt(size).padStart(10)}${fmt(used).padStart(10)}${fmt(size != null ? size - (est?.usage ?? used) : null).padStart(10)}${(size ? Math.round(used / size * 100) + '%' : '—').padStart(5)}  ${m.point}\n`);
  }
});
def('mount', { group: G, aliases: ['lsblk'], summary: 'Mounted volumes', usage: 'mount' }, (c) => {
  for (const m of sys.fs.mounts) c.out(`${(m.name || m.point).padEnd(16)} on ${m.point.padEnd(16)} (${m.backend.constructor.name.replace('Backend', '').toLowerCase()}${m.readonly ? ', read-only' : ''}${m.virtual ? ', virtual' : ''})\n`);
});
// ---- find
def('find', { group: G, summary: 'Find files by name, type, size, date', usage: 'find [folder…] [conditions] [action]', desc: 'Conditions: -name PATTERN, -iname, -path, -type f|d, -size [+-]N[kMG], -mtime [+-]days, -mmin [+-]minutes, -newer file, -empty, -maxdepth N, -mindepth N, -tag COLOR. Logic: ! or -not, -o, -a (default). Actions: -print (default), -ls, -delete, -exec command {} \\;', examples: [['find ~ -name "*.pdf" -size +1M', 'PDFs larger than a megabyte'], ['find . -type f -mtime -1', 'changed in the last day'], ["find /tmp -name '*.log' -delete", ''], ['find . -name "*.txt" -exec wc -l {} \\;', '']] }, async (c) => {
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
      case '-size': { const m = /^([+-]?)(\d+(?:\.\d+)?)([ckMG]?)$/.exec(v); if (!m) throw new UsageError(`-size: invalid value ${v}`); const n = Number(m[2]) * { '': 512, c: 1, k: 1024, M: 1048576, G: 1073741824 }[m[3]]; add((e) => e.type === 'file' && (m[1] === '+' ? e.size > n : m[1] === '-' ? e.size < n : Math.ceil(e.size / ({ '': 512, c: 1, k: 1024, M: 1048576, G: 1073741824 }[m[3]])) === Number(m[2]))); i++; break; }
      case '-mtime': case '-mmin': { const unit = t === '-mtime' ? 864e5 : 6e4; const m = /^([+-]?)(\d+)$/.exec(v); const n = Number(m[2]); add((e) => { const age = (Date.now() - e.mtime) / unit; return m[1] === '+' ? age > n : m[1] === '-' ? age < n : Math.floor(age) === n; }); i++; break; }
      case '-newer': { const ref = await sys.fs.stat(c.resolve(v)); add((e) => e.mtime > ref.mtime); i++; break; }
      case '-empty': add((e) => (e.type === 'file' ? !e.size : e.empty)); break;
      case '-tag': add((e) => e.tags?.includes(v)); i++; break;
      case '-maxdepth': maxd = Number(v); i++; break;
      case '-mindepth': mind = Number(v); i++; break;
      case '-print': actions.push({ k: 'print' }); break;
      case '-ls': actions.push({ k: 'ls' }); break;
      case '-delete': actions.push({ k: 'delete' }); break;
      case '-exec': case '-ok': { const j = terms.indexOf(';', i); const j2 = terms.indexOf('+', i); const end = j >= 0 ? j : j2; if (end < 0) throw new UsageError('-exec must end with \\; or +'); actions.push({ k: 'exec', cmd: terms.slice(i + 1, end), batch: terms[end] === '+', ask: t === '-ok' }); i = end; break; }
      default: throw new UsageError(`unknown condition ${t}`);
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
def('mdfind', { group: G, aliases: ['locate', 'search'], summary: 'Quick search for files by name and content (like Spotlight)', usage: 'mdfind [-onlyin folder] [-name] [-kind TYPE] query', opts: [['-onlyin folder', 'search only in this folder'], ['-name', 'by name only, not content'], ['-kind TYPE', 'image, video, audio, text, code, document, archive, dir']], examples: [['mdfind vacation', ''], ['mdfind -kind image -onlyin ~/Pictures sea', '']] }, async (c) => {
  let root = c.home, content = true, kind = null; const q = [];
  for (let k = 0; k < c.args.length; k++) { const a = c.args[k]; if (a === '-onlyin') root = c.resolve(c.args[++k]); else if (a === '-name') content = false; else if (a === '-kind') kind = c.args[++k]; else q.push(a); }
  if (!q.length && !kind) throw new UsageError('query required');
  const res = await sys.fs.search(q.join(' '), { root, content, kind, limit: 300 });
  for (const e of res) c.out(e.path + (e.contentHit ? c.color('2', '  (in text)') : '') + '\n');
  return res.length ? 0 : 1;
});
def('basename', { group: G, summary: 'File name without the path', usage: 'basename path [suffix]' }, (c) => { const [p, suf] = c.args; if (p == null) throw new UsageError('path required'); let b = p === '/' ? '/' : p.replace(/\/+$/, '').split('/').pop(); if (suf && b.endsWith(suf) && b !== suf) b = b.slice(0, -suf.length); c.out(b + '\n'); });
def('dirname', { group: G, summary: "Path to the file's folder", usage: 'dirname path' }, (c) => { const p = c.args[0]; if (p == null) throw new UsageError('path required'); const d = p.replace(/\/+$/, '').replace(/\/[^/]*$/, ''); c.out((p.startsWith('/') ? d || '/' : d === p.replace(/\/+$/, '') ? '.' : d || '/') + '\n'); });
def('realpath', { group: G, aliases: ['readlink'], summary: 'Full path', usage: 'realpath path…' }, (c) => { for (const p of c.args.filter((x) => !x.startsWith('-'))) c.out(c.resolve(p) + '\n'); });
def('chmod', { group: G, summary: 'Change access permissions', usage: 'chmod [-R] MODE file…', desc: 'MODE is octal (644, 755) or symbolic: [ugoa][+-=][rwx], comma-separated. Permissions are checked on every read and write in Nimbus.', examples: [['chmod 600 secret.txt', 'owner only'], ['chmod +x script.nsh', ''], ['chmod -R go-w Project', '']] }, async (c) => {
  const { flags, rest } = c.opts('Rv');
  const [mode, ...files] = rest;
  if (!mode || !files.length) throw new UsageError('mode and file required');
  const apply = (cur) => {
    if (/^[0-7]{3,4}$/.test(mode)) return parseInt(mode, 8);
    let m = cur;
    for (const part of mode.split(',')) {
      const x = /^([ugoa]*)([-+=])([rwx]*)$/.exec(part);
      if (!x) throw new UsageError(`invalid mode “${part}”`);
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
def('chown', { group: G, summary: 'Change the owner (needs sudo)', usage: 'chown [-R] user file…' }, async (c) => {
  const { flags, rest } = c.opts('R');
  const [owner, ...files] = rest;
  if (!owner || !files.length) throw new UsageError('user and file required');
  for (const f of files) { const p = c.resolve(f); await sys.fs.chown(p, owner.split(':')[0]); if (flags.R) for (const e of await sys.fs.walk(p, { hidden: true })) await sys.fs.chown(e.path, owner.split(':')[0]); }
});
const TAGS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
def('tag', { group: G, summary: 'Color tags on files (as in Finder)', usage: 'tag ls file…\ntag add COLOR file…\ntag rm COLOR file…\ntag find COLOR', desc: `Colors: ${TAGS.join(', ')}. Tags show up in Finder and in search.`, examples: [['tag add red report.pdf', ''], ['tag find red', '']] }, async (c) => {
  const [sub, ...a] = c.args;
  if (sub === 'ls' || !sub) { for (const f of a.length ? a : ['.']) { const e = await sys.fs.stat(c.resolve(f)); c.out(`${f}: ${e.tags.join(', ') || '—'}\n`); } return; }
  if (sub === 'find') { const res = await sys.fs.search('', { root: c.home, tag: a[0] }); for (const e of res) c.out(e.path + '\n'); return res.length ? 0 : 1; }
  const [color, ...files] = a;
  if (!TAGS.includes(color)) throw new UsageError(`unknown color “${color}”. Available: ${TAGS.join(', ')}`);
  for (const f of files) { const p = c.resolve(f); const e = await sys.fs.stat(p); await sys.fs.setTags(p, sub === 'add' ? [...e.tags, color] : e.tags.filter((t) => t !== color)); }
});
def('trash', { group: G, summary: 'Move to the Trash / work with the Trash', usage: 'trash file…\ntrash -l\ntrash -e\ntrash -r name', opts: [['-l', "list what's in the Trash"], ['-e', 'empty the Trash'], ['-r name', 'put an item back where it was']], examples: [['trash old-*.txt', ''], ['trash -l', ''], ['trash -r "Draft.txt"', 'put back']] }, async (c) => {
  const { flags, rest } = c.opts('ler:');
  if (flags.l) { const items = await sys.fs.trashList(); if (!items.length) c.out('The Trash is empty\n'); for (const i of items) c.out(`${fmtTime(i.deleted)}  ${humanSize(i.size || 0).padStart(8)}  ${i.name}${i.from ? c.color('2', '  ← ' + i.from) : ''}\n`); return; }
  if (flags.e) { const items = await sys.fs.trashList(); if (!items.length) { c.out('The Trash is already empty\n'); return; } if (c.tty && !(await confirm(c, `Permanently delete ${items.length} items from the Trash?`))) return 1; const n = await sys.fs.emptyTrash(); c.out(`Deleted permanently: ${n}\n`); return; }
  if (flags.r) { const to = await sys.fs.putBack(flags.r); c.out(`Put back: ${to}\n`); return; }
  if (!rest.length) throw new UsageError('file name required');
  let st = 0;
  for (const f of rest) { try { await sys.fs.trash(c.resolve(f)); } catch (e) { c.err(`trash: ${f}: ${e.message}\n`); st = 1; } }
  return st;
});
def('untrash', { group: G, aliases: ['putback'], summary: 'Put an item back from the Trash', usage: 'untrash name…' }, async (c) => { for (const n of c.args) c.out(`Put back: ${await sys.fs.putBack(n)}\n`); });
def('undo', { group: G, summary: 'Undo the last file operation (like ⌘Z in Finder)', usage: 'undo' }, async (c) => {
  const h = await sys.fs.undo();
  if (!h) { c.err('undo: nothing to undo\n'); return 1; }
  c.out(`Undone: ${{ move: 'move', rename: 'rename', copy: 'copy', trash: 'move to Trash', mkdir: 'new folder', create: 'new file' }[h.op]} ${h.from || h.path || ''}${h.to ? ' → ' + h.to : ''}\n`);
});
def('fshistory', { group: G, summary: 'History of file operations', usage: 'fshistory [n]' }, (c) => {
  const n = Number(c.args[0] || 20);
  for (const h of sys.fs.history.slice(-n)) c.out(`${new Date(h.t).toLocaleTimeString('en-US')}  ${h.op.padEnd(7)} ${h.from || h.path || ''}${h.to ? ' → ' + h.to : ''}${h.undone ? c.color('2', ' (undone)') : ''}\n`);
});
def('recent', { group: G, summary: 'Recent files', usage: 'recent' }, async (c) => { for (const p of await sys.fs.recent()) c.out(p + '\n'); });
def('mktemp', { group: G, summary: 'Create a temporary file or folder in /tmp', usage: 'mktemp [-d]' }, async (c) => {
  const p = `/tmp/tmp.${Math.random().toString(36).slice(2, 10)}`;
  if (c.args.includes('-d')) await sys.fs.mkdir(p); else await sys.fs.writeText(p, '');
  c.out(p + '\n');
});
def('truncate', { group: G, summary: 'Change the size of a file', usage: 'truncate -s SIZE file…' }, async (c) => {
  const { flags, rest } = c.opts('s:');
  if (flags.s == null) throw new UsageError('-s SIZE required');
  for (const f of rest) { const p = c.resolve(f); const b = await sys.fs.read(p).catch(() => new Blob([])); const n = Number(flags.s); await sys.fs.write(p, n <= b.size ? b.slice(0, n) : new Blob([b, new Uint8Array(n - b.size)])); }
});
def('split', { group: G, summary: 'Split a file into parts', usage: 'split [-l lines | -b bytes] file [prefix]' }, async (c) => {
  const { flags, rest } = c.opts('l:b:');
  const [f, prefix = 'x'] = rest;
  const p = c.resolve(f);
  const parts = [];
  if (flags.b) { const blob = await sys.fs.read(p); const n = Number(flags.b); for (let k = 0; k < blob.size; k += n) parts.push(blob.slice(k, k + n)); }
  else { const lines = splitLines(await sys.fs.readText(p)); const n = Number(flags.l || 1000); for (let k = 0; k < lines.length; k += n) parts.push(new Blob([lines.slice(k, k + n).join('\n') + '\n'])); }
  for (let k = 0; k < parts.length; k++) await sys.fs.write(c.resolve(prefix + String.fromCharCode(97 + Math.floor(k / 26)) + String.fromCharCode(97 + (k % 26))), parts[k]);
  c.err(`split: ${parts.length} parts\n`);
});
def('write', { group: G, summary: 'Write text to a file', usage: 'write file text…', examples: [['write note.txt Buy bread', '']] }, async (c) => { const [f, ...t] = c.args; if (!f) throw new UsageError('file name required'); await sys.fs.writeText(c.resolve(f), (t.length ? t.join(' ') + '\n' : c.stdin)); });
def('open', { group: 'apps', summary: 'Open a file, folder, app or URL', usage: 'open [-a app] [-R] file | folder | URL', opts: [['-a APP', 'open with the given app (or just launch it)'], ['-R', 'show the file in Finder'], ['-e', 'open in TextEdit']], examples: [['open .', 'the current folder in Finder'], ['open photo.jpg', ''], ['open -a calculator', ''], ['open https://example.com', 'in Browser']] }, async (c) => {
  const { flags, rest } = c.opts('a:Re');
  const app = flags.e ? 'textedit' : flags.a ? findApp(flags.a) : null;
  if (flags.a && !app) throw new Error(`app “${flags.a}” not found. List: apps`);
  if (!rest.length) { if (app) { await sys.apps.launch(app); return; } throw new UsageError('what should I open?'); }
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
def('edit', { group: 'apps', aliases: ['nano', 'vi', 'vim', 'code', 'notepad'], summary: 'Open a file in TextEdit', usage: 'edit file', desc: "Creates the file if it doesn't exist and opens it in TextEdit.", limit: 'Full-screen console editors (nano, vim) are not built into Nimbus: TextEdit opens instead, with syntax highlighting, find and replace.' }, async (c) => {
  if (c.name !== 'edit' && c.name !== 'code' && c.name !== 'notepad') c.err(`${c.name}: no console editor, opening in TextEdit\n`);
  for (const f of c.args.length ? c.args : ['Untitled.txt']) { const p = c.resolve(f); if (!(await sys.fs.exists(p))) await sys.fs.writeText(p, ''); await sys.apps.open(p, { with: 'textedit' }); }
});
def('ql', { group: 'apps', aliases: ['qlmanage', 'preview'], summary: 'Quick Look at a file', usage: 'ql file…' }, async (c) => {
  const entries = []; for (const f of c.args) entries.push(await sys.fs.stat(c.resolve(f)));
  if (!entries.length) throw new UsageError('file required');
  const { quickLook } = await import('../../shell/quicklook.js');
  quickLook(entries, 0);
});
def('reveal', { group: 'apps', summary: 'Show in Finder', usage: 'reveal [file]' }, (c) => c.sh.call(['open', '-R', c.args[0] || '.'], c));
// ---- transfer to/from the real device
def('download', { group: G, summary: 'Save a file from Nimbus to the device', usage: 'download file…', desc: 'Folders are packed into a ZIP. On iPad the file goes to Files → Downloads.' }, async (c) => {
  const { zipCreate } = await import('../archive.js');
  for (const f of c.args) {
    const p = c.resolve(f); const e = await sys.fs.stat(p);
    let blob = e.type === 'dir' ? null : await sys.fs.read(p);
    if (e.type === 'dir') { const files = []; for (const x of await sys.fs.walk(p, { hidden: true })) files.push({ name: x.path.slice(p.length + 1), dir: x.type === 'dir', data: x.type === 'dir' ? null : await sys.fs.read(x.path), mtime: x.mtime }); blob = await zipCreate(files); }
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = e.type === 'dir' ? e.name + '.zip' : e.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    c.out(`Downloading: ${a.download} (${humanSize(blob.size)})\n`);
  }
});
def('upload', { group: G, summary: 'Upload files from the device to the current folder', usage: 'upload [folder]', limit: "The browser opens the file picker only in response to a user action. If it didn't appear, use the Upload button in Finder." }, async (c) => {
  const dir = c.resolve(c.args[0] || '.');
  const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
  const files = await new Promise((res) => { input.onchange = () => res([...input.files]); input.oncancel = () => res([]); c.signal?.addEventListener('abort', () => res([])); input.click(); });
  if (!files.length) { c.err('upload: no files chosen\n'); return 1; }
  for (const f of files) { const to = await sys.fs.freeName(dir, f.name); await sys.fs.write(to, f); c.out(`uploaded ${basename(to)} (${humanSize(f.size)})\n`); }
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
    if (list) { c.out(`${String(e.size ?? 0).padStart(10)}  ${new Date(e.mtime || Date.now()).toLocaleDateString('en-US')}  ${e.name}\n`); continue; }
    const name = e.name.replace(/^\/+/, '');
    if (name.split('/').includes('..')) { c.err(`skipped a dangerous path: ${e.name}\n`); continue; }
    const to = join(dir, name);
    if (e.dir) { await sys.fs.mkdirp(to); continue; }
    await sys.fs.mkdirp(dirname(to));
    try { await sys.fs.write(to, new Blob([await arc.extract(e)])); n++; if (verbose) c.out(`  ${name}\n`); }
    catch (x) { c.err(`${e.name}: ${x.message}\n`); }
  }
  return n;
}
def('zip', { group: 'archive', summary: 'Pack files and folders into a ZIP', usage: 'zip [-r] [-0] archive.zip file…', opts: [['-r', 'include folders (always on in Nimbus)'], ['-0', 'no compression']], examples: [['zip -r project.zip Project', '']] }, async (c) => {
  const { flags, rest } = c.opts('r0qv9');
  const [out, ...src] = rest;
  if (!out || !src.length) throw new UsageError('archive name and files required');
  const { zipCreate } = await import('../archive.js');
  const files = await collect(c, src);
  const blob = await zipCreate(files, { level: flags[0] ? 'store' : 'deflate' });
  await sys.fs.write(c.resolve(out.endsWith('.zip') ? out : out + '.zip'), blob);
  c.out(`Packed: ${files.filter((f) => !f.dir).length} files → ${out} (${humanSize(blob.size)})\n`);
});
def('unzip', { group: 'archive', summary: 'Extract a ZIP', usage: 'unzip [-l] [-d folder] archive.zip [files…]', opts: [['-l', 'only list the contents'], ['-d folder', 'where to extract']] }, async (c) => {
  const { flags, rest } = c.opts('ld:oqv');
  const [f, ...only] = rest;
  if (!f) throw new UsageError('archive required');
  const { openArchive } = await import('../archive.js');
  const arc = await openArchive(f, await sys.fs.read(c.resolve(f)));
  const dir = flags.d ? c.resolve(flags.d) : c.cwd;
  if (!flags.l) await sys.fs.mkdirp(dir);
  const n = await extractTo(c, arc, dir, { list: flags.l, verbose: !flags.q, only });
  if (!flags.l) c.out(`Files extracted: ${n}\n`);
});
def('tar', { group: 'archive', summary: 'TAR and TAR.GZ archives', usage: 'tar -c[z]f archive.tar[.gz] file…\ntar -x[z]f archive [-C folder]\ntar -tf archive', opts: [['-c', 'create'], ['-x', 'extract'], ['-t', 'list the contents'], ['-z', 'gzip compression'], ['-f file', 'archive name'], ['-C folder', 'where to extract'], ['-v', 'verbose']], examples: [['tar -czf backup.tar.gz Documents', ''], ['tar -xzf backup.tar.gz -C /tmp', '']] }, async (c) => {
  const args = [...c.args]; if (args[0] && /^[cxtzvf]+$/.test(args[0])) args[0] = '-' + args[0];
  const { flags, rest } = (await import('./registry.js')).getopts(args, 'cxtzvf:C:j');
  const A = await import('../archive.js');
  if (!flags.f) throw new UsageError('-f archive required');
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
  throw new UsageError('give -c, -x or -t');
});
def('gzip', { group: 'archive', summary: 'Compress a file to .gz', usage: 'gzip [-k] file…', opts: [['-k', 'keep the original file']] }, async (c) => {
  const { flags, rest } = c.opts('kdcv');
  const A = await import('../archive.js');
  for (const f of rest) {
    const p = c.resolve(f); const u8 = new Uint8Array(await (await sys.fs.read(p)).arrayBuffer());
    if (flags.d) { await sys.fs.write(p.replace(/\.gz$/, ''), new Blob([await A.gunzip(u8)])); if (!flags.k) await sys.fs.remove(p); continue; }
    const z = await A.gzip(u8); await sys.fs.write(p + '.gz', new Blob([z])); if (!flags.k) await sys.fs.remove(p);
    if (c.tty || flags.v) c.err(z.length >= u8.length ? `${f}: the file is too small, compression didn't make it smaller\n` : `${f}: compressed by ${Math.round((1 - z.length / u8.length) * 100)}%\n`);
  }
});
def('gunzip', { group: 'archive', summary: 'Extract a .gz', usage: 'gunzip [-k] file.gz…' }, (c) => c.sh.call(['gzip', '-d', ...c.args], c));
def('zcat', { group: 'archive', summary: 'Show the contents of a .gz without extracting it', usage: 'zcat file.gz' }, async (c) => { const A = await import('../archive.js'); for (const f of c.args) c.out(new TextDecoder().decode(await A.gunzip(new Uint8Array(await (await sys.fs.read(c.resolve(f))).arrayBuffer())))); });
