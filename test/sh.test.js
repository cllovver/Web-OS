// nsh interpreter tests: parsing, expansion, control flow, pipes and redirections on an in-memory FS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Shell, braceExpand, arith } from '../public/js/core/sh/shell.js';
import { def } from '../public/js/core/sh/registry.js';
import { MemBackend } from '../public/js/core/fs/mem.js';
import { normPath } from '../public/js/core/util.js';

// Minimal VFS facade over MemBackend
const mem = new MemBackend();
const fs = {
  stat: async (p) => ({ ...(await mem.stat(p)), path: normPath(p) }),
  list: async (p) => (await mem.list(p)).map((e) => ({ ...e, path: normPath(p + '/' + e.name) })),
  exists: async (p) => !!(await mem.stat(p).catch(() => null)),
  readText: async (p) => (await mem.read(p)).text(),
  writeText: (p, t) => mem.write(p, new Blob([t])),
};
await mem.mkdir('/home');
for (const f of ['a.txt', 'b.txt', 'c.md']) await mem.write('/home/' + f, new Blob([f + '\n']));

def('echo', { summary: 'test echo' }, (c) => { const n = c.args[0] === '-n'; c.out(c.args.slice(n ? 1 : 0).join(' ') + (n ? '' : '\n')); });
def('cat', { summary: 'test cat' }, async (c) => { if (!c.args.length) c.out(c.stdin); for (const a of c.args) c.out(await c.fs.readText(c.resolve(a))); });
def('upper', { summary: 'test' }, (c) => c.out(c.stdin.toUpperCase()));
def('wcl', { summary: 'test' }, (c) => c.out(c.stdin.split('\n').filter(Boolean).length + '\n'));

async function run(src, env = {}) {
  const sh = new Shell({ fs, env: { HOME: '/home', USER: 'test', ...env }, cwd: '/home' });
  let out = '', err = '';
  const st = await sh.run(src, { out: (s) => { out += s; }, err: (s) => { err += s; }, tty: false });
  return { out, err, st, sh };
}

test('quoting and variables', async () => {
  assert.equal((await run('X="a  b"; echo $X; echo "$X"; echo \'$X\'')).out, 'a b\na  b\n$X\n');
  assert.equal((await run('echo ${U:-def} ${#HOME} ${HOME%/*}x ${HOME/home/H}')).out, 'def 5 x /H\n');
  assert.equal((await run('f=report.final.txt; echo ${f%%.*} ${f#*.} ${f^^}')).out, 'report final.txt REPORT.FINAL.TXT\n');
});

test('arithmetic and brace expansion', async () => {
  assert.equal(arith('2 + 3 * 4 ** 2'), 50);
  assert.equal(arith('(1 < 2) && 7 % 4 == 3 ? 10 : 20'), 10);
  assert.deepEqual(braceExpand('f{1..3}.txt'), ['f1.txt', 'f2.txt', 'f3.txt']);
  assert.deepEqual(braceExpand('{a,b}{x,y}'), ['ax', 'ay', 'bx', 'by']);
  assert.equal((await run('i=5; echo $((i * 2 + 1)); let i++; echo $i')).out, '11\n6\n');
});

test('control flow, functions and status', async () => {
  const r = await run('for i in 1 2 3; do if [ $i -eq 2 ]; then continue; fi; echo n$i; done; n=0; while [ $n -lt 3 ]; do n=$((n+1)); done; echo $n');
  assert.equal(r.out, 'n1\nn3\n3\n');
  assert.equal((await run('greet() { local who=$1; echo "hi $who"; return 3; }; greet bob; echo $? ${who:-unset}')).out, 'hi bob\n3 unset\n');
  assert.equal((await run('case report.md in *.txt) echo t;; *.md|*.markdown) echo m;; esac')).out, 'm\n');
  assert.equal((await run('false && echo no || echo yes; ! false && echo neg')).out, 'yes\nneg\n');
  assert.equal((await run('[[ abc == a* && -n x ]] && echo ok; [[ v1.2 =~ ^v([0-9]) ]] && echo $BASH_REMATCH')).out, 'ok\nv1\n');
});

test('pipes, substitution, globs and redirections', async () => {
  assert.equal((await run('echo hello | upper')).out, 'HELLO\n');
  assert.equal((await run('echo "n=$(echo *.txt | wcl) files: $(echo *.txt)"')).out, 'n=1 files: a.txt b.txt\n');
  let r = await run('echo one > /home/o.txt; echo two >> /home/o.txt; cat < /home/o.txt; cat /missing 2>/dev/null || echo gone');
  assert.equal(r.out, 'one\ntwo\ngone\n');
  r = await run('cat <<EOF\nuser=$USER\nEOF\ncat <<\'Q\'\n$USER\nQ');
  assert.equal(r.out, 'user=test\n$USER\n');
  r = await run('printf_missing 2>&1');
  assert.equal(r.st, 127);
  r = await run('nope_cmd');
  assert.match(r.err, /команда не найдена: nope_cmd/);
  r = await run('ech hi');
  assert.match(r.err, /Возможно, вы имели в виду: echo/);
  r = await run('cat <<EOF | while read l; do echo "[$l]"; done\nx\ny\nEOF');
  assert.equal(r.out, '[x]\n[y]\n');
});

test('syntax errors are reported, not thrown', async () => {
  const r = await run('if true; then echo');
  assert.equal(r.st, 2);
  assert.match(r.err, /синтаксическая ошибка/);
  assert.equal(Shell.incomplete('for x in a; do'), true);
  assert.equal(Shell.incomplete('echo ok'), false);
});

test('aliases and cd', async () => {
  const r = await run("alias say='echo said'; say hi; cd /; pwd; cd -; cd /nowhere");
  assert.equal(r.out, 'said hi\n/\n/home\n');
  assert.match(r.err, /cd: /);
  assert.equal(r.st, 1);
});
